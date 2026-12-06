import sys
import types
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from tests.conftest import _CSRFClientWrapper
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import app
from app.core.database import Base, get_db
from app.core.security import get_current_user
from app.models.user import User, SubscriptionTier


class DummyDoc:
    """Lightweight document mock for RAG tests."""
    def __init__(self, page_content):
        self.page_content = page_content
        self.metadata = {"source": page_content}


def _get_test_db_session():
    """Creates a fresh in-memory database and returns a sessionmaker."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    return TestingSessionLocal


@pytest.fixture
def client():
    # 1. Setup fresh in-memory DB
    SessionLocal = _get_test_db_session()
    db = SessionLocal()

    # 2. Seed a test user so foreign keys in RagQuery work
    user = User(
        id=1,
        email="tester@example.com",
        hashed_password="fakehash",
        subscription_tier=SubscriptionTier.FREE,
        is_active=True
    )
    db.add(user)
    
    # Add an admin user as well
    admin = User(
        id=2,
        email="admin@example.com",
        hashed_password="fakehash",
        subscription_tier=SubscriptionTier.SCALE,
        is_active=True
    )
    db.add(admin)
    db.commit()

    # 3. Define dependency overrides
    def _override_get_db():
        try:
            yield db
        finally:
            pass # Keep it open for the duration of the test

    def _fake_user():
        return user

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_current_user] = _fake_user

    with TestClient(app) as c:
        yield _CSRFClientWrapper(c)
    
    # 4. Cleanup
    db.close()
    app.dependency_overrides.clear()


@pytest.fixture
def mock_rag_modules():
    """Mocks RAG modules to avoid heavy dependencies and external API calls."""
    retrieval_chain_mod = types.ModuleType("app.modules.rag.retrieval_chain")
    groundedness_mod = types.ModuleType("app.modules.rag.groundedness")
    ml_flow_mod = types.ModuleType("app.modules.rag.ml_flow")

    # We'll override the qa_chain result in individual tests if needed
    fake_result = {
        "result": "Test answer", 
        "source_documents": [DummyDoc("doc1.pdf#chunk1"), DummyDoc("doc2.pdf#chunk2")]
    }
    
    retrieval_chain_mod.get_qa_chain = lambda user_id=None: lambda payload: fake_result
    groundedness_mod.compute_groundedness = lambda answer, chunks: 0.85
    ml_flow_mod.log_query = lambda **kwargs: None

    with patch.dict(
        sys.modules,
        {
            "app.modules.rag.retrieval_chain": retrieval_chain_mod,
            "app.modules.rag.groundedness": groundedness_mod,
            "app.modules.rag.ml_flow": ml_flow_mod,
        },
    ):
        yield retrieval_chain_mod, groundedness_mod


def _scale_user():
    return User(id=2, subscription_tier=SubscriptionTier.SCALE)


def test_query_feedback_and_low_quality_flow(client, mock_rag_modules):
    """Tests the query, feedback, and Scale-plan low-quality chunk report."""
    app.dependency_overrides[get_current_user] = _scale_user

    # 1. Execute the standard query flow
    resp = client.post("/api/v1/rag/query", json={"question": "What is X?"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["answer"] == "Test answer"
    assert "answer_id" in data
    answer_id = data["answer_id"]

    # 2. Submit a thumbs-down feedback entry for that answer
    resp2 = client.post("/api/v1/rag/feedback", json={"answer_id": answer_id, "vote": "down"})
    assert resp2.status_code == 200

    # 3. The report lists the sources behind the user's own weak answer
    resp3 = client.get("/api/v1/rag/low-quality-chunks?threshold=0.0")
    assert resp3.status_code == 200
    out = resp3.json()
    assert "low_quality_chunks" in out

    chunks = {c["chunk"] for c in out["low_quality_chunks"]}
    assert chunks == {"doc1.pdf#chunk1", "doc2.pdf#chunk2"}


def test_low_quality_chunks_leave_out_other_users_answers(client, mock_rag_modules):
    """A Scale user's report must not show another user's sources or votes."""
    # 1. A Free user asks a question and votes the answer down
    resp = client.post("/api/v1/rag/query", json={"question": "What is X?"})
    assert resp.status_code == 200
    resp2 = client.post(
        "/api/v1/rag/feedback",
        json={"answer_id": resp.json()["answer_id"], "vote": "down"},
    )
    assert resp2.status_code == 200

    # 2. A Scale user's report stays empty: none of those answers are theirs
    app.dependency_overrides[get_current_user] = _scale_user
    resp3 = client.get("/api/v1/rag/low-quality-chunks?threshold=0.0")
    assert resp3.status_code == 200
    assert resp3.json()["low_quality_chunks"] == []


def test_feedback_rejects_invalid_vote_value(client, mock_rag_modules):
    """Ensure that feedback only accepts valid vote values ('up', 'down')."""
    # 1. Get an answer ID
    resp = client.post("/api/v1/rag/query", json={"question": "What is X?"})
    assert resp.status_code == 200
    answer_id = resp.json()["answer_id"]

    # 2. Submit invalid vote
    resp2 = client.post(
        "/api/v1/rag/feedback",
        json={"answer_id": answer_id, "vote": "maybe"},
    )
    assert resp2.status_code == 422

    # 3. Verify the Scale report remains empty
    app.dependency_overrides[get_current_user] = _scale_user

    resp3 = client.get("/api/v1/rag/low-quality-chunks?threshold=0.0")
    assert resp3.status_code == 200
    assert resp3.json()["low_quality_chunks"] == []
