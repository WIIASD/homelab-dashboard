from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.models import (
    ContainerActionResponse,
    ContainerLogsResponse,
    ContainerResourceStats,
    ContainerSummary,
    PortainerContainerInspectResponse,
    PortainerContainerListResponse,
    PortainerContainerStatsListResponse,
    PortainerStackDetailResponse,
    PortainerStackListResponse,
    StackRedeployResponse,
    StackSummaryCounts,
    WatchtowerMonitoredContainer,
    WatchtowerSession,
    WatchtowerStatusResponse,
    WatchtowerTriggerResponse,
)
from app.services.portainer_client import PortainerClientError
from app.services.watchtower_client import WatchtowerClientError, parse_watchtower_logs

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


@router.get("/containers/stats", response_model=PortainerContainerStatsListResponse)
async def list_container_stats(
    request: Request,
    refresh: bool = Query(default=False),
) -> PortainerContainerStatsListResponse:
    settings = request.app.state.settings
    client = request.app.state.portainer_client

    if not settings.portainer_configured:
        return PortainerContainerStatsListResponse(
            configured=False,
            error="Portainer API is not configured. Set PORTAINER_URL and PORTAINER_API_KEY.",
        )

    try:
        items, cached, fetched_at = await client.get_all_container_stats(force_refresh=refresh)
    except PortainerClientError as exc:
        return PortainerContainerStatsListResponse(
            configured=True,
            error=str(exc),
        )

    total_cpu = round(sum(s.cpu_percent for s in items.values()), 2)
    total_mem = sum(s.memory_used_bytes for s in items.values())
    return PortainerContainerStatsListResponse(
        items=items,
        total_cpu_percent=total_cpu,
        total_memory_used_bytes=total_mem,
        cached=cached,
        fetched_at=fetched_at,
        configured=True,
        error=None,
    )


@router.get("/containers/{container_id}/stats", response_model=ContainerResourceStats)
async def get_container_stats(
    container_id: str,
    request: Request,
) -> ContainerResourceStats:
    client = request.app.state.portainer_client
    try:
        return await client.get_container_stats(container_id=container_id)
    except PortainerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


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


@router.get("/containers/{container_id}/inspect", response_model=PortainerContainerInspectResponse)
async def inspect_container(
    container_id: str,
    request: Request,
) -> PortainerContainerInspectResponse:
    client = request.app.state.portainer_client
    try:
        return await client.inspect_container(container_id=container_id)
    except PortainerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/stacks", response_model=PortainerStackListResponse)
async def list_stacks(request: Request) -> PortainerStackListResponse:
    settings = request.app.state.settings
    client = request.app.state.portainer_client

    if not settings.portainer_configured:
        return PortainerStackListResponse(
            items=[],
            summary=StackSummaryCounts(),
            web_url=client.web_url,
            configured=False,
            error="Portainer API is not configured. Set PORTAINER_URL and PORTAINER_API_KEY.",
        )

    try:
        items, summary, endpoint_id, fetched_at = await client.list_stacks()
    except PortainerClientError as exc:
        return PortainerStackListResponse(
            items=[],
            summary=StackSummaryCounts(),
            web_url=client.web_url,
            configured=True,
            error=str(exc),
        )

    return PortainerStackListResponse(
        items=items,
        summary=summary,
        endpoint_id=endpoint_id,
        web_url=client.web_url,
        fetched_at=fetched_at,
        configured=True,
        error=None,
    )


@router.get("/stacks/{stack_id}", response_model=PortainerStackDetailResponse)
async def get_stack_detail(
    stack_id: int,
    request: Request,
) -> PortainerStackDetailResponse:
    client = request.app.state.portainer_client
    try:
        return await client.get_stack_detail(stack_id=stack_id)
    except PortainerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/stacks/{stack_id}/redeploy", response_model=StackRedeployResponse)
async def redeploy_stack(
    stack_id: int,
    request: Request,
    pull_image: bool = Query(default=True),
) -> StackRedeployResponse:
    client = request.app.state.portainer_client
    try:
        return await client.redeploy_stack(stack_id=stack_id, pull_image=pull_image)
    except PortainerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/watchtower/status", response_model=WatchtowerStatusResponse)
async def get_watchtower_status(request: Request) -> WatchtowerStatusResponse:
    settings = request.app.state.settings
    wt_client = request.app.state.watchtower_client
    if not settings.watchtower_configured:
        return WatchtowerStatusResponse(
            configured=False,
            reachable=False,
            schedule=settings.watchtower_schedule,
            metrics=None,
            fetched_at=None,
            error="Watchtower HTTP API is not configured.",
        )

    try:
        metrics = await wt_client.get_metrics()
    except WatchtowerClientError as exc:
        return WatchtowerStatusResponse(
            configured=True,
            reachable=False,
            schedule=settings.watchtower_schedule,
            metrics=None,
            fetched_at=datetime.now(timezone.utc).isoformat(),
            error=str(exc),
        )

    version: str | None = None
    next_run: str | None = None
    last_run_at: str | None = None
    post_update_attention = 0
    recent_sessions: list[WatchtowerSession] = []
    monitored_containers: list[WatchtowerMonitoredContainer] = []

    portainer_client = request.app.state.portainer_client
    if settings.portainer_configured:
        try:
            containers, _, _, _ = await portainer_client.list_containers()
            by_name = {c.name: c for c in containers}
            wt_container = by_name.get("watchtower")
            if wt_container is not None:
                log_lines, _ = await portainer_client.get_container_logs(
                    wt_container.id, tail=2000, timestamps=True
                )
                version, next_run, recent_sessions = parse_watchtower_logs(log_lines)

            for session in recent_sessions:
                for item in session.containers:
                    live = by_name.get(item.name)
                    if live is not None:
                        item.live_state = live.state
                        item.live_status = live.status
                        item.live_health = live.health
                        item.needs_attention = live.needs_attention or live.state != "running"
                        item.currently_opted_in = live.auto_update

            if recent_sessions:
                latest = recent_sessions[0]
                last_run_at = latest.completed_at
                post_update_attention = sum(
                    1 for c in latest.containers if c.needs_attention or c.result == "failed"
                )
                last_updated_names = {c.name for c in latest.containers if c.result == "updated"}
            else:
                last_updated_names = set()

            monitored_containers = [
                WatchtowerMonitoredContainer(
                    id=c.id,
                    name=c.name,
                    image=c.image,
                    stack=c.stack,
                    state=c.state,
                    status=c.status,
                    health=c.health,
                    needs_attention=c.needs_attention,
                    updated_in_last_scan=c.name in last_updated_names,
                )
                for c in sorted(
                    (c for c in containers if c.auto_update),
                    key=lambda item: item.name.lower(),
                )
            ]
        except PortainerClientError:
            pass

    return WatchtowerStatusResponse(
        configured=True,
        reachable=True,
        schedule=settings.watchtower_schedule,
        version=version,
        next_run=next_run,
        last_run_at=last_run_at,
        post_update_attention=post_update_attention,
        metrics=metrics,
        recent_sessions=recent_sessions,
        monitored_containers=monitored_containers,
        fetched_at=datetime.now(timezone.utc).isoformat(),
        error=None,
    )


@router.post("/watchtower/update", response_model=WatchtowerTriggerResponse)
async def trigger_watchtower_update(request: Request) -> WatchtowerTriggerResponse:
    wt_client = request.app.state.watchtower_client
    try:
        message, metrics = await wt_client.trigger_update()
    except WatchtowerClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return WatchtowerTriggerResponse(
        status="ok",
        message=message,
        metrics=metrics,
        triggered_at=datetime.now(timezone.utc).isoformat(),
    )
