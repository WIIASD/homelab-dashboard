from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import MetadataStore
from app.main import create_app
from app.models import ActionItem
from app.services.github_client import GitHubIssuesClient


def _make_item(number: int, updated_at: str, title: str | None = None) -> ActionItem:
    return ActionItem(
        number=number,
        title=title or f"Issue {number}",
        body="",
        state="open",
        html_url=f"https://github.com/owner/ops/issues/{number}",
        created_at="2026-01-01T00:00:00Z",
        updated_at=updated_at,
    )


def test_metadata_store_read_state_and_watermark(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "dashboard.db")

    unseen = store.annotate_issues(
        "Owner/Ops",
        [_make_item(1, "2026-01-02T00:00:00Z"), _make_item(2, "2026-01-03T00:00:00Z")],
    )
    assert [item.unread for item in unseen] == [True, True]
    assert [item.last_read_at for item in unseen] == [None, None]

    # Mark #1 read with a future-relative seen_updated_at using Z suffix
    future_seen = "2099-05-01T12:00:00Z"
    saved = store.mark_issue_read("owner/ops", 1, seen_updated_at=future_seen)
    assert saved.endswith("+00:00")

    # Exact-instant comparison between Z and +00:00 must treat #1 as read
    same_instant = store.annotate_issue("OWNER/OPS", _make_item(1, "2099-05-01T12:00:00Z"))
    assert same_instant.unread is False
    assert same_instant.last_read_at == saved

    # Newer update flips issue back to unread while keeping last_read_at
    newer = store.annotate_issue("owner/ops", _make_item(1, "2099-05-01T12:00:01Z"))
    assert newer.unread is True
    assert newer.last_read_at == saved

    # Mark repo all read sets watermark and clears unseen #2
    watermark = store.mark_repo_all_read("Owner/Ops", up_to="2099-05-02T00:00:00Z")
    after_all = store.annotate_issues(
        "owner/ops",
        [
            _make_item(1, "2099-05-01T12:00:01Z"),
            _make_item(2, "2099-05-02T00:00:00Z"),
            _make_item(3, "2099-05-02T00:00:05Z"),
        ],
    )
    assert [item.unread for item in after_all] == [False, False, True]
    assert after_all[1].last_read_at == watermark

    # Forced unread overrides watermark and preserves last_read_at
    kept = store.mark_issue_unread("owner/ops", 1)
    assert kept == saved
    forced = store.annotate_issue("owner/ops", _make_item(1, "2099-05-01T12:00:01Z"))
    assert forced.unread is True
    assert forced.last_read_at == saved

    # mark_repo_all_read clears forced_unread rows as well
    store.mark_repo_all_read("owner/ops", up_to="2099-05-02T00:00:10Z")
    cleared = store.annotate_issue("owner/ops", _make_item(1, "2099-05-01T12:00:01Z"))
    assert cleared.unread is False


def test_issues_read_state_and_sort_api(tmp_path: Path) -> None:
    seen_sort_params: list[tuple[str | None, str | None]] = []
    raw_issues = [
        {
            "number": 1,
            "title": "First task",
            "body": "Details",
            "state": "open",
            "html_url": "https://github.com/owner/ops/issues/1",
            "labels": [],
            "comments": 2,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
        },
        {
            "number": 2,
            "title": "Second task",
            "body": "More details",
            "state": "open",
            "html_url": "https://github.com/owner/ops/issues/2",
            "labels": [],
            "comments": 5,
            "created_at": "2026-01-02T00:00:00Z",
            "updated_at": "2026-01-03T00:00:00Z",
        },
    ]

    async def gh_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/ops":
            return httpx.Response(
                200, json={"full_name": "owner/ops", "private": True, "open_issues_count": 2}
            )
        if request.url.path == "/repos/owner/ops/issues":
            seen_sort_params.append(
                (request.url.params.get("sort"), request.url.params.get("direction"))
            )
            return httpx.Response(200, json=raw_issues)
        if request.url.path == "/repos/owner/ops/issues/1":
            return httpx.Response(200, json=raw_issues[0])
        if request.url.path == "/repos/owner/ops/issues/1/comments":
            return httpx.Response(200, json=[])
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
        resp = client.get("/api/issues?sort=comments&direction=asc")
        assert resp.status_code == 200
        body = resp.json()
        assert seen_sort_params[-1] == ("comments", "asc")
        assert body["unread_count"] == 2
        assert [i["unread"] for i in body["items"]] == [True, True]

        repos_resp = client.get("/api/issues/repos")
        assert repos_resp.status_code == 200
        assert repos_resp.json()["items"][0]["unread_count"] == 2

        # GET detail must not mutate read state
        detail_resp = client.get("/api/issues/1")
        assert detail_resp.status_code == 200
        assert detail_resp.json()["item"]["unread"] is True
        assert client.get("/api/issues").json()["unread_count"] == 2

        # Mark #1 read
        read_resp = client.post(
            "/api/issues/1/read",
            json={"unread": False, "seen_updated_at": "2026-01-02T00:00:00Z"},
        )
        assert read_resp.status_code == 200
        assert read_resp.json()["unread"] is False
        assert read_resp.json()["last_read_at"] is not None

        after_read = client.get("/api/issues").json()
        assert after_read["unread_count"] == 1
        by_num = {i["number"]: i for i in after_read["items"]}
        assert by_num[1]["unread"] is False
        assert by_num[2]["unread"] is True

        # Mark #1 back to unread
        unread_resp = client.post("/api/issues/1/read", json={"unread": True})
        assert unread_resp.status_code == 200
        assert unread_resp.json()["unread"] is True
        assert client.get("/api/issues").json()["unread_count"] == 2

        # Mark all read clears both #1 (forced unread) and #2 (unseen)
        all_resp = client.post(
            "/api/issues/mark-all-read",
            json={"up_to": "2026-01-03T00:00:00Z"},
        )
        assert all_resp.status_code == 200
        assert all_resp.json()["repo"] == "owner/ops"
        assert client.get("/api/issues").json()["unread_count"] == 0
        assert client.get("/api/issues/repos").json()["items"][0]["unread_count"] == 0

        # Cross-origin CSRF blocked
        csrf_resp = client.post(
            "/api/issues/1/read",
            json={"unread": True},
            headers={"Origin": "https://evil.example"},
        )
        assert csrf_resp.status_code == 403


def test_issues_read_state_blocked_in_read_only_mode(tmp_path: Path) -> None:
    settings = Settings(
        github_token="tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops",),
        read_only=True,
        data_dir=tmp_path,
        static_dir=tmp_path / "missing-static",
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        r1 = client.post("/api/issues/1/read", json={"unread": False})
        assert r1.status_code == 403
        r2 = client.post("/api/issues/mark-all-read", json={})
        assert r2.status_code == 403


def test_issues_repos_cache_fresh_unread_and_invalidation(tmp_path: Path) -> None:
    calls: list[tuple[str, str]] = []
    raw_issues = [
        {
            "number": 1,
            "title": "Cached repo issue",
            "body": "",
            "state": "open",
            "html_url": "https://github.com/owner/ops/issues/1",
            "labels": [],
            "comments": 0,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
        }
    ]

    async def gh_handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.method == "GET" and request.url.path == "/repos/owner/ops":
            return httpx.Response(
                200, json={"full_name": "owner/ops", "private": True, "open_issues_count": 1}
            )
        if request.method == "GET" and request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(200, json=raw_issues)
        if request.method == "POST" and request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(
                201,
                json={
                    "number": 2,
                    "title": "New issue",
                    "body": "",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/2",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-03T00:00:00Z",
                    "updated_at": "2026-01-03T00:00:00Z",
                },
            )
        return httpx.Response(404)

    settings = Settings(
        github_token="tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops",),
        data_dir=tmp_path,
        static_dir=tmp_path / "missing-static",
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(gh_handler)),
    )

    with TestClient(app) as client:
        # First call populates cache
        r1 = client.get("/api/issues/repos")
        assert r1.status_code == 200
        assert r1.json()["items"][0]["unread_count"] == 1
        assert len(calls) == 2

        # Marking all read + calling cached GET /api/issues/repos must reflect 0 unread
        # without making additional GitHub API calls
        mark_resp = client.post(
            "/api/issues/mark-all-read", json={"up_to": "2026-01-02T00:00:00Z"}
        )
        assert mark_resp.status_code == 200
        r2 = client.get("/api/issues/repos")
        assert r2.status_code == 200
        assert r2.json()["items"][0]["unread_count"] == 0
        assert len(calls) == 2

        # Explicit refresh=true bypasses cache
        r3 = client.get("/api/issues/repos?refresh=true")
        assert r3.status_code == 200
        assert len(calls) == 4

        # Creating an issue invalidates cached repo summary
        created = client.post("/api/issues", json={"title": "New issue", "body": ""})
        assert created.status_code == 201
        calls_after_create = len(calls)
        r4 = client.get("/api/issues/repos")
        assert r4.status_code == 200
        assert len(calls) == calls_after_create + 2


def test_legacy_tracked_repos_migration_adds_notifications_enabled(tmp_path: Path) -> None:
    import sqlite3

    db_path = tmp_path / "dashboard.db"
    conn = sqlite3.connect(db_path)
    conn.execute(
        """
        CREATE TABLE tracked_issue_repos (
            slug TEXT PRIMARY KEY,
            full_name TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL,
            is_default INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        INSERT INTO tracked_issue_repos (slug, full_name, label, is_default, sort_order, created_at)
        VALUES ('ops', 'owner/ops', 'ops', 1, 0, '2026-01-01T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    store = MetadataStore(db_path)
    repos = store.list_tracked_repos()
    assert len(repos) == 1
    assert repos[0].slug == "ops"
    assert repos[0].notifications_enabled is True

    updated = store.update_tracked_repo_notifications("ops", False)
    assert updated is not None
    assert updated.notifications_enabled is False
    assert store.get_tracked_repo("ops").notifications_enabled is False


def test_repo_notifications_toggle_gates_issues_and_preserves_read_state(tmp_path: Path) -> None:
    raw_issues = [
        {
            "number": 1,
            "title": "Private task",
            "body": "Body",
            "state": "open",
            "html_url": "https://github.com/owner/ops/issues/1",
            "labels": [],
            "comments": 0,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
        }
    ]

    async def gh_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/ops":
            return httpx.Response(
                200, json={"full_name": "owner/ops", "private": True, "open_issues_count": 1}
            )
        if request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(200, json=raw_issues)
        if request.url.path == "/repos/owner/ops/issues/1":
            return httpx.Response(200, json=raw_issues[0])
        if request.url.path == "/repos/owner/ops/issues/1/comments":
            return httpx.Response(200, json=[])
        return httpx.Response(404)

    settings = Settings(
        github_token="tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops",),
        data_dir=tmp_path,
        static_dir=tmp_path / "missing-static",
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(gh_handler)),
    )

    with TestClient(app) as client:
        assert client.get("/api/issues/repos").json()["items"][0]["unread_count"] == 1
        assert client.get("/api/issues").json()["unread_count"] == 1

        # Mute notifications for ops
        mute_resp = client.patch(
            "/api/issues/repos/ops", json={"notifications_enabled": False}
        )
        assert mute_resp.status_code == 200
        assert mute_resp.json()["notifications_enabled"] is False
        assert mute_resp.json()["unread_count"] == 0

        # Issues list & detail suppress unread while muted
        issues_muted = client.get("/api/issues").json()
        assert issues_muted["unread_count"] == 0
        assert issues_muted["items"][0]["unread"] is False
        assert client.get("/api/issues/1").json()["item"]["unread"] is False
        assert client.get("/api/issues/repos").json()["items"][0]["unread_count"] == 0

        # Re-enabling restores unread count from preserved SQLite state
        unmute_resp = client.patch(
            "/api/issues/repos/ops", json={"notifications_enabled": True}
        )
        assert unmute_resp.status_code == 200
        assert unmute_resp.json()["notifications_enabled"] is True
        assert unmute_resp.json()["unread_count"] == 1
        assert client.get("/api/issues").json()["unread_count"] == 1

        # Unknown slug -> 404, cross-origin -> 403
        assert (
            client.patch("/api/issues/repos/missing", json={"notifications_enabled": False})
            .status_code
            == 404
        )
        assert (
            client.patch(
                "/api/issues/repos/ops",
                json={"notifications_enabled": False},
                headers={"Origin": "https://evil.example"},
            ).status_code
            == 403
        )

    ro_app = create_app(
        settings=Settings(
            github_token="tok",
            github_issues_repo="owner/ops",
            github_issues_repos=("owner/ops",),
            read_only=True,
            data_dir=tmp_path / "ro",
            static_dir=tmp_path / "missing-static",
        )
    )
    with TestClient(ro_app) as ro_client:
        assert (
            ro_client.patch("/api/issues/repos/ops", json={"notifications_enabled": False})
            .status_code
            == 403
        )
