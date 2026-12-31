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
            notifications_sync_configured=settings.github_notifications_configured,
        ),
        proxmox=IntegrationStatus(
            configured=settings.proxmox_configured,
            base_url=settings.proxmox_url,
            web_url=settings.proxmox_web_url or settings.proxmox_url,
        ),
        portainer=IntegrationStatus(
            configured=settings.portainer_configured,
            base_url=settings.portainer_url,
            web_url=settings.portainer_web_url or settings.portainer_url,
        ),
        truenas=IntegrationStatus(
            configured=settings.truenas_configured,
            base_url=settings.truenas_url,
            web_url=settings.truenas_web_url or settings.truenas_url,
        ),
        watchtower=IntegrationStatus(
            configured=settings.watchtower_configured,
            base_url=settings.watchtower_url,
        ),
        openrouter=IntegrationStatus(
            configured=settings.openrouter_configured,
            base_url=settings.openrouter_api_url if settings.openrouter_configured else None,
            web_url=settings.openrouter_web_url,
        ),
        host_systemd=IntegrationStatus(
            configured=settings.host_systemd_configured,
        ),
    )
