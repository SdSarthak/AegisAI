import pytest
from app.models.ai_system import AISystem
from app.models.user import User


def test_compliance_timeline_days_validation(client):
    """Test that days parameter is validated: 1 <= days <= 365."""
    email = "timeline_user@example.com"
    password = "TestPass123!"
    client.post("/api/v1/auth/register", json={"email": email, "password": password, "full_name": "Timeline User"})
    resp = client.post("/api/v1/auth/login", data={"username": email, "password": password})
    token = resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Valid days
    response = client.get("/api/v1/analytics/compliance-timeline?system_id=1&days=30", headers=headers)
    # May 404 if no system, but validation passes if not 422
    assert response.status_code in (200, 404)

    # days = 0 should fail
    response = client.get("/api/v1/analytics/compliance-timeline?system_id=1&days=0", headers=headers)
    assert response.status_code == 422

    # days = 366 should fail
    response = client.get("/api/v1/analytics/compliance-timeline?system_id=1&days=366", headers=headers)
    assert response.status_code == 422

    # days = 1 should pass validation
    response = client.get("/api/v1/analytics/compliance-timeline?system_id=1&days=1", headers=headers)
    assert response.status_code in (200, 404)

    # days = 365 should pass validation
    response = client.get("/api/v1/analytics/compliance-timeline?system_id=1&days=365", headers=headers)
    assert response.status_code in (200, 404)
