"""
Compliance score, checklist progress and automatic status changes for AI systems.
Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.ai_system import AISystem, ComplianceStatus, RiskLevel
from app.models.notification import NotificationType
from app.modules.compliance.eu_ai_act import checklist_for, checklist_score

# Statuses the app may change on its own. Compliant and non-compliant are a
# person's decision (PATCH /ai-systems/{id}/status) and are left alone.
AUTOMATIC_STATUSES = {
    ComplianceStatus.NOT_STARTED,
    ComplianceStatus.IN_PROGRESS,
    ComplianceStatus.UNDER_REVIEW,
}


def _level(system: AISystem) -> str | None:
    return system.risk_level.value if system.risk_level else None


def all_required_done(system: AISystem) -> bool:
    progress = system.checklist_progress or {}
    return all(progress.get(item.id) is True for item in checklist_for(_level(system)) if item.required)


def clean_progress(system: AISystem) -> dict[str, bool]:
    """Ticks for the current tier only; ticks for another tier's items are dropped."""
    valid = {item.id for item in checklist_for(_level(system))}
    return {key: bool(value) for key, value in (system.checklist_progress or {}).items() if key in valid}


def refresh_compliance(
    db: Session,
    system: AISystem,
    *,
    classified: bool = False,
    previous_risk: RiskLevel | None = None,
    notify: bool = True,
) -> bool:
    """Recalculate the score and status after a classification or a checklist save.

    Snapshots today's values when either changed, and returns whether one did.
    The caller commits.
    """
    old_score, old_status = system.compliance_score, system.compliance_status
    system.checklist_progress = clean_progress(system)
    system.compliance_score = checklist_score(_level(system), system.checklist_progress)

    status = old_status
    if system.risk_level is not None:
        if classified and system.risk_level == RiskLevel.UNACCEPTABLE:
            status = ComplianceStatus.NON_COMPLIANT
        elif (
            old_status in AUTOMATIC_STATUSES
            or old_status is None
            # Released when the system was only non-compliant for being prohibited.
            or (
                classified
                and old_status == ComplianceStatus.NON_COMPLIANT
                and previous_risk == RiskLevel.UNACCEPTABLE
            )
        ):
            status = ComplianceStatus.UNDER_REVIEW if all_required_done(system) else ComplianceStatus.IN_PROGRESS
    system.compliance_status = status

    if notify and not classified and status == ComplianceStatus.UNDER_REVIEW and old_status != status:
        from app.api.v1.notifications import create_notification

        create_notification(
            db,
            user_id=system.owner_id,
            notification_type=NotificationType.SYSTEM_CLASSIFIED.value,
            title=f"{system.name} is ready for sign-off",
            message="All checklist items are done. Review the system and mark it compliant.",
            resource_type="ai_system",
            resource_id=system.id,
            commit=False,
        )

    changed = old_score != system.compliance_score or old_status != status
    if changed:
        from app.tasks.scheduler import upsert_daily_snapshot

        db.flush()
        upsert_daily_snapshot(db, system)
    return changed


def notify_assessment(db: Session, system: AISystem) -> None:
    """Tell the owner an assessment finished, with its risk tier."""
    from app.api.v1.notifications import create_notification

    tier = {
        RiskLevel.UNACCEPTABLE: "prohibited (unacceptable risk)",
        RiskLevel.HIGH: "high risk",
        RiskLevel.LIMITED: "limited risk",
        RiskLevel.MINIMAL: "minimal risk",
    }.get(system.risk_level, "unclassified")
    message = f"{system.name} was assessed as {tier}."
    if system.compliance_status == ComplianceStatus.UNDER_REVIEW:
        message += " No checklist items are left, so it is ready for sign-off."
    elif system.compliance_status == ComplianceStatus.IN_PROGRESS:
        message += " Work through its checklist to raise the compliance score."
    create_notification(
        db,
        user_id=system.owner_id,
        notification_type=NotificationType.SYSTEM_CLASSIFIED.value,
        title=f"Assessment finished: {system.name}",
        message=message,
        resource_type="ai_system",
        resource_id=system.id,
        commit=False,
    )
