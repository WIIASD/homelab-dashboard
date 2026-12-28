from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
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
