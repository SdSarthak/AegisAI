"""GET /api/v1/classification/history lists the user's own assessments, newest first."""
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.database import get_db
from app.core.security import get_current_user
from app.main import app
from app.models.ai_system import AISystem, RiskAssessment, RiskLevel
from app.models.user import User


@pytest.fixture
def history(db_session):
    owner = User(email="history-owner@example.com", hashed_password="x")
    other = User(email="history-other@example.com", hashed_password="x")
    db_session.add_all([owner, other])
    db_session.flush()

    mine = AISystem(name="CV screener", owner_id=owner.id)
    theirs = AISystem(name="Someone else's chatbot", owner_id=other.id)
    db_session.add_all([mine, theirs])
    db_session.flush()

    now = datetime.utcnow()
    db_session.add_all(
        [
            RiskAssessment(ai_system_id=mine.id, risk_level=RiskLevel.LIMITED, assessed_at=now - timedelta(days=2)),
            RiskAssessment(ai_system_id=mine.id, risk_level=RiskLevel.HIGH, assessed_at=now),
            RiskAssessment(ai_system_id=theirs.id, risk_level=RiskLevel.MINIMAL, assessed_at=now),
        ]
    )
    db_session.flush()

    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_current_user] = lambda: owner
    try:
        yield TestClient(app), mine
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)


def test_history_lists_own_assessments_newest_first(history):
    client, mine = history

    response = client.get("/api/v1/classification/history")

    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 2
    assert [item["risk_level"] for item in data["items"]] == ["high", "limited"]
    assert all(item["system_id"] == mine.id for item in data["items"])
    assert all(item["system_name"] == "CV screener" for item in data["items"])


def test_history_pages(history):
    client, _ = history

    response = client.get("/api/v1/classification/history", params={"page": 2, "limit": 1})

    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 2
    assert [item["risk_level"] for item in data["items"]] == ["limited"]
