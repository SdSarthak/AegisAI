from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Tuple, TYPE_CHECKING
import hashlib
import hmac
import re

from jose import ExpiredSignatureError, JWTError, jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.context import user_id_ctx
from app.core.database import get_db

if TYPE_CHECKING:
    from app.models.user import User  # Prevent circular imports during runtime

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_PREFIX}/auth/login")


def _get_credentials_exception() -> HTTPException:
    """Helper to return a standardized 401 Unauthorized exception."""
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"field": "general", "message": "Could not validate credentials"},
        headers={"WWW-Authenticate": "Bearer"},
    )


def validate_password_strength(password: str) -> str:
    errors = []
    if len(password.encode("utf-8")) > 72:
        raise ValueError("Password must be 72 bytes or fewer due to bcrypt limitations")
    if len(password) < 8:
        errors.append("at least 8 characters")
    if not re.search(r'[A-Z]', password):
        errors.append("at least one uppercase letter")
    if not re.search(r'\d', password):
        errors.append("at least one digit")
    if not re.search(r'[!@#$%^&*]', password):
        errors.append("at least one special character (!@#$%^&*)")
    if errors:
        raise ValueError("Password must contain: " + ", ".join(errors))
    return password


def normalize_email(email: str) -> str:
    """Canonical form of an email address: no surrounding spaces, lowercase.

    Accounts are stored and looked up in this form, so signing in works
    however the address is capitalised (phone keyboards often capitalise
    the first letter).
    """
    return email.strip().lower()


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain password against its hashed version."""
    if len(plain_password.encode("utf-8")) > 72:
        return False

    try:
        return pwd_context.verify(plain_password, hashed_password)
    except ValueError:
        return False


def get_password_hash(password: str) -> str:
    """Securely hash a password using bcrypt."""
    return pwd_context.hash(password)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None, token_version: int = 0) -> str:
    """Create a JWT access token with an expiration payload."""
    to_encode = data.copy()
    
    # Use timezone-aware UTC datetime to prevent standard library deprecation warnings
    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        
    to_encode.update({
        "exp": expire,
        "iat": int(now.timestamp()),
        "nbf": int(now.timestamp()),
        "token_version": token_version,
    })
    encoded_jwt = jwt.encode(
        to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM
    )
    return encoded_jwt


PASSWORD_RESET_PURPOSE = "password_reset"


def _password_reset_key() -> str:
    # A key of its own, so a reset token can never pass as an access token.
    return f"{settings.SECRET_KEY}:{PASSWORD_RESET_PURPOSE}"


def password_fingerprint(hashed_password: Optional[str]) -> str:
    """Short keyed digest of the stored password hash.

    A reset token carries it, so the token stops working once the password
    changes (single use) without storing anything server-side.
    """
    return hmac.new(
        settings.SECRET_KEY.encode("utf-8"),
        (hashed_password or "").encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]


def create_password_reset_token(user_id: int, hashed_password: Optional[str]) -> str:
    """Signed, short-lived token for one password reset."""
    now = datetime.now(timezone.utc)
    payload = {
        "purpose": PASSWORD_RESET_PURPOSE,
        "uid": str(user_id),
        "pwd": password_fingerprint(hashed_password),
        "iat": int(now.timestamp()),
        "exp": now + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, _password_reset_key(), algorithm=settings.ALGORITHM)


def read_password_reset_token(token: str) -> Optional[Tuple[int, str]]:
    """Return (user_id, password fingerprint), or None if the token is invalid or expired."""
    try:
        payload = jwt.decode(
            token,
            _password_reset_key(),
            algorithms=[settings.ALGORITHM],
            options={"require_exp": True},
        )
    except JWTError:
        return None
    if payload.get("purpose") != PASSWORD_RESET_PURPOSE:
        return None
    fingerprint = payload.get("pwd")
    try:
        user_id = int(payload.get("uid"))
    except (TypeError, ValueError):
        return None
    if not isinstance(fingerprint, str):
        return None
    return user_id, fingerprint


def decode_token(token: str) -> Dict[str, Any]:
    """Decode and strictly validate a JWT token payload."""
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_nbf": True,
                "require_sub": True,
                "require_exp": True,
                "require_iat": True,
            },
        )

        # Validate required claims
        sub = payload.get("sub")
        if not sub or not isinstance(sub, str):
            raise _get_credentials_exception()
        # Special-purpose tokens (password reset) never sign anyone in.
        if payload.get("purpose"):
            raise _get_credentials_exception()

        # Validate optional timing claims format if present
        for claim in ("iat", "nbf", "exp"):
            value = payload.get(claim)
            if value is not None and not isinstance(value, (int, float)):
                raise _get_credentials_exception()

        return payload

    except ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"field": "general", "message": "Token has expired. Please log in again."},
            headers={"WWW-Authenticate": "Bearer"},
        )

    except JWTError:
        raise _get_credentials_exception()


async def get_current_user(
    token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)
) -> "User":
    """Dependency to get the current authenticated user from a JWT."""
    from app.models.user import User  # Local import to avoid circular dependencies

    payload = decode_token(token)
    user_id_str: Optional[str] = payload.get("sub")

    if not user_id_str:
        raise _get_credentials_exception()

    # Defensively handle malformed or non-integer 'sub' claims
    try:
        user_id = int(user_id_str)
    except (ValueError, TypeError):
        raise _get_credentials_exception()

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        # Standardized to 401 generic failure instead of a distinct "User not found" 401
        # to prevent user enumeration attacks via valid-but-orphaned tokens.
        raise _get_credentials_exception()

    # Reject tokens with a stale token_version (e.g. after password change)
    token_version = payload.get("token_version", 0)
    if token_version < user.token_version:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"field": "general", "message": "Token has been invalidated. Please log in again."},
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Bind to the request context so every downstream log line (and the
    # access log emitted by RequestContextMiddleware) carries user_id.
    user_id_ctx.set(user.id)

    return user
