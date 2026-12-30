from __future__ import annotations

import asyncio
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING, Any, Literal

import httpx

from app.config import Settings

if TYPE_CHECKING:
    from app.db import MetadataStore
from app.models import (
    ActionItem,
    IssueAssignee,
    IssueComment,
    IssueLabel,
    PullRequestCheckRun,
    PullRequestChecksSummary,
    PullRequestCheckState,
    PullRequestDetailResponse,
    PullRequestFile,
    PullRequestItem,
    PullRequestReview,
    PullRequestReviewComment,
)

_REPO_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_NOTIF_NUMBER_RE = re.compile(r"/(\d+)$")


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


def _normalize_label_filters(
    label: str | None = None,
    labels: list[str] | str | None = None,
) -> list[str]:
    candidates: list[str] = []
    if label:
        candidates.append(label)
    if isinstance(labels, str):
        candidates.append(labels)
    elif labels:
        candidates.extend(labels)

    result: list[str] = []
    seen: set[str] = set()
    for raw in candidates:
        for part in str(raw).split(","):
            name = part.strip()
            if not name:
                continue
            key = name.lower()
            if key not in seen:
                seen.add(key)
                result.append(name)
    return result


def _normalize_assignees(raw: dict[str, Any]) -> list[IssueAssignee]:
    candidates: list[Any] = []
    raw_list = raw.get("assignees")
    if isinstance(raw_list, list) and raw_list:
        candidates.extend(raw_list)
    elif isinstance(raw.get("assignee"), dict):
        candidates.append(raw["assignee"])

    assignees: list[IssueAssignee] = []
    seen: set[str] = set()
    for entry in candidates:
        if not isinstance(entry, dict):
            continue
        login = str(entry.get("login") or "").strip()
        if not login:
            continue
        key = login.lower()
        if key in seen:
            continue
        seen.add(key)
        avatar = str(entry.get("avatar_url") or "").strip() or None
        html_url = str(entry.get("html_url") or "").strip() or None
        assignees.append(IssueAssignee(login=login, avatar_url=avatar, html_url=html_url))
    return assignees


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
        assignees=_normalize_assignees(raw),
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


_FAILED_CONCLUSIONS = frozenset(
    {"failure", "timed_out", "action_required", "startup_failure", "stale", "cancelled"}
)
_PASSED_CONCLUSIONS = frozenset({"success", "neutral", "skipped"})


def summarize_checks(
    check_runs_raw: list[dict[str, Any]] | None,
    workflow_runs_raw: list[dict[str, Any]] | None,
) -> PullRequestChecksSummary:
    """Summarize GitHub check-runs and Actions workflow runs into a unified status."""
    items: list[PullRequestCheckRun] = []
    seen_names: set[str] = set()

    if check_runs_raw:
        for run in check_runs_raw:
            if not isinstance(run, dict):
                continue
            name = str(run.get("name") or "check")
            status = str(run.get("status") or "queued").lower()
            raw_conc = run.get("conclusion")
            conclusion = str(raw_conc).lower() if raw_conc else None
            items.append(
                PullRequestCheckRun(
                    name=name,
                    status=status,
                    conclusion=conclusion,
                    html_url=str(run.get("html_url") or "") or None,
                    source="check_run",
                )
            )
            seen_names.add(name.lower())

        for wfr in workflow_runs_raw or []:
            if not isinstance(wfr, dict):
                continue
            raw_conc = wfr.get("conclusion")
            conclusion = str(raw_conc).lower() if raw_conc else None
            name = str(wfr.get("name") or "workflow")
            if conclusion == "action_required" and name.lower() not in seen_names:
                items.append(
                    PullRequestCheckRun(
                        name=name,
                        status=str(wfr.get("status") or "completed").lower(),
                        conclusion=conclusion,
                        html_url=str(wfr.get("html_url") or "") or None,
                        source="workflow_run",
                    )
                )
                seen_names.add(name.lower())
    else:
        for wfr in workflow_runs_raw or []:
            if not isinstance(wfr, dict):
                continue
            name = str(wfr.get("name") or "workflow")
            status = str(wfr.get("status") or "queued").lower()
            raw_conc = wfr.get("conclusion")
            conclusion = str(raw_conc).lower() if raw_conc else None
            items.append(
                PullRequestCheckRun(
                    name=name,
                    status=status,
                    conclusion=conclusion,
                    html_url=str(wfr.get("html_url") or "") or None,
                    source="workflow_run",
                )
            )

    passed = 0
    failed = 0
    pending = 0
    for item in items:
        if item.status != "completed" or not item.conclusion:
            pending += 1
        elif item.conclusion in _FAILED_CONCLUSIONS:
            failed += 1
        elif item.conclusion in _PASSED_CONCLUSIONS:
            passed += 1
        else:
            pending += 1

    total = len(items)
    state: PullRequestCheckState
    if total == 0:
        state = "unknown"
    elif failed > 0:
        state = "failure"
    elif pending > 0:
        state = "pending"
    elif passed > 0:
        state = "success"
    else:
        state = "neutral"

    return PullRequestChecksSummary(
        state=state,
        total=total,
        passed=passed,
        failed=failed,
        pending=pending,
        items=items,
    )


def _normalize_pull_request(
    raw: dict[str, Any],
    *,
    repo: str,
    repo_slug: str,
    repo_label: str,
    repo_url: str,
) -> PullRequestItem:
    labels = [
        _normalize_label(lbl)
        for lbl in (raw.get("labels") or [])
        if isinstance(lbl, dict) and lbl.get("name")
    ]
    merged_at = raw.get("merged_at") or None
    if merged_at:
        state = "merged"
    elif raw.get("state") == "closed":
        state = "closed"
    else:
        state = "open"

    user = raw.get("user") if isinstance(raw.get("user"), dict) else {}
    author = str(user["login"]) if user.get("login") else None
    head = raw.get("head") if isinstance(raw.get("head"), dict) else {}
    base = raw.get("base") if isinstance(raw.get("base"), dict) else {}
    head_repo = head.get("repo") if isinstance(head.get("repo"), dict) else {}
    base_repo = base.get("repo") if isinstance(base.get("repo"), dict) else {}
    is_private = (
        bool(base_repo["private"])
        if "private" in base_repo
        else (bool(head_repo["private"]) if "private" in head_repo else None)
    )

    return PullRequestItem(
        number=int(raw["number"]),
        title=str(raw.get("title") or ""),
        body=str(raw.get("body") or ""),
        state=state,  # type: ignore[arg-type]
        draft=bool(raw.get("draft")),
        html_url=str(raw.get("html_url") or ""),
        author=author,
        labels=labels,
        head_ref=str(head.get("ref") or ""),
        base_ref=str(base.get("ref") or ""),
        head_sha=str(head.get("sha") or ""),
        repo=repo,
        repo_slug=repo_slug,
        repo_label=repo_label,
        repo_url=repo_url,
        is_private=is_private,
        comments=int(raw.get("comments") or 0),
        review_comments=int(raw.get("review_comments") or 0),
        commits=int(raw["commits"]) if raw.get("commits") is not None else None,
        additions=int(raw["additions"]) if raw.get("additions") is not None else None,
        deletions=int(raw["deletions"]) if raw.get("deletions") is not None else None,
        changed_files=int(raw["changed_files"]) if raw.get("changed_files") is not None else None,
        mergeable=raw.get("mergeable") if isinstance(raw.get("mergeable"), bool) else None,
        mergeable_state=(
            str(raw["mergeable_state"]) if raw.get("mergeable_state") is not None else None
        ),
        created_at=str(raw.get("created_at") or ""),
        updated_at=str(raw.get("updated_at") or ""),
        merged_at=str(merged_at) if merged_at else None,
        closed_at=str(raw["closed_at"]) if raw.get("closed_at") else None,
    )


class GitHubIssuesClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._pooled_client: httpx.AsyncClient | None = None
        self._pooled_loop: asyncio.AbstractEventLoop | None = None
        self._notif_last_modified: str | None = None
        self._notif_next_poll_at: float = 0.0
        self._notif_threads: dict[tuple[str, str, int], tuple[str, bool]] = {}
        self._notif_last_error: str | None = None

    @property
    def repo_url(self) -> str | None:
        return self.repo_url_for(self.settings.github_issues_repo)

    def repo_url_for(self, repo: str | None) -> str | None:
        target = (repo or "").strip()
        if not target:
            return None
        return f"https://github.com/{target}"

    def _ensure_configured(self, repo: str | None = None) -> tuple[str, str]:
        target = (repo or self.settings.github_issues_repo or "").strip()
        if not self.settings.github_token or not target:
            raise GitHubClientError(
                "GitHub Issues integration is not configured", status_code=503
            )
        if not _REPO_NAME_RE.match(target):
            raise GitHubClientError(
                "Invalid repository name; expected 'owner/repo'", status_code=400
            )
        return self.settings.github_token, target

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "homelab-dashboard",
        }

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=10.0, transport=self._transport)

    @asynccontextmanager
    async def _client_scope(self) -> AsyncIterator[httpx.AsyncClient]:
        if self._transport is not None:
            async with self._build_client() as client:
                yield client
            return
        running_loop = asyncio.get_running_loop()
        if (
            self._pooled_client is None
            or self._pooled_client.is_closed
            or self._pooled_loop is not running_loop
        ):
            self._pooled_client = httpx.AsyncClient(
                timeout=10.0,
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
            self._pooled_loop = running_loop
        yield self._pooled_client

    async def aclose(self) -> None:
        if self._pooled_client is not None and not self._pooled_client.is_closed:
            await self._pooled_client.aclose()
        self._pooled_client = None
        self._pooled_loop = None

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
        labels: list[str] | str | None = None,
        query: str | None = None,
        assignee: str | None = None,
        repo: str | None = None,
        sort: str = "updated",
        direction: str = "desc",
    ) -> list[ActionItem]:
        token, target_repo = self._ensure_configured(repo)
        safe_sort = sort if sort in ("updated", "created", "comments") else "updated"
        safe_direction = direction if direction in ("desc", "asc") else "desc"
        params: dict[str, Any] = {
            "state": state if state in ("open", "closed", "all") else "open",
            "per_page": 100,
            "sort": safe_sort,
            "direction": safe_direction,
        }
        normalized_labels = _normalize_label_filters(label=label, labels=labels)
        if normalized_labels:
            params["labels"] = ",".join(normalized_labels)
        if assignee and assignee.strip():
            params["assignee"] = assignee.strip()

        async with self._client_scope() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/issues",
                    params=params,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, target_repo)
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
                or any(needle in a.login.lower() for a in item.assignees)
            ]
        return items

    async def get_issue_detail(
        self, number: int, repo: str | None = None
    ) -> tuple[ActionItem, list[IssueComment]]:
        token, target_repo = self._ensure_configured(repo)
        headers = self._headers(token)

        async def _fetch_issue(client: httpx.AsyncClient) -> httpx.Response:
            try:
                return await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/issues/{number}",
                    headers=headers,
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        async def _fetch_comments(client: httpx.AsyncClient) -> list[IssueComment]:
            try:
                c_resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/issues/{number}/comments",
                    params={"per_page": 100},
                    headers=headers,
                )
                if c_resp.status_code != 200:
                    return []
                raw_comments = c_resp.json()
                if not isinstance(raw_comments, list):
                    return []
                return [_normalize_comment(c) for c in raw_comments if isinstance(c, dict)]
            except (httpx.HTTPError, ValueError):
                return []

        async with self._client_scope() as client:
            resp, comments = await asyncio.gather(
                _fetch_issue(client),
                _fetch_comments(client),
            )

        self._handle_error_status(
            resp, target_repo, not_found_msg=f"Issue #{number} not found in '{target_repo}'"
        )
        raw_issue = resp.json()
        if not isinstance(raw_issue, dict) or "pull_request" in raw_issue:
            raise GitHubClientError(
                f"Issue #{number} not found in '{target_repo}'", status_code=404
            )

        return _normalize_issue(raw_issue), comments

    async def list_labels(self, repo: str | None = None) -> list[IssueLabel]:
        token, target_repo = self._ensure_configured(repo)
        async with self._client_scope() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/labels",
                    params={"per_page": 100},
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, target_repo)
        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise GitHubClientError("Unexpected response format from GitHub API", status_code=502)
        return [_normalize_label(item) for item in raw_items if isinstance(item, dict)]

    async def create_issue(
        self,
        title: str,
        body: str = "",
        labels: list[str] | None = None,
        repo: str | None = None,
    ) -> ActionItem:
        token, target_repo = self._ensure_configured(repo)
        payload: dict[str, Any] = {"title": title.strip(), "body": body}
        if labels:
            payload["labels"] = labels

        async with self._client_scope() as client:
            try:
                resp = await client.post(
                    f"{self.settings.github_api_url}/repos/{target_repo}/issues",
                    json=payload,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, target_repo)
        return _normalize_issue(resp.json())

    async def update_issue(
        self,
        number: int,
        state: str | None = None,
        title: str | None = None,
        body: str | None = None,
        labels: list[str] | None = None,
        repo: str | None = None,
    ) -> ActionItem:
        token, target_repo = self._ensure_configured(repo)
        payload: dict[str, Any] = {}
        if state is not None:
            payload["state"] = state
        if title is not None:
            payload["title"] = title.strip()
        if body is not None:
            payload["body"] = body
        if labels is not None:
            payload["labels"] = labels

        async with self._client_scope() as client:
            try:
                resp = await client.patch(
                    f"{self.settings.github_api_url}/repos/{target_repo}/issues/{number}",
                    json=payload,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, target_repo)
        return _normalize_issue(resp.json())

    async def get_repo_info(self, repo: str) -> dict[str, Any]:
        token, target_repo = self._ensure_configured(repo)
        async with self._client_scope() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}",
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, target_repo)
        raw = resp.json()
        if not isinstance(raw, dict):
            raise GitHubClientError("Unexpected response format from GitHub API", status_code=502)
        return raw

    async def list_accessible_repos(self) -> list[dict[str, Any]]:
        if not self.settings.github_token:
            raise GitHubClientError("GitHub token is not configured", status_code=503)
        async with self._client_scope() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/user/repos",
                    params={"per_page": 100, "sort": "updated"},
                    headers=self._headers(self.settings.github_token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, "user/repos")
        raw = resp.json()
        if not isinstance(raw, list):
            raise GitHubClientError("Unexpected response format from GitHub API", status_code=502)
        return [item for item in raw if isinstance(item, dict) and item.get("full_name")]

    async def list_pull_requests(
        self,
        *,
        state: str = "open",
        repo: str | None = None,
        repo_slug: str = "",
        repo_label: str = "",
        per_page: int = 30,
    ) -> list[PullRequestItem]:
        token, target_repo = self._ensure_configured(repo)
        params: dict[str, Any] = {
            "state": state if state in ("open", "closed", "all") else "open",
            "per_page": max(1, min(int(per_page), 100)),
            "sort": "updated",
            "direction": "desc",
        }
        async with self._client_scope() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/pulls",
                    params=params,
                    headers=self._headers(token),
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        self._handle_error_status(resp, target_repo)
        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise GitHubClientError("Unexpected response format from GitHub API", status_code=502)

        resolved_url = self.repo_url_for(target_repo) or f"https://github.com/{target_repo}"
        resolved_label = repo_label or target_repo.rsplit("/", 1)[-1]
        return [
            _normalize_pull_request(
                item,
                repo=target_repo,
                repo_slug=repo_slug or resolved_label.lower(),
                repo_label=resolved_label,
                repo_url=resolved_url,
            )
            for item in raw_items
            if isinstance(item, dict) and item.get("number") is not None
        ]

    async def get_commit_checks(self, repo: str, sha: str) -> PullRequestChecksSummary:
        if not sha:
            return PullRequestChecksSummary(state="unknown")
        try:
            token, target_repo = self._ensure_configured(repo)
        except GitHubClientError:
            return PullRequestChecksSummary(state="unknown")

        async def _fetch_check_runs(client: httpx.AsyncClient) -> list[dict[str, Any]]:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/commits/{sha}/check-runs",
                    params={"per_page": 50},
                    headers=self._headers(token),
                )
                if resp.status_code != 200:
                    return []
                payload = resp.json()
                runs = payload.get("check_runs") if isinstance(payload, dict) else []
                return [r for r in (runs or []) if isinstance(r, dict)]
            except (httpx.HTTPError, ValueError):
                return []

        async def _fetch_workflow_runs(client: httpx.AsyncClient) -> list[dict[str, Any]]:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/actions/runs",
                    params={"head_sha": sha, "per_page": 20},
                    headers=self._headers(token),
                )
                if resp.status_code != 200:
                    return []
                payload = resp.json()
                runs = payload.get("workflow_runs") if isinstance(payload, dict) else []
                return [r for r in (runs or []) if isinstance(r, dict)]
            except (httpx.HTTPError, ValueError):
                return []

        async with self._client_scope() as client:
            check_runs, workflow_runs = await asyncio.gather(
                _fetch_check_runs(client),
                _fetch_workflow_runs(client),
            )
        return summarize_checks(check_runs, workflow_runs)

    async def get_pull_request_detail(
        self,
        number: int,
        *,
        repo: str,
        repo_slug: str,
        repo_label: str,
    ) -> PullRequestDetailResponse:
        token, target_repo = self._ensure_configured(repo)
        headers = self._headers(token)

        async def _fetch_pr(client: httpx.AsyncClient) -> httpx.Response:
            try:
                return await client.get(
                    f"{self.settings.github_api_url}/repos/{target_repo}/pulls/{number}",
                    headers=headers,
                )
            except httpx.HTTPError as exc:
                raise GitHubClientError("Unable to reach GitHub API", status_code=502) from exc

        async def _fetch_list(client: httpx.AsyncClient, path: str) -> list[dict[str, Any]]:
            try:
                sub = await client.get(
                    f"{self.settings.github_api_url}{path}",
                    params={"per_page": 100},
                    headers=headers,
                )
                if sub.status_code != 200:
                    return []
                data = sub.json()
                if not isinstance(data, list):
                    return []
                return [d for d in data if isinstance(d, dict)]
            except (httpx.HTTPError, ValueError):
                return []

        async with self._client_scope() as client:
            resp, raw_files, raw_comments, raw_reviews, raw_review_comments = await asyncio.gather(
                _fetch_pr(client),
                _fetch_list(client, f"/repos/{target_repo}/pulls/{number}/files"),
                _fetch_list(client, f"/repos/{target_repo}/issues/{number}/comments"),
                _fetch_list(client, f"/repos/{target_repo}/pulls/{number}/reviews"),
                _fetch_list(client, f"/repos/{target_repo}/pulls/{number}/comments"),
            )

        self._handle_error_status(
            resp,
            target_repo,
            not_found_msg=f"Pull request #{number} not found in '{target_repo}'",
        )
        raw_pr = resp.json()
        if not isinstance(raw_pr, dict) or raw_pr.get("number") is None:
            raise GitHubClientError(
                f"Pull request #{number} not found in '{target_repo}'", status_code=404
            )

        resolved_url = self.repo_url_for(target_repo) or f"https://github.com/{target_repo}"
        pr_item = _normalize_pull_request(
            raw_pr,
            repo=target_repo,
            repo_slug=repo_slug,
            repo_label=repo_label,
            repo_url=resolved_url,
        )
        checks = await self.get_commit_checks(target_repo, pr_item.head_sha)

        pr_item = pr_item.model_copy(update={"checks": checks})

        files = [
            PullRequestFile(
                filename=str(f.get("filename") or ""),
                status=str(f.get("status") or "modified"),
                additions=int(f.get("additions") or 0),
                deletions=int(f.get("deletions") or 0),
                changes=int(f.get("changes") or 0),
                previous_filename=str(f["previous_filename"])
                if f.get("previous_filename")
                else None,
                blob_url=str(f["blob_url"]) if f.get("blob_url") else None,
            )
            for f in raw_files
            if f.get("filename")
        ]

        comments = [_normalize_comment(c) for c in raw_comments if c.get("id") is not None]

        reviews: list[PullRequestReview] = []
        for rv in raw_reviews:
            rv_state = str(rv.get("state") or "COMMENTED").upper()
            rv_body = str(rv.get("body") or "")
            if rv_state == "COMMENTED" and not rv_body.strip():
                continue
            rv_user = rv.get("user") if isinstance(rv.get("user"), dict) else {}
            reviews.append(
                PullRequestReview(
                    id=int(rv.get("id") or 0),
                    author=str(rv_user.get("login") or "unknown"),
                    state=rv_state,
                    body=rv_body,
                    html_url=str(rv.get("html_url") or ""),
                    submitted_at=str(rv.get("submitted_at") or ""),
                )
            )

        review_comments: list[PullRequestReviewComment] = []
        for rc in raw_review_comments:
            if rc.get("id") is None:
                continue
            rc_user = rc.get("user") if isinstance(rc.get("user"), dict) else {}
            line_raw = rc.get("line") or rc.get("original_line")
            review_comments.append(
                PullRequestReviewComment(
                    id=int(rc["id"]),
                    author=str(rc_user.get("login") or "unknown"),
                    body=str(rc.get("body") or ""),
                    path=str(rc.get("path") or ""),
                    line=int(line_raw) if isinstance(line_raw, int) else None,
                    html_url=str(rc.get("html_url") or ""),
                    created_at=str(rc.get("created_at") or ""),
                )
            )

        return PullRequestDetailResponse(
            item=pr_item,
            checks=checks,
            files=files,
            comments=comments,
            reviews=reviews,
            review_comments=review_comments,
        )

    async def sync_notifications(
        self,
        store: MetadataStore,
        *,
        force: bool = False,
    ) -> dict[str, Any]:
        token = self.settings.github_notifications_token
        if not token:
            return {"synced": False, "updated": 0, "error": None}

        now = time.monotonic()
        if not force and now < self._notif_next_poll_at:
            return {"synced": False, "updated": 0, "error": self._notif_last_error}

        headers = self._headers(token)
        if self._notif_last_modified:
            headers["If-Modified-Since"] = self._notif_last_modified

        async with self._client_scope() as client:
            try:
                resp = await client.get(
                    f"{self.settings.github_api_url}/notifications",
                    params={"all": "true", "per_page": 100},
                    headers=headers,
                )
            except httpx.HTTPError:
                self._notif_last_error = "Unable to reach GitHub Notifications API"
                self._notif_next_poll_at = time.monotonic() + 60
                return {"synced": False, "updated": 0, "error": self._notif_last_error}

        poll_header = resp.headers.get("X-Poll-Interval")
        try:
            poll_interval = int(poll_header) if poll_header else 60
        except ValueError:
            poll_interval = 60
        poll_interval = max(30, min(poll_interval, 300))
        self._notif_next_poll_at = time.monotonic() + poll_interval

        if resp.status_code == 304:
            self._notif_last_error = None
            return {"synced": True, "updated": 0, "error": None}

        if resp.status_code in (401, 403):
            self._notif_last_error = (
                f"GitHub Notifications API rejected access (HTTP {resp.status_code}). "
                "Verify classic PAT notifications scope."
            )
            return {"synced": False, "updated": 0, "error": self._notif_last_error}

        if resp.status_code >= 400:
            self._notif_last_error = (
                f"GitHub Notifications API request failed (HTTP {resp.status_code})"
            )
            return {"synced": False, "updated": 0, "error": self._notif_last_error}

        try:
            raw_items = resp.json()
        except ValueError:
            self._notif_last_error = "Unexpected response format from GitHub Notifications API"
            return {"synced": False, "updated": 0, "error": self._notif_last_error}

        if not isinstance(raw_items, list):
            self._notif_last_error = "Unexpected response format from GitHub Notifications API"
            return {"synced": False, "updated": 0, "error": self._notif_last_error}

        last_modified = resp.headers.get("Last-Modified")
        if last_modified:
            self._notif_last_modified = last_modified

        new_threads: dict[tuple[str, str, int], tuple[str, bool]] = {}
        updated = 0
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            thread_id = str(item.get("id") or "").strip()
            subject = item.get("subject") if isinstance(item.get("subject"), dict) else {}
            subject_type = subject.get("type")
            kind: Literal["issue", "pr"] | None = None
            if subject_type == "Issue":
                kind = "issue"
            elif subject_type == "PullRequest":
                kind = "pr"
            if kind is None:
                continue

            subject_url = str(subject.get("url") or "")
            num_match = _NOTIF_NUMBER_RE.search(subject_url)
            repository = item.get("repository") if isinstance(item.get("repository"), dict) else {}
            repo_full_name = str(repository.get("full_name") or "").strip()
            if not thread_id or not num_match or not repo_full_name:
                continue

            number = int(num_match.group(1))
            unread = bool(item.get("unread"))
            new_threads[(repo_full_name.lower(), kind, number)] = (thread_id, unread)
            if not unread:
                read_at = str(item["last_read_at"]) if item.get("last_read_at") else None
                if store.sync_external_read(kind, repo_full_name, number, read_at):
                    updated += 1

        self._notif_threads = new_threads
        self._notif_last_error = None
        return {"synced": True, "updated": updated, "error": None}

    async def _patch_notification_thread(
        self,
        client: httpx.AsyncClient,
        thread_id: str,
    ) -> bool:
        token = self.settings.github_notifications_token
        if not token:
            return False
        try:
            resp = await client.patch(
                f"{self.settings.github_api_url}/notifications/threads/{thread_id}",
                headers=self._headers(token),
            )
        except httpx.HTTPError:
            self._notif_last_error = "Unable to reach GitHub Notifications API"
            return False
        if resp.status_code in (200, 204, 205):
            return True
        self._notif_last_error = (
            f"GitHub Notifications API rejected thread update (HTTP {resp.status_code})"
        )
        return False

    async def mark_notification_thread_read(
        self,
        store: MetadataStore,
        *,
        repo: str,
        kind: Literal["issue", "pr"],
        number: int,
    ) -> bool:
        if not self.settings.github_notifications_token:
            return False
        key = (repo.strip().lower(), kind, number)
        if key not in self._notif_threads:
            await self.sync_notifications(store, force=True)
        entry = self._notif_threads.get(key)
        if entry is None:
            return False
        thread_id, unread = entry
        if not unread:
            return False
        async with self._client_scope() as client:
            ok = await self._patch_notification_thread(client, thread_id)
        if ok:
            self._notif_threads[key] = (thread_id, False)
        return ok

    async def mark_repo_kind_notifications_read(
        self,
        store: MetadataStore,
        *,
        repos: list[str],
        kind: Literal["issue", "pr"],
    ) -> bool:
        if not self.settings.github_notifications_token or not repos:
            return False
        await self.sync_notifications(store, force=True)
        repo_set = {r.strip().lower() for r in repos if r.strip()}
        targets = [
            (key, thread_id)
            for key, (thread_id, unread) in self._notif_threads.items()
            if unread and key[0] in repo_set and key[1] == kind
        ]
        if not targets:
            return False

        sem = asyncio.Semaphore(6)
        synced_any = False
        async with self._client_scope() as client:

            async def _mark_one(
                key: tuple[str, str, int], thread_id: str
            ) -> tuple[tuple[str, str, int], str, bool]:
                async with sem:
                    ok = await self._patch_notification_thread(client, thread_id)
                    return key, thread_id, ok

            results = await asyncio.gather(*[_mark_one(k, tid) for k, tid in targets])
        for key, thread_id, ok in results:
            if ok:
                self._notif_threads[key] = (thread_id, False)
                synced_any = True
        return synced_any
