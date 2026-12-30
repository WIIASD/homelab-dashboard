from __future__ import annotations

import asyncio
import re
import time
from typing import Literal

from fastapi import APIRouter, Body, HTTPException, Query, Request, status

from app.models import (
    ActionItem,
    ActionItemDetailResponse,
    ActionItemListResponse,
    AddTrackedRepoRequest,
    AvailableGitHubRepo,
    CreateActionItemRequest,
    IssueLabel,
    IssueReadStateRequest,
    IssueReadStateResponse,
    MarkAllReadRequest,
    MarkAllReadResponse,
    ReorderTrackedReposRequest,
    TrackedIssueRepo,
    TrackedIssueRepoStatus,
    TrackedRepoListResponse,
    UpdateActionItemRequest,
    UpdateTrackedRepoRequest,
)
from app.services.github_client import GitHubClientError

router = APIRouter(prefix="/issues", tags=["issues"])

_FULL_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_REPO_ENRICH_CACHE_TTL_SECONDS = 30.0


def _get_repo_enrich_cache(
    request: Request,
) -> dict[str, tuple[float, bool | None, list[ActionItem]]]:
    cache = getattr(request.app.state, "issue_repo_enrich_cache", None)
    if cache is None:
        cache = {}
        request.app.state.issue_repo_enrich_cache = cache
    return cache


def _invalidate_repo_enrich_cache(request: Request, full_name: str | None = None) -> None:
    cache = getattr(request.app.state, "issue_repo_enrich_cache", None)
    if not cache:
        return
    if full_name is None:
        cache.clear()
    else:
        cache.pop(full_name.strip().lower(), None)


def _is_repo_notifications_enabled(request: Request, target_repo: str | None) -> bool:
    if not target_repo:
        return True
    entry = request.app.state.metadata_store.get_tracked_repo(target_repo)
    return entry.notifications_enabled if entry is not None else True


def _resolve_target_repo(request: Request, repo_ref: str | None) -> tuple[str | None, str | None]:
    settings = request.app.state.settings
    store = request.app.state.metadata_store
    if repo_ref and repo_ref.strip():
        entry = store.get_tracked_repo(repo_ref.strip())
        if entry is not None:
            return entry.full_name, entry.slug
        if _FULL_NAME_RE.match(repo_ref.strip()):
            raise HTTPException(
                status_code=404,
                detail=f"Repository '{repo_ref.strip()}' is not tracked",
            )
        raise HTTPException(
            status_code=404,
            detail=f"Tracked repository '{repo_ref.strip()}' not found",
        )
    default_entry = store.get_default_tracked_repo()
    if default_entry is not None:
        return default_entry.full_name, default_entry.slug
    return settings.github_issues_repo, None


async def _enrich_repo(
    request: Request,
    entry: TrackedIssueRepo,
    *,
    refresh: bool = False,
) -> TrackedIssueRepoStatus:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    repo_url = github_client.repo_url_for(entry.full_name) or f"https://github.com/{entry.full_name}"
    if not settings.github_token:
        return TrackedIssueRepoStatus(
            **entry.model_dump(),
            repo_url=repo_url,
            is_private=None,
            open_count=None,
            error="GitHub token is not configured.",
        )

    cache = _get_repo_enrich_cache(request)
    cache_key = entry.full_name.strip().lower()
    now = time.monotonic()

    is_private: bool | None = None
    open_count: int | None = None
    unread_count: int | None = None
    error: str | None = None
    open_items: list[ActionItem] | None = None

    if not refresh and cache_key in cache:
        expires_at, cached_private, cached_open_items = cache[cache_key]
        if now < expires_at:
            is_private = cached_private
            open_items = cached_open_items

    if open_items is None:
        try:
            info, fetched_items = await asyncio.gather(
                github_client.get_repo_info(entry.full_name),
                github_client.list_issues(state="open", repo=entry.full_name),
            )
            is_private = bool(info.get("private")) if "private" in info else None
            open_items = fetched_items
            cache[cache_key] = (
                time.monotonic() + _REPO_ENRICH_CACHE_TTL_SECONDS,
                is_private,
                open_items,
            )
        except GitHubClientError as exc:
            error = str(exc)

    if open_items is not None:
        open_count = len(open_items)
        if entry.notifications_enabled:
            annotated = request.app.state.metadata_store.annotate_issues(
                entry.full_name, open_items
            )
            unread_count = sum(1 for item in annotated if item.unread)
        else:
            unread_count = 0

    return TrackedIssueRepoStatus(
        **entry.model_dump(),
        repo_url=repo_url,
        is_private=is_private,
        open_count=open_count,
        unread_count=unread_count,
        error=error,
    )


@router.get("", response_model=ActionItemListResponse)
async def list_issues(
    request: Request,
    state: Literal["open", "closed", "all"] = Query(default="open"),
    label: list[str] | None = Query(default=None),
    labels: str | None = Query(default=None),
    q: str | None = Query(default=None),
    assignee: str | None = Query(default=None),
    repo: str | None = Query(default=None),
    sort: Literal["updated", "created", "comments"] = Query(default="updated"),
    direction: Literal["desc", "asc"] = Query(default="desc"),
) -> ActionItemListResponse:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    target_repo, repo_slug = _resolve_target_repo(request, repo)
    repo_url = github_client.repo_url_for(target_repo)

    if not settings.github_token or not target_repo:
        return ActionItemListResponse(
            items=[],
            configured=False,
            repo=target_repo,
            repo_slug=repo_slug,
            repo_url=repo_url,
            unread_count=0,
            error="GitHub Issues integration is not configured. "
            "Set GITHUB_TOKEN and GITHUB_ISSUES_REPOS (or GITHUB_ISSUES_REPO).",
        )

    combined_labels: list[str] = []
    if label:
        combined_labels.extend(label)
    if labels:
        combined_labels.append(labels)

    try:
        items = await github_client.list_issues(
            state=state,
            labels=combined_labels or None,
            query=q,
            assignee=assignee,
            repo=target_repo,
            sort=sort,
            direction=direction,
        )
    except GitHubClientError as exc:
        return ActionItemListResponse(
            items=[],
            configured=True,
            repo=target_repo,
            repo_slug=repo_slug,
            repo_url=repo_url,
            unread_count=0,
            error=str(exc),
        )

    await github_client.sync_notifications(request.app.state.metadata_store, force=False)
    if _is_repo_notifications_enabled(request, target_repo):
        items = request.app.state.metadata_store.annotate_issues(target_repo, items)
        unread_count = sum(1 for item in items if item.unread)
    else:
        unread_count = 0
    return ActionItemListResponse(
        items=items,
        configured=True,
        repo=target_repo,
        repo_slug=repo_slug,
        repo_url=repo_url,
        unread_count=unread_count,
        error=None,
    )


@router.get("/labels", response_model=list[IssueLabel])
async def list_labels(
    request: Request,
    repo: str | None = Query(default=None),
) -> list[IssueLabel]:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    target_repo, _ = _resolve_target_repo(request, repo)
    if not settings.github_token or not target_repo:
        return []
    try:
        return await github_client.list_labels(repo=target_repo)
    except GitHubClientError:
        return []


@router.get("/repos", response_model=TrackedRepoListResponse)
async def list_tracked_repos(
    request: Request,
    refresh: bool = Query(default=False, description="Bypass repository summary cache"),
) -> TrackedRepoListResponse:
    settings = request.app.state.settings
    store = request.app.state.metadata_store
    entries = store.list_tracked_repos()
    if not settings.github_token:
        return TrackedRepoListResponse(
            items=[
                TrackedIssueRepoStatus(
                    **e.model_dump(),
                    repo_url=f"https://github.com/{e.full_name}",
                )
                for e in entries
            ],
            configured=False,
            error="GitHub token is not configured.",
        )

    await request.app.state.github_client.sync_notifications(store, force=refresh)
    enriched = await asyncio.gather(*[_enrich_repo(request, e, refresh=refresh) for e in entries])
    return TrackedRepoListResponse(items=list(enriched), configured=True, error=None)


@router.get("/repos/available", response_model=list[AvailableGitHubRepo])
async def list_available_repos(request: Request) -> list[AvailableGitHubRepo]:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    store = request.app.state.metadata_store
    if not settings.github_token:
        raise HTTPException(status_code=503, detail="GitHub token is not configured.")
    try:
        raw_repos = await github_client.list_accessible_repos()
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    tracked_lower = {r.full_name.lower() for r in store.list_tracked_repos()}
    return [
        AvailableGitHubRepo(
            full_name=str(r["full_name"]),
            name=str(r.get("name") or str(r["full_name"]).split("/", 1)[-1]),
            private=bool(r.get("private")),
            open_issues_count=int(r.get("open_issues_count") or 0),
            already_tracked=str(r["full_name"]).lower() in tracked_lower,
        )
        for r in raw_repos
    ]


@router.post("/repos", response_model=TrackedIssueRepoStatus, status_code=status.HTTP_201_CREATED)
async def add_tracked_repo(
    payload: AddTrackedRepoRequest,
    request: Request,
) -> TrackedIssueRepoStatus:
    github_client = request.app.state.github_client
    store = request.app.state.metadata_store
    candidate = payload.full_name.strip()
    if not _FULL_NAME_RE.match(candidate):
        raise HTTPException(
            status_code=400,
            detail="Invalid repository name; expected 'owner/repo'.",
        )

    if store.get_tracked_repo(candidate) is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Repository '{candidate}' is already tracked.",
        )

    try:
        info = await github_client.get_repo_info(candidate)
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    canonical_name = str(info.get("full_name") or candidate)
    if store.get_tracked_repo(canonical_name) is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Repository '{canonical_name}' is already tracked.",
        )

    try:
        entry = store.add_tracked_repo(canonical_name, label=payload.label)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    _invalidate_repo_enrich_cache(request, canonical_name)
    return await _enrich_repo(request, entry, refresh=True)


@router.put("/repos/order", response_model=TrackedRepoListResponse)
async def reorder_tracked_repos(
    payload: ReorderTrackedReposRequest,
    request: Request,
) -> TrackedRepoListResponse:
    store = request.app.state.metadata_store
    try:
        reordered = store.reorder_tracked_repos(payload.slugs)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    settings = request.app.state.settings
    if not settings.github_token:
        return TrackedRepoListResponse(
            items=[
                TrackedIssueRepoStatus(
                    **e.model_dump(),
                    repo_url=f"https://github.com/{e.full_name}",
                )
                for e in reordered
            ],
            configured=False,
            error="GitHub token is not configured.",
        )

    enriched = await asyncio.gather(
        *[_enrich_repo(request, e, refresh=False) for e in reordered]
    )
    return TrackedRepoListResponse(items=list(enriched), configured=True, error=None)


@router.patch("/repos/{slug}", response_model=TrackedIssueRepoStatus)
async def update_tracked_repo(
    slug: str,
    payload: UpdateTrackedRepoRequest,
    request: Request,
) -> TrackedIssueRepoStatus:
    updated = request.app.state.metadata_store.update_tracked_repo_notifications(
        slug, payload.notifications_enabled
    )
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Tracked repository '{slug}' not found.")
    return await _enrich_repo(request, updated, refresh=False)


@router.delete("/repos/{slug}")
async def remove_tracked_repo(slug: str, request: Request) -> dict[str, object]:
    store = request.app.state.metadata_store
    removed = store.remove_tracked_repo(slug)
    if not removed:
        raise HTTPException(status_code=404, detail=f"Tracked repository '{slug}' not found.")
    _invalidate_repo_enrich_cache(request)
    return {"slug": slug, "deleted": True}


@router.post("/mark-all-read", response_model=MarkAllReadResponse)
async def mark_all_issues_read(
    request: Request,
    payload: MarkAllReadRequest | None = Body(default=None),
    repo: str | None = Query(default=None),
) -> MarkAllReadResponse:
    target_repo, _ = _resolve_target_repo(request, repo)
    if not target_repo:
        raise HTTPException(
            status_code=503, detail="GitHub Issues integration is not configured"
        )
    up_to = payload.up_to if payload is not None else None
    store = request.app.state.metadata_store
    read_all_before = store.mark_repo_all_read(target_repo, up_to=up_to)
    github_synced = await request.app.state.github_client.mark_repo_kind_notifications_read(
        store, repos=[target_repo], kind="issue"
    )
    return MarkAllReadResponse(
        repo=target_repo,
        read_all_before=read_all_before,
        github_synced=github_synced,
    )


@router.get("/{number}", response_model=ActionItemDetailResponse)
async def get_issue_detail(
    number: int,
    request: Request,
    repo: str | None = Query(default=None),
) -> ActionItemDetailResponse:
    github_client = request.app.state.github_client
    target_repo, repo_slug = _resolve_target_repo(request, repo)
    try:
        item, comments = await github_client.get_issue_detail(number, repo=target_repo)
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    if target_repo and _is_repo_notifications_enabled(request, target_repo):
        item = request.app.state.metadata_store.annotate_issue(target_repo, item)

    return ActionItemDetailResponse(
        item=item,
        comments=comments,
        repo=target_repo,
        repo_slug=repo_slug,
        repo_url=github_client.repo_url_for(target_repo),
    )


@router.post("/{number}/read", response_model=IssueReadStateResponse)
async def set_issue_read_state(
    number: int,
    request: Request,
    payload: IssueReadStateRequest | None = Body(default=None),
    repo: str | None = Query(default=None),
) -> IssueReadStateResponse:
    target_repo, _ = _resolve_target_repo(request, repo)
    if not target_repo:
        raise HTTPException(
            status_code=503, detail="GitHub Issues integration is not configured"
        )
    effective = payload if payload is not None else IssueReadStateRequest()
    store = request.app.state.metadata_store
    if effective.unread:
        last_read_at = store.mark_issue_unread(target_repo, number)
        return IssueReadStateResponse(
            repo=target_repo,
            number=number,
            unread=True,
            last_read_at=last_read_at,
        )
    last_read_at = store.mark_issue_read(
        target_repo, number, seen_updated_at=effective.seen_updated_at
    )
    github_synced = await request.app.state.github_client.mark_notification_thread_read(
        store, repo=target_repo, kind="issue", number=number
    )
    return IssueReadStateResponse(
        repo=target_repo,
        number=number,
        unread=False,
        last_read_at=last_read_at,
        github_synced=github_synced,
    )


@router.post("", response_model=ActionItem, status_code=status.HTTP_201_CREATED)
async def create_issue(
    payload: CreateActionItemRequest,
    request: Request,
    repo: str | None = Query(default=None),
) -> ActionItem:
    github_client = request.app.state.github_client
    target_repo, _ = _resolve_target_repo(request, repo)
    try:
        created = await github_client.create_issue(
            title=payload.title,
            body=payload.body,
            labels=payload.labels,
            repo=target_repo,
        )
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    _invalidate_repo_enrich_cache(request, target_repo)
    return created


@router.patch("/{number}", response_model=ActionItem)
async def update_issue(
    number: int,
    payload: UpdateActionItemRequest,
    request: Request,
    repo: str | None = Query(default=None),
) -> ActionItem:
    github_client = request.app.state.github_client
    target_repo, _ = _resolve_target_repo(request, repo)
    try:
        updated = await github_client.update_issue(
            number=number,
            state=payload.state,
            title=payload.title,
            body=payload.body,
            labels=payload.labels,
            repo=target_repo,
        )
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    _invalidate_repo_enrich_cache(request, target_repo)
    return updated
