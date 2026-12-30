from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings, load_settings
from app.db import MetadataStore
from app.main import create_app
from app.models import ActionItem
from app.services.github_client import GitHubIssuesClient, _normalize_pull_request


def test_notifications_env_file_loading_and_health(tmp_path: Path) -> None:
    notif_env = tmp_path / "github-notifications.env"
    notif_env.write_text("GITHUB_NOTIFICATIONS_TOKEN=notif-classic-tok\n", encoding="utf-8")

    settings = load_settings(
        {
            "GITHUB_TOKEN": "fine-grained-tok",
            "GITHUB_ISSUES_REPO": "owner/ops",
            "GITHUB_NOTIFICATIONS_ENV_FILE": str(notif_env),
        }
    )
    assert settings.github_notifications_token == "notif-classic-tok"
    assert settings.github_notifications_configured is True
    assert settings.summary()["github"]["notifications_sync_configured"] is True

    app = create_app(
        settings=Settings(
            github_token="fine-grained-tok",
            github_notifications_token="notif-classic-tok",
            github_issues_repo="owner/ops",
            data_dir=tmp_path / "data",
            static_dir=tmp_path / "missing",
        )
    )
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["github"]["notifications_sync_configured"] is True

    # Absent token defaults to False
    unconf = load_settings({"GITHUB_TOKEN": "fine-grained-tok", "GITHUB_ISSUES_REPO": "owner/ops"})
    assert unconf.github_notifications_configured is False
    unconf_app = create_app(
        settings=Settings(
            github_token="fine-grained-tok",
            github_issues_repo="owner/ops",
            data_dir=tmp_path / "data2",
            static_dir=tmp_path / "missing",
        )
    )
    with TestClient(unconf_app) as client:
        assert client.get("/api/health").json()["github"]["notifications_sync_configured"] is False


def test_sync_external_read_preserves_forced_unread_and_never_regresses(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "dashboard.db")
    issue = ActionItem(
        number=10,
        title="Tracked issue",
        body="",
        state="open",
        html_url="https://github.com/owner/ops/issues/10",
        created_at="2026-12-01T00:00:00Z",
        updated_at="2026-12-05T00:00:00Z",
    )
    assert store.sync_external_read("issue", "owner/ops", 10, None) is False
    assert store.sync_external_read("issue", "owner/ops", 10, "not-a-date") is False

    # Initial external read timestamp marks issue read
    assert store.sync_external_read("issue", "owner/ops", 10, "2026-12-05T01:00:00Z") is True
    assert store.annotate_issue("owner/ops", issue).unread is False

    # Older timestamp does not regress last_read_at
    assert store.sync_external_read("issue", "owner/ops", 10, "2026-12-04T00:00:00Z") is False
    assert (
        store.annotate_issue("owner/ops", issue).last_read_at == "2026-12-05T01:00:00+00:00"
    )

    # Local mark-unread stays unread when incoming_dt <= existing_dt
    store.mark_issue_unread("owner/ops", 10)
    assert store.annotate_issue("owner/ops", issue).unread is True
    assert store.sync_external_read("issue", "owner/ops", 10, "2026-12-05T01:00:00Z") is False
    assert store.annotate_issue("owner/ops", issue).unread is True

    # Newer external read supersedes older local state
    assert store.sync_external_read("issue", "owner/ops", 10, "2026-12-06T00:00:00Z") is True
    assert store.annotate_issue("owner/ops", issue).unread is False

    # PR state isolation check
    pr = _normalize_pull_request(
        {
            "number": 10,
            "title": "PR 10",
            "body": "",
            "state": "open",
            "draft": False,
            "html_url": "https://github.com/owner/ops/pull/10",
            "head": {"ref": "feat/x", "sha": "abc", "repo": {"private": False}},
            "base": {"ref": "main", "repo": {"private": False}},
            "created_at": "2026-12-01T00:00:00Z",
            "updated_at": "2026-12-05T00:00:00Z",
        },
        repo="owner/ops",
        repo_slug="ops",
        repo_label="ops",
        repo_url="https://github.com/owner/ops",
    )
    assert store.annotate_pull_request(pr).unread is True
    assert store.sync_external_read("pr", "owner/ops", 10, "2026-12-05T02:00:00Z") is True
    assert store.annotate_pull_request(pr).unread is False


async def test_sync_notifications_if_modified_since_and_304(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "dashboard.db")
    seen_headers: list[dict[str, str]] = []
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        assert request.url.path == "/notifications"
        assert request.url.params["all"] == "true"
        seen_headers.append(dict(request.headers))
        if call_count == 1:
            return httpx.Response(
                200,
                headers={
                    "Last-Modified": "Wed, 01 Dec 2026 12:00:00 GMT",
                    "X-Poll-Interval": "60",
                },
                json=[
                    {
                        "id": "t-issue-1",
                        "unread": False,
                        "last_read_at": "2026-12-05T02:00:00Z",
                        "repository": {"full_name": "owner/ops"},
                        "subject": {
                            "type": "Issue",
                            "url": "https://api.github.com/repos/owner/ops/issues/5",
                        },
                    },
                    {
                        "id": "t-pr-2",
                        "unread": True,
                        "last_read_at": None,
                        "repository": {"full_name": "owner/ops"},
                        "subject": {
                            "type": "PullRequest",
                            "url": "https://api.github.com/repos/owner/ops/pulls/8",
                        },
                    },
                    {
                        "id": "t-rel-3",
                        "unread": False,
                        "last_read_at": "2026-12-05T02:00:00Z",
                        "repository": {"full_name": "owner/ops"},
                        "subject": {
                            "type": "Release",
                            "url": "https://api.github.com/repos/owner/ops/releases/1",
                        },
                    },
                ],
            )
        assert request.headers.get("if-modified-since") == "Wed, 01 Dec 2026 12:00:00 GMT"
        return httpx.Response(304, headers={"X-Poll-Interval": "10"})

    settings = Settings(
        github_token="repo-tok",
        github_notifications_token="notif-tok",
        github_issues_repo="owner/ops",
        data_dir=tmp_path,
    )
    client = GitHubIssuesClient(settings, transport=httpx.MockTransport(handler))

    first = await client.sync_notifications(store)
    assert first["synced"] is True
    assert first["updated"] == 1
    assert seen_headers[0]["authorization"] == "Bearer notif-tok"

    issue = ActionItem(
        number=5,
        title="Synced issue",
        body="",
        state="open",
        html_url="https://github.com/owner/ops/issues/5",
        created_at="2026-12-01T00:00:00Z",
        updated_at="2026-12-05T01:00:00Z",
    )
    assert store.annotate_issue("owner/ops", issue).unread is False

    # Poll interval prevents immediate re-poll when force=False
    throttled = await client.sync_notifications(store, force=False)
    assert throttled["synced"] is False
    assert call_count == 1

    # force=True bypasses poll interval, sends If-Modified-Since, handles 304
    second = await client.sync_notifications(store, force=True)
    assert second["synced"] is True
    assert second["updated"] == 0
    assert call_count == 2


def test_read_sync_api_single_mark_all_and_graceful_403(tmp_path: Path) -> None:
    patched_threads: list[str] = []
    threads_state = {
        "th-issue-1": True,
        "th-issue-2": True,
        "th-pr-9": True,
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path == "/notifications":
            return httpx.Response(
                200,
                headers={"X-Poll-Interval": "60"},
                json=[
                    {
                        "id": "th-issue-1",
                        "unread": threads_state["th-issue-1"],
                        "last_read_at": None,
                        "repository": {"full_name": "owner/ops"},
                        "subject": {
                            "type": "Issue",
                            "url": "https://api.github.com/repos/owner/ops/issues/1",
                        },
                    },
                    {
                        "id": "th-issue-2",
                        "unread": threads_state["th-issue-2"],
                        "last_read_at": None,
                        "repository": {"full_name": "owner/ops"},
                        "subject": {
                            "type": "Issue",
                            "url": "https://api.github.com/repos/owner/ops/issues/2",
                        },
                    },
                    {
                        "id": "th-pr-9",
                        "unread": threads_state["th-pr-9"],
                        "last_read_at": None,
                        "repository": {"full_name": "owner/ops"},
                        "subject": {
                            "type": "PullRequest",
                            "url": "https://api.github.com/repos/owner/ops/pulls/9",
                        },
                    },
                ],
            )
        if request.method == "PATCH" and request.url.path.startswith("/notifications/threads/"):
            thread_id = request.url.path.rsplit("/", 1)[-1]
            patched_threads.append(thread_id)
            if thread_id in threads_state:
                threads_state[thread_id] = False
            return httpx.Response(205)
        return httpx.Response(404)

    settings = Settings(
        github_token="repo-tok",
        github_notifications_token="notif-tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops",),
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(handler)),
    )

    with TestClient(app) as client:
        # Mark issue #1 unread locally -> must NOT PATCH GitHub
        unread_resp = client.post("/api/issues/1/read", json={"unread": True})
        assert unread_resp.status_code == 200
        assert unread_resp.json()["github_synced"] is False
        assert patched_threads == []

        # Mark issue #1 read -> forces sync & PATCHes only th-issue-1
        read_resp = client.post(
            "/api/issues/1/read",
            json={"unread": False, "seen_updated_at": "2026-12-05T00:00:00Z"},
        )
        assert read_resp.status_code == 200
        assert read_resp.json()["github_synced"] is True
        assert patched_threads == ["th-issue-1"]

        # Mark all issues read -> kind-scoped, PATCHes th-issue-2 only (NOT th-pr-9)
        all_issues = client.post("/api/issues/mark-all-read", json={})
        assert all_issues.status_code == 200
        assert all_issues.json()["github_synced"] is True
        assert patched_threads == ["th-issue-1", "th-issue-2"]

        # Mark PR #9 read -> PATCHes th-pr-9
        pr_read = client.post(
            "/api/prs/ops/9/read",
            json={"unread": False, "seen_updated_at": "2026-12-05T00:00:00Z"},
        )
        assert pr_read.status_code == 200
        assert pr_read.json()["github_synced"] is True
        assert patched_threads == ["th-issue-1", "th-issue-2", "th-pr-9"]

    # 403 from GitHub Notifications API degrades gracefully without breaking issues endpoint
    def forbidden_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/notifications":
            return httpx.Response(403, json={"message": "Resource not accessible"})
        if request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 3,
                        "title": "Still works",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/3",
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-12-01T00:00:00Z",
                        "updated_at": "2026-12-02T00:00:00Z",
                    }
                ],
            )
        return httpx.Response(404)

    fb_settings = Settings(
        github_token="repo-tok",
        github_notifications_token="bad-scope-tok",
        github_issues_repo="owner/ops",
        github_issues_repos=("owner/ops",),
        data_dir=tmp_path / "fb",
        static_dir=tmp_path / "missing",
    )
    fb_app = create_app(
        settings=fb_settings,
        github_client=GitHubIssuesClient(
            fb_settings, transport=httpx.MockTransport(forbidden_handler)
        ),
    )
    with TestClient(fb_app) as client:
        res = client.get("/api/issues")
        assert res.status_code == 200
        assert len(res.json()["items"]) == 1
        mark = client.post("/api/issues/3/read", json={"unread": False})
        assert mark.status_code == 200
        assert mark.json()["github_synced"] is False
