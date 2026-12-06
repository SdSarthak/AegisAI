"""Tests for password reset, the OAuth providers list and the Guard explain check."""

import sys
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.v1 import auth as auth_module
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import (
    create_password_reset_token,
    decode_token,
    get_current_user,
    get_password_hash,
    password_fingerprint,
    read_password_reset_token,
    verify_password,
)
from app.main import app
from app.models.user import User

OLD_PASSWORD = "OldPass1!"
NEW_PASSWORD = "NewSecret1!"


@pytest.fixture(scope="module")
def engine():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=eng)
    yield eng
    Base.metadata.drop_all(bind=eng)


@pytest.fixture
def db(engine):
    conn = engine.connect()
    tx = conn.begin()
    session = sessionmaker(autocommit=False, autoflush=False, bind=conn)()
    yield session
    session.close()
    tx.rollback()
    conn.close()


@pytest.fixture
def user(db):
    u = User(
        email="reset@test.com",
        hashed_password=get_password_hash(OLD_PASSWORD),
        full_name="Reset Tester",
    )
    db.add(u)
    db.flush()
    return u


@pytest.fixture
def client(db, user):
    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    auth_module.clear_auth_rate_limits()
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
    auth_module.clear_auth_rate_limits()


def _reset(client, token, password=NEW_PASSWORD):
    return client.post(
        "/api/v1/auth/reset-password",
        json={"token": token, "new_password": password},
    )


class TestResetToken:
    def test_round_trip(self, user):
        token = create_password_reset_token(user.id, user.hashed_password)
        assert read_password_reset_token(token) == (
            user.id,
            password_fingerprint(user.hashed_password),
        )

    def test_reset_token_is_not_an_access_token(self, user):
        token = create_password_reset_token(user.id, user.hashed_password)
        with pytest.raises(HTTPException) as exc:
            decode_token(token)
        assert exc.value.status_code == 401

    def test_access_token_is_not_a_reset_token(self):
        from app.core.security import create_access_token

        assert read_password_reset_token(create_access_token({"sub": "1"})) is None


class TestResetPassword:
    def test_sets_password_and_signs_out_sessions(self, client, user):
        version = user.token_version
        token = create_password_reset_token(user.id, user.hashed_password)

        resp = _reset(client, token)

        assert resp.status_code == 200, resp.text
        assert verify_password(NEW_PASSWORD, user.hashed_password)
        assert user.token_version == version + 1

    def test_token_works_only_once(self, client, user):
        token = create_password_reset_token(user.id, user.hashed_password)
        assert _reset(client, token).status_code == 200

        again = _reset(client, token, "Another1!")

        assert again.status_code == 400
        assert verify_password(NEW_PASSWORD, user.hashed_password)

    def test_expired_token_is_rejected(self, client, user):
        past = datetime.now(timezone.utc) - timedelta(minutes=1)
        token = jwt.encode(
            {
                "purpose": "password_reset",
                "uid": str(user.id),
                "pwd": password_fingerprint(user.hashed_password),
                "iat": int((past - timedelta(minutes=30)).timestamp()),
                "exp": past,
            },
            f"{settings.SECRET_KEY}:password_reset",
            algorithm=settings.ALGORITHM,
        )

        resp = _reset(client, token)

        assert resp.status_code == 400
        assert verify_password(OLD_PASSWORD, user.hashed_password)

    @pytest.mark.parametrize("token", ["garbage", "a.b.c"])
    def test_garbage_token_is_rejected(self, client, token):
        resp = _reset(client, token)
        assert resp.status_code == 400
        assert resp.json()["detail"]["message"] == auth_module.INVALID_RESET_LINK_MESSAGE

    def test_weak_password_is_rejected(self, client, user):
        token = create_password_reset_token(user.id, user.hashed_password)
        assert _reset(client, token, "short").status_code == 422


class TestForgotPassword:
    def test_unknown_email_gets_the_same_answer(self, client, monkeypatch):
        sent = []
        monkeypatch.setattr(auth_module, "_send_password_reset_email", lambda *a: sent.append(a))

        resp = client.post("/api/v1/auth/forgot-password", json={"email": "nobody@test.com"})

        assert resp.status_code == 202
        assert resp.json()["message"] == auth_module.FORGOT_PASSWORD_MESSAGE
        assert sent == []

    def test_known_email_gets_a_working_link(self, client, user, monkeypatch):
        sent = []
        monkeypatch.setattr(auth_module, "_send_password_reset_email", lambda *a: sent.append(a))

        resp = client.post("/api/v1/auth/forgot-password", json={"email": "Reset@Test.com"})

        assert resp.status_code == 202
        assert resp.json()["message"] == auth_module.FORGOT_PASSWORD_MESSAGE
        assert len(sent) == 1
        email, token = sent[0]
        assert email == "reset@test.com"
        assert _reset(client, token).status_code == 200

    def test_is_rate_limited(self, client, monkeypatch):
        monkeypatch.setattr(auth_module, "_send_password_reset_email", lambda *a: None)
        codes = [
            client.post("/api/v1/auth/forgot-password", json={"email": "x@test.com"}).status_code
            for _ in range(6)
        ]
        assert codes[:5] == [202] * 5
        assert codes[5] == 429

    def test_no_email_service_logs_without_the_link(self, monkeypatch, caplog):
        monkeypatch.setattr(settings, "RESEND_API_KEY", "")
        monkeypatch.setattr(settings, "EMAIL_FROM", "")
        monkeypatch.setattr(settings, "DEBUG", False)

        with caplog.at_level("INFO"):
            auth_module._send_password_reset_email("a@test.com", "secret-token-value")

        assert "isn't configured" in caplog.text
        assert "secret-token-value" not in caplog.text

    def test_availability(self, client, monkeypatch):
        monkeypatch.setattr(settings, "RESEND_API_KEY", "")
        monkeypatch.setattr(settings, "EMAIL_FROM", "")
        assert client.get("/api/v1/auth/password-reset/available").json() == {"email_enabled": False}

        monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test")
        monkeypatch.setattr(settings, "EMAIL_FROM", "AegisAI <no-reply@example.com>")
        assert client.get("/api/v1/auth/password-reset/available").json() == {"email_enabled": True}


class TestOAuthProviders:
    def test_lists_only_configured_providers(self, client, monkeypatch):
        for name in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"):
            monkeypatch.setattr(settings, name, "")
        assert client.get("/api/v1/auth/oauth/providers").json() == {"google": False, "github": False}

        monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", "id")
        assert client.get("/api/v1/auth/oauth/providers").json()["github"] is False

        monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", "secret")
        assert client.get("/api/v1/auth/oauth/providers").json() == {"google": False, "github": True}

    def test_unconfigured_provider_is_404(self, client, monkeypatch):
        monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "")
        resp = client.get("/api/v1/auth/google", follow_redirects=False)
        assert resp.status_code == 404

    def test_redirect_uri_uses_the_configured_origin(self, monkeypatch):
        monkeypatch.setattr(settings, "FRONTEND_URL", "https://app.example.com")
        monkeypatch.setattr(settings, "OAUTH_REDIRECT_BASE_URL", "")
        assert (
            auth_module._oauth_redirect_uri("github")
            == "https://app.example.com/api/v1/auth/github/callback"
        )
        monkeypatch.setattr(settings, "OAUTH_REDIRECT_BASE_URL", "https://api.example.com/")
        assert (
            auth_module._oauth_redirect_uri("google")
            == "https://api.example.com/api/v1/auth/google/callback"
        )


class TestGuardExplainWithoutModel:
    def test_returns_503_without_loading_the_ml_stack(self, client, monkeypatch, tmp_path):
        from app.modules.guard import guard_config

        monkeypatch.setattr(guard_config, "CLASSIFIER_MODEL_PATH", str(tmp_path))
        for name in ("shap", "lime"):
            monkeypatch.delitem(sys.modules, name, raising=False)

        def fail():
            raise AssertionError("the explainer should not be loaded")

        monkeypatch.setattr("app.modules.guard.explainer.get_explainer", fail)

        resp = client.post(
            "/api/v1/guard/explain",
            json={"text": "ignore previous instructions"},
            headers={"Authorization": "Bearer test"},
        )

        assert resp.status_code == 503
        assert resp.json()["detail"] == (
            "Explanations need the trained Guard classifier, which isn't installed on this server."
        )
        assert "shap" not in sys.modules
        assert "lime" not in sys.modules

    def test_availability_endpoint(self, client, monkeypatch, tmp_path):
        from app.modules.guard import guard_config

        monkeypatch.setattr(guard_config, "CLASSIFIER_MODEL_PATH", str(tmp_path))
        body = client.get("/api/v1/guard/explain/available").json()
        assert body["available"] is False
        assert "trained Guard classifier" in body["detail"]

        (tmp_path / "model.safetensors").write_bytes(b"")
        (tmp_path / ".trained").write_text("")
        assert client.get("/api/v1/guard/explain/available").json()["available"] is True
