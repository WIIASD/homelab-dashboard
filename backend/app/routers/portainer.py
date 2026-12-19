from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.models import (
    ContainerActionResponse,
    ContainerLogsResponse,
    ContainerSummary,
    PortainerContainerListResponse,
)
from app.services.portainer_client import PortainerClientError

router = APIRouter(prefix="/portainer", tags=["portainer"])


@router.get("/containers", response_model=PortainerContainerListResponse)
async def list_containers(request: Request) -> PortainerContainerListResponse:
    settings = request.app.state.settings
    client = request.app.state.portainer_client

    if not settings.portainer_configured:
        return PortainerContainerListResponse(
            items=[],
            summary=ContainerSummary(),
            web_url=client.web_url,
            configured=False,
            error="Portainer API is not configured. Set PORTAINER_URL and PORTAINER_API_KEY.",
        )

    try:
        items, summary, endpoint_id, fetched_at = await client.list_containers()
    except PortainerClientError as exc:
        return PortainerContainerListResponse(
            items=[],
            summary=ContainerSummary(),
            web_url=client.web_url,
            configured=True,
            error=str(exc),
        )

    return PortainerContainerListResponse(
        items=items,
        summary=summary,
        endpoint_id=endpoint_id,
        web_url=client.web_url,
        fetched_at=fetched_at,
        configured=True,
        error=None,
    )


@router.get("/containers/{container_id}/logs", response_model=ContainerLogsResponse)
async def get_container_logs(
    container_id: str,
    request: Request,
    tail: int = Query(default=200, ge=1, le=2000),
    timestamps: bool = Query(default=True),
) -> ContainerLogsResponse:
    client = request.app.state.portainer_client
    try:
        lines, clamped_tail = await client.get_container_logs(
            container_id=container_id,
            tail=tail,
            timestamps=timestamps,
        )
    except PortainerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return ContainerLogsResponse(
        container_id=container_id,
        lines=lines,
        tail=clamped_tail,
        error=None,
    )


@router.post("/containers/{container_id}/{action}", response_model=ContainerActionResponse)
async def perform_container_action(
    container_id: str,
    action: Literal["start", "stop", "restart"],
    request: Request,
) -> ContainerActionResponse:
    client = request.app.state.portainer_client
    try:
        message = await client.perform_container_action(container_id=container_id, action=action)
    except PortainerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return ContainerActionResponse(
        container_id=container_id,
        action=action,
        status="ok",
        message=message,
    )
