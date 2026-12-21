from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import Settings
from app.models import (
    OpenRouterActivitySummary,
    OpenRouterCredits,
    OpenRouterDailyActivity,
    OpenRouterDataPolicy,
    OpenRouterFreeQuota,
    OpenRouterKeyInfo,
    OpenRouterManagedKey,
    OpenRouterModelUsage,
    OpenRouterOverviewResponse,
)


class OpenRouterClientError(Exception):
    """Sanitized error raised when communicating with the OpenRouter API."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _to_float(value: Any, default: float = 0.0) -> float:
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return default
    return default


def _to_optional_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str) and value.strip():
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _to_int(value: Any, default: int = 0) -> int:
    if isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        try:
            return int(float(value.strip()))
        except ValueError:
            return default
    return default


def _to_optional_str(value: Any) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip()
    return cleaned or None


def _parse_credits(raw: dict[str, Any]) -> OpenRouterCredits:
    data = raw.get("data") if isinstance(raw.get("data"), dict) else raw
    total_credits = max(0.0, _to_float(data.get("total_credits")))
    total_usage = max(0.0, _to_float(data.get("total_usage")))
    remaining = max(0.0, total_credits - total_usage)
    used_percent = (
        round(min(100.0, (total_usage / total_credits) * 100.0), 1)
        if total_credits > 0
        else 0.0
    )
    return OpenRouterCredits(
        total_credits=total_credits,
        total_usage=total_usage,
        remaining_credits=remaining,
        used_percent=used_percent,
    )


def _parse_effective_budget(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    if isinstance(raw, dict):
        for candidate in ("limit", "amount", "budget_usd", "max_usd"):
            parsed = _to_optional_float(raw.get(candidate))
            if parsed is not None:
                return parsed
    return None


def _parse_key_info(raw: dict[str, Any]) -> OpenRouterKeyInfo:
    data = raw.get("data") if isinstance(raw.get("data"), dict) else raw

    free_quota: OpenRouterFreeQuota | None = None
    raw_quota = data.get("free_model_daily_requests")
    if isinstance(raw_quota, dict):
        free_quota = OpenRouterFreeQuota(
            used=max(0, _to_int(raw_quota.get("used"))),
            limit=max(0, _to_int(raw_quota.get("limit"))),
            remaining=max(0, _to_int(raw_quota.get("remaining"))),
        )

    data_policy: OpenRouterDataPolicy | None = None
    raw_policy = data.get("data_policy")
    if isinstance(raw_policy, dict):
        raw_zdr = raw_policy.get("zdr_required")
        zdr_map: dict[str, bool] = {}
        if isinstance(raw_zdr, dict):
            zdr_map = {str(k): bool(v) for k, v in raw_zdr.items()}
        free_disabled = raw_policy.get("free_model_training_disabled")
        paid_disabled = raw_policy.get("paid_model_training_disabled")
        data_policy = OpenRouterDataPolicy(
            free_model_training_disabled=(
                bool(free_disabled) if isinstance(free_disabled, bool) else None
            ),
            paid_model_training_disabled=(
                bool(paid_disabled) if isinstance(paid_disabled, bool) else None
            ),
            zdr_required=zdr_map,
        )

    raw_regions = data.get("allowed_data_regions")
    regions = (
        [str(r).strip() for r in raw_regions if str(r).strip()]
        if isinstance(raw_regions, list)
        else []
    )
    raw_budgets = data.get("budgets")
    budgets = (
        [item for item in raw_budgets if isinstance(item, dict)]
        if isinstance(raw_budgets, list)
        else []
    )

    return OpenRouterKeyInfo(
        label=_to_optional_str(data.get("label")),
        is_management_key=bool(data.get("is_management_key")),
        is_provisioning_key=bool(data.get("is_provisioning_key")),
        is_free_tier=bool(data.get("is_free_tier")),
        limit=_to_optional_float(data.get("limit")),
        limit_reset=_to_optional_str(data.get("limit_reset")),
        limit_remaining=_to_optional_float(data.get("limit_remaining")),
        usage=_to_float(data.get("usage")),
        usage_daily=_to_float(data.get("usage_daily")),
        usage_weekly=_to_float(data.get("usage_weekly")),
        usage_monthly=_to_float(data.get("usage_monthly")),
        byok_usage=_to_float(data.get("byok_usage")),
        byok_usage_daily=_to_float(data.get("byok_usage_daily")),
        byok_usage_weekly=_to_float(data.get("byok_usage_weekly")),
        byok_usage_monthly=_to_float(data.get("byok_usage_monthly")),
        expires_at=_to_optional_str(data.get("expires_at")),
        allowed_data_regions=regions,
        effective_budget=_parse_effective_budget(data.get("effective_budget")),
        budgets=budgets,
        free_model_daily_requests=free_quota,
        data_policy=data_policy,
    )


def aggregate_activity(
    raw: dict[str, Any],
) -> tuple[OpenRouterActivitySummary, list[OpenRouterDailyActivity], list[OpenRouterModelUsage]]:
    """Aggregate /activity rows into daily time series, model breakdown, and totals."""
    rows = raw.get("data") if isinstance(raw.get("data"), list) else []

    by_date: dict[str, dict[str, float | int]] = {}
    by_model: dict[str, dict[str, Any]] = {}

    total_usage = 0.0
    total_requests = 0
    total_prompt = 0
    total_completion = 0
    total_reasoning = 0

    for row in rows:
        if not isinstance(row, dict):
            continue
        raw_date = str(row.get("date") or "").strip()
        day = raw_date[:10] if len(raw_date) >= 10 else raw_date
        model = str(row.get("model") or row.get("model_permaslug") or "unknown").strip()
        provider = _to_optional_str(row.get("provider_name"))

        usage = max(0.0, _to_float(row.get("usage")))
        requests = max(0, _to_int(row.get("requests")))
        prompt_tokens = max(0, _to_int(row.get("prompt_tokens")))
        completion_tokens = max(0, _to_int(row.get("completion_tokens")))
        reasoning_tokens = max(0, _to_int(row.get("reasoning_tokens")))

        total_usage += usage
        total_requests += requests
        total_prompt += prompt_tokens
        total_completion += completion_tokens
        total_reasoning += reasoning_tokens

        if day:
            bucket = by_date.setdefault(
                day,
                {
                    "usage": 0.0,
                    "requests": 0,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "reasoning_tokens": 0,
                },
            )
            bucket["usage"] = float(bucket["usage"]) + usage
            bucket["requests"] = int(bucket["requests"]) + requests
            bucket["prompt_tokens"] = int(bucket["prompt_tokens"]) + prompt_tokens
            bucket["completion_tokens"] = int(bucket["completion_tokens"]) + completion_tokens
            bucket["reasoning_tokens"] = int(bucket["reasoning_tokens"]) + reasoning_tokens

        mbucket = by_model.setdefault(
            model,
            {
                "providers": set(),
                "usage": 0.0,
                "requests": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "reasoning_tokens": 0,
            },
        )
        if provider:
            mbucket["providers"].add(provider)
        mbucket["usage"] += usage
        mbucket["requests"] += requests
        mbucket["prompt_tokens"] += prompt_tokens
        mbucket["completion_tokens"] += completion_tokens
        mbucket["reasoning_tokens"] += reasoning_tokens

    daily_activity = [
        OpenRouterDailyActivity(
            date=day,
            usage=float(b["usage"]),
            requests=int(b["requests"]),
            prompt_tokens=int(b["prompt_tokens"]),
            completion_tokens=int(b["completion_tokens"]),
            reasoning_tokens=int(b["reasoning_tokens"]),
            total_tokens=(
                int(b["prompt_tokens"]) + int(b["completion_tokens"]) + int(b["reasoning_tokens"])
            ),
        )
        for day, b in sorted(by_date.items())
    ]

    model_breakdown = [
        OpenRouterModelUsage(
            model=model,
            providers=sorted(b["providers"]),
            usage=float(b["usage"]),
            requests=int(b["requests"]),
            prompt_tokens=int(b["prompt_tokens"]),
            completion_tokens=int(b["completion_tokens"]),
            reasoning_tokens=int(b["reasoning_tokens"]),
            total_tokens=(
                int(b["prompt_tokens"]) + int(b["completion_tokens"]) + int(b["reasoning_tokens"])
            ),
            share_percent=(
                round((float(b["usage"]) / total_usage) * 100.0, 1) if total_usage > 0 else 0.0
            ),
        )
        for model, b in by_model.items()
    ]
    model_breakdown.sort(key=lambda m: (-m.usage, -m.requests, m.model))

    total_tokens = total_prompt + total_completion + total_reasoning
    avg_cost = (total_usage / total_requests) if total_requests > 0 else 0.0
    summary = OpenRouterActivitySummary(
        total_usage=total_usage,
        total_requests=total_requests,
        total_prompt_tokens=total_prompt,
        total_completion_tokens=total_completion,
        total_reasoning_tokens=total_reasoning,
        total_tokens=total_tokens,
        avg_cost_per_request=avg_cost,
        days_active=len(daily_activity),
    )
    return summary, daily_activity, model_breakdown


def _parse_managed_keys(raw: dict[str, Any]) -> list[OpenRouterManagedKey]:
    rows = raw.get("data") if isinstance(raw.get("data"), list) else []
    keys: list[OpenRouterManagedKey] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        keys.append(
            OpenRouterManagedKey(
                name=_to_optional_str(row.get("name")),
                label=_to_optional_str(row.get("label")),
                disabled=bool(row.get("disabled")),
                limit=_to_optional_float(row.get("limit")),
                limit_remaining=_to_optional_float(row.get("limit_remaining")),
                limit_reset=_to_optional_str(row.get("limit_reset")),
                usage=_to_float(row.get("usage")),
                usage_daily=_to_float(row.get("usage_daily")),
                usage_weekly=_to_float(row.get("usage_weekly")),
                usage_monthly=_to_float(row.get("usage_monthly")),
                expires_at=_to_optional_str(row.get("expires_at")),
            )
        )
    keys.sort(key=lambda k: (-k.usage_monthly, -k.usage, (k.name or k.label or "")))
    return keys


class OpenRouterClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._cache: OpenRouterOverviewResponse | None = None
        self._cache_expires_at: float = 0.0

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "homelab-dashboard",
        }

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=10.0, transport=self._transport)

    async def _get_json(
        self,
        client: httpx.AsyncClient,
        path: str,
        token: str,
        fallback_token: str | None = None,
    ) -> dict[str, Any]:
        url = f"{self.settings.openrouter_api_url}/{path.lstrip('/')}"
        try:
            resp = await client.get(url, headers=self._headers(token))
        except httpx.HTTPError as exc:
            raise OpenRouterClientError(f"Unable to reach OpenRouter ({path})") from exc

        if (
            resp.status_code in (401, 403)
            and fallback_token
            and fallback_token != token
        ):
            try:
                resp = await client.get(url, headers=self._headers(fallback_token))
            except httpx.HTTPError as exc:
                raise OpenRouterClientError(f"Unable to reach OpenRouter ({path})") from exc

        if resp.status_code in (401, 403):
            raise OpenRouterClientError(
                f"OpenRouter rejected credentials for {path} (HTTP {resp.status_code})",
                status_code=resp.status_code,
            )
        if resp.status_code >= 400:
            raise OpenRouterClientError(
                f"OpenRouter request failed for {path} (HTTP {resp.status_code})",
                status_code=resp.status_code,
            )

        try:
            payload = resp.json()
        except ValueError as exc:
            raise OpenRouterClientError(f"Invalid JSON from OpenRouter ({path})") from exc

        if not isinstance(payload, dict):
            raise OpenRouterClientError(f"Unexpected payload from OpenRouter ({path})")
        return payload

    async def get_overview(self, refresh: bool = False) -> OpenRouterOverviewResponse:
        if not self.settings.openrouter_configured:
            return OpenRouterOverviewResponse(
                configured=False,
                management_configured=False,
                web_url=self.settings.openrouter_web_url,
            )

        now = time.monotonic()
        if (
            not refresh
            and self._cache is not None
            and now < self._cache_expires_at
        ):
            return self._cache.model_copy(update={"cached": True})

        primary_key = self.settings.openrouter_api_key or self.settings.openrouter_management_key
        credits_key = self.settings.openrouter_management_key or self.settings.openrouter_api_key
        assert primary_key is not None and credits_key is not None

        warnings: list[str] = []
        key_info = None
        credits = None
        key_err: str | None = None
        credits_err: str | None = None

        async with self._build_client() as client:
            key_task = self._get_json(
                client,
                "/key",
                primary_key,
                fallback_token=self.settings.openrouter_management_key,
            )
            credits_task = self._get_json(
                client,
                "/credits",
                credits_key,
                fallback_token=self.settings.openrouter_api_key,
            )
            key_res, credits_res = await asyncio.gather(
                key_task, credits_task, return_exceptions=True
            )

            if isinstance(key_res, Exception):
                key_err = str(key_res) if isinstance(key_res, OpenRouterClientError) else (
                    "Failed to fetch OpenRouter key info"
                )
            else:
                key_info = _parse_key_info(key_res)

            if isinstance(credits_res, Exception):
                credits_err = (
                    str(credits_res)
                    if isinstance(credits_res, OpenRouterClientError)
                    else "Failed to fetch OpenRouter credit balance"
                )
            else:
                credits = _parse_credits(credits_res)

            if key_info is None and credits is None:
                detail = "; ".join(err for err in (key_err, credits_err) if err)
                raise OpenRouterClientError(detail or "Unable to reach OpenRouter API")

            if key_err:
                warnings.append(key_err)
            if credits_err:
                warnings.append(credits_err)

            effective_mgmt_key = self.settings.openrouter_management_key or (
                self.settings.openrouter_api_key
                if (key_info is not None and key_info.is_management_key)
                else None
            )
            management_configured = bool(effective_mgmt_key)

            activity_summary: OpenRouterActivitySummary | None = None
            daily_activity = []
            model_breakdown = []
            managed_keys: list[OpenRouterManagedKey] = []

            if effective_mgmt_key:
                act_res, keys_res = await asyncio.gather(
                    self._get_json(client, "/activity", effective_mgmt_key),
                    self._get_json(client, "/keys", effective_mgmt_key),
                    return_exceptions=True,
                )
                if isinstance(act_res, Exception):
                    msg = (
                        str(act_res)
                        if isinstance(act_res, OpenRouterClientError)
                        else "Unable to load 30-day activity"
                    )
                    warnings.append(f"Activity unavailable: {msg}")
                else:
                    activity_summary, daily_activity, model_breakdown = aggregate_activity(act_res)

                if isinstance(keys_res, Exception):
                    msg = (
                        str(keys_res)
                        if isinstance(keys_res, OpenRouterClientError)
                        else "Unable to load API keys"
                    )
                    warnings.append(f"API keys unavailable: {msg}")
                else:
                    managed_keys = _parse_managed_keys(keys_res)

        overview = OpenRouterOverviewResponse(
            configured=True,
            management_configured=management_configured,
            web_url=self.settings.openrouter_web_url,
            credits=credits,
            key_info=key_info,
            activity_summary=activity_summary,
            daily_activity=daily_activity,
            model_breakdown=model_breakdown,
            managed_keys=managed_keys,
            warnings=warnings,
            cached=False,
            fetched_at=datetime.now(timezone.utc).isoformat(),
            error=None,
        )
        self._cache = overview
        self._cache_expires_at = time.monotonic() + max(
            0, self.settings.openrouter_cache_ttl_seconds
        )
        return overview
