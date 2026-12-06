"""GET /api/v1/documents/share/{token}: what anyone with a share link can read."""
import pytest
from fastapi.testclient import TestClient

from app.api.v1.documents import create_share_token
from app.core.database import get_db
from app.main import app
from app.models.ai_system import AISystem
from app.models.document import Document, DocumentType
from app.models.user import User


@pytest.fixture
def shared(db_session):
    owner = User(email="share-owner@example.com", hashed_password="x")
    db_session.add(owner)
    db_session.flush()
    system = AISystem(name="CV screener", owner_id=owner.id)
    db_session.add(system)
    db_session.flush()
    document = Document(
        owner_id=owner.id,
        ai_system_id=system.id,
        title="Risk assessment",
        document_type=DocumentType.RISK_ASSESSMENT,
        content="# Risk assessment\n\nHigh risk under Annex III.",
        file_path="/srv/aegis/generated/risk.pdf",
    )
    db_session.add(document)
    db_session.flush()

    app.dependency_overrides[get_db] = lambda: db_session
    try:
        yield TestClient(app), document, owner
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_share_link_shows_the_text_without_internal_details(shared):
    client, document, owner = shared

    response = client.get(f"/api/v1/documents/share/{create_share_token(document.id, owner.id)}")

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"title", "document_type", "content", "version", "updated_at"}
    assert body["title"] == "Risk assessment"
    assert body["content"].startswith("# Risk assessment")


def test_share_link_with_a_bad_token_is_refused(shared):
    client, _, _ = shared

    response = client.get("/api/v1/documents/share/not-a-token")

    assert response.status_code == 401
