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
