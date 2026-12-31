from __future__ import annotations

from fastapi import APIRouter, Request

from app.models import HostSystemdStatusResponse
from app.services.host_systemd import read_host_systemd_status

router = APIRouter(prefix="/host", tags=["host"])


@router.get("/systemd", response_model=HostSystemdStatusResponse)
async def get_host_systemd_status(request: Request) -> HostSystemdStatusResponse:
    settings = request.app.state.settings
    return read_host_systemd_status(
        settings.host_systemd_status_path,
        stale_threshold_seconds=settings.host_systemd_stale_seconds,
    )
