from __future__ import annotations

from typing import Any

import httpx

from app.config import Settings
from app.models import ActionItem, IssueComment, IssueLabel


class GitHubClientError(Exception):
    """Sanitized error raised when communicating with GitHub Issues API."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _normalize_label(raw: dict[str, Any]) -> IssueLabel:
    return IssueLabel(
        name=str(raw.get("name") or ""),
        color=str(raw.get("color") or "64748b").lstrip("#"),
        description=raw.get("description") or None,
    )


def _normalize_issue(raw: dict[str, Any]) -> ActionItem:
    labels = [
        _normalize_label(lbl)
        for lbl in (raw.get("labels") or [])
        if isinstance(lbl, dict) and lbl.get("name")
    ]
    state = "closed" if raw.get("state") == "closed" else "open"
    user = raw.get("user") if isinstance(raw.get("user"), dict) else {}
    author = str(user["login"]) if user.get("login") else None
    return ActionItem(
        number=int(raw["number"]),
        title=str(raw.get("title") or ""),
        body=str(raw.get("body") or ""),
        state=state,
        html_url=str(raw.get("html_url") or ""),
        author=author,
        labels=labels,
        comments=int(raw.get("comments") or 0),
        created_at=str(raw.get("created_at") or ""),
        updated_at=str(raw.get("updated_at") or ""),
    )


def _normalize_comment(raw: dict[str, Any]) -> IssueComment:
    user = raw.get("user") if isinstance(raw.get("user"), dict) else {}
    return IssueComment(
        id=int(raw["id"]),
        author=str(user.get("login") or "unknown"),
        body=str(raw.get("body") or ""),
        html_url=str(raw.get("html_url") or ""),
        created_at=str(raw.get("created_at") or ""),
        updated_at=str(raw.get("updated_at") or ""),
    )


class GitHubIssuesClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport

    @property
    def repo_url(self) -> str | None:
        if not self.settings.github_issues_repo:
            return None
        return f"https://github.com/{self.settings.github_issues_repo}"

    def _ensure_configured(self) -> tuple[str, str]:
        if not self.settings.github_token or not self.settings.github_issues_repo:
            raise GitHubClientError(
                "GitHub Issues integration is not configured", status_code=503
            )
        return self.settings.github_token, self.settings.github_issues_repo

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "homelab-dashboard",
        }

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=10.0, transport=self._transport)

    def _handle_error_status(
        self, resp: httpx.Response, repo: str, not_found_msg: str = ""
    ) -> None:
        if resp.status_code == 404:
            raise GitHubClientError(
                not_found_msg or f"Repository '{repo}' not found or token lacks access",
                status_code=404 if not_found_msg else 502,
            )
        if resp.status_code in (401, 403):
            raise GitHubClientError(
                f"GitHub rejected access to '{repo}' (HTTP {resp.status_code}). "
                "Verify token permissions for Issues.",
                status_code=502,
            )
        if resp.status_code >= 400:
            raise GitHubClientError(
                f"GitHub API request failed (HTTP {resp.status_code})", status_code=502
            )

    async def list_issues(
        self,
        state: str = "open",
        label: str | None = None,
        query: str | None = None,
    ) -> list[ActionItem]:
        token, repo = self._ensure_configured()
        params: dict[str, Any] = {
            "state": state if state in ("open", "closed", "all") else "open",
            "per_page": 100,
            "sort": "updated",
            "direction": "desc",
        }
        if label:
            params["labels"] = label

        async with self._build_client() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{repo}/issues",
                    params=params,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, repo)
        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise GitHubClientError("Unexpected response format from GitHub API", status_code=502)

        items = [
            _normalize_issue(item)
            for item in raw_items
            if isinstance(item, dict) and "pull_request" not in item
        ]

        if query and query.strip():
            needle = query.strip().lower()
            items = [
                item
                for item in items
                if needle in item.title.lower()
                or needle in item.body.lower()
                or needle in f"#{item.number}"
                or any(needle in lbl.name.lower() for lbl in item.labels)
            ]
        return items

    async def get_issue_detail(self, number: int) -> tuple[ActionItem, list[IssueComment]]:
        token, repo = self._ensure_configured()
        async with self._build_client() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{repo}/issues/{number}",
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

            self._handle_error_status(
                resp, repo, not_found_msg=f"Issue #{number} not found in '{repo}'"
            )
            raw_issue = resp.json()
            if not isinstance(raw_issue, dict) or "pull_request" in raw_issue:
                raise GitHubClientError(f"Issue #{number} not found in '{repo}'", status_code=404)

            comments: list[IssueComment] = []
            try:
                c_resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{repo}/issues/{number}/comments",
                    params={"per_page": 100},
                    headers=self._headers(token),
                )
                if c_resp.status_code == 200:
                    raw_comments = c_resp.json()
                    if isinstance(raw_comments, list):
                        comments = [
                            _normalize_comment(c) for c in raw_comments if isinstance(c, dict)
                        ]
            except (httpx.HTTPError, ValueError):
                comments = []

        return _normalize_issue(raw_issue), comments

    async def list_labels(self) -> list[IssueLabel]:
        token, repo = self._ensure_configured()
        async with self._build_client() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{repo}/labels",
                    params={"per_page": 100},
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, repo)
        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise GitHubClientError("Unexpected response format from GitHub API", status_code=502)
        return [_normalize_label(item) for item in raw_items if isinstance(item, dict)]

    async def create_issue(
        self, title: str, body: str = "", labels: list[str] | None = None
    ) -> ActionItem:
        token, repo = self._ensure_configured()
        payload: dict[str, Any] = {"title": title.strip(), "body": body}
        if labels:
            payload["labels"] = labels

        async with self._build_client() as client:
            try:
                resp = await client.post(
                    f"{self.settings.github_api_url}/repos/{repo}/issues",
                    json=payload,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, repo)
        return _normalize_issue(resp.json())

    async def update_issue(
        self,
        number: int,
        state: str | None = None,
        title: str | None = None,
        body: str | None = None,
        labels: list[str] | None = None,
    ) -> ActionItem:
        token, repo = self._ensure_configured()
        payload: dict[str, Any] = {}
        if state is not None:
            payload["state"] = state
        if title is not None:
            payload["title"] = title.strip()
        if body is not None:
            payload["body"] = body
        if labels is not None:
            payload["labels"] = labels

        async with self._build_client() as client:
            try:
                resp = await client.patch(
                    f"{self.settings.github_api_url}/repos/{repo}/issues/{number}",
                    json=payload,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, repo)
        return _normalize_issue(resp.json())
