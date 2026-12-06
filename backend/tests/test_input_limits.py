"""Request bodies reject text longer than the database columns can hold."""

import pytest
from pydantic import ValidationError

from app.schemas.ai_system import AISystemCreate, AISystemUpdate
from app.schemas.document import DocumentCreate, DocumentUpdate, DocumentUpdateRequest
from app.schemas.user import ChangePasswordRequest, UserLogin
from app.schemas.webhook import WebhookCreate


def _system_payload(name: str) -> dict:
    return {
        "name": name,
        "description": "Screens job applications",
        "version": "1.0",
        "use_case": "CV Screening",
        "sector": "HR Tech",
    }


def test_create_ai_system_with_too_long_name_returns_422(client, auth_headers):
    response = client.post(
        "/api/v1/ai-systems/",
        json=_system_payload("a" * 300),
        headers=auth_headers,
    )
    assert response.status_code == 422


def test_create_ai_system_with_255_char_name_is_accepted(client, auth_headers):
    name = "b" * 255
    response = client.post(
        "/api/v1/ai-systems/",
        json=_system_payload(name),
        headers=auth_headers,
    )
    assert response.status_code == 201
    assert response.json()["name"] == name


def test_update_ai_system_with_too_long_name_returns_422(client, auth_headers):
    created = client.post(
        "/api/v1/ai-systems/",
        json=_system_payload("Limit Check System"),
        headers=auth_headers,
    )
    assert created.status_code == 201

    response = client.put(
        f"/api/v1/ai-systems/{created.json()['id']}",
        json={"name": "c" * 256},
        headers=auth_headers,
    )
    assert response.status_code == 422


@pytest.mark.parametrize(
    "field, limit",
    [("name", 255), ("description", 5000), ("version", 50), ("use_case", 255), ("sector", 255)],
)
def test_ai_system_schemas_cap_text_fields(field, limit):
    base = {"name": "System"}
    AISystemCreate(**{**base, field: "x" * limit})
    AISystemUpdate(**{field: "x" * limit})

    with pytest.raises(ValidationError):
        AISystemCreate(**{**base, field: "x" * (limit + 1)})
    with pytest.raises(ValidationError):
        AISystemUpdate(**{field: "x" * (limit + 1)})


def test_document_schemas_cap_title_and_content():
    with pytest.raises(ValidationError):
        DocumentCreate(title="t" * 256, document_type="technical_documentation")
    with pytest.raises(ValidationError):
        DocumentUpdate(title="t" * 256)
    with pytest.raises(ValidationError):
        DocumentUpdateRequest(content="c" * 200001)

    assert DocumentCreate(title="t" * 255, document_type="technical_documentation").title
    assert DocumentUpdateRequest(content="c" * 200000).content


def test_password_fields_are_capped():
    with pytest.raises(ValidationError):
        UserLogin(email="user@example.com", password="p" * 129)
    with pytest.raises(ValidationError):
        ChangePasswordRequest(current_password="p" * 129, new_password="NewPass123!")


def test_webhook_secret_is_capped():
    with pytest.raises(ValidationError):
        WebhookCreate(url="https://example.com/hook", secret="s" * 256)

    assert WebhookCreate(url="https://example.com/hook", secret="s" * 255).secret
