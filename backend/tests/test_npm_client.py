from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.config import Settings
from app.services.npm_client import NpmClient, NpmClientError, normalize_proxy_host


def _future_iso(days: int = 30) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat().replace("+00:00", "Z")


def test_normalize_proxy_host_https_and_http() -> None:
    https_host = normalize_proxy_host(
        {
            "id": 1,
            "domain_names": ["media.example.local", "watch.example.local"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.10",
            "forward_port": 8096,
            "enabled": 1,
            "certificate_id": 5,
            "ssl_forced": 1,
            "allow_websocket_upgrade": 1,
            "certificate": {"nice_name": "Wildcard", "expires_on": _future_iso(20)},
            "access_list": {"name": "LAN Only"},
            "meta": {"nginx_online": True, "nginx_err": None},
        }
    )
    assert https_host.primary_url == "https://media.example.local"
    assert https_host.ssl_enabled is True
    assert https_host.ssl_forced is True
    assert https_host.enabled is True
    assert https_host.websocket_support is True
    assert https_host.cert_name == "Wildcard"
    assert https_host.cert_days_remaining is not None and https_host.cert_days_remaining >= 19
    assert https_host.access_list_name == "LAN Only"
    assert https_host.online is True

    http_host = normalize_proxy_host(
        {
            "id": 2,
            "domain_names": ["notes.example.local"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.11",
            "forward_port": 8099,
            "enabled": 0,
            "certificate_id": 0,
            "ssl_forced": 0,
            "meta": {"nginx_online": False, "nginx_err": "syntax error"},
        }
    )
    assert http_host.primary_url == "http://notes.example.local"
    assert http_host.ssl_enabled is False
    assert http_host.enabled is False
    assert http_host.online is False
    assert http_host.nginx_error == "syntax error"


async def test_npm_client_caches_hosts_and_refreshes_on_401() -> None:
    token_calls = 0
    host_calls = 0
    fail_first_host_with_401 = False

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal token_calls, host_calls, fail_first_host_with_401
        if request.url.path == "/api/tokens":
            token_calls += 1
            return httpx.Response(
                200,
                json={"token": f"jwt-{token_calls}", "expires": _future_iso(1)},
            )
        if request.url.path == "/api/nginx/proxy-hosts":
            host_calls += 1
            if fail_first_host_with_401:
                fail_first_host_with_401 = False
                return httpx.Response(401, json={"error": "expired"})
            assert request.headers["Authorization"].startswith("Bearer jwt-")
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 10,
                        "domain_names": ["git.example.local"],
                        "forward_scheme": "http",
                        "forward_host": "10.0.0.20",
                        "forward_port": 3000,
                        "enabled": 1,
                        "certificate_id": 2,
                        "ssl_forced": 1,
                    }
                ],
            )
        return httpx.Response(404)

    settings = Settings(
        npm_base_url="https://npm.example.local",
        npm_identity="admin@example.local",
        npm_secret="secret-value",
        npm_cache_ttl_seconds=60,
    )
    client = NpmClient(settings, transport=httpx.MockTransport(handler))

    hosts1, cached1, _ = await client.list_proxy_hosts()
    assert len(hosts1) == 1
    assert cached1 is False
    assert token_calls == 1
    assert host_calls == 1

    # Second call uses cache
    hosts2, cached2, _ = await client.list_proxy_hosts()
    assert len(hosts2) == 1
    assert cached2 is True
    assert token_calls == 1
    assert host_calls == 1

    # Refresh bypasses cache; simulated 401 forces token re-login and retry
    fail_first_host_with_401 = True
    hosts3, cached3, _ = await client.list_proxy_hosts(refresh=True)
    assert len(hosts3) == 1
    assert cached3 is False
    assert token_calls == 2
    assert host_calls == 3


async def test_npm_client_sanitizes_auth_errors() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": "bad password super-secret"})

    settings = Settings(
        npm_base_url="https://npm.example.local",
        npm_identity="admin@example.local",
        npm_secret="super-secret",
    )
    client = NpmClient(settings, transport=httpx.MockTransport(handler))

    with pytest.raises(NpmClientError) as exc_info:
        await client.list_proxy_hosts()
    assert "super-secret" not in str(exc_info.value)
    assert "authentication failed" in str(exc_info.value).lower()
