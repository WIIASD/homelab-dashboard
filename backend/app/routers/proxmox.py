from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.models import (
    ProxmoxGuestDetailResponse,
    ProxmoxNodeDetailResponse,
    ProxmoxOverviewResponse,
)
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


@router.get("/nodes/{node}", response_model=ProxmoxNodeDetailResponse)
async def get_proxmox_node_detail(node: str, request: Request) -> ProxmoxNodeDetailResponse:
    client = request.app.state.proxmox_client
    try:
        return await client.get_node_detail(node)
    except ProxmoxClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/nodes/{node}/{guest_type}/{vmid}", response_model=ProxmoxGuestDetailResponse)
async def get_proxmox_guest_detail(
    node: str,
    guest_type: Literal["qemu", "lxc"],
    vmid: int,
    request: Request,
) -> ProxmoxGuestDetailResponse:
    client = request.app.state.proxmox_client
    try:
        return await client.get_guest_detail(node=node, guest_type=guest_type, vmid=vmid)
    except ProxmoxClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
