from datetime import timedelta
from app.core.security import create_access_token, get_current_user
from app.main import app

# Valid test password that meets all requirements:
# - At least 8 characters
# - At least one uppercase letter
# - At least one digit
# - At least one special character (!@#$%^&*)
VALID_TEST_PASSWORD = "TestPass123!"
ANOTHER_VALID_PASSWORD = "CorrectPass123!"

def test_register_success(client):
    """Test successful registration with valid password."""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "test@example.com",
            "password": VALID_TEST_PASSWORD
        }
    )
    assert response.status_code == 201


def test_register_weak_password(client):
    """Test registration fails with weak password (missing requirements)."""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "weakpass@example.com",
            "password": "weak"  # Too short, no uppercase, no digit, no special char
        }
    )

    # Pydantic validation error
    assert response.status_code == 422
    data = response.json()
    assert "detail" in data
    # Verify it's a validation error
    assert isinstance(data["detail"], list) or "Password must contain" in str(data["detail"])


def test_register_password_over_72_bytes_returns_422(client):
    """Test registration rejects passwords that exceed bcrypt's 72-byte limit."""
    long_password = ("é" * 36) + "A1!"
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "longpass@example.com",
            "password": long_password,
        }
    )

    assert response.status_code == 422
    assert "72 bytes" in str(response.json())


def test_register_duplicate_email(client):
    """Test registration fails when email already exists."""
    user_data = {
        "email": "duplicate@example.com",
        "password": VALID_TEST_PASSWORD
    }
    client.post("/api/v1/auth/register", json=user_data)
    response = client.post("/api/v1/auth/register", json=user_data)
    assert response.status_code == 400
    detail = response.json()["detail"]
    assert detail["field"] == "general"
    assert "already registered" in detail["message"]



def test_email_is_saved_lowercase_and_login_ignores_case(client):
    """Phone keyboards capitalise the first letter; signing in must still work."""
    response = client.post(
        "/api/v1/auth/register",
        json={"email": " Mixed.Case@Example.COM ", "password": VALID_TEST_PASSWORD},
    )
    assert response.status_code == 201
    assert response.json()["email"] == "mixed.case@example.com"

    for username in (
        "Mixed.Case@Example.COM",
        "mixed.case@example.com",
        " MIXED.CASE@EXAMPLE.COM ",
    ):
        response = client.post(
            "/api/v1/auth/login",
            data={"username": username, "password": VALID_TEST_PASSWORD},
        )
        assert response.status_code == 200, username


def test_register_rejects_email_differing_only_in_case(client):
    """One person must not end up with two accounts."""
    first = client.post(
        "/api/v1/auth/register",
        json={"email": "Dup.Case@example.com", "password": VALID_TEST_PASSWORD},
    )
    assert first.status_code == 201
    second = client.post(
        "/api/v1/auth/register",
        json={"email": "dup.case@EXAMPLE.com", "password": VALID_TEST_PASSWORD},
    )
    assert second.status_code == 400
    assert "already registered" in second.json()["detail"]["message"]


def test_login_works_for_account_saved_with_uppercase_email(client):
    """Accounts saved before emails were normalised keep working."""
    from app.core.database import get_db
    from app.core.security import get_password_hash
    from app.models.user import User

    db = next(app.dependency_overrides[get_db]())
    db.add(
        User(
            email="Legacy.User@Example.com",
            hashed_password=get_password_hash(VALID_TEST_PASSWORD),
        )
    )
    db.commit()

    response = client.post(
        "/api/v1/auth/login",
        data={"username": "legacy.user@example.com", "password": VALID_TEST_PASSWORD},
    )
    assert response.status_code == 200

    duplicate = client.post(
        "/api/v1/auth/register",
        json={"email": "legacy.user@example.com", "password": VALID_TEST_PASSWORD},
    )
    assert duplicate.status_code == 400

def test_login_success(client):
    """Test successful login after registration."""
    register_data = {
        "email": "login@example.com",
        "password": VALID_TEST_PASSWORD
    }
    client.post("/api/v1/auth/register", json=register_data)
    response = client.post(
        "/api/v1/auth/login",
        data={
            "username": register_data["email"],
            "password": register_data["password"]
        }
    )
    assert response.status_code == 200
    response_data = response.json()
    assert "access_token" in response_data
    assert response_data["token_type"] == "bearer"


def test_login_wrong_password(client):
    """Test login fails with incorrect password."""
    register_data = {
        "email": "wrongpass@example.com",
        "password": ANOTHER_VALID_PASSWORD
    }
    client.post("/api/v1/auth/register", json=register_data)
    response = client.post(
        "/api/v1/auth/login",
        data={
            "username": register_data["email"],
            "password": "wrongpassword"
        }
    )
    assert response.status_code == 401
    detail = response.json()["detail"]
    assert detail["field"] == "general"
    assert "Invalid email or password" in detail["message"]


def test_invalid_token_returns_401(client):
    # Remove mock auth so real token validation runs
    app.dependency_overrides.pop(get_current_user, None)
    
    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": "Bearer invalidtoken"}
    )
    assert response.status_code == 401


def test_expired_token_returns_401(client):
    # Remove mock auth so real token validation runs
    app.dependency_overrides.pop(get_current_user, None)
    
    expired_token = create_access_token(
        data={"sub": "expired@example.com"},
        expires_delta=timedelta(minutes=-1)
    )
    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {expired_token}"}
    )
    assert response.status_code == 401


def test_register_full_name_exceeds_max_length(client):
    """Test that full_name exceeding 100 characters returns 422"""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "test@example.com",
            "password": VALID_TEST_PASSWORD,
            "full_name": "a" * 101
        }
    )

    assert response.status_code == 422
    error_detail = response.json()
    assert "full_name" in str(error_detail).lower() or "max" in str(error_detail).lower()


def test_register_company_name_exceeds_max_length(client):
    """Test that company_name exceeding 100 characters returns 422"""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "test@example.com",
            "password": VALID_TEST_PASSWORD,
            "company_name": "a" * 101
        }
    )

    assert response.status_code == 422
    error_detail = response.json()
    assert "company_name" in str(error_detail).lower() or "max" in str(error_detail).lower()


def test_register_with_valid_full_name_length(client):
    """Test that full_name with exactly 100 characters is accepted"""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "validname@example.com",
            "password": VALID_TEST_PASSWORD,
            "full_name": "a" * 100
        }
    )

    assert response.status_code == 201


def test_register_with_valid_company_name_length(client):
    """Test that company_name with exactly 100 characters is accepted"""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "validcompany@example.com",
            "password": VALID_TEST_PASSWORD,
            "company_name": "a" * 100
        }
    )

    assert response.status_code == 201


def test_register_with_both_fields_at_max_length(client):
    """Test that both full_name and company_name at 100 characters are accepted"""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "testboth@example.com",
            "password": VALID_TEST_PASSWORD,
            "full_name": "a" * 100,
            "company_name": "b" * 100
        }
    )

    assert response.status_code == 201


def test_login_nonexistent_user(client):
    """Test login with a completely nonexistent email returns 401 with generic message.

    This is the primary defence against user enumeration: the response
    must be indistinguishable from a wrong-password failure.
    """
    response = client.post(
        "/api/v1/auth/login",
        data={
            "username": "nonexistent@example.com",
            "password": "DoesNotMatter1!"
        }
    )
    assert response.status_code == 401
    detail = response.json()["detail"]
    assert detail["field"] == "general"
    assert "Invalid email or password" in detail["message"]


def test_register_password_too_long(client):
    """Test registration rejects passwords exceeding 128 characters."""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "toolong@example.com",
            "password": "A1!" + "a" * 126  # 129 chars, exceeds 128 limit
        }
    )
    assert response.status_code == 422


def test_login_rate_limit_triggers_after_five_failures(client):
    """Test repeated login failures from the same email/IP return 429."""
    email = "ratelimit-login@example.com"
    client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": VALID_TEST_PASSWORD,
        },
    )

    for _ in range(5):
        response = client.post(
            "/api/v1/auth/login",
            data={
                "username": email,
                "password": "WrongPass123!",
            },
        )
        assert response.status_code == 401

    response = client.post(
        "/api/v1/auth/login",
        data={
            "username": email,
            "password": "WrongPass123!",
        },
    )
    assert response.status_code == 429
    detail = response.json()["detail"]
    assert detail["field"] == "general"
    assert "Too many login attempts" in detail["message"]
    assert "Retry-After" in response.headers
    assert int(response.headers["Retry-After"]) >= 1


def test_register_rate_limit_triggers_after_three_attempts(client):
    """Test that after three failed registrations from one IP the next attempt gets 429.

    Successful registrations no longer consume rate-limit slots (bug fix).
    """
    # Register once (successes are not counted), then fail three times with
    # a duplicate email so the IP uses up its three failed-attempt slots.
    email = "ratelimit-register@example.com"
    payload = {"email": email, "password": VALID_TEST_PASSWORD}
    assert client.post("/api/v1/auth/register", json=payload).status_code == 201
    for _ in range(3):
        response = client.post("/api/v1/auth/register", json=payload)
        assert response.status_code == 400

    # The next attempt is rejected before it is processed.
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": VALID_TEST_PASSWORD,
        },
    )
    assert response.status_code == 429
    detail = response.json()["detail"]
    assert detail["field"] == "general"
    assert "Too many registration attempts" in detail["message"]
    assert "Retry-After" in response.headers
    assert int(response.headers["Retry-After"]) >= 1


def test_successful_registrations_do_not_consume_rate_limit(client):
    """Successful registrations must not consume rate-limit slots."""
    for index in range(3):
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": f"ratelimit-ok-{index}@example.com",
                "password": VALID_TEST_PASSWORD,
            },
        )
        assert response.status_code == 201

    # A fourth distinct registration must also succeed.
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "ratelimit-ok-3@example.com",
            "password": VALID_TEST_PASSWORD,
        },
    )
    assert response.status_code == 201
