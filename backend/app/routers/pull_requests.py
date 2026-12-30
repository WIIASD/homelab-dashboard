from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Body, HTTPException, Query, Request

from app.db import MetadataStore
from app.models import (
    IssueReadStateRequest,
    MarkAllReadRequest,
    PullRequestDetailResponse,
    PullRequestItem,
    PullRequestListResponse,
    PullRequestMarkAllReadResponse,
    PullRequestReadStateResponse,
    PullRequestRepoSummary,
    TrackedIssueRepo,
)
from app.services.github_client import GitHubClientError

router = APIRouter(prefix="/prs", tags=["pull-requests"])

_PR_CACHE_TTL_SECONDS = 30.0
_MAX_ENRICH_OPEN_CHECKS = 15


def _get_cache(request: Request) -> dict[tuple[str, str], tuple[float, PullRequestListResponse]]:
    cache = getattr(request.app.state, "pr_list_cache", None)
    if cache is None:
        cache = {}
        request.app.state.pr_list_cache = cache
    return cache


def _resolve_repos(request: Request) -> list[TrackedIssueRepo]:
    store = request.app.state.metadata_store
    settings = request.app.state.settings
    entries = store.list_tracked_repos()
    if entries:
        return entries
    if settings.github_issues_repo:
        return [
            TrackedIssueRepo(
                slug="default",
                full_name=settings.github_issues_repo,
                label=settings.github_issues_repo.rsplit("/", 1)[-1],
                is_default=True,
                sort_order=0,
                created_at="",
            )
        ]
    return []


def _matches_query(pr: PullRequestItem, needle: str) -> bool:
    if not needle:
        return True
    haystack = " ".join(
        [
            pr.title,
            f"#{pr.number}",
            pr.repo,
            pr.repo_label,
            pr.author or "",
            pr.head_ref,
            pr.base_ref,
            *[lbl.name for lbl in pr.labels],
        ]
    ).lower()
    return needle in haystack


def _annotate_pr_list(
    store: MetadataStore,
    response: PullRequestListResponse,
    tracked_repos: list[TrackedIssueRepo],
) -> PullRequestListResponse:
    notif_by_slug = {entry.slug: entry.notifications_enabled for entry in tracked_repos}
    annotated_raw = store.annotate_pull_requests(response.items)
    final_items = [
        pr.model_copy(update={"unread": False})
        if not notif_by_slug.get(pr.repo_slug, True)
        else pr
        for pr in annotated_raw
    ]
    unread_by_slug: dict[str, int] = {}
    for pr in final_items:
        if pr.unread:
            unread_by_slug[pr.repo_slug] = unread_by_slug.get(pr.repo_slug, 0) + 1
    repo_order = {entry.slug: idx for idx, entry in enumerate(tracked_repos)}
    updated_repos = [
        summary.model_copy(
            update={
                "unread_count": unread_by_slug.get(summary.slug, 0),
                "notifications_enabled": notif_by_slug.get(summary.slug, True),
            }
        )
        for summary in response.repos
    ]
    updated_repos.sort(key=lambda summary: repo_order.get(summary.slug, len(repo_order)))
    total_unread = sum(1 for pr in final_items if pr.unread)
    return response.model_copy(
        update={
            "items": final_items,
            "repos": updated_repos,
            "unread_count": total_unread,
        }
    )


@router.get("", response_model=PullRequestListResponse)
async def list_pull_requests(
    request: Request,
    state: Literal["open", "closed", "all"] = Query(default="open"),
    repo: str | None = Query(default=None),
    q: str | None = Query(default=None),
    refresh: bool = Query(default=False, description="Bypass PR list cache"),
) -> PullRequestListResponse:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    all_repos = _resolve_repos(request)

    if not settings.github_token or not all_repos:
        return PullRequestListResponse(configured=False)

    selected_slug = "all"
    target_repos = all_repos
    if repo and repo.strip() and repo.strip().lower() != "all":
        ref = repo.strip()
        matched = next(
            (
                entry
                for entry in all_repos
                if entry.slug.lower() == ref.lower() or entry.full_name.lower() == ref.lower()
            ),
            None,
        )
        if matched is None:
            raise HTTPException(status_code=404, detail=f"Tracked repository '{ref}' not found")
        selected_slug = matched.slug
        target_repos = [matched]

    cache_key = (state, selected_slug)
    cache = _get_cache(request)
    now = time.monotonic()

    base_response: PullRequestListResponse | None = None
    if not refresh and cache_key in cache:
        expires_at, cached_payload = cache[cache_key]
        if now < expires_at:
            base_response = cached_payload.model_copy(update={"cached": True})

    if base_response is None:
        async def _fetch_repo_prs(
            entry: TrackedIssueRepo,
        ) -> tuple[list[PullRequestItem], PullRequestRepoSummary, str | None]:
            repo_url = (
                github_client.repo_url_for(entry.full_name)
                or f"https://github.com/{entry.full_name}"
            )
            try:
                prs = await github_client.list_pull_requests(
                    state=state,
                    repo=entry.full_name,
                    repo_slug=entry.slug,
                    repo_label=entry.label,
                )
            except GitHubClientError as exc:
                err_msg = f"{entry.label}: {exc}"
                return (
                    [],
                    PullRequestRepoSummary(
                        slug=entry.slug,
                        full_name=entry.full_name,
                        label=entry.label,
                        repo_url=repo_url,
                        open_count=0,
                        pr_count=0,
                        error=str(exc),
                    ),
                    err_msg,
                )

            open_count = sum(1 for pr in prs if pr.state == "open")
            return (
                prs,
                PullRequestRepoSummary(
                    slug=entry.slug,
                    full_name=entry.full_name,
                    label=entry.label,
                    repo_url=repo_url,
                    open_count=open_count,
                    pr_count=len(prs),
                    error=None,
                ),
                None,
            )

        results = await asyncio.gather(*[_fetch_repo_prs(entry) for entry in target_repos])
        merged_prs: list[PullRequestItem] = []
        repo_summaries: list[PullRequestRepoSummary] = []
        errors: list[str] = []

        for prs, summary, err in results:
            merged_prs.extend(prs)
            repo_summaries.append(summary)
            if err:
                errors.append(err)

        merged_prs.sort(key=lambda pr: pr.updated_at or "", reverse=True)

        # Enrich CI checks for the most recently updated open PRs
        open_targets = [pr for pr in merged_prs if pr.state == "open" and pr.head_sha][
            :_MAX_ENRICH_OPEN_CHECKS
        ]
        if open_targets:
            sem = asyncio.Semaphore(6)

            async def _enrich(pr: PullRequestItem) -> tuple[tuple[str, int], object]:
                async with sem:
                    summary = await github_client.get_commit_checks(pr.repo, pr.head_sha)
                    return (pr.repo_slug, pr.number), summary

            check_results = await asyncio.gather(*[_enrich(pr) for pr in open_targets])
            check_map = {key: summary for key, summary in check_results}
            merged_prs = [
                pr.model_copy(update={"checks": check_map[(pr.repo_slug, pr.number)]})
                if (pr.repo_slug, pr.number) in check_map
                else pr
                for pr in merged_prs
            ]

        open_total = sum(1 for pr in merged_prs if pr.state == "open")
        base_response = PullRequestListResponse(
            items=merged_prs,
            repos=repo_summaries,
            open_total=open_total,
            configured=True,
            errors=errors,
            cached=False,
            fetched_at=datetime.now(timezone.utc).isoformat(),
        )
        cache[cache_key] = (time.monotonic() + _PR_CACHE_TTL_SECONDS, base_response)

    await github_client.sync_notifications(request.app.state.metadata_store, force=refresh)
    annotated_response = _annotate_pr_list(
        request.app.state.metadata_store, base_response, all_repos
    )
    needle = (q or "").strip().lower()
    if not needle:
        return annotated_response

    filtered_items = [pr for pr in annotated_response.items if _matches_query(pr, needle)]
    return annotated_response.model_copy(
        update={
            "items": filtered_items,
            "unread_count": sum(1 for pr in filtered_items if pr.unread),
        }
    )


@router.post("/mark-all-read", response_model=PullRequestMarkAllReadResponse)
async def mark_all_pull_requests_read(
    request: Request,
    payload: MarkAllReadRequest | None = Body(default=None),
    repo: str | None = Query(default=None),
) -> PullRequestMarkAllReadResponse:
    settings = request.app.state.settings
    all_repos = _resolve_repos(request)
    if not settings.github_token or not all_repos:
        raise HTTPException(
            status_code=503, detail="GitHub integration is not configured"
        )

    targets: list[str]
    if repo and repo.strip() and repo.strip().lower() != "all":
        ref = repo.strip()
        matched = next(
            (
                entry
                for entry in all_repos
                if entry.slug.lower() == ref.lower() or entry.full_name.lower() == ref.lower()
            ),
            None,
        )
        if matched is None:
            raise HTTPException(status_code=404, detail=f"Tracked repository '{ref}' not found")
        targets = [matched.full_name]
    else:
        targets = [entry.full_name for entry in all_repos]

    up_to = payload.up_to if payload is not None else None
    store = request.app.state.metadata_store
    read_all_before = store.mark_pr_repos_all_read(targets, up_to=up_to)
    github_synced = await request.app.state.github_client.mark_repo_kind_notifications_read(
        store, repos=targets, kind="pr"
    )
    return PullRequestMarkAllReadResponse(
        repos=targets,
        read_all_before=read_all_before,
        github_synced=github_synced,
    )


@router.get("/{repo_slug}/{number}", response_model=PullRequestDetailResponse)
async def get_pull_request_detail(
    repo_slug: str,
    number: int,
    request: Request,
) -> PullRequestDetailResponse:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    all_repos = _resolve_repos(request)

    if not settings.github_token or not all_repos:
        raise HTTPException(
            status_code=503, detail="GitHub integration is not configured"
        )

    matched = next(
        (entry for entry in all_repos if entry.slug.lower() == repo_slug.strip().lower()),
        None,
    )
    if matched is None:
        raise HTTPException(
            status_code=404, detail=f"Tracked repository '{repo_slug}' not found"
        )

    try:
        detail = await github_client.get_pull_request_detail(
            number,
            repo=matched.full_name,
            repo_slug=matched.slug,
            repo_label=matched.label,
        )
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    if matched.notifications_enabled:
        annotated_item = request.app.state.metadata_store.annotate_pull_request(detail.item)
        return detail.model_copy(update={"item": annotated_item})
    return detail


@router.post("/{repo_slug}/{number}/read", response_model=PullRequestReadStateResponse)
async def set_pull_request_read_state(
    repo_slug: str,
    number: int,
    request: Request,
    payload: IssueReadStateRequest | None = Body(default=None),
) -> PullRequestReadStateResponse:
    settings = request.app.state.settings
    all_repos = _resolve_repos(request)

    if not settings.github_token or not all_repos:
        raise HTTPException(
            status_code=503, detail="GitHub integration is not configured"
        )

    matched = next(
        (entry for entry in all_repos if entry.slug.lower() == repo_slug.strip().lower()),
        None,
    )
    if matched is None:
        raise HTTPException(
            status_code=404, detail=f"Tracked repository '{repo_slug}' not found"
        )

    effective = payload if payload is not None else IssueReadStateRequest()
    store = request.app.state.metadata_store
    if effective.unread:
        last_read_at = store.mark_pr_unread(matched.full_name, number)
        return PullRequestReadStateResponse(
            repo=matched.full_name,
            repo_slug=matched.slug,
            number=number,
            unread=True,
            last_read_at=last_read_at,
        )

    last_read_at = store.mark_pr_read(
        matched.full_name, number, seen_updated_at=effective.seen_updated_at
    )
    github_synced = await request.app.state.github_client.mark_notification_thread_read(
        store, repo=matched.full_name, kind="pr", number=number
    )
    return PullRequestReadStateResponse(
        repo=matched.full_name,
        repo_slug=matched.slug,
        number=number,
        unread=False,
        last_read_at=last_read_at,
        github_synced=github_synced,
    )
