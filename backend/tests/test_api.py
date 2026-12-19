from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.github_client import GitHubIssuesClient
from app.services.npm_client import NpmClient


def _build_test_client(tmp_path: Path, configured: bool = True) -> TestClient:
    if configured:
        settings = Settings(
            npm_base_url="https://npm.example.local",
            npm_identity="admin@example.local",
            npm_secret="secret",
            github_token="gh-token",
            github_issues_repo="owner/ops",
            data_dir=tmp_path / "data",
            static_dir=tmp_path / "missing-static",
        )
    else:
        settings = Settings(
            data_dir=tmp_path / "data",
            static_dir=tmp_path / "missing-static",
        )

    async def npm_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tokens":
            return httpx.Response(200, json={"token": "tok"})
        if request.url.path == "/api/nginx/proxy-hosts":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 2,
                        "domain_names": ["zeta.example.local"],
                        "forward_scheme": "http",
                        "forward_host": "10.0.0.2",
                        "forward_port": 8080,
                        "enabled": 1,
                        "certificate_id": 1,
                        "ssl_forced": 1,
                    },
                    {
                        "id": 1,
                        "domain_names": ["alpha.example.local"],
                        "forward_scheme": "http",
                        "forward_host": "10.0.0.1",
                        "forward_port": 9000,
                        "enabled": 1,
                        "certificate_id": 0,
                        "ssl_forced": 0,
                    },
                ],
            )
        return httpx.Response(404)

    async def gh_handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path.endswith("/issues"):
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 7,
                        "title": "Fix restarting container",
                        "body": "Check logs",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/7",
                        "labels": [{"name": "area:docker", "color": "0075ca"}],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-01T00:00:00Z",
                    }
                ],
            )
        if request.method == "POST" and request.url.path.endswith("/issues"):
            return httpx.Response(
                201,
                json={
                    "number": 8,
                    "title": "New task",
                    "body": "Notes",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/8",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-02T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z",
                },
            )
        if request.method == "PATCH" and request.url.path.endswith("/issues/8"):
            return httpx.Response(
                200,
                json={
                    "number": 8,
                    "title": "New task",
                    "body": "Notes",
                    "state": "closed",
                    "html_url": "https://github.com/owner/ops/issues/8",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-02T00:00:00Z",
                    "updated_at": "2026-01-03T00:00:00Z",
                },
            )
        return httpx.Response(200, json=[])

    app = create_app(
        settings=settings,
        npm_client=NpmClient(settings, transport=httpx.MockTransport(npm_handler)),
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(gh_handler)),
    )
    return TestClient(app)


def test_health_and_proxy_metadata_persistence(tmp_path: Path) -> None:
    client = _build_test_client(tmp_path, configured=True)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["npm"]["configured"] is True
    assert health.json()["github"]["configured"] is True

    # Initially sorted alphabetically: alpha before zeta
    proxies = client.get("/api/proxies")
    assert proxies.status_code == 200
    items = proxies.json()["items"]
    assert [i["domain_names"][0] for i in items] == ["alpha.example.local", "zeta.example.local"]

    # Pin and annotate zeta (id=2)
    meta_resp = client.patch(
        "/api/proxies/2/meta",
        json={"pinned": True, "display_name": "Zeta Portal", "category": "Media"},
    )
    assert meta_resp.status_code == 200
    assert meta_resp.json()["pinned"] is True

    # Now zeta sorts first because it is pinned
    proxies_after = client.get("/api/proxies").json()["items"]
    assert proxies_after[0]["id"] == 2
    assert proxies_after[0]["pinned"] is True
    assert proxies_after[0]["display_name"] == "Zeta Portal"
    assert proxies_after[0]["category"] == "Media"

    # Partial update preserves existing display_name and category
    client.patch("/api/proxies/2/meta", json={"notes": "Runs on NAS"})
    updated = client.get("/api/proxies").json()["items"][0]
    assert updated["display_name"] == "Zeta Portal"
    assert updated["notes"] == "Runs on NAS"


def test_issues_crud_and_degraded_mode(tmp_path: Path) -> None:
    client = _build_test_client(tmp_path, configured=True)

    res = client.get("/api/issues")
    assert res.status_code == 200
    assert len(res.json()["items"]) == 1

    created = client.post("/api/issues", json={"title": "New task", "body": "Notes"})
    assert created.status_code == 201
    assert created.json()["number"] == 8

    closed = client.patch("/api/issues/8", json={"state": "closed"})
    assert closed.status_code == 200
    assert closed.json()["state"] == "closed"

    # Unconfigured app returns graceful 200 with error string on GET endpoints
    unconf = _build_test_client(tmp_path / "unconf", configured=False)
    p = unconf.get("/api/proxies")
    assert p.status_code == 200
    assert p.json()["configured"] is False
    assert p.json()["error"] is not None

    iss = unconf.get("/api/issues")
    assert iss.status_code == 200
    assert iss.json()["configured"] is False
    assert iss.json()["error"] is not None

    create_fail = unconf.post("/api/issues", json={"title": "Should fail"})
    assert create_fail.status_code == 503
