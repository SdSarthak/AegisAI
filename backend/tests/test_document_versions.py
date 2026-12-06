"""Document versions, review status, template fallback and the daily drafting limit."""

import uuid
from unittest.mock import patch

import pytest

from app.core.config import settings
from app.core.rate_limit import document_generation_rate_limiter
from app.models.document import TEMPLATE_BANNER_MARKER


class _QuotaError(Exception):
    status_code = 429


def _headers(client):
    email = f"versions.{uuid.uuid4().hex}@example.com"
    password = "TestPass123!"
    assert client.post("/api/v1/auth/register", json={"email": email, "password": password}).status_code == 201
    login = client.post("/api/v1/auth/login", data={"username": email, "password": password})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def _system(client, headers):
    response = client.post(
        "/api/v1/ai-systems/",
        json={"name": "Versioned System", "description": "A test system"},
        headers=headers,
    )
    assert response.status_code == 201
    return response.json()["id"]


def _document(client, headers, content="first draft"):
    response = client.post(
        "/api/v1/documents/",
        json={"title": "Policy", "document_type": "technical_documentation", "content": content},
        headers=headers,
    )
    assert response.status_code == 201
    return response.json()


@pytest.fixture(autouse=True)
def reset_generation_limit():
    document_generation_rate_limiter.clear_local_attempts()
    yield
    document_generation_rate_limiter.clear_local_attempts()


def test_edit_saves_versions_and_noop_does_not(client):
    headers = _headers(client)
    doc = _document(client, headers)

    response = client.put(f"/api/v1/documents/{doc['id']}", json={"content": "second draft"}, headers=headers)
    assert response.status_code == 200
    assert response.json()["version"] == "1.1"

    versions = client.get(f"/api/v1/documents/{doc['id']}/versions", headers=headers).json()
    assert [v["version_number"] for v in versions] == ["1.0", "1.1"]

    # Same content again: no new version, no bump.
    response = client.put(f"/api/v1/documents/{doc['id']}", json={"content": "second draft"}, headers=headers)
    assert response.json()["version"] == "1.1"
    assert len(client.get(f"/api/v1/documents/{doc['id']}/versions", headers=headers).json()) == 2

    diff = client.get(
        f"/api/v1/documents/{doc['id']}/diff",
        params={"v1": versions[0]["id"], "v2": versions[1]["id"]},
        headers=headers,
    )
    assert diff.status_code == 200
    kinds = {line["type"] for hunk in diff.json()["hunks"] for line in hunk["lines"]}
    assert {"added", "removed"} <= kinds

    # Another user can't see the history.
    other = _headers(client)
    assert client.get(f"/api/v1/documents/{doc['id']}/versions", headers=other).status_code == 404


def test_versions_are_pruned(client, monkeypatch):
    monkeypatch.setattr("app.api.v1.documents.MAX_DOCUMENT_VERSIONS", 3)
    headers = _headers(client)
    doc = _document(client, headers)
    for i in range(5):
        client.put(f"/api/v1/documents/{doc['id']}", json={"content": f"edit {i}"}, headers=headers)
    versions = client.get(f"/api/v1/documents/{doc['id']}/versions", headers=headers).json()
    assert [v["version_number"] for v in versions] == ["1.3", "1.4", "1.5"]


def test_status_transitions(client):
    headers = _headers(client)
    doc = _document(client, headers)
    url = f"/api/v1/documents/{doc['id']}/status"

    # draft can't skip review
    assert client.patch(url, json={"status": "approved"}, headers=headers).status_code == 400
    assert client.patch(url, json={"status": "generated"}, headers=headers).status_code == 400
    assert client.patch(url, json={"status": "published"}, headers=headers).status_code == 422

    assert client.patch(url, json={"status": "reviewed"}, headers=headers).json()["status"] == "reviewed"
    approved = client.patch(url, json={"status": "approved"}, headers=headers)
    assert approved.status_code == 200 and approved.json()["status"] == "approved"

    # Editing an approved document's content sends it back to draft.
    edited = client.put(f"/api/v1/documents/{doc['id']}", json={"content": "changed"}, headers=headers)
    assert edited.json()["status"] == "draft"

    # Archived documents are read-only until restored.
    assert client.patch(url, json={"status": "archived"}, headers=headers).json()["status"] == "archived"
    assert client.patch(url, json={"status": "reviewed"}, headers=headers).status_code == 400
    assert client.put(f"/api/v1/documents/{doc['id']}", json={"content": "x"}, headers=headers).status_code == 400
    assert client.patch(url, json={"status": "draft"}, headers=headers).json()["status"] == "draft"

    other = _headers(client)
    assert client.patch(url, json={"status": "reviewed"}, headers=other).status_code == 404


def test_template_fallback_is_labelled_and_regenerate_replaces_it(client):
    headers = _headers(client)
    system_id = _system(client, headers)

    with patch(
        "app.api.v1.documents.generate_compliance_narrative",
        side_effect=_QuotaError("Rate limit reached"),
    ):
        response = client.post(
            "/api/v1/documents/generate",
            json={"ai_system_id": system_id, "document_type": "technical_documentation"},
            headers=headers,
        )
    assert response.status_code == 201
    data = response.json()
    assert data["status"] == "draft"
    assert data["is_template"] is True
    assert data["content"].startswith(TEMPLATE_BANNER_MARKER)
    assert "daily AI quota reached" in data["content"].splitlines()[0]
    assert "quota" in data["notice"]

    notifications = client.get("/api/v1/notifications", headers=headers).json()["items"]
    assert any(n["resource_id"] == data["id"] for n in notifications)

    fetched = client.get(f"/api/v1/documents/{data['id']}", headers=headers).json()
    assert fetched["is_template"] is True

    with patch(
        "app.api.v1.documents.generate_compliance_narrative",
        return_value="# Technical Documentation\n\nA real AI draft.",
    ):
        regenerated = client.post(f"/api/v1/documents/{data['id']}/regenerate", headers=headers)
    assert regenerated.status_code == 200
    body = regenerated.json()
    assert body["is_template"] is False
    assert body["status"] == "generated"
    assert TEMPLATE_BANNER_MARKER not in body["content"]
    assert body["version"] == "1.1"

    # A failed regeneration leaves the document alone.
    with patch(
        "app.api.v1.documents.generate_compliance_narrative",
        side_effect=_QuotaError("quota exceeded"),
    ):
        failed = client.post(f"/api/v1/documents/{data['id']}/regenerate", headers=headers)
    assert failed.status_code == 503
    assert client.get(f"/api/v1/documents/{data['id']}", headers=headers).json()["content"] == body["content"]


def test_llm_client_reports_quota_failures():
    from openai import APIError
    from unittest.mock import MagicMock

    from app.modules.llm.llm_client import LLMClient, LLMUnavailableError

    daily = APIError("Rate limit reached on tokens per day (TPD)", request=MagicMock(), body=None)
    per_minute = APIError("Rate limit reached on requests per minute", request=MagicMock(), body=None)

    for error, expected_calls in ((daily, 1), (per_minute, 3)):
        mock_openai = MagicMock()
        mock_openai.chat.completions.create.side_effect = error
        with patch("app.modules.llm.llm_client.OpenAI", return_value=mock_openai), patch(
            "app.modules.llm.llm_client.AsyncOpenAI"
        ), patch("time.sleep"):
            with pytest.raises(LLMUnavailableError) as raised:
                LLMClient(api_key="test-key").call("Hi", retry_delay=0)
        assert raised.value.reason == "quota"
        # A daily quota fails fast; a per-minute limit is retried first.
        assert mock_openai.chat.completions.create.call_count == expected_calls


def test_daily_generation_limit(client, monkeypatch):
    monkeypatch.setattr(settings, "DOCUMENT_GENERATION_DAILY_LIMIT", 2)
    headers = _headers(client)
    system_id = _system(client, headers)

    with patch("app.api.v1.documents.generate_compliance_narrative", return_value="# Draft"):
        for _ in range(2):
            ok = client.post(
                "/api/v1/documents/generate",
                json={"ai_system_id": system_id, "document_type": "risk_assessment"},
                headers=headers,
            )
            assert ok.status_code == 201
            assert ok.json()["is_template"] is False
        limited = client.post(
            "/api/v1/documents/generate",
            json={"ai_system_id": system_id, "document_type": "risk_assessment"},
            headers=headers,
        )
    assert limited.status_code == 429
    assert limited.json()["detail"].startswith("You've reached today's limit of 2 AI-drafted documents")
    assert "Retry-After" in limited.headers
