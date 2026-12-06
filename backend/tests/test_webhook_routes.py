"""The webhook routes the Settings page uses: add, list and delete."""
import pytest
from fastapi.testclient import TestClient

from app.core.database import get_db
from app.core.security import get_current_user
from app.main import app
from app.models.user import User
from app.models.webhook import WebhookConfig


@pytest.fixture
def webhook_client(db_session):
    owner = User(email="webhook-owner@example.com", hashed_password="x")
    other = User(email="webhook-other@example.com", hashed_password="x")
    db_session.add_all([owner, other])
    db_session.flush()

    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_current_user] = lambda: owner
    try:
        yield TestClient(app), db_session, owner, other
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)


def test_add_webhook_stores_the_url_as_text(webhook_client):
    client, db_session, owner, _ = webhook_client

    response = client.post(
        "/api/v1/webhooks",
        json={"url": "https://hooks.example.com/aegis", "secret": "s3cret", "events": ["guard_block"]},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["url"] == "https://hooks.example.com/aegis"
    assert body["events"] == ["guard_block"]
    assert "secret" not in body
    stored = db_session.query(WebhookConfig).filter(WebhookConfig.user_id == owner.id).one()
    assert stored.url == "https://hooks.example.com/aegis"
    assert stored.secret == "s3cret"


def test_add_webhook_refuses_a_private_address(webhook_client):
    client, _, _, _ = webhook_client

    response = client.post("/api/v1/webhooks", json={"url": "http://192.168.1.10/hook"})

    assert response.status_code == 422


def test_list_and_delete_cover_only_own_webhooks(webhook_client):
    client, db_session, owner, other = webhook_client
    theirs = WebhookConfig(user_id=other.id, url="https://other.example.com/hook", events=[])
    db_session.add(theirs)
    db_session.flush()
    mine = client.post("/api/v1/webhooks", json={"url": "https://hooks.example.com/aegis"}).json()

    listed = client.get("/api/v1/webhooks")
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()] == [mine["id"]]

    assert client.delete(f"/api/v1/webhooks/{theirs.id}").status_code == 404
    assert client.delete(f"/api/v1/webhooks/{mine['id']}").status_code == 204
    assert client.get("/api/v1/webhooks").json() == []
