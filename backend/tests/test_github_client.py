import json

import httpx
import pytest

from app.config import Settings
from app.services.github_client import GitHubClientError, GitHubIssuesClient


async def test_github_client_filters_pull_requests_and_supports_crud() -> None:
    seen_requests: list[tuple[str, str, dict | None]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode()) if request.content else None
        seen_requests.append((request.method, request.url.path, body))

        if request.method == "GET" and request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 1,
                        "title": "Renew wildcard cert",
                        "body": "Check DNS challenge",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/1",
                        "labels": [{"name": "area:security", "color": "b60205"}],
                        "comments": 2,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    },
                    {
                        "number": 2,
                        "title": "Should be filtered PR",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/pull/2",
                        "pull_request": {"url": "https://api.github.com/repos/owner/ops/pulls/2"},
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    },
                ],
            )
        if request.method == "POST" and request.url.path == "/repos/owner/ops/issues":
            return httpx.Response(
                201,
                json={
                    "number": 3,
                    "title": body["title"],
                    "body": body["body"],
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/3",
                    "labels": [{"name": lbl, "color": "1d76db"} for lbl in body.get("labels", [])],
                    "comments": 0,
                    "created_at": "2026-01-03T00:00:00Z",
                    "updated_at": "2026-01-03T00:00:00Z",
                },
            )
        if request.method == "PATCH" and request.url.path == "/repos/owner/ops/issues/3":
            return httpx.Response(
                200,
                json={
                    "number": 3,
                    "title": "Created issue",
                    "body": "Details",
                    "state": body["state"],
                    "html_url": "https://github.com/owner/ops/issues/3",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-03T00:00:00Z",
                    "updated_at": "2026-01-04T00:00:00Z",
                },
            )
        if request.method == "GET" and request.url.path == "/repos/owner/ops/labels":
            return httpx.Response(
                200,
                json=[{"name": "area:docker", "color": "0075ca", "description": "Docker"}],
            )
        return httpx.Response(404)

    settings = Settings(github_token="ghp_test", github_issues_repo="owner/ops")
    client = GitHubIssuesClient(settings, transport=httpx.MockTransport(handler))

    items = await client.list_issues(state="open")
    assert len(items) == 1
    assert items[0].number == 1

    filtered = await client.list_issues(state="open", query="dns")
    assert len(filtered) == 1
    none_match = await client.list_issues(state="open", query="nonexistent")
    assert len(none_match) == 0

    created = await client.create_issue("Created issue", "Details", ["area:docker"])
    assert created.number == 3
    assert created.labels[0].name == "area:docker"

    closed = await client.update_issue(3, state="closed")
    assert closed.state == "closed"

    labels = await client.list_labels()
    assert labels[0].name == "area:docker"


async def test_github_client_404_and_unconfigured() -> None:
    async def handler_404(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"message": "Not Found"})

    client_404 = GitHubIssuesClient(
        Settings(github_token="secret-gh", github_issues_repo="owner/missing"),
        transport=httpx.MockTransport(handler_404),
    )
    with pytest.raises(GitHubClientError) as exc_info:
        await client_404.list_issues()
    assert "owner/missing" in str(exc_info.value)
    assert "secret-gh" not in str(exc_info.value)

    unconfigured = GitHubIssuesClient(Settings())
    with pytest.raises(GitHubClientError) as exc_info2:
        await unconfigured.list_issues()
    assert exc_info2.value.status_code == 503


async def test_github_client_get_issue_detail_and_comments() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/ops/issues/5":
            return httpx.Response(
                200,
                json={
                    "number": 5,
                    "title": "Check storage pool",
                    "body": "- [ ] Verify SMART status",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/5",
                    "user": {"login": "octocat"},
                    "labels": [{"name": "area:storage", "color": "5319e7"}],
                    "comments": 1,
                    "created_at": "2026-01-01T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z",
                },
            )
        if request.url.path == "/repos/owner/ops/issues/5/comments":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 99,
                        "user": {"login": "helper"},
                        "body": "All disks look healthy.",
                        "html_url": "https://github.com/owner/ops/issues/5#issuecomment-99",
                        "created_at": "2026-01-02T01:00:00Z",
                        "updated_at": "2026-01-02T01:00:00Z",
                    }
                ],
            )
        if request.url.path == "/repos/owner/ops/issues/6":
            return httpx.Response(
                200,
                json={
                    "number": 6,
                    "title": "A PR",
                    "pull_request": {"url": "https://api.github.com/repos/owner/ops/pulls/6"},
                },
            )
        return httpx.Response(404)

    client = GitHubIssuesClient(
        Settings(github_token="ghp_test", github_issues_repo="owner/ops"),
        transport=httpx.MockTransport(handler),
    )
    item, comments = await client.get_issue_detail(5)
    assert item.author == "octocat"
    assert item.title == "Check storage pool"
    assert len(comments) == 1
    assert comments[0].author == "helper"
    assert "healthy" in comments[0].body

    with pytest.raises(GitHubClientError) as exc_info:
        await client.get_issue_detail(6)
    assert exc_info.value.status_code == 404


async def test_github_client_multi_label_filter() -> None:
    seen_labels: list[str | None] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        seen_labels.append(request.url.params.get("labels"))
        return httpx.Response(200, json=[])

    client = GitHubIssuesClient(
        Settings(github_token="ghp_test", github_issues_repo="owner/ops"),
        transport=httpx.MockTransport(handler),
    )
    await client.list_issues(labels=["area:storage", "priority:high", "area:storage"])
    await client.list_issues(label="bug")
    await client.list_issues(labels="area:docker, priority:low, Area:Docker")
    assert seen_labels == [
        "area:storage,priority:high",
        "bug",
        "area:docker,priority:low",
    ]


async def test_github_client_assignees_normalization_and_filtering(tmp_path) -> None:
    from fastapi.testclient import TestClient

    from app.main import create_app

    seen_assignees: list[str | None] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/ops/issues":
            seen_assignees.append(request.url.params.get("assignee"))
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 10,
                        "title": "Fix networking",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/10",
                        "assignees": [
                            {
                                "login": "alice",
                                "avatar_url": "https://avatars.example/alice",
                                "html_url": "https://github.com/alice",
                            },
                            {
                                "login": "Alice",
                                "avatar_url": "https://avatars.example/dup",
                                "html_url": "https://github.com/alice",
                            },
                        ],
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    },
                    {
                        "number": 11,
                        "title": "Fallback assignee",
                        "body": "",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/11",
                        "assignee": {
                            "login": "bob",
                            "avatar_url": None,
                            "html_url": "https://github.com/bob",
                        },
                        "labels": [],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    },
                ],
            )
        if request.url.path == "/repos/owner/ops/issues/10":
            return httpx.Response(
                200,
                json={
                    "number": 10,
                    "title": "Fix networking",
                    "body": "Body",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/10",
                    "user": {"login": "octocat"},
                    "assignees": [
                        {
                            "login": "alice",
                            "avatar_url": "https://avatars.example/alice",
                            "html_url": "https://github.com/alice",
                        }
                    ],
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-01T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z",
                },
            )
        if request.url.path == "/repos/owner/ops/issues/10/comments":
            return httpx.Response(200, json=[])
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        github_token="ghp_test",
        github_issues_repo="owner/ops",
    )
    gh = GitHubIssuesClient(settings, transport=httpx.MockTransport(handler))

    items = await gh.list_issues(state="open")
    assert [a.login for a in items[0].assignees] == ["alice"]
    assert items[0].assignees[0].html_url == "https://github.com/alice"
    assert [a.login for a in items[1].assignees] == ["bob"]

    by_query = await gh.list_issues(state="open", query="alice")
    assert [i.number for i in by_query] == [10]

    await gh.list_issues(state="open", assignee="alice")
    await gh.list_issues(state="open", assignee="none")
    detail, _ = await gh.get_issue_detail(10)
    assert [a.login for a in detail.assignees] == ["alice"]

    app = create_app(settings=settings, github_client=gh)
    api_resp = TestClient(app).get("/api/issues?state=open&assignee=alice")
    assert api_resp.status_code == 200
    assert api_resp.json()["items"][0]["assignees"][0]["login"] == "alice"

    assert seen_assignees == [None, None, "alice", "none", "alice"]


async def test_github_client_parallel_issue_detail_and_pooling() -> None:
    import asyncio

    issue_entered = asyncio.Event()
    comments_entered = asyncio.Event()

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/repos/owner/ops/issues/42":
            issue_entered.set()
            await asyncio.wait_for(comments_entered.wait(), timeout=1.0)
            return httpx.Response(
                200,
                json={
                    "number": 42,
                    "title": "Concurrent issue",
                    "body": "Loaded in parallel",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/42",
                    "labels": [],
                    "comments": 1,
                    "created_at": "2026-01-01T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z",
                },
            )
        if request.url.path == "/repos/owner/ops/issues/42/comments":
            comments_entered.set()
            await asyncio.wait_for(issue_entered.wait(), timeout=1.0)
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 7,
                        "user": {"login": "bob"},
                        "body": "Parallel comment",
                        "html_url": "https://github.com/owner/ops/issues/42#issuecomment-7",
                        "created_at": "2026-01-02T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    }
                ],
            )
        return httpx.Response(404)

    client = GitHubIssuesClient(
        Settings(github_token="ghp_test", github_issues_repo="owner/ops"),
        transport=httpx.MockTransport(handler),
    )
    item, comments = await client.get_issue_detail(42)
    assert item.number == 42
    assert item.title == "Concurrent issue"
    assert len(comments) == 1
    assert comments[0].body == "Parallel comment"

    # Production mode (no custom transport) reuses pooled AsyncClient and closes cleanly
    pooled = GitHubIssuesClient(
        Settings(github_token="ghp_test", github_issues_repo="owner/ops")
    )
    async with pooled._client_scope() as c1:
        async with pooled._client_scope() as c2:
            assert c1 is c2
            assert not c1.is_closed
    await pooled.aclose()
    assert c1.is_closed
    assert pooled._pooled_client is None
