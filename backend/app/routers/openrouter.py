from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from fastapi import APIRouter, Query, Request

from app.models import OpenRouterOverviewResponse
from app.services.openrouter_client import OpenRouterClientError

router = APIRouter(prefix="/openrouter", tags=["openrouter"])


def _safe_list_snapshots(store, limit: int = 30):
    try:
        return store.list_openrouter_snapshots(limit=limit)
    except sqlite3.Error:
        return []


@router.get("/overview", response_model=OpenRouterOverviewResponse)
async def get_openrouter_overview(
    request: Request,
    refresh: bool = Query(default=False, description="Bypass OpenRouter cache"),
) -> OpenRouterOverviewResponse:
    settings = request.app.state.settings
    store = request.app.state.metadata_store
    client = request.app.state.openrouter_client

    if not settings.openrouter_configured:
        return OpenRouterOverviewResponse(
            configured=False,
            management_configured=False,
            web_url=settings.openrouter_web_url,
            snapshots=_safe_list_snapshots(store),
        )

    try:
        overview = await client.get_overview(refresh=refresh)
    except OpenRouterClientError as exc:
        return OpenRouterOverviewResponse(
            configured=True,
            management_configured=settings.openrouter_management_configured,
            web_url=settings.openrouter_web_url,
            snapshots=_safe_list_snapshots(store),
            error=str(exc),
        )

    if not overview.cached and (overview.credits is not None or overview.key_info is not None):
        now_dt = datetime.now(timezone.utc)
        date_utc = now_dt.strftime("%Y-%m-%d")
        try:
            store.record_openrouter_snapshot(
                date_utc=date_utc,
                total_credits=overview.credits.total_credits if overview.credits else None,
                total_usage=overview.credits.total_usage if overview.credits else None,
                remaining_credits=(
                    overview.credits.remaining_credits if overview.credits else None
                ),
                usage_daily=overview.key_info.usage_daily if overview.key_info else None,
                usage_weekly=overview.key_info.usage_weekly if overview.key_info else None,
                usage_monthly=overview.key_info.usage_monthly if overview.key_info else None,
                key_usage_total=overview.key_info.usage if overview.key_info else None,
                recorded_at=overview.fetched_at or now_dt.isoformat(),
            )
        except sqlite3.Error:
            pass

    return overview.model_copy(update={"snapshots": _safe_list_snapshots(store)})
