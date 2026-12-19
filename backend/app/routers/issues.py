from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, status

from app.models import (
    ActionItem,
    ActionItemDetailResponse,
    ActionItemListResponse,
    CreateActionItemRequest,
    IssueLabel,
    UpdateActionItemRequest,
)
from app.services.github_client import GitHubClientError

router = APIRouter(prefix="/issues", tags=["issues"])


@router.get("", response_model=ActionItemListResponse)
async def list_issues(
    request: Request,
    state: Literal["open", "closed", "all"] = Query(default="open"),
    label: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> ActionItemListResponse:
    settings = request.app.state.settings
    github_client = request.app.state.github_client

    if not settings.github_configured:
        return ActionItemListResponse(
            items=[],
            configured=False,
            repo=settings.github_issues_repo,
            repo_url=github_client.repo_url,
            error="GitHub Issues integration is not configured. "
            "Set GITHUB_TOKEN and GITHUB_ISSUES_REPO.",
        )

    try:
        items = await github_client.list_issues(state=state, label=label or None, query=q)
    except GitHubClientError as exc:
        return ActionItemListResponse(
            items=[],
            configured=True,
            repo=settings.github_issues_repo,
            repo_url=github_client.repo_url,
            error=str(exc),
        )

    return ActionItemListResponse(
        items=items,
        configured=True,
        repo=settings.github_issues_repo,
        repo_url=github_client.repo_url,
        error=None,
    )


@router.get("/labels", response_model=list[IssueLabel])
async def list_labels(request: Request) -> list[IssueLabel]:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    if not settings.github_configured:
        return []
    try:
        return await github_client.list_labels()
    except GitHubClientError:
        return []


@router.get("/{number}", response_model=ActionItemDetailResponse)
async def get_issue_detail(number: int, request: Request) -> ActionItemDetailResponse:
    settings = request.app.state.settings
    github_client = request.app.state.github_client
    try:
        item, comments = await github_client.get_issue_detail(number)
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return ActionItemDetailResponse(
        item=item,
        comments=comments,
        repo=settings.github_issues_repo,
        repo_url=github_client.repo_url,
    )


@router.post("", response_model=ActionItem, status_code=status.HTTP_201_CREATED)
async def create_issue(payload: CreateActionItemRequest, request: Request) -> ActionItem:
    github_client = request.app.state.github_client
    try:
        return await github_client.create_issue(
            title=payload.title,
            body=payload.body,
            labels=payload.labels,
        )
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.patch("/{number}", response_model=ActionItem)
async def update_issue(
    number: int,
    payload: UpdateActionItemRequest,
    request: Request,
) -> ActionItem:
    github_client = request.app.state.github_client
    try:
        return await github_client.update_issue(
            number=number,
            state=payload.state,
            title=payload.title,
            body=payload.body,
            labels=payload.labels,
        )
    except GitHubClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
