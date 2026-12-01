import pytest
from unittest.mock import patch

from app.api.v1.webhooks import _build_signature, _validate_webhook_url, deliver_webhook
from app.models.webhook import WebhookConfig


class DummyQuery:
    def __init__(self, webhooks):
        self.webhooks = webhooks

    def filter(self, *args):
        return self

    def all(self):
        return self.webhooks


class DummyDB:
    def __init__(self, webhooks):
        self.webhooks = webhooks

    def query(self, model):
        return DummyQuery(self.webhooks)


def test_build_signature_generates_hmac_sha256():
    signature = _build_signature("secret", b'{"decision":"block"}')

    assert isinstance(signature, str)
    assert len(signature) == 64


@patch("app.api.v1.webhooks._post_webhook")
def test_deliver_webhook_calls_matching_active_webhook(mock_post):
    webhook = WebhookConfig(
        user_id=1,
        url="https://example.com/webhook",
        secret="secret",
        is_active=True,
        events=["guard_block"],
    )

    deliver_webhook(
        db=DummyDB([webhook]),
        user_id=1,
        event="guard_block",
        payload={"decision": "block"},
    )

    mock_post.assert_called_once_with(
        url="https://example.com/webhook",
        event="guard_block",
        payload={"decision": "block"},
        secret="secret",
    )


@patch("app.api.v1.webhooks._post_webhook")
def test_deliver_webhook_ignores_unsubscribed_event(mock_post):
    webhook = WebhookConfig(
        user_id=1,
        url="https://example.com/webhook",
        secret="secret",
        is_active=True,
        events=["compliance_drift"],
    )

    deliver_webhook(
        db=DummyDB([webhook]),
        user_id=1,
        event="guard_block",
        payload={"decision": "block"},
    )

    mock_post.assert_not_called()


def test_validate_webhook_url_allows_valid_https():
    _validate_webhook_url("https://example.com/webhook")


def test_validate_webhook_url_allows_valid_http():
    _validate_webhook_url("http://example.com/webhook")


def test_validate_webhook_url_rejects_private_ip():
    with pytest.raises(ValueError, match="Private IP addresses are not allowed"):
        _validate_webhook_url("http://192.168.1.1/webhook")


def test_validate_webhook_url_rejects_loopback():
    with pytest.raises(ValueError, match="Private IP addresses are not allowed"):
        _validate_webhook_url("http://127.0.0.1/webhook")


def test_validate_webhook_url_rejects_link_local():
    with pytest.raises(ValueError, match="Private IP addresses are not allowed"):
        _validate_webhook_url("http://169.254.169.254/latest/meta-data/")


def test_validate_webhook_url_rejects_localhost():
    with pytest.raises(ValueError, match="not allowed"):
        _validate_webhook_url("http://localhost:8080/webhook")


def test_validate_webhook_url_rejects_internal_domain():
    with pytest.raises(ValueError, match="Internal domain names are not allowed"):
        _validate_webhook_url("http://service.internal/webhook")


def test_validate_webhook_url_rejects_local_domain():
    with pytest.raises(ValueError, match="Internal domain names are not allowed"):
        _validate_webhook_url("http://myserver.local/webhook")


def test_validate_webhook_url_rejects_ftp_scheme():
    with pytest.raises(ValueError, match="Only http and https URLs are allowed"):
        _validate_webhook_url("ftp://example.com/webhook")


def test_validate_webhook_url_rejects_file_scheme():
    with pytest.raises(ValueError, match="Only http and https URLs are allowed"):
        _validate_webhook_url("file:///etc/passwd")


# ---------------------------------------------------------------------------
# Delivery-time DNS checks and connection pinning (DNS rebinding / #1530)
# ---------------------------------------------------------------------------

import socket
from unittest.mock import MagicMock

from app.api.v1.webhooks import _post_webhook


def _addrinfo(*addresses):
    infos = []
    for address in addresses:
        if ":" in address:
            infos.append((socket.AF_INET6, socket.SOCK_STREAM, 6, "", (address, 443, 0, 0)))
        else:
            infos.append((socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443)))
    return infos


def _mock_client(mock_client_cls):
    client = mock_client_cls.return_value.__enter__.return_value
    client.post.return_value = MagicMock(raise_for_status=lambda: None)
    return client


@pytest.mark.parametrize(
    "resolved",
    [
        ["10.0.0.5"],
        ["127.0.0.1"],
        ["169.254.169.254"],
        ["100.64.0.1"],
        ["93.184.215.14", "192.168.1.10"],
        ["::ffff:127.0.0.1"],
        ["fd00::1"],
    ],
)
@patch("app.api.v1.webhooks.httpx.Client")
@patch("app.api.v1.webhooks.socket.getaddrinfo")
def test_post_webhook_skips_hosts_resolving_to_non_public_addresses(
    mock_getaddrinfo, mock_client_cls, resolved
):
    mock_getaddrinfo.return_value = _addrinfo(*resolved)

    _post_webhook("https://rebind.example.com/hook", "guard_block", {"a": 1}, None)

    mock_client_cls.assert_not_called()


@patch("app.api.v1.webhooks.httpx.Client")
@patch("app.api.v1.webhooks.socket.getaddrinfo", side_effect=socket.gaierror("nxdomain"))
def test_post_webhook_skips_unresolvable_host(mock_getaddrinfo, mock_client_cls):
    _post_webhook("https://missing.example.com/hook", "guard_block", {}, None)

    mock_client_cls.assert_not_called()


@patch("app.api.v1.webhooks.httpx.Client")
@patch("app.api.v1.webhooks.socket.getaddrinfo")
def test_post_webhook_connects_to_the_checked_address(mock_getaddrinfo, mock_client_cls):
    mock_getaddrinfo.return_value = _addrinfo("93.184.215.14")
    client = _mock_client(mock_client_cls)

    _post_webhook("https://hooks.example.com/aegis?x=1", "guard_block", {"a": 1}, "s3cret")

    client.post.assert_called_once()
    args, kwargs = client.post.call_args
    assert args[0] == "https://93.184.215.14/aegis?x=1"
    assert kwargs["headers"]["Host"] == "hooks.example.com"
    assert kwargs["headers"]["X-AegisAI-Event"] == "guard_block"
    assert "X-AegisAI-Signature" in kwargs["headers"]
    # TLS still verifies the certificate for the original hostname.
    assert kwargs["extensions"] == {"sni_hostname": "hooks.example.com"}
    assert mock_client_cls.call_args.kwargs["follow_redirects"] is False


@patch("app.api.v1.webhooks.httpx.Client")
@patch("app.api.v1.webhooks.socket.getaddrinfo")
def test_post_webhook_pins_ipv6_and_keeps_port(mock_getaddrinfo, mock_client_cls):
    mock_getaddrinfo.return_value = _addrinfo("2606:4700::1111")
    client = _mock_client(mock_client_cls)

    _post_webhook("http://hooks.example.com:8443/in", "guard_block", {}, None)

    args, kwargs = client.post.call_args
    assert args[0] == "http://[2606:4700::1111]:8443/in"
    assert kwargs["headers"]["Host"] == "hooks.example.com:8443"
    assert kwargs["extensions"] == {}
