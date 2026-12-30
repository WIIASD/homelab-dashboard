from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, load_settings
from app.db import MetadataStore, make_repo_slug
from app.main import create_app
from app.services.github_client import GitHubClientError, GitHubIssuesClient


def test_load_settings_parses_multiple_repos() -> None:
    settings = load_settings(
        {
            "GITHUB_TOKEN": "tok-123",
            "GITHUB_ISSUES_REPO": "owner/ops",
            "GITHUB_ISSUES_REPOS": "owner/ops, owner/app, OWNER/OPS, owner/web",
        }
    )
    assert settings.github_issues_repo == "owner/ops"
    assert settings.github_issues_repos == ("owner/ops", "owner/app", "owner/web")

    only_plural = load_settings(
        {
            "GITHUB_TOKEN": "tok-123",
            "GITHUB_ISSUES_REPOS": "owner/first, owner/second",
        }
    )
    assert only_plural.github_issues_repo == "owner/first"
    assert only_plural.github_issues_repos == ("owner/first", "owner/second")
    assert only_plural.github_configured is True


def test_make_repo_slug_handles_collisions_and_reserved() -> None:
    assert make_repo_slug("owner/my-app", set()) == "my-app"
    assert make_repo_slug("owner/repos", set()) == "repos-repo"
    assert make_repo_slug("owner/123", set()) == "123-repo"
    assert make_repo_slug("other/my-app", {"my-app"}) == "other-my-app"
    assert make_repo_slug("other/my-app", {"my-app", "other-my-app"}) == "my-app-2"


def test_metadata_store_seeding_delete_and_default_promotion(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "dashboard.db")
    store.seed_tracked_repos(("owner/ops", "owner/app"))
    repos = store.list_tracked_repos()
    assert [r.full_name for r in repos] == ["owner/ops", "owner/app"]
    assert repos[0].is_default is True
    assert repos[1].is_default is False

    # Deleting a seeded repo keeps it deleted on re-seed, while new env repo gets added
    assert store.remove_tracked_repo("ops") is True
    remaining = store.list_tracked_repos()
    assert [r.full_name for r in remaining] == ["owner/app"]
    assert remaining[0].is_default is True  # promoted

    store.seed_tracked_repos(("owner/ops", "owner/app", "owner/new-proj"))
    names = [r.full_name for r in store.list_tracked_repos()]
    assert names == ["owner/app", "owner/new-proj"]
    assert "owner/ops" not in names


async def test_github_client_multi_repo_methods() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/other":
            return httpx.Response(
                200,
                json={"full_name": "owner/other", "private": True, "open_issues_count": 2},
            )
        if request.url.path == "/repos/owner/other/issues":
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 9,
                        "title": "Other repo task",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/other/issues/9",
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    }
                ],
            )
        if request.url.path == "/user/repos":
            return httpx.Response(
                200,
                json=[
                    {
                        "full_name": "owner/other",
                        "name": "other",
                        "private": True,
                        "open_issues_count": 2,
                    }
                ],
            )
        return httpx.Response(404)

    client = GitHubIssuesClient(
        Settings(github_token="tok", github_issues_repo="owner/ops"),
        transport=httpx.MockTransport(handler),
    )
    info = await client.get_repo_info("owner/other")
    assert info["private"] is True
    items = await client.list_issues(repo="owner/other")
    assert len(items) == 1 and items[0].number == 9
    avail = await client.list_accessible_repos()
    assert avail[0]["full_name"] == "owner/other"

    with pytest.raises(GitHubClientError) as exc_bad:
        await client.list_issues(repo="not-a-valid-repo")
    assert exc_bad.value.status_code == 400


def test_issues_repos_api_crud(tmp_path: Path) -> None:
    async def gh_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/ops":
            return httpx.Response(
                200, json={"full_name": "owner/ops", "private": True, "open_issues_count": 1}
            )
        if request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 1,
                        "title": "Ops task",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/1",
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    }
                ],
            )
        if request.url.path == "/repos/owner/app":
            return httpx.Response(
                200, json={"full_name": "owner/app", "private": False, "open_issues_count": 1}
            )
        if request.url.path == "/repos/owner/app/issues":
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 7,
                        "title": "App bug",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/app/issues/7",
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    }
                ],
            )
        if request.url.path == "/repos/owner/app/issues/7":
            return httpx.Response(
                200,
                json={
                    "number": 7,
                    "title": "App bug",
                    "body": "Fix it",
                    "state": "open",
                    "html_url": "https://github.com/owner/app/issues/7",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-01T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z",
                },
            )
        if request.url.path == "/repos/owner/app/issues/7/comments":
            return httpx.Response(200, json=[])
        if request.url.path == "/user/repos":
            return httpx.Response(
                200,
                json=[
                    {
                        "full_name": "owner/ops",
                        "name": "ops",
                        "private": True,
                        "open_issues_count": 1,
                    },
                    {
                        "full_name": "owner/app",
                        "name": "app",
                        "private": False,
                        "open_issues_count": 1,
                    },
                ],
            )
        return httpx.Response(404)

    settings = Settings(
        github_token="tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops",),
        data_dir=tmp_path,
        static_dir=tmp_path / "missing-static",
    )
    gh_client = GitHubIssuesClient(settings, transport=httpx.MockTransport(gh_handler))
    app = create_app(settings=settings, github_client=gh_client)

    with TestClient(app) as client:
        r = client.get("/api/issues/repos")
        assert r.status_code == 200
        items = r.json()["items"]
        assert len(items) == 1
        assert items[0]["slug"] == "ops"
        assert items[0]["is_private"] is True
        assert items[0]["open_count"] == 1

        avail = client.get("/api/issues/repos/available").json()
        assert len(avail) == 2
        assert any(a["full_name"] == "owner/ops" and a["already_tracked"] for a in avail)

        added = client.post("/api/issues/repos", json={"full_name": "owner/app", "label": "App"})
        assert added.status_code == 201
        assert added.json()["slug"] == "app"
        assert added.json()["is_private"] is False

        dup = client.post("/api/issues/repos", json={"full_name": "owner/app"})
        assert dup.status_code == 409

        app_issues = client.get("/api/issues?repo=app")
        assert app_issues.status_code == 200
        assert app_issues.json()["items"][0]["number"] == 7
        assert app_issues.json()["repo_slug"] == "app"

        detail = client.get("/api/issues/7?repo=app")
        assert detail.status_code == 200
        assert detail.json()["item"]["title"] == "App bug"

        deleted = client.delete("/api/issues/repos/app")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True

        missing = client.delete("/api/issues/repos/app")
        assert missing.status_code == 404


def test_reorder_tracked_repos_db_and_api(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "order.db")
    store.seed_tracked_repos(("owner/ops", "owner/app", "owner/web"))
    assert [r.slug for r in store.list_tracked_repos()] == ["ops", "app", "web"]
    assert store.get_default_tracked_repo().slug == "ops"  # type: ignore[union-attr]

    # Partial list moves specified slugs first and appends remaining in relative order
    reordered = store.reorder_tracked_repos(["web"])
    assert [r.slug for r in reordered] == ["web", "ops", "app"]
    assert [r.sort_order for r in reordered] == [0, 1, 2]
    # Canonical default stays pinned to is_default (ops)
    assert store.get_default_tracked_repo().slug == "ops"  # type: ignore[union-attr]

    with pytest.raises(ValueError):
        store.reorder_tracked_repos(["nonexistent"])

    def gh_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/repos/owner/") and request.url.path.endswith("/issues"):
            return httpx.Response(200, json=[])
        if request.url.path.startswith("/repos/owner/"):
            name = request.url.path.rsplit("/", 1)[-1]
            return httpx.Response(
                200, json={"full_name": f"owner/{name}", "private": False, "open_issues_count": 0}
            )
        return httpx.Response(404)

    settings = Settings(
        github_token="tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops", "owner/app", "owner/web"),
        data_dir=tmp_path / "api",
        static_dir=tmp_path / "missing",
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(gh_handler)),
    )
    with TestClient(app) as client:
        resp = client.put("/api/issues/repos/order", json={"slugs": ["app", "web", "ops"]})
        assert resp.status_code == 200
        assert [r["slug"] for r in resp.json()["items"]] == ["app", "web", "ops"]
        assert [r["slug"] for r in client.get("/api/issues/repos").json()["items"]] == [
            "app",
            "web",
            "ops",
        ]
        # Unknown slug returns 400
        assert client.put("/api/issues/repos/order", json={"slugs": ["unknown"]}).status_code == 400
        # Cross-origin CSRF returns 403
        assert (
            client.put(
                "/api/issues/repos/order",
                json={"slugs": ["ops", "app", "web"]},
                headers={"Origin": "https://evil.example"},
            ).status_code
            == 403
        )

    ro_app = create_app(
        settings=Settings(
            github_token="tok",
            github_issues_repo="owner/ops",
            github_issues_repos=("owner/ops", "owner/app"),
            data_dir=tmp_path / "ro",
            static_dir=tmp_path / "missing",
            read_only=True,
        )
    )
    with TestClient(ro_app) as ro_client:
        assert (
            ro_client.put("/api/issues/repos/order", json={"slugs": ["app", "ops"]}).status_code
            == 403
        )
