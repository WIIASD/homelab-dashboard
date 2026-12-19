import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.config import Settings
from app.models import ProxyHostWriteRequest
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


async def test_npm_client_write_actions_and_schema_preservation() -> None:
    expected_keys = {
        "domain_names",
        "forward_scheme",
        "forward_host",
        "forward_port",
        "access_list_id",
        "certificate_id",
        "ssl_forced",
        "caching_enabled",
        "block_exploits",
        "allow_websocket_upgrade",
        "http2_support",
        "hsts_enabled",
        "hsts_subdomains",
        "advanced_config",
        "locations",
        "meta",
    }
    captured: dict[str, dict] = {}
    calls: list[tuple[str, str]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.url.path == "/api/tokens":
            return httpx.Response(200, json={"token": "jwt-write"})
        if request.method == "GET" and request.url.path == "/api/nginx/certificates":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 7,
                        "nice_name": "local.example.com, *.local.example.com",
                        "domain_names": ["local.example.com", "*.local.example.com"],
                        "expires_on": _future_iso(60),
                        "provider": "letsencrypt",
                    }
                ],
            )
        if request.method == "GET" and request.url.path == "/api/nginx/access-lists":
            return httpx.Response(200, json=[{"id": 3, "name": "local"}])
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts":
            body = json.loads(request.content.decode())
            assert set(body.keys()) == expected_keys
            assert isinstance(body["ssl_forced"], bool)
            captured["post"] = body
            return httpx.Response(201, json={"id": 42, **body, "enabled": 1})
        if request.method == "GET" and request.url.path == "/api/nginx/proxy-hosts/42":
            return httpx.Response(
                200,
                json={
                    "id": 42,
                    "domain_names": ["dash.local.example.com"],
                    "forward_scheme": "http",
                    "forward_host": "10.0.0.5",
                    "forward_port": 7576,
                    "access_list_id": 3,
                    "certificate_id": 7,
                    "ssl_forced": 1,
                    "http2_support": 1,
                    "block_exploits": 1,
                    "allow_websocket_upgrade": 1,
                    "enabled": 1,
                    "advanced_config": "proxy_read_timeout 300;",
                    "locations": [{"path": "/ws", "forward_host": "10.0.0.5"}],
                    "meta": {
                        "letsencrypt_agree": True,
                        "dns_challenge": True,
                        "nginx_online": True,
                    },
                },
            )
        if request.method == "PUT" and request.url.path == "/api/nginx/proxy-hosts/42":
            body = json.loads(request.content.decode())
            assert set(body.keys()) == expected_keys
            assert body["advanced_config"] == "proxy_read_timeout 300;"
            assert body["locations"] == [{"path": "/ws", "forward_host": "10.0.0.5"}]
            assert body["meta"] == {"letsencrypt_agree": True, "dns_challenge": True}
            captured["put"] = body
            return httpx.Response(200, json={"id": 42, **body, "enabled": 1})
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts/42/disable":
            return httpx.Response(200, json=True)
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts/42/enable":
            return httpx.Response(200, json=True)
        if request.method == "DELETE" and request.url.path == "/api/nginx/proxy-hosts/42":
            return httpx.Response(200, json=True)
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts/bad":
            return httpx.Response(400, json={"error": {"message": "Duplicate domain"}})
        return httpx.Response(404)

    settings = Settings(
        npm_base_url="https://npm.example.local",
        npm_identity="admin@example.local",
        npm_secret="secret",
    )
    client = NpmClient(settings, transport=httpx.MockTransport(handler))

    certs, acls = await client.get_options()
    assert certs[0].id == 7
    assert acls[0].name == "local"

    created = await client.create_proxy_host(
        ProxyHostWriteRequest(
            domain_names=["Dash.local.example.com"],
            forward_scheme="http",
            forward_host="10.0.0.5",
            forward_port=7576,
            certificate_id=7,
            access_list_id=3,
            ssl_forced=True,
            http2_support=True,
        )
    )
    assert created.id == 42
    assert captured["post"]["domain_names"] == ["dash.local.example.com"]

    updated = await client.update_proxy_host(
        42,
        ProxyHostWriteRequest(
            domain_names=["dash.local.example.com"],
            forward_scheme="http",
            forward_host="10.0.0.6",
            forward_port=8080,
            certificate_id=7,
            access_list_id=3,
            ssl_forced=True,
            http2_support=True,
            advanced_config=None,
        ),
    )
    assert updated.id == 42
    assert captured["put"]["forward_host"] == "10.0.0.6"

    assert await client.set_proxy_host_enabled(42, False) is False
    assert await client.set_proxy_host_enabled(42, True) is True
    await client.delete_proxy_host(42)
    assert ("DELETE", "/api/nginx/proxy-hosts/42") in calls


async def test_npm_client_surfaces_400_validation_error() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tokens":
            return httpx.Response(200, json={"token": "jwt"})
        return httpx.Response(
            400, json={"error": {"message": "Domain dash.local is already in use"}}
        )

    settings = Settings(
        npm_base_url="https://npm.example.local",
        npm_identity="admin@example.local",
        npm_secret="hidden-pw",
    )
    client = NpmClient(settings, transport=httpx.MockTransport(handler))
    with pytest.raises(NpmClientError) as exc_info:
        await client.create_proxy_host(
            ProxyHostWriteRequest(
                domain_names=["dash.local"],
                forward_host="10.0.0.5",
                forward_port=7576,
            )
        )
    assert exc_info.value.status_code == 400
    assert "already in use" in str(exc_info.value)
    assert "hidden-pw" not in str(exc_info.value)
