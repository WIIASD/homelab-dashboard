from __future__ import annotations

from fastapi import APIRouter, Query, Request

from app.models import TrueNasOverviewResponse
from app.services.truenas_client import TrueNasClientError

router = APIRouter(prefix="/truenas", tags=["truenas"])


@router.get("/overview", response_model=TrueNasOverviewResponse)
async def get_truenas_overview(
    request: Request,
    refresh: bool = Query(default=False, description="Bypass cache and query TrueNAS directly"),
) -> TrueNasOverviewResponse:
    settings = request.app.state.settings
    client = request.app.state.truenas_client

    if not settings.truenas_configured:
        return TrueNasOverviewResponse(
            configured=False,
            summary=None,
            error="TrueNAS API is not configured. Set TRUENAS_URL and TRUENAS_API_KEY.",
        )

    try:
        summary = await client.get_summary(refresh=refresh)
    except TrueNasClientError as exc:
        return TrueNasOverviewResponse(configured=True, summary=None, error=str(exc))

    return TrueNasOverviewResponse(configured=True, summary=summary, error=None)
