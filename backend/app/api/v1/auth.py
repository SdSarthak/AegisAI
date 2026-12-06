"""
Authentication API — JWT-based user registration, login, and token management.

This module populates two FastAPI routers:
  - ``router``       — mounted at /api/v1/auth  (register, login, me, change-password)
  - ``users_router`` — mounted at /api/v1/users (PATCH /me for profile updates)

Dependencies:
  - python-jose  : JWT creation and verification
  - bcrypt        : password hashing via passlib
  - SQLAlchemy    : ORM session for User persistence
  - pydantic      : request/response schema validation
"""

import hmac
import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, EmailStr, Field, field_validator

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import (
    verify_password,
    get_password_hash,
    create_access_token,
    create_password_reset_token,
    get_current_user,
    normalize_email,
    password_fingerprint,
    read_password_reset_token,
    validate_password_strength,
)
from app.core.config import settings
from app.core.rate_limit import DistributedRateLimiter
from app.models.user import User
from app.models.ai_system import AISystem, ComplianceStatus
from app.models.document import Document
from app.schemas.user import (
    UserCreate,
    UserResponse,
    UserUpdateSchema,
    Token,
    UserStatsResponse,
    ChangePasswordRequest,
    DashboardLayoutUpdate,
    DashboardLayoutResponse,
)

# Pre-computed bcrypt hash used when the looked-up user is None so that the
# login endpoint always performs a constant-time hash comparison, closing
# the timing side-channel that would otherwise let attackers enumerate valid
# email addresses by measuring response latency.
_DUMMY_HASH = get_password_hash("dummy-timing-safe-placeholder")

_AUTH_LOGIN_RATE_LIMIT_REQUESTS = 5
_AUTH_LOGIN_RATE_LIMIT_WINDOW_SECONDS = 60
_AUTH_REGISTER_RATE_LIMIT_REQUESTS = 3
_AUTH_REGISTER_RATE_LIMIT_WINDOW_SECONDS = 3600

auth_login_rate_limiter = DistributedRateLimiter(failure_threshold=5, recovery_timeout=30)
auth_register_rate_limiter = DistributedRateLimiter(failure_threshold=5, recovery_timeout=30)

router = APIRouter()
users_router = APIRouter()
logger = logging.getLogger(__name__)

DEFAULT_DASHBOARD_LAYOUT = {
    "layout": [
        {"i": "compliance_summary", "x": 0, "y": 0, "w": 2, "h": 2},
        {"i": "risk_distribution", "x": 2, "y": 0, "w": 1, "h": 2},
        {"i": "recent_systems", "x": 0, "y": 2, "w": 3, "h": 2},
        {"i": "deadlines", "x": 3, "y": 0, "w": 1, "h": 2},
    ],
    "hidden": [],
}


def _get_request_ip(request: Request) -> str:
    client = request.client
    return client.host if client and client.host else "unknown"


def clear_auth_rate_limits() -> None:
    """Reset auth rate limit state for tests."""
    auth_login_rate_limiter.clear_local_attempts()
    auth_register_rate_limiter.clear_local_attempts()


@router.post(
    "/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED
)
def register(
    user_data: UserCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    """Register a new user account."""
    client_ip = _get_request_ip(request)
    limited, retry_after = auth_register_rate_limiter.check(
        key=f"auth:register:{client_ip}",
        limit=_AUTH_REGISTER_RATE_LIMIT_REQUESTS,
        window_seconds=_AUTH_REGISTER_RATE_LIMIT_WINDOW_SECONDS,
        fail_closed=True,
    )
    if limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "field": "general",
                "message": "Too many registration attempts from this IP. Please try again later.",
            },
            headers={"Retry-After": str(retry_after)},
        )

    try:
        # user_data.email is already lowercase; lower() the column too so
        # accounts saved before emails were normalised still count.
        existing_user = (
            db.query(User).filter(func.lower(User.email) == user_data.email).first()
        )
        if existing_user:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "field": "general",
                    "message": "This email is already registered. Please use a different email or try logging in."
                }
            )

        user = User(
            email=user_data.email,
            hashed_password=get_password_hash(user_data.password),
            full_name=user_data.full_name,
            company_name=user_data.company_name,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user
    except HTTPException:
        # Record the failed registration attempt so repeated abuse is rate-limited
        auth_register_rate_limiter.record_attempt(
            key=f"auth:register:{client_ip}",
            limit=_AUTH_REGISTER_RATE_LIMIT_REQUESTS,
            window_seconds=_AUTH_REGISTER_RATE_LIMIT_WINDOW_SECONDS,
        )
        raise
    except Exception:
        db.rollback()
        # Record the failed registration attempt so repeated abuse is rate-limited
        auth_register_rate_limiter.record_attempt(
            key=f"auth:register:{client_ip}",
            limit=_AUTH_REGISTER_RATE_LIMIT_REQUESTS,
            window_seconds=_AUTH_REGISTER_RATE_LIMIT_WINDOW_SECONDS,
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "field": "general",
                "message": "An error occurred during registration. Please try again."
            }
        )


@router.post("/login", response_model=Token)
def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    """Authenticate a user and return an access token."""
    client_ip = _get_request_ip(request)
    email = normalize_email(form_data.username)
    login_key = f"auth:login:{email}:{client_ip}"
    limited, retry_after = auth_login_rate_limiter.check_and_consume(
        key=login_key,
        limit=_AUTH_LOGIN_RATE_LIMIT_REQUESTS,
        window_seconds=_AUTH_LOGIN_RATE_LIMIT_WINDOW_SECONDS,
        fail_closed=True,
    )
    if limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "field": "general",
                "message": "Too many login attempts. Please try again later.",
            },
            headers={"Retry-After": str(retry_after)},
        )

    user = db.query(User).filter(func.lower(User.email) == email).first()

    # Always run a constant-time bcrypt comparison regardless of whether the
    # user exists.  Without this, an attacker can distinguish "user not found"
    # (fast — no hash) from "wrong password" (slow — bcrypt verify) by
    # measuring response latency.
    hashed = user.hashed_password if user else _DUMMY_HASH
    password_ok = verify_password(form_data.password, hashed)

    if not user or not user.is_active or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "field": "general",
                "message": "Invalid email or password"
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    access_token = create_access_token(
        data={"sub": str(user.id)},
        expires_delta=timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        token_version=user.token_version,
    )

    return {"access_token": access_token, "token_type": "bearer"}


@router.get("/me", response_model=UserResponse)
def get_current_user_info(current_user: User = Depends(get_current_user)):
    """Return the authenticated user's profile."""
    return current_user


@router.get("/csrf-token", tags=["auth"])
def get_csrf_token():
    """
    Return a fresh CSRF token and set it as an HttpOnly cookie.

    The cookie value is HttpOnly (not readable by JavaScript) so this
    endpoint is safe to call from the browser.  Clients must echo the
    cookie value back in the X-CSRF-Token header on every state-changing
    request (POST / PUT / PATCH / DELETE).
    """
    from fastapi.responses import JSONResponse
    from app.middleware.csrf import make_csrf_response, _generate_token
    token = _generate_token()
    return make_csrf_response(token)


@router.post("/change-password", status_code=status.HTTP_200_OK)
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Change the authenticated user's password."""
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "field": "general",
                "message": "Current password is incorrect"
            },
        )

    current_user.hashed_password = get_password_hash(payload.new_password)
    current_user.token_version += 1
    current_user = db.merge(current_user)
    db.commit()
    # The new token_version signs out every session. The one that made the
    # change gets a new token, so it carries on without signing in again.
    access_token = create_access_token(
        data={"sub": str(current_user.id)},
        expires_delta=timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        token_version=current_user.token_version,
    )
    return {
        "message": "Password updated successfully",
        "access_token": access_token,
        "token_type": "bearer",
    }


# ── Password reset ───────────────────────────────────────────────────────────

FORGOT_PASSWORD_MESSAGE = (
    "If an account exists for that email, we've sent it a link to reset the password."
)
INVALID_RESET_LINK_MESSAGE = "This reset link is invalid or has expired. Ask for a new one."


class ForgotPasswordRequest(BaseModel):
    email: EmailStr

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email_address(cls, v):
        return normalize_email(v) if isinstance(v, str) else v


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=2048)
    new_password: str = Field(..., max_length=128)

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, v: str) -> str:
        return validate_password_strength(v)


def password_reset_email_enabled() -> bool:
    return bool(settings.RESEND_API_KEY and settings.EMAIL_FROM)


def _send_password_reset_email(email: str, token: str) -> None:
    """Email the reset link through Resend. Runs after the response is sent."""
    link = f"{settings.FRONTEND_URL.rstrip('/')}/reset-password?token={token}"
    if not password_reset_email_enabled():
        logger.warning(
            "Password reset requested, but email isn't configured "
            "(set RESEND_API_KEY and EMAIL_FROM)."
        )
        if settings.DEBUG:
            # Local development only, so the link can be opened from the log.
            logger.info("Password reset link: %s", link)
        return

    minutes = settings.PASSWORD_RESET_EXPIRE_MINUTES
    try:
        import httpx

        response = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}"},
            json={
                "from": settings.EMAIL_FROM,
                "to": [email],
                "subject": "Reset your AegisAI password",
                "text": (
                    "Someone asked to reset the password for your AegisAI account.\n\n"
                    f"Open this link within {minutes} minutes to choose a new one:\n"
                    f"{link}\n\n"
                    "If it wasn't you, ignore this email. Your password stays the same."
                ),
            },
            timeout=10.0,
        )
        response.raise_for_status()
    except Exception as exc:
        # Never log the link: anyone reading the logs could use it.
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        logger.error(
            "Couldn't send the password reset email (%s, status %s).",
            type(exc).__name__,
            status_code,
        )


@router.get("/password-reset/available")
def password_reset_available():
    """Whether this server can email password reset links."""
    return {"email_enabled": password_reset_email_enabled()}


@router.post("/forgot-password", status_code=status.HTTP_202_ACCEPTED)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Email a password reset link if the account exists.

    The answer is the same either way, so it can't be used to find out
    which emails have accounts.
    """
    client_ip = _get_request_ip(request)
    limited, retry_after = auth_login_rate_limiter.check_and_consume(
        key=f"auth:forgot-password:{payload.email}:{client_ip}",
        limit=_AUTH_LOGIN_RATE_LIMIT_REQUESTS,
        window_seconds=_AUTH_LOGIN_RATE_LIMIT_WINDOW_SECONDS,
        fail_closed=True,
    )
    if limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "field": "general",
                "message": "Too many reset requests. Please try again later.",
            },
            headers={"Retry-After": str(retry_after)},
        )

    user = db.query(User).filter(func.lower(User.email) == payload.email).first()
    if user is not None and user.is_active:
        token = create_password_reset_token(user.id, user.hashed_password)
        background_tasks.add_task(_send_password_reset_email, user.email, token)
    return {"message": FORGOT_PASSWORD_MESSAGE}


@router.post("/reset-password", status_code=status.HTTP_200_OK)
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    """Set a new password from a reset link and sign out every session."""
    claims = read_password_reset_token(payload.token)
    user = db.query(User).filter(User.id == claims[0]).first() if claims else None
    # The token carries a fingerprint of the password it was issued for, so
    # it stops working once the password has changed.
    if (
        claims is None
        or user is None
        or not user.is_active
        or not hmac.compare_digest(claims[1], password_fingerprint(user.hashed_password))
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"field": "general", "message": INVALID_RESET_LINK_MESSAGE},
        )

    user.hashed_password = get_password_hash(payload.new_password)
    user.token_version = (user.token_version or 0) + 1
    db.commit()
    return {"message": "Your password has been reset. Sign in with the new one."}


@users_router.patch("/me", response_model=UserResponse)
def update_current_user_info(
    user_data: UserUpdateSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update the authenticated user's profile details."""
    if user_data.full_name is not None:
        current_user.full_name = user_data.full_name

    if user_data.company_name is not None:
        current_user.company_name = user_data.company_name

    if user_data.onboarding_completed is not None:
        current_user.onboarding_completed = user_data.onboarding_completed

    current_user = db.merge(current_user)
    db.commit()
    db.refresh(current_user)
    return current_user


@users_router.get("/me/stats", response_model=UserStatsResponse)
def get_current_user_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return summary statistics for the authenticated user."""
    systems = db.query(AISystem).filter(AISystem.owner_id == current_user.id).all()

    risk_breakdown: dict = {}
    compliant_systems = 0
    for system in systems:
        if system.risk_level:
            key = system.risk_level.value
            risk_breakdown[key] = risk_breakdown.get(key, 0) + 1
        if system.compliance_status == ComplianceStatus.COMPLIANT:
            compliant_systems += 1

    total_documents = db.query(Document).filter(Document.owner_id == current_user.id).count()

    return UserStatsResponse(
        total_systems=len(systems),
        total_documents=total_documents,
        risk_breakdown=risk_breakdown,
        compliant_systems=compliant_systems,
    )

@users_router.get(
    "/me/dashboard-layout",
    response_model=DashboardLayoutResponse,
)
def get_dashboard_layout(
    current_user: User = Depends(get_current_user),
):
    return current_user.dashboard_layout or DEFAULT_DASHBOARD_LAYOUT


@users_router.put(
    "/me/dashboard-layout",
    response_model=DashboardLayoutResponse,
)
def update_dashboard_layout(
    payload: DashboardLayoutUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user.dashboard_layout = {
        "layout": payload.layout,
        "hidden": payload.hidden,
    }

    current_user = db.merge(current_user)
    db.commit()
    db.refresh(current_user)

    return current_user.dashboard_layout
# ── OAuth 2.0 (Google + GitHub) ──────────────────────────────────────────────

from authlib.integrations.starlette_client import OAuth
from starlette.config import Config as StarletteConfig
from fastapi.responses import RedirectResponse

starlette_config = StarletteConfig(environ={
    "GOOGLE_CLIENT_ID": settings.GOOGLE_CLIENT_ID,
    "GOOGLE_CLIENT_SECRET": settings.GOOGLE_CLIENT_SECRET,
    "GITHUB_CLIENT_ID": settings.GITHUB_CLIENT_ID,
    "GITHUB_CLIENT_SECRET": settings.GITHUB_CLIENT_SECRET,
})

oauth = OAuth(starlette_config)

oauth.register(
    name="google",
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={"scope": "openid email profile"},
)

oauth.register(
    name="github",
    access_token_url="https://github.com/login/oauth/access_token",
    authorize_url="https://github.com/login/oauth/authorize",
    api_base_url="https://api.github.com/",
    client_kwargs={"scope": "user:email"},
)


def _oauth_configured(provider: str) -> bool:
    if provider == "google":
        return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)
    if provider == "github":
        return bool(settings.GITHUB_CLIENT_ID and settings.GITHUB_CLIENT_SECRET)
    return False


def _oauth_redirect_uri(provider: str) -> str:
    # Built from settings, not the request: behind the frontend's proxy the
    # request host is the API server, whose cookies the browser never sees.
    base = (settings.OAUTH_REDIRECT_BASE_URL or settings.FRONTEND_URL).rstrip("/")
    return f"{base}{settings.API_V1_PREFIX}/auth/{provider}/callback"


def _oauth_failed() -> RedirectResponse:
    return RedirectResponse(url=f"{settings.FRONTEND_URL.rstrip('/')}/login?oauth_error=1")


def _oauth_signed_in(user: User) -> RedirectResponse:
    access_token = create_access_token(
        data={"sub": str(user.id)},
        expires_delta=timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        token_version=user.token_version,
    )
    return RedirectResponse(
        url=f"{settings.FRONTEND_URL.rstrip('/')}/oauth/callback#token={access_token}"
    )


@router.get("/oauth/providers")
def oauth_providers():
    """Sign-in providers with keys on this server. The sign-in page shows only these."""
    return {"google": _oauth_configured("google"), "github": _oauth_configured("github")}


def _get_or_create_oauth_user(db: Session, email: str, full_name: str, provider: str, oauth_id: str, avatar_url: str) -> User:
    """Find existing user by email or create a new OAuth user."""
    email = normalize_email(email)
    user = db.query(User).filter(func.lower(User.email) == email).first()
    if user:
        user.oauth_provider = provider
        user.oauth_id = oauth_id
        user.avatar_url = avatar_url
        db.commit()
        db.refresh(user)
        return user

    user = User(
        email=email,
        full_name=full_name,
        hashed_password=None,
        oauth_provider=provider,
        oauth_id=oauth_id,
        avatar_url=avatar_url,
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


# ── Google ────────────────────────────────────────────────────────────────────

@router.get("/google")
async def google_login(request: Request):
    """Redirect user to Google OAuth consent screen."""
    if not _oauth_configured("google"):
        raise HTTPException(status_code=404, detail="Google sign-in isn't set up on this server.")
    return await oauth.google.authorize_redirect(request, _oauth_redirect_uri("google"))


@router.get("/google/callback", name="google_callback")
async def google_callback(request: Request, db: Session = Depends(get_db)):
    """Handle Google OAuth callback and return JWT."""
    try:
        token = await oauth.google.authorize_access_token(request)
    except Exception:
        logger.warning("Google sign-in failed at the callback.", exc_info=True)
        return _oauth_failed()

    user_info = token.get("userinfo")
    if not user_info:
        return _oauth_failed()

    user = _get_or_create_oauth_user(
        db=db,
        email=user_info["email"],
        full_name=user_info.get("name", ""),
        provider="google",
        oauth_id=user_info["sub"],
        avatar_url=user_info.get("picture", ""),
    )
    return _oauth_signed_in(user)


# ── GitHub ────────────────────────────────────────────────────────────────────

@router.get("/github")
async def github_login(request: Request):
    """Redirect user to GitHub OAuth consent screen."""
    if not _oauth_configured("github"):
        raise HTTPException(status_code=404, detail="GitHub sign-in isn't set up on this server.")
    return await oauth.github.authorize_redirect(request, _oauth_redirect_uri("github"))


@router.get("/github/callback", name="github_callback")
async def github_callback(request: Request, db: Session = Depends(get_db)):
    """Handle GitHub OAuth callback and return JWT."""
    try:
        token = await oauth.github.authorize_access_token(request)
    except Exception:
        logger.warning("GitHub sign-in failed at the callback.", exc_info=True)
        return _oauth_failed()

    resp = await oauth.github.get("user", token=token)
    profile = resp.json()

    email = profile.get("email")
    if not email:
        emails_resp = await oauth.github.get("user/emails", token=token)
        emails = emails_resp.json()
        primary = next((e["email"] for e in emails if e.get("primary") and e.get("verified")), None)
        if not primary:
            return _oauth_failed()
        email = primary

    user = _get_or_create_oauth_user(
        db=db,
        email=email,
        full_name=profile.get("name") or profile.get("login", ""),
        provider="github",
        oauth_id=str(profile["id"]),
        avatar_url=profile.get("avatar_url", ""),
    )
    return _oauth_signed_in(user)