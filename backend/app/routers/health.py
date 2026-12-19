from __future__ import annotations

from fastapi import APIRouter, Request

from app.models import HealthResponse, IntegrationStatus

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def get_health(request: Request) -> HealthResponse:
    settings = request.app.state.settings
    return HealthResponse(
        status="ok",
        npm=IntegrationStatus(
            configured=settings.npm_configured,
            base_url=settings.npm_base_url,
        ),
        github=IntegrationStatus(
            configured=settings.github_configured,
            repo=settings.github_issues_repo,
        ),
    )
