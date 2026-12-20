from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.auth import CSRF_COOKIE_NAME, CSRF_HEADER_NAME, SESSION_COOKIE_NAME, hash_password
from app.config import Settings, load_settings
from app.main import create_app
from app.services.github_client import GitHubIssuesClient
from app.services.npm_client import NpmClient
from app.services.portainer_client import PortainerClient
from app.services.proxmox_client import ProxmoxClient
from app.services.truenas_client import TrueNasClient


def _build_app_client(tmp_path: Path, **setting_overrides) -> TestClient:
    defaults = dict(
        npm_base_url="https://npm.example.local",
        npm_identity="admin@example.local",
        npm_secret="secret",
        github_token="gh-token",
        github_issues_repo="owner/ops",
        proxmox_url="https://pve.example.local:8006",
        proxmox_token_id="dash@pam!ro",
        proxmox_token_secret="pve-secret",
        portainer_url="https://port.example.local",
        portainer_api_key="ptr-key",
        portainer_endpoint_id=2,
        truenas_url="https://nas.example.local",
        truenas_api_key="tn-key",
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing-static",
    )
    defaults.update(setting_overrides)
    settings = Settings(**defaults)

    async def npm_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tokens":
            return httpx.Response(200, json={"token": "tok"})
        if request.method == "GET" and request.url.path == "/api/nginx/proxy-hosts":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 1,
                        "domain_names": ["app.example.local"],
                        "forward_scheme": "http",
                        "forward_host": "10.0.0.2",
                        "forward_port": 8080,
                        "enabled": 1,
                    }
                ],
            )
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts":
            return httpx.Response(
                201,
                json={
                    "id": 2,
                    "domain_names": ["new.example.local"],
                    "forward_scheme": "http",
                    "forward_host": "10.0.0.3",
                    "forward_port": 9000,
                    "enabled": 1,
                },
            )
        return httpx.Response(404, json={"error": "not found"})

    async def empty_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": []})

    app = create_app(
        settings=settings,
        npm_client=NpmClient(settings, transport=httpx.MockTransport(npm_handler)),
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(empty_handler)),
        proxmox_client=ProxmoxClient(settings, transport=httpx.MockTransport(empty_handler)),
        portainer_client=PortainerClient(settings, transport=httpx.MockTransport(empty_handler)),
        truenas_client=TrueNasClient(settings, transport=httpx.MockTransport(empty_handler)),
    )
    return TestClient(app)


def _proxy_payload() -> dict:
    return {
        "domain_names": ["new.example.local"],
        "forward_scheme": "http",
        "forward_host": "10.0.0.3",
        "forward_port": 9000,
    }


def test_default_auth_disabled_and_csrf_origin_enforced(tmp_path: Path) -> None:
    client = _build_app_client(tmp_path)

    status = client.get("/api/auth/status")
    assert status.status_code == 200
    assert status.json()["auth_enabled"] is False
    assert status.json()["authenticated"] is True

    assert client.get("/api/proxies").status_code == 200
    assert client.post("/api/proxies", json=_proxy_payload()).status_code == 201

    # Cross-site / mismatched Origin / Referer blocked even when auth is disabled
    bad_origin = client.post(
        "/api/proxies",
        json=_proxy_payload(),
        headers={"Origin": "https://evil.example.com"},
    )
    assert bad_origin.status_code == 403

    bad_referer = client.delete(
        "/api/proxies/1",
        headers={"Referer": "https://evil.example.com/page"},
    )
    assert bad_referer.status_code == 403

    bad_fetch_site = client.patch(
        "/api/proxies/1/meta",
        json={"pinned": True},
        headers={"Sec-Fetch-Site": "cross-site"},
    )
    assert bad_fetch_site.status_code == 403

    # Matching Origin allowed
    good_origin = client.post(
        "/api/proxies",
        json=_proxy_payload(),
        headers={"Origin": "http://testserver"},
    )
    assert good_origin.status_code == 201


def test_password_login_session_csrf_and_logout(tmp_path: Path) -> None:
    client = _build_app_client(
        tmp_path,
        auth_username="operator",
        auth_password="super-secret-password",
    )

    assert client.get("/api/health").status_code == 200
    st = client.get("/api/auth/status")
    assert st.status_code == 200
    assert st.json()["auth_enabled"] is True
    assert st.json()["authenticated"] is False
    assert st.json()["password_login_enabled"] is True

    # Protected routes return 401 before sign-in
    assert client.get("/api/proxies").status_code == 401
    assert client.post("/api/proxies", json=_proxy_payload()).status_code == 401

    # Wrong password rejected
    bad = client.post(
        "/api/auth/login",
        json={"username": "operator", "password": "wrong"},
    )
    assert bad.status_code == 401

    # Valid login sets HttpOnly session cookie + readable CSRF cookie
    good = client.post(
        "/api/auth/login",
        json={"username": "operator", "password": "super-secret-password"},
    )
    assert good.status_code == 200
    body = good.json()
    assert body["authenticated"] is True
    assert body["auth_method"] == "session"
    csrf_token = body["csrf_token"]
    assert csrf_token
    assert SESSION_COOKIE_NAME in good.cookies
    assert CSRF_COOKIE_NAME in good.cookies
    set_cookie_headers = good.headers.get_list("set-cookie")
    session_hdr = next(h for h in set_cookie_headers if h.startswith(f"{SESSION_COOKIE_NAME}="))
    assert "httponly" in session_hdr.lower()

    # Session allows GET
    assert client.get("/api/proxies").status_code == 200

    # Mutating requests require valid X-CSRF-Token
    assert client.post("/api/proxies", json=_proxy_payload()).status_code == 403
    assert (
        client.post(
            "/api/proxies",
            json=_proxy_payload(),
            headers={CSRF_HEADER_NAME: "wrong-token"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/proxies",
            json=_proxy_payload(),
            headers={CSRF_HEADER_NAME: csrf_token},
        ).status_code
        == 201
    )

    # Logout requires CSRF token for active session and clears auth cookies
    assert client.post("/api/auth/logout").status_code == 403
    out = client.post("/api/auth/logout", headers={CSRF_HEADER_NAME: csrf_token})
    assert out.status_code == 200
    assert client.get("/api/proxies").status_code == 401


def test_hashed_password_login(tmp_path: Path) -> None:
    pw_hash = hash_password("hashed-pass-123", iterations=10_000)
    client = _build_app_client(
        tmp_path,
        auth_username="admin",
        auth_password_hash=pw_hash,
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "wrong"},
        ).status_code
        == 401
    )
    resp = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "hashed-pass-123"},
    )
    assert resp.status_code == 200
    assert resp.json()["authenticated"] is True


def test_bearer_token_auth_bypasses_csrf(tmp_path: Path) -> None:
    client = _build_app_client(tmp_path, auth_api_token="tok-abc-123456")

    assert client.get("/api/proxies").status_code == 401
    assert (
        client.get(
            "/api/proxies",
            headers={"Authorization": "Bearer wrong-token"},
        ).status_code
        == 401
    )

    headers = {"Authorization": "Bearer tok-abc-123456"}
    assert client.get("/api/proxies", headers=headers).status_code == 200
    assert client.post("/api/proxies", json=_proxy_payload(), headers=headers).status_code == 201


def test_trusted_header_auth(tmp_path: Path) -> None:
    client = _build_app_client(tmp_path, auth_trusted_header="Remote-User")

    assert client.get("/api/proxies").status_code == 401
    resp = client.get("/api/proxies", headers={"Remote-User": "alice@example.local"})
    assert resp.status_code == 200

    st = client.get("/api/auth/status", headers={"Remote-User": "alice@example.local"})
    assert st.json()["authenticated"] is True
    assert st.json()["username"] == "alice@example.local"
    assert st.json()["auth_method"] == "header"


def test_read_only_mode_blocks_mutations(tmp_path: Path) -> None:
    client = _build_app_client(
        tmp_path,
        auth_username="admin",
        auth_password="pw",
        read_only=True,
    )
    login = client.post("/api/auth/login", json={"username": "admin", "password": "pw"})
    assert login.status_code == 200
    assert login.json()["read_only"] is True
    csrf = login.json()["csrf_token"]

    assert client.get("/api/proxies").status_code == 200
    ro_resp = client.post(
        "/api/proxies",
        json=_proxy_payload(),
        headers={CSRF_HEADER_NAME: csrf},
    )
    assert ro_resp.status_code == 403
    assert "read-only" in ro_resp.json()["detail"].lower()

    ro_portainer = client.post(
        "/api/portainer/containers/abc/restart",
        headers={CSRF_HEADER_NAME: csrf},
    )
    assert ro_portainer.status_code == 403

    # Logout still works in read-only mode
    assert client.post("/api/auth/logout", headers={CSRF_HEADER_NAME: csrf}).status_code == 200


def test_login_rate_limiting(tmp_path: Path) -> None:
    client = _build_app_client(
        tmp_path,
        auth_username="admin",
        auth_password="correct-password",
    )
    for _ in range(10):
        resp = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "bad"},
        )
        assert resp.status_code == 401

    limited = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "correct-password"},
    )
    assert limited.status_code == 429


def test_load_settings_from_auth_env_file(tmp_path: Path) -> None:
    auth_env = tmp_path / "auth.env"
    auth_env.write_text(
        "\n".join(
            [
                "DASHBOARD_AUTH_USERNAME=dashadmin",
                "DASHBOARD_AUTH_PASSWORD=from-file-pw",
                "DASHBOARD_AUTH_TOKEN=file-token-xyz",
                "DASHBOARD_READ_ONLY=true",
                "DASHBOARD_CSRF_TRUSTED_ORIGINS="
                "https://dash.example.local/, https://alt.example.local:8443",
                "DASHBOARD_AUTH_COOKIE_SECURE=true",
            ]
        ),
        encoding="utf-8",
    )
    settings = load_settings(
        {
            "DASHBOARD_AUTH_ENV_FILE": str(auth_env),
            "DATA_DIR": str(tmp_path / "data"),
        }
    )
    assert settings.auth_enabled is True
    assert settings.auth_username == "dashadmin"
    assert settings.auth_password == "from-file-pw"
    assert settings.auth_api_token == "file-token-xyz"
    assert settings.read_only is True
    assert settings.auth_cookie_secure is True
    assert settings.csrf_trusted_origins == (
        "https://dash.example.local",
        "https://alt.example.local:8443",
    )
