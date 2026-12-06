"""Long names from clone and CSV import fit the database, and assessments show in change history."""

from io import BytesIO

import pytest
from pydantic import ValidationError

from app.schemas.ai_system import RiskClassificationRequest
from app.schemas.webhook import WebhookCreate


def _create_system(client, auth_headers, name: str) -> dict:
    response = client.post(
        "/api/v1/ai-systems/",
        json={"name": name, "description": "Screens job applications", "use_case": "CV Screening"},
        headers=auth_headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_clone_of_a_255_char_name_fits_the_column(client, auth_headers):
    original = _create_system(client, auth_headers, "n" * 255)

    first = client.post(f"/api/v1/ai-systems/{original['id']}/clone", headers=auth_headers)
    second = client.post(f"/api/v1/ai-systems/{original['id']}/clone", headers=auth_headers)

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert len(first.json()["name"]) == 255
    assert first.json()["name"].endswith(" (copy)")
    assert second.json()["name"].endswith(" (copy 2)")
    assert len(second.json()["name"]) == 255


def test_csv_import_rejects_a_row_with_a_too_long_name(client, auth_headers):
    csv_content = f"name,description\nGood system,Fine\n{'x' * 300},Too long\n".encode()

    response = client.post(
        "/api/v1/ai-systems/import",
        files={"file": ("systems.csv", BytesIO(csv_content), "text/csv")},
        headers=auth_headers,
    )

    assert response.status_code == 200, response.text
    data = response.json()
    assert data["created"] == 1
    assert data["errors"] == [{"row": 3, "error": "name is longer than 255 characters"}]


def test_webhook_url_longer_than_the_column_is_rejected():
    with pytest.raises(ValidationError):
        WebhookCreate(url="https://example.com/" + "a" * 1000, events=[])


def test_assessment_is_recorded_in_change_history(client, auth_headers):
    system = _create_system(client, auth_headers, "History check")
    answers = {
        name: False
        for name, field in RiskClassificationRequest.model_fields.items()
        if field.annotation is bool
    }
    answers["use_case_category"] = "hr_recruitment"

    classified = client.post(
        f"/api/v1/classification/classify/{system['id']}", json=answers, headers=auth_headers
    )
    assert classified.status_code == 200, classified.text

    history = client.get(f"/api/v1/ai-systems/{system['id']}/history", headers=auth_headers)
    assert history.status_code == 200, history.text
    changes = [item["new_values"] for item in history.json()["items"]]
    assert any(change.get("risk_level") == "high" for change in changes)
    assert any(change.get("compliance_status") == "in_progress" for change in changes)
