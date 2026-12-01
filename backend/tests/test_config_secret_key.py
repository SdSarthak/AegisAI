"""Regression tests for SECRET_KEY validation in app.core.config.Settings."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def _build(secret_key: str, debug: bool) -> Settings:
    return Settings(
        _env_file=None,
        DATABASE_URL="sqlite:///:memory:",
        REDIS_URL="redis://localhost:6379/0",
        SECRET_KEY=secret_key,
        DEBUG=debug,
    )


@pytest.mark.parametrize("debug", [True, False])
@pytest.mark.parametrize("secret_key", ["", " ", " " * 32, "\t\n " * 12])
def test_empty_or_whitespace_secret_key_is_rejected(secret_key, debug):
    with pytest.raises(ValidationError, match="SECRET_KEY"):
        _build(secret_key, debug)


def test_padded_short_secret_key_is_rejected_in_production():
    with pytest.raises(ValidationError, match="at least 32 characters"):
        _build("short-key" + " " * 32, debug=False)


def test_strong_secret_key_is_accepted():
    key = "a1b2c3d4" * 8
    assert _build(key, debug=False).SECRET_KEY == key
    assert _build("dev-key", debug=True).SECRET_KEY == "dev-key"
