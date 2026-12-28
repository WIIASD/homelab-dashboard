from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.models import (
    PullRequestDetailResponse,
    PullRequestItem,
    PullRequestListResponse,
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

    needle = (q or "").strip().lower()
    if not needle:
        return base_response

    filtered_items = [pr for pr in base_response.items if _matches_query(pr, needle)]
    return base_response.model_copy(update={"items": filtered_items})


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
        return await github_client.get_pull_request_detail(
            number,
            repo=matched.full_name,
            repo_slug=matched.slug,
            repo_label=matched.label,
        )
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
