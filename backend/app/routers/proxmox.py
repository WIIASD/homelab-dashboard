from __future__ import annotations

from fastapi import APIRouter, Query, Request

from app.models import ProxmoxOverviewResponse
from app.services.proxmox_client import ProxmoxClientError

router = APIRouter(prefix="/proxmox", tags=["proxmox"])


@router.get("/overview", response_model=ProxmoxOverviewResponse)
async def get_proxmox_overview(
    request: Request,
    refresh: bool = Query(default=False, description="Bypass cache and query Proxmox directly"),
) -> ProxmoxOverviewResponse:
    settings = request.app.state.settings
    client = request.app.state.proxmox_client

    if not settings.proxmox_configured:
        return ProxmoxOverviewResponse(
            nodes=[],
            guests=[],
            web_url=client.web_url,
            configured=False,
            error="Proxmox API is not configured. Set PROXMOX_HOST, PROXMOX_TOKEN_ID, "
            "and PROXMOX_TOKEN_SECRET.",
        )

    try:
        nodes, guests, cached, fetched_at = await client.get_overview(refresh=refresh)
    except ProxmoxClientError as exc:
        return ProxmoxOverviewResponse(
            nodes=[],
            guests=[],
            web_url=client.web_url,
            configured=True,
            error=str(exc),
        )

    return ProxmoxOverviewResponse(
        nodes=nodes,
        guests=guests,
        web_url=client.web_url,
        cached=cached,
        fetched_at=fetched_at,
        configured=True,
        error=None,
    )
