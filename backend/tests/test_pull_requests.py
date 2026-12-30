from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import MetadataStore
from app.main import create_app
from app.models import ActionItem
from app.services.github_client import GitHubIssuesClient, _normalize_pull_request, summarize_checks


def test_normalize_pull_request_states_and_metadata() -> None:
    base = {
        "number": 12,
        "title": "Add health endpoint",
        "body": "Details",
        "html_url": "https://github.com/owner/app/pull/12",
        "user": {"login": "octocat"},
        "labels": [{"name": "enhancement", "color": "#a2eeef"}],
        "head": {"ref": "feat/health", "sha": "abc123", "repo": {"private": False}},
        "base": {"ref": "main", "repo": {"private": False}},
        "comments": 2,
        "review_comments": 1,
        "additions": 10,
        "deletions": 2,
        "changed_files": 1,
        "created_at": "2026-12-01T00:00:00Z",
        "updated_at": "2026-12-02T00:00:00Z",
    }

    open_pr = _normalize_pull_request(
        {**base, "state": "open", "draft": True},
        repo="owner/app",
        repo_slug="app",
        repo_label="app",
        repo_url="https://github.com/owner/app",
    )
    assert open_pr.state == "open"
    assert open_pr.draft is True
    assert open_pr.head_ref == "feat/health"
    assert open_pr.base_ref == "main"
    assert open_pr.labels[0].color == "a2eeef"

    merged_pr = _normalize_pull_request(
        {**base, "state": "closed", "merged_at": "2026-12-03T00:00:00Z"},
        repo="owner/app",
        repo_slug="app",
        repo_label="app",
        repo_url="https://github.com/owner/app",
    )
    assert merged_pr.state == "merged"

    closed_pr = _normalize_pull_request(
        {**base, "state": "closed", "closed_at": "2026-12-03T00:00:00Z"},
        repo="owner/app",
        repo_slug="app",
        repo_label="app",
        repo_url="https://github.com/owner/app",
    )
    assert closed_pr.state == "closed"


def test_summarize_checks_check_runs_and_workflow_fallback() -> None:
    # Empty check-runs falls back to workflow_runs
    wf_only = summarize_checks(
        [],
        [{"name": "CI", "status": "completed", "conclusion": "action_required"}],
    )
    assert wf_only.state == "failure"
    assert wf_only.failed == 1
    assert wf_only.items[0].source == "workflow_run"

    # Non-empty check-runs merges missing action_required workflow run
    mixed = summarize_checks(
        [
            {"name": "backend", "status": "completed", "conclusion": "success"},
            {"name": "frontend", "status": "completed", "conclusion": "skipped"},
        ],
        [
            {"name": "Approval Gate", "status": "completed", "conclusion": "action_required"},
            {"name": "backend", "status": "completed", "conclusion": "success"},
        ],
    )
    assert mixed.total == 3
    assert mixed.passed == 2
    assert mixed.failed == 1
    assert mixed.state == "failure"

    # All passing
    ok = summarize_checks(
        [{"name": "tests", "status": "completed", "conclusion": "success"}],
        [],
    )
    assert ok.state == "success"
    assert ok.passed == 1

    # Pending
    pending = summarize_checks(
        [{"name": "build", "status": "in_progress", "conclusion": None}],
        [],
    )
    assert pending.state == "pending"
    assert pending.pending == 1

    # None
    none = summarize_checks([], [])
    assert none.state == "unknown"


def test_prs_list_multi_repo_filter_cache_and_partial_errors(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path == "/repos/owner/ops/pulls":
            return httpx.Response(502, json={"message": "down"})
        if request.url.path == "/repos/owner/app/pulls":
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 7,
                        "title": "Add PR inbox",
                        "body": "Summary",
                        "state": "open",
                        "draft": False,
                        "html_url": "https://github.com/owner/app/pull/7",
                        "user": {"login": "dev"},
                        "labels": [{"name": "feature", "color": "0e8a16"}],
                        "head": {"ref": "feat/pr-inbox", "sha": "sha7", "repo": {"private": False}},
                        "base": {"ref": "main", "repo": {"private": False}},
                        "comments": 1,
                        "review_comments": 0,
                        "created_at": "2026-12-10T00:00:00Z",
                        "updated_at": "2026-12-12T00:00:00Z",
                    }
                ],
            )
        if request.url.path == "/repos/owner/app/commits/sha7/check-runs":
            return httpx.Response(
                200,
                json={
                    "check_runs": [
                        {"name": "pytest", "status": "completed", "conclusion": "success"}
                    ]
                },
            )
        if request.url.path == "/repos/owner/app/actions/runs":
            return httpx.Response(200, json={"workflow_runs": []})
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        github_token="tok",
        github_issues_repos=("owner/ops", "owner/app"),
    )
    gh = GitHubIssuesClient(settings, transport=httpx.MockTransport(handler))
    app = create_app(settings=settings, github_client=gh)
    client = TestClient(app)

    resp = client.get("/api/prs?state=open")
    assert resp.status_code == 200
    data = resp.json()
    assert data["configured"] is True
    assert data["cached"] is False
    assert data["open_total"] == 1
    assert len(data["errors"]) == 1
    assert len(data["items"]) == 1
    assert data["items"][0]["checks"]["state"] == "success"

    # Cached response
    initial_calls = len(calls)
    resp_cached = client.get("/api/prs?state=open")
    assert resp_cached.status_code == 200
    assert resp_cached.json()["cached"] is True
    assert len(calls) == initial_calls

    # Query filtering uses cache without re-calling GitHub
    resp_miss = client.get("/api/prs?state=open&q=nonexistent")
    assert resp_miss.status_code == 200
    assert resp_miss.json()["items"] == []
    assert len(calls) == initial_calls

    # Refresh bypasses cache
    resp_fresh = client.get("/api/prs?state=open&refresh=true")
    assert resp_fresh.status_code == 200
    assert resp_fresh.json()["cached"] is False
    assert len(calls) > initial_calls

    # Unknown repo returns 404
    assert client.get("/api/prs?repo=missing").status_code == 404


def test_pr_detail_and_unconfigured(tmp_path: Path) -> None:
    unconf_app = create_app(
        settings=Settings(data_dir=tmp_path / "u", static_dir=tmp_path / "missing")
    )
    assert TestClient(unconf_app).get("/api/prs").json()["configured"] is False

    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p == "/repos/owner/app/pulls/9":
            return httpx.Response(
                200,
                json={
                    "number": 9,
                    "title": "Refactor client",
                    "body": "## Plan\nClean up code.",
                    "state": "open",
                    "draft": False,
                    "html_url": "https://github.com/owner/app/pull/9",
                    "user": {"login": "alice"},
                    "labels": [],
                    "head": {"ref": "refactor/client", "sha": "sha9", "repo": {"private": False}},
                    "base": {"ref": "main", "repo": {"private": False}},
                    "commits": 2,
                    "additions": 40,
                    "deletions": 15,
                    "changed_files": 1,
                    "mergeable": True,
                    "mergeable_state": "clean",
                    "created_at": "2026-12-10T00:00:00Z",
                    "updated_at": "2026-12-11T00:00:00Z",
                },
            )
        if p == "/repos/owner/app/commits/sha9/check-runs":
            return httpx.Response(
                200,
                json={
                    "check_runs": [{"name": "ci", "status": "completed", "conclusion": "success"}]
                },
            )
        if p == "/repos/owner/app/actions/runs":
            return httpx.Response(200, json={"workflow_runs": []})
        if p == "/repos/owner/app/pulls/9/files":
            return httpx.Response(
                200,
                json=[
                    {
                        "filename": "app/client.py",
                        "status": "modified",
                        "additions": 40,
                        "deletions": 15,
                        "changes": 55,
                        "blob_url": "https://github.com/owner/app/blob/sha9/app/client.py",
                    }
                ],
            )
        if p == "/repos/owner/app/issues/9/comments":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 100,
                        "user": {"login": "bob"},
                        "body": "Nice refactor!",
                        "html_url": "https://github.com/owner/app/pull/9#issuecomment-100",
                        "created_at": "2026-12-11T01:00:00Z",
                        "updated_at": "2026-12-11T01:00:00Z",
                    }
                ],
            )
        if p == "/repos/owner/app/pulls/9/reviews":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 200,
                        "user": {"login": "carol"},
                        "state": "APPROVED",
                        "body": "LGTM",
                        "html_url": "https://github.com/owner/app/pull/9#pullrequestreview-200",
                        "submitted_at": "2026-12-11T02:00:00Z",
                    },
                    {
                        "id": 201,
                        "user": {"login": "carol"},
                        "state": "COMMENTED",
                        "body": "",
                        "html_url": "",
                        "submitted_at": "",
                    },
                ],
            )
        if p == "/repos/owner/app/pulls/9/comments":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 300,
                        "user": {"login": "carol"},
                        "body": "Nit: rename helper.",
                        "path": "app/client.py",
                        "line": 42,
                        "html_url": "https://github.com/owner/app/pull/9#discussion_r300",
                        "created_at": "2026-12-11T02:00:00Z",
                    }
                ],
            )
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "d",
        static_dir=tmp_path / "missing",
        github_token="tok",
        github_issues_repos=("owner/app",),
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(handler)),
    )
    client = TestClient(app)

    detail = client.get("/api/prs/app/9")
    assert detail.status_code == 200
    payload = detail.json()
    assert payload["item"]["title"] == "Refactor client"
    assert payload["checks"]["state"] == "success"
    assert payload["files"][0]["filename"] == "app/client.py"
    assert len(payload["reviews"]) == 1
    assert payload["reviews"][0]["state"] == "APPROVED"
    assert len(payload["comments"]) == 1
    assert payload["review_comments"][0]["line"] == 42

    assert client.get("/api/prs/unknown/9").status_code == 404
    assert client.get("/api/prs/app/999").status_code == 404


def test_pr_read_state_isolated_from_issues(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "dashboard.db")
    issue = ActionItem(
        number=12,
        title="Issue 12",
        body="",
        state="open",
        html_url="https://github.com/owner/app/issues/12",
        created_at="2026-12-01T00:00:00Z",
        updated_at="2099-05-01T12:00:00Z",
    )
    pr = _normalize_pull_request(
        {
            "number": 12,
            "title": "PR 12",
            "body": "",
            "state": "open",
            "draft": False,
            "html_url": "https://github.com/owner/app/pull/12",
            "head": {"ref": "feat/x", "sha": "sha12", "repo": {"private": False}},
            "base": {"ref": "main", "repo": {"private": False}},
            "created_at": "2026-12-01T00:00:00Z",
            "updated_at": "2099-05-01T12:00:00Z",
        },
        repo="Owner/App",
        repo_slug="app",
        repo_label="app",
        repo_url="https://github.com/Owner/App",
    )

    # Mark all issues read in owner/app -> PR #12 must remain unread
    store.mark_repo_all_read("owner/app", up_to="2099-05-02T00:00:00Z")
    assert store.annotate_issue("owner/app", issue).unread is False
    assert store.annotate_pull_request(pr).unread is True

    # Exact-instant Z vs +00:00 read state check on PR
    saved = store.mark_pr_read("owner/app", 12, seen_updated_at="2099-05-01T12:00:00Z")
    assert saved.endswith("+00:00")
    assert store.annotate_pull_request(pr).unread is False
    assert store.annotate_pull_request(pr).last_read_at == saved

    # Newer update flips PR back to unread
    newer_pr = pr.model_copy(update={"updated_at": "2099-05-01T12:00:01Z"})
    assert store.annotate_pull_request(newer_pr).unread is True

    # Mark PR back to unread explicitly overrides watermark; mark all issues read unaffected
    store.mark_pr_repos_all_read(["owner/app"], up_to="2099-05-02T00:00:00Z")
    assert store.annotate_pull_request(newer_pr).unread is False
    kept = store.mark_pr_unread("OWNER/APP", 12)
    assert kept == saved
    assert store.annotate_pull_request(newer_pr).unread is True

    # Reset issue #12 to unread and verify marking all PRs read leaves issue #12 unread
    store.mark_issue_unread("owner/app", 12)
    assert store.annotate_issue("owner/app", issue).unread is True
    store.mark_pr_repos_all_read(["owner/app"], up_to="2099-05-02T00:00:05Z")
    assert store.annotate_pull_request(newer_pr).unread is False
    assert store.annotate_issue("owner/app", issue).unread is True


def test_pr_read_state_api_cache_freshness_and_security(tmp_path: Path) -> None:
    calls: list[str] = []

    def _raw_pr(num: int, updated_at: str) -> dict:
        return {
            "number": num,
            "title": f"PR {num}",
            "body": "Body",
            "state": "open",
            "draft": False,
            "html_url": f"https://github.com/owner/app/pull/{num}",
            "user": {"login": "dev"},
            "labels": [],
            "head": {"ref": f"feat/{num}", "sha": f"sha{num}", "repo": {"private": False}},
            "base": {"ref": "main", "repo": {"private": False}},
            "comments": 0,
            "review_comments": 0,
            "created_at": "2026-12-10T00:00:00Z",
            "updated_at": updated_at,
        }

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path == "/repos/owner/app/pulls":
            return httpx.Response(200, json=[_raw_pr(7, "2026-12-12T00:00:00Z")])
        if request.url.path == "/repos/owner/other/pulls":
            return httpx.Response(200, json=[_raw_pr(8, "2026-12-12T01:00:00Z")])
        if request.url.path == "/repos/owner/app/pulls/7":
            return httpx.Response(200, json=_raw_pr(7, "2026-12-12T00:00:00Z"))
        if request.url.path.endswith("/check-runs"):
            return httpx.Response(200, json={"check_runs": []})
        if request.url.path.endswith("/actions/runs"):
            return httpx.Response(200, json={"workflow_runs": []})
        if request.url.path.endswith(("/files", "/comments", "/reviews")):
            return httpx.Response(200, json=[])
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        github_token="tok",
        github_issues_repos=("owner/app", "owner/other"),
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(handler)),
    )
    client = TestClient(app)

    # First fetch populates cache
    first = client.get("/api/prs?state=open")
    assert first.status_code == 200
    data = first.json()
    assert data["cached"] is False
    assert data["unread_count"] == 2
    by_slug = {r["slug"]: r for r in data["repos"]}
    assert by_slug["app"]["unread_count"] == 1
    assert by_slug["other"]["unread_count"] == 1
    calls_after_first = len(calls)

    # GET detail must not mutate read state
    detail = client.get("/api/prs/app/7")
    assert detail.status_code == 200
    assert detail.json()["item"]["unread"] is True

    # Mark PR #7 read and verify cached GET /api/prs immediately reflects unread=False
    read_resp = client.post(
        "/api/prs/app/7/read",
        json={"unread": False, "seen_updated_at": "2026-12-12T00:00:00Z"},
    )
    assert read_resp.status_code == 200
    assert read_resp.json()["unread"] is False
    assert read_resp.json()["repo_slug"] == "app"

    cached_after_read = client.get("/api/prs?state=open")
    assert cached_after_read.status_code == 200
    c_body = cached_after_read.json()
    assert c_body["cached"] is True
    assert c_body["unread_count"] == 1
    assert {r["slug"]: r["unread_count"] for r in c_body["repos"]} == {"app": 0, "other": 1}
    assert {i["number"]: i["unread"] for i in c_body["items"]} == {7: False, 8: True}
    # No extra /pulls fetch happened
    assert not any(p.endswith("/pulls") for p in calls[calls_after_first:])

    # Toggle PR #7 back to unread
    unread_resp = client.post("/api/prs/app/7/read", json={"unread": True})
    assert unread_resp.status_code == 200
    assert unread_resp.json()["unread"] is True
    assert client.get("/api/prs?state=open").json()["unread_count"] == 2

    # Mark all read scoped to single repo clears only app
    one_repo_all = client.post(
        "/api/prs/mark-all-read?repo=app", json={"up_to": "2026-12-12T00:00:00Z"}
    )
    assert one_repo_all.status_code == 200
    assert one_repo_all.json()["repos"] == ["owner/app"]
    after_one = client.get("/api/prs?state=open").json()
    assert after_one["unread_count"] == 1
    assert {r["slug"]: r["unread_count"] for r in after_one["repos"]} == {"app": 0, "other": 1}

    # Mark all read across all repos clears remaining PR
    all_repos_resp = client.post(
        "/api/prs/mark-all-read", json={"up_to": "2026-12-12T01:00:00Z"}
    )
    assert all_repos_resp.status_code == 200
    assert client.get("/api/prs?state=open").json()["unread_count"] == 0

    # Unknown repo / CSRF checks
    assert client.post("/api/prs/unknown/7/read", json={"unread": True}).status_code == 404
    assert (
        client.post(
            "/api/prs/app/7/read",
            json={"unread": True},
            headers={"Origin": "https://evil.example"},
        ).status_code
        == 403
    )

    # Read-only mode blocks mutations
    ro_app = create_app(
        settings=Settings(
            data_dir=tmp_path / "ro",
            static_dir=tmp_path / "missing",
            github_token="tok",
            github_issues_repos=("owner/app",),
            read_only=True,
        )
    )
    ro_client = TestClient(ro_app)
    assert ro_client.post("/api/prs/app/7/read", json={"unread": False}).status_code == 403
    assert ro_client.post("/api/prs/mark-all-read", json={}).status_code == 403


def test_repo_notifications_toggle_gates_cached_prs(tmp_path: Path) -> None:
    calls: list[str] = []

    def _raw_pr(num: int, repo_name: str, updated_at: str) -> dict:
        return {
            "number": num,
            "title": f"PR {num}",
            "body": "Body",
            "state": "open",
            "draft": False,
            "html_url": f"https://github.com/{repo_name}/pull/{num}",
            "user": {"login": "dev"},
            "labels": [],
            "head": {"ref": f"feat/{num}", "sha": f"sha{num}", "repo": {"private": True}},
            "base": {"ref": "main", "repo": {"private": True}},
            "comments": 0,
            "review_comments": 0,
            "created_at": "2026-12-10T00:00:00Z",
            "updated_at": updated_at,
        }

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path == "/repos/owner/app":
            return httpx.Response(
                200, json={"full_name": "owner/app", "private": True, "open_issues_count": 0}
            )
        if request.url.path == "/repos/owner/app/issues":
            return httpx.Response(200, json=[])
        if request.url.path == "/repos/owner/app/pulls":
            return httpx.Response(200, json=[_raw_pr(7, "owner/app", "2026-12-12T00:00:00Z")])
        if request.url.path == "/repos/owner/other/pulls":
            return httpx.Response(200, json=[_raw_pr(8, "owner/other", "2026-12-12T01:00:00Z")])
        if request.url.path == "/repos/owner/app/pulls/7":
            return httpx.Response(200, json=_raw_pr(7, "owner/app", "2026-12-12T00:00:00Z"))
        if request.url.path.endswith("/check-runs"):
            return httpx.Response(200, json={"check_runs": []})
        if request.url.path.endswith("/actions/runs"):
            return httpx.Response(200, json={"workflow_runs": []})
        if request.url.path.endswith(("/files", "/comments", "/reviews")):
            return httpx.Response(200, json=[])
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        github_token="tok",
        github_issues_repos=("owner/app", "owner/other"),
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(handler)),
    )
    client = TestClient(app)

    # Warm the 30s PR cache
    first = client.get("/api/prs?state=open").json()
    assert first["unread_count"] == 2
    pull_calls_before = sum(1 for p in calls if p.endswith("/pulls"))

    # Mute app via PATCH /api/issues/repos/app
    assert (
        client.patch("/api/issues/repos/app", json={"notifications_enabled": False}).status_code
        == 200
    )

    # Cached GET /api/prs reflects muted state immediately with zero extra /pulls calls
    cached_muted = client.get("/api/prs?state=open").json()
    assert cached_muted["cached"] is True
    assert cached_muted["unread_count"] == 1
    assert sum(1 for p in calls if p.endswith("/pulls")) == pull_calls_before
    repos_map = {r["slug"]: r for r in cached_muted["repos"]}
    assert repos_map["app"]["notifications_enabled"] is False
    assert repos_map["app"]["unread_count"] == 0
    assert repos_map["other"]["notifications_enabled"] is True
    assert repos_map["other"]["unread_count"] == 1
    items_map = {i["number"]: i["unread"] for i in cached_muted["items"]}
    assert items_map == {7: False, 8: True}
    assert client.get("/api/prs/app/7").json()["item"]["unread"] is False

    # Re-enable restores unread status immediately on cached response
    assert (
        client.patch("/api/issues/repos/app", json={"notifications_enabled": True}).status_code
        == 200
    )
    restored = client.get("/api/prs?state=open").json()
    assert restored["unread_count"] == 2
    assert {i["number"]: i["unread"] for i in restored["items"]} == {7: True, 8: True}


def test_cached_prs_reflect_repo_reorder_immediately(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path.endswith("/pulls"):
            return httpx.Response(200, json=[])
        if request.url.path.startswith("/repos/owner/") and request.url.path.endswith("/issues"):
            return httpx.Response(200, json=[])
        if request.url.path.startswith("/repos/owner/"):
            name = request.url.path.rsplit("/", 1)[-1]
            return httpx.Response(
                200, json={"full_name": f"owner/{name}", "private": False, "open_issues_count": 0}
            )
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "order-prs",
        static_dir=tmp_path / "missing",
        github_token="tok",
        github_issues_repos=("owner/app", "owner/other"),
    )
    app = create_app(
        settings=settings,
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(handler)),
    )
    client = TestClient(app)

    first = client.get("/api/prs?state=open").json()
    assert [r["slug"] for r in first["repos"]] == ["app", "other"]
    pull_calls_before = sum(1 for p in calls if p.endswith("/pulls"))

    assert (
        client.put("/api/issues/repos/order", json={"slugs": ["other", "app"]}).status_code == 200
    )

    cached = client.get("/api/prs?state=open").json()
    assert cached["cached"] is True
    assert [r["slug"] for r in cached["repos"]] == ["other", "app"]
    assert sum(1 for p in calls if p.endswith("/pulls")) == pull_calls_before
