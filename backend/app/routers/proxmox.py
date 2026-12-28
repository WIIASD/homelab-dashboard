from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.models import (
    ProxmoxGuestDetailResponse,
    ProxmoxNodeDetailResponse,
    ProxmoxOverviewResponse,
    TrueNasSummary,
)
from app.services.host_meminfo import read_linux_disk_usage, read_linux_meminfo
from app.services.proxmox_client import ProxmoxClientError
from app.services.truenas_client import TrueNasClientError

router = APIRouter(prefix="/proxmox", tags=["proxmox"])


async def _safe_truenas_summary(request: Request, refresh: bool = False) -> TrueNasSummary | None:
    settings = request.app.state.settings
    if not settings.truenas_configured:
        return None
    tn_client = request.app.state.truenas_client
    try:
        return await tn_client.get_summary(refresh=refresh)
    except TrueNasClientError as exc:
        return TrueNasSummary(web_url=tn_client.web_url, error=str(exc))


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

    host_mem = (
        read_linux_meminfo(settings.host_proc_meminfo_path)
        if settings.host_proxmox_vmid is not None
        else None
    )
    host_disk = (
        read_linux_disk_usage(settings.host_disk_path)
        if settings.host_proxmox_vmid is not None
        else None
    )
    tn_summary = (
        await _safe_truenas_summary(request, refresh=refresh)
        if settings.truenas_proxmox_vmid is not None
        else None
    )

    enriched_guests = []
    for guest in guests:
        updates: dict = {}
        if host_mem is not None and guest.vmid == settings.host_proxmox_vmid:
            updates["memory_breakdown"] = host_mem
        if host_disk is not None and guest.vmid == settings.host_proxmox_vmid:
            updates["disk_usage"] = host_disk
            updates["disk_used"] = host_disk.used
        if tn_summary is not None and guest.vmid == settings.truenas_proxmox_vmid:
            updates["truenas_summary"] = tn_summary
            if tn_summary.memory is not None:
                updates["memory_breakdown"] = tn_summary.memory
        enriched_guests.append(guest.model_copy(update=updates) if updates else guest)

    return ProxmoxOverviewResponse(
        nodes=nodes,
        guests=enriched_guests,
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
    settings = request.app.state.settings
    client = request.app.state.proxmox_client
    try:
        detail = await client.get_guest_detail(node=node, guest_type=guest_type, vmid=vmid)
    except ProxmoxClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    updates: dict = {}
    if settings.host_proxmox_vmid is not None and vmid == settings.host_proxmox_vmid:
        host_mem = read_linux_meminfo(settings.host_proc_meminfo_path)
        if host_mem is not None:
            updates["memory_breakdown"] = host_mem
        host_disk = read_linux_disk_usage(settings.host_disk_path)
        if host_disk is not None:
            updates["disk_usage"] = host_disk
            updates["guest"] = detail.guest.model_copy(
                update={"disk_usage": host_disk, "disk_used": host_disk.used}
            )

    if settings.truenas_proxmox_vmid is not None and vmid == settings.truenas_proxmox_vmid:
        tn_summary = await _safe_truenas_summary(request, refresh=False)
        if tn_summary is not None:
            updates["truenas"] = tn_summary
            if tn_summary.memory is not None:
                updates["memory_breakdown"] = tn_summary.memory

    return detail.model_copy(update=updates) if updates else detail
