"""
Webhooks API - configure outbound event delivery URLs.

Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""

import hashlib
import hmac
import ipaddress
import json
import logging
import socket
import time
from typing import Any, List
from urllib.parse import urlparse, urlunparse

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.user import User
from app.models.webhook import WebhookConfig
from app.schemas.webhook import WebhookCreate, WebhookResponse

router = APIRouter()
logger = logging.getLogger(__name__)


class WebhookDeliveryError(Exception):
    """Raised when a webhook payload fails to reach its configured endpoint."""

    def __init__(
        self,
        url: str,
        event: str,
        reason: str,
    ) -> None:
        super().__init__(f"Webhook delivery failed for event={event} url={url}: {reason}")
        self.url = url
        self.event = event
        self.reason = reason


def _validate_webhook_url(url: str) -> None:
    """Validate webhook URL to prevent SSRF attacks at delivery time."""
    parsed = urlparse(url)

    # Only allow http/https schemes
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http and https URLs are allowed")

    hostname = parsed.hostname
    if not hostname:
        raise ValueError("Invalid URL hostname")

    # Check if hostname is an IP address
    try:
        ip = ipaddress.ip_address(hostname)
        # Block private, link-local, loopback, and other special-use IPs
        if ip.is_private:
            raise ValueError("Private IP addresses are not allowed")
        if ip.is_link_local:
            raise ValueError("Link-local IP addresses are not allowed")
        if ip.is_loopback:
            raise ValueError("Loopback IP addresses are not allowed")
        if ip.is_reserved:
            raise ValueError("Reserved IP addresses are not allowed")
        if ip.is_multicast:
            raise ValueError("Multicast IP addresses are not allowed")
        # Block cloud metadata endpoints (169.254.169.254)
        if str(ip) == "169.254.169.254":
            raise ValueError("Cloud metadata endpoints are not allowed")
    except ValueError as e:
        # Re-raise our own validation errors
        if "not allowed" in str(e):
            raise
        # If it's not an IP address, it's a hostname - continue validation

    # Block common internal hostnames
    internal_hostnames = [
        "localhost",
        "metadata.google.internal",
        "169.254.169.254",
    ]
    if hostname.lower() in internal_hostnames:
        raise ValueError(f"Hostname '{hostname}' is not allowed")

    # Block any hostname that resolves to internal networks
    if hostname.endswith(".internal") or hostname.endswith(".local"):
        raise ValueError("Internal domain names are not allowed")


def _resolve_public_address(hostname: str, port: int) -> str:
    """Resolve ``hostname`` and return an address to connect to.

    Every address the name resolves to must be public; one private, loopback,
    link-local or otherwise non-global answer rejects the host. Checking the
    hostname string alone is not enough, because any domain can point at an
    internal address (or be re-pointed after validation: DNS rebinding).
    """
    try:
        infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve webhook host {hostname!r}") from exc

    addresses: list[str] = []
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%", 1)[0])
        if ip.version == 6 and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            raise ValueError(
                f"Webhook host {hostname!r} resolves to a non-public address"
            )
        addresses.append(str(ip))

    if not addresses:
        raise ValueError(f"Could not resolve webhook host {hostname!r}")
    return addresses[0]


def _pin_url_to_address(url: str, address: str) -> tuple[str, dict[str, str], dict[str, Any]]:
    """Rewrite ``url`` to connect to ``address`` while still talking to the original host.

    Returns the pinned URL, the ``Host`` header, and request extensions that keep
    TLS SNI and certificate verification bound to the original hostname.
    """
    parsed = urlparse(url)
    hostname = parsed.hostname or ""
    host = f"[{address}]" if ":" in address else address
    netloc = host if parsed.port is None else f"{host}:{parsed.port}"
    pinned_url = urlunparse(parsed._replace(netloc=netloc))
    host_header = hostname if parsed.port is None else f"{hostname}:{parsed.port}"
    extensions: dict[str, Any] = {}
    if parsed.scheme == "https":
        extensions["sni_hostname"] = hostname
    return pinned_url, {"Host": host_header}, extensions


def _build_signature(secret: str, payload_body: bytes) -> str:
    """Generate an HMAC-SHA256 signature for a webhook payload."""
    return hmac.new(
        secret.encode("utf-8"),
        payload_body,
        hashlib.sha256,
    ).hexdigest()


def _post_webhook(
    url: str,
    event: str,
    payload: dict[str, Any],
    secret: str | None,
) -> None:
    """Post a webhook payload to a configured endpoint with retry logic."""
    max_retries = 3
    payload_body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    headers = {"X-AegisAI-Event": event}

    if secret:
        headers["X-AegisAI-Signature"] = _build_signature(secret, payload_body)

    # Validate at delivery time and connect only to the address that was
    # checked, so the target cannot be swapped for an internal one between
    # the check and the request. Delivery is best effort: a rejected target
    # is logged and skipped rather than failing the caller's request.
    try:
        _validate_webhook_url(url)
        parsed = urlparse(url)
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        address = _resolve_public_address(parsed.hostname or "", port)
    except ValueError as exc:
        logger.warning("Webhook for event=%s not delivered to %s: %s", event, url, exc)
        return

    pinned_url, host_header, extensions = _pin_url_to_address(url, address)
    request_headers = {**headers, **host_header}
    auth = (parsed.username, parsed.password or "") if parsed.username else None

    for attempt in range(max_retries):
        try:
            with httpx.Client(timeout=5.0, follow_redirects=False) as client:
                response = client.post(
                    pinned_url,
                    content=payload_body,
                    headers=request_headers,
                    extensions=extensions,
                    auth=auth,
                )
                response.raise_for_status()
            return
        except Exception as exc:
            if attempt < max_retries - 1:
                wait = 2 ** attempt
                logger.warning(
                    "Webhook attempt %d/%d failed for %s, retrying in %ds: %s",
                    attempt + 1, max_retries, url, wait, exc,
                )
                time.sleep(wait)
            else:
                logger.exception(
                    "Webhook delivery failed after %d attempts for event=%s url=%s",
                    max_retries, event, url,
                )


def deliver_webhook(
    db: Session,
    user_id: int,
    event: str,
    payload: dict[str, Any],
) -> None:
    """Deliver event to active user webhooks subscribed to the event."""
    webhooks = (
        db.query(WebhookConfig)
        .filter(
            WebhookConfig.user_id == user_id,
            WebhookConfig.is_active.is_(True),
        )
        .all()
    )

    for webhook in webhooks:
        if event not in (webhook.events or []):
            continue

        _post_webhook(
            url=webhook.url,
            event=event,
            payload=payload,
            secret=webhook.secret,
        )


@router.post("", response_model=WebhookResponse, status_code=status.HTTP_201_CREATED)
def create_webhook(
    body: WebhookCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WebhookConfig:
    """Register a new webhook endpoint for the current user."""
    # JSON mode turns the validated HttpUrl into the plain string the column stores
    webhook_data = body.model_dump(mode="json")
    db_webhook = WebhookConfig(**webhook_data, user_id=current_user.id)

    db.add(db_webhook)
    db.commit()
    db.refresh(db_webhook)

    return db_webhook


@router.get("", response_model=List[WebhookResponse])
def list_webhooks(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[WebhookConfig]:
    """List all webhook configurations for the current user."""
    # Fetch webhooks strictly scoped to the authenticated user
    webhooks = (
        db.query(WebhookConfig).filter(WebhookConfig.user_id == current_user.id).all()
    )

    return webhooks


@router.delete("/{webhook_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_webhook(
    webhook_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a webhook configuration owned by the current user."""
    # Query checking BOTH the webhook ID and the user ID
    db_webhook = (
        db.query(WebhookConfig)
        .filter(
            WebhookConfig.id == webhook_id, WebhookConfig.user_id == current_user.id
        )
        .first()
    )

    if not db_webhook:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Webhook not found"
        )

    db.delete(db_webhook)
    db.commit()

    return None
