"""
Compliance score, checklist status rules, daily snapshots and the startup catch-up.
"""

from datetime import datetime, timedelta
from unittest.mock import MagicMock, patch

import pytest

from app.api.v1.classification import classify_risk
from app.models.ai_system import AISystem, ComplianceStatus, RiskLevel
from app.models.compliance_snapshot import ComplianceSnapshot
from app.models.notification import Notification
from app.models.user import User
from app.modules.compliance.eu_ai_act import CHECKLISTS, checklist_score, classify_use_case
from app.modules.compliance.progress import refresh_compliance
from app.schemas.ai_system import RiskClassificationRequest
from app.tasks import scheduler
from app.tasks.scheduler import backfill_scores, catch_up_missed_jobs, upsert_daily_snapshot

HIGH_IDS = [item.id for item in CHECKLISTS["high"]]


def _answers(**overrides) -> RiskClassificationRequest:
    """Every flag off, so only the use case can raise the tier."""
    fields = {
        name: False
        for name, field in RiskClassificationRequest.model_fields.items()
        if field.annotation is bool
    }
    fields["use_case_category"] = "other"
    fields.update(overrides)
    return RiskClassificationRequest(**fields)


@pytest.fixture
def system(db_session):
    user = User(email="scoring@example.com", hashed_password="x")
    db_session.add(user)
    db_session.flush()
    ai_system = AISystem(owner_id=user.id, name="CV screener", compliance_status=ComplianceStatus.NOT_STARTED)
    db_session.add(ai_system)
    db_session.flush()
    return ai_system


def _classify(db, ai_system, level):
    previous = ai_system.risk_level
    ai_system.risk_level = level
    refresh_compliance(db, ai_system, classified=True, previous_risk=previous)
    db.flush()


def _tick(db, ai_system, **ticks):
    ai_system.checklist_progress = {**(ai_system.checklist_progress or {}), **ticks}
    refresh_compliance(db, ai_system)
    db.flush()


# --------------------------------------------------------------- use case

@pytest.mark.parametrize("use_case", ["hr_recruitment", "credit_scoring", "education", "Border control", "CV screening"])
def test_use_case_alone_makes_a_system_high_risk(use_case):
    result = classify_risk(_answers(use_case_category=use_case))
    assert result.risk_level == RiskLevel.HIGH
    assert any("Annex III" in reason for reason in result.reasons)
    assert [item.id for item in result.checklist] == HIGH_IDS


@pytest.mark.parametrize("use_case", ["social_scoring", "emotion recognition in the workplace"])
def test_prohibited_use_case_is_unacceptable(use_case):
    assert classify_risk(_answers(use_case_category=use_case)).risk_level == RiskLevel.UNACCEPTABLE


def test_chatbot_use_case_is_at_least_limited():
    assert classify_risk(_answers(use_case_category="customer_service")).risk_level == RiskLevel.LIMITED
    # A high-risk flag still wins over a limited use case.
    assert classify_risk(_answers(use_case_category="chatbot", law_enforcement=True)).risk_level == RiskLevel.HIGH


@pytest.mark.parametrize("use_case", ["other", "healthcare", "entertainment", "", "spam_filter"])
def test_neutral_use_case_adds_nothing(use_case):
    assert classify_use_case(use_case) is None
    assert classify_risk(_answers(use_case_category=use_case)).risk_level == RiskLevel.MINIMAL


# ----------------------------------------------------------------- score

def test_score_is_share_of_required_items_done():
    assert checklist_score(None, {}) is None
    assert checklist_score("high", {}) == 0.0
    assert checklist_score("high", {HIGH_IDS[0]: True, HIGH_IDS[1]: False}) == round(100 / len(HIGH_IDS), 1)
    assert checklist_score("high", {item: True for item in HIGH_IDS}) == 100.0
    assert checklist_score("limited", {"ai_disclosure": True}) == 50.0
    # Minimal risk has no required items.
    assert checklist_score("minimal", {}) == 100.0


# ---------------------------------------------------------- status rules

def test_status_follows_the_checklist(db_session, system):
    _classify(db_session, system, RiskLevel.HIGH)
    assert system.compliance_status == ComplianceStatus.IN_PROGRESS
    assert system.compliance_score == 0.0

    _tick(db_session, system, **{item: True for item in HIGH_IDS})
    assert system.compliance_score == 100.0
    assert system.compliance_status == ComplianceStatus.UNDER_REVIEW
    ready = db_session.query(Notification).filter(Notification.resource_id == system.id).all()
    assert any("sign-off" in n.title for n in ready)

    _tick(db_session, system, **{HIGH_IDS[0]: False})
    assert system.compliance_status == ComplianceStatus.IN_PROGRESS


def test_minimal_risk_is_ready_for_review_straight_away(db_session, system):
    _classify(db_session, system, RiskLevel.MINIMAL)
    assert system.compliance_score == 100.0
    assert system.compliance_status == ComplianceStatus.UNDER_REVIEW


def test_a_persons_decision_is_not_overridden(db_session, system):
    _classify(db_session, system, RiskLevel.HIGH)
    system.compliance_status = ComplianceStatus.COMPLIANT

    _tick(db_session, system, **{HIGH_IDS[0]: True})
    assert system.compliance_status == ComplianceStatus.COMPLIANT
    _classify(db_session, system, RiskLevel.LIMITED)
    assert system.compliance_status == ComplianceStatus.COMPLIANT
    # The score still moves with the checklist.
    assert system.compliance_score == 0.0


def test_prohibited_classification_sets_non_compliant(db_session, system):
    system.compliance_status = ComplianceStatus.COMPLIANT
    _classify(db_session, system, RiskLevel.UNACCEPTABLE)
    assert system.compliance_status == ComplianceStatus.NON_COMPLIANT

    # Ticks do not lift it...
    _tick(db_session, system, stop_use=True, keep_records=True, legal_advice=True)
    assert system.compliance_status == ComplianceStatus.NON_COMPLIANT
    # ...but a reassessment out of the prohibited tier does.
    _classify(db_session, system, RiskLevel.HIGH)
    assert system.compliance_status == ComplianceStatus.IN_PROGRESS
    # Ticks for the old tier are dropped.
    assert system.checklist_progress == {}


def test_manual_non_compliant_survives_reassessment(db_session, system):
    _classify(db_session, system, RiskLevel.HIGH)
    system.compliance_status = ComplianceStatus.NON_COMPLIANT
    _classify(db_session, system, RiskLevel.LIMITED)
    assert system.compliance_status == ComplianceStatus.NON_COMPLIANT


# ------------------------------------------------------------- snapshots

def test_snapshot_is_upserted_once_a_day(db_session, system):
    _classify(db_session, system, RiskLevel.LIMITED)
    _tick(db_session, system, ai_disclosure=True)

    rows = db_session.query(ComplianceSnapshot).filter_by(ai_system_id=system.id).all()
    assert len(rows) == 1
    assert rows[0].compliance_score == 50
    assert rows[0].compliance_status == "in_progress"

    tomorrow = datetime.utcnow() + timedelta(days=1)
    upsert_daily_snapshot(db_session, system, now=tomorrow)
    upsert_daily_snapshot(db_session, system, now=tomorrow + timedelta(minutes=5))
    db_session.flush()
    assert db_session.query(ComplianceSnapshot).filter_by(ai_system_id=system.id).count() == 2


def test_unscored_system_gets_no_snapshot(db_session, system):
    assert upsert_daily_snapshot(db_session, system) is None


# ------------------------------------------------------------- catch-up

def test_backfill_scores_classified_systems_only(db_session, system):
    system.risk_level = RiskLevel.HIGH
    system.compliance_status = ComplianceStatus.IN_PROGRESS
    system.checklist_progress = {HIGH_IDS[0]: True}
    unclassified = AISystem(owner_id=system.owner_id, name="Not assessed yet")
    db_session.add(unclassified)
    db_session.flush()

    assert backfill_scores(db_session) == 1
    assert system.compliance_score == round(100 / len(HIGH_IDS), 1)
    assert unclassified.compliance_score is None
    # Backfilling is quiet: no notifications.
    assert db_session.query(Notification).filter(Notification.resource_id == system.id).count() == 0


def _session_with_last_snapshot(last):
    db = MagicMock()
    db.query.return_value.filter.return_value.all.return_value = []
    db.query.return_value.scalar.return_value = last
    return db


@pytest.mark.parametrize("hours_ago, expected", [(None, True), (30, True), (2, False)])
def test_catch_up_runs_missed_jobs_only_when_stale(hours_ago, expected):
    last = None if hours_ago is None else datetime.utcnow() - timedelta(hours=hours_ago)
    with patch.object(scheduler, "SessionLocal", return_value=_session_with_last_snapshot(last)), \
            patch.object(scheduler, "snapshot_compliance_scores") as snapshot_job, \
            patch.object(scheduler, "send_reassessment_reminders") as reminder_job:
        assert catch_up_missed_jobs() is expected
    assert snapshot_job.called is expected
    assert reminder_job.called is expected
