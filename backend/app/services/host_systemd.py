from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.models import HostSystemdStatusResponse, HostSystemdSummary, HostSystemdUnit

_STATUS_RANK = {"failed": 0, "warning": 1, "healthy": 2, "inactive": 3}
_VALID_STATUSES = frozenset(_STATUS_RANK.keys())
_VALID_SCOPES = frozenset({"user", "system"})
_VALID_KINDS = frozenset({"timer", "service"})


def _parse_iso_utc(raw: Any) -> datetime | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _normalize_optional_int(raw: Any) -> int | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _normalize_unit(raw: dict[str, Any]) -> HostSystemdUnit | None:
    name = str(raw.get("name") or "").strip()
    if not name:
        return None
    scope = str(raw.get("scope") or "user").lower()
    if scope not in _VALID_SCOPES:
        scope = "user"
    kind = str(raw.get("kind") or ("timer" if name.endswith(".timer") else "service")).lower()
    if kind not in _VALID_KINDS:
        kind = "service"
    status = str(raw.get("status") or "warning").lower()
    if status not in _VALID_STATUSES:
        status = "warning"

    return HostSystemdUnit(
        name=name,
        service_name=str(raw.get("service_name") or name),
        scope=scope,  # type: ignore[arg-type]
        kind=kind,  # type: ignore[arg-type]
        description=str(raw.get("description") or ""),
        schedule=str(raw["schedule"]) if raw.get("schedule") else None,
        enabled_state=str(raw.get("enabled_state") or ""),
        active_state=str(raw.get("active_state") or "unknown"),
        sub_state=str(raw.get("sub_state") or ""),
        service_active_state=(
            str(raw["service_active_state"]) if raw.get("service_active_state") else None
        ),
        service_sub_state=(
            str(raw["service_sub_state"]) if raw.get("service_sub_state") else None
        ),
        result=str(raw["result"]) if raw.get("result") else None,
        exit_code=_normalize_optional_int(raw.get("exit_code")),
        n_restarts=_normalize_optional_int(raw.get("n_restarts")),
        last_run_at=str(raw["last_run_at"]) if raw.get("last_run_at") else None,
        next_run_at=str(raw["next_run_at"]) if raw.get("next_run_at") else None,
        started_at=str(raw["started_at"]) if raw.get("started_at") else None,
        status=status,  # type: ignore[arg-type]
        last_error=str(raw["last_error"]) if raw.get("last_error") else None,
    )


def _summarize_units(units: list[HostSystemdUnit]) -> HostSystemdSummary:
    return HostSystemdSummary(
        total=len(units),
        healthy=sum(1 for u in units if u.status == "healthy"),
        warning=sum(1 for u in units if u.status == "warning"),
        failed=sum(1 for u in units if u.status == "failed"),
        inactive=sum(1 for u in units if u.status == "inactive"),
        timers=sum(1 for u in units if u.kind == "timer"),
        services=sum(1 for u in units if u.kind == "service"),
    )


def read_host_systemd_status(
    path: Path | None,
    stale_threshold_seconds: int = 300,
    now: datetime | None = None,
) -> HostSystemdStatusResponse:
    """Read the host-generated systemd status JSON snapshot and evaluate staleness."""
    threshold = max(60, int(stale_threshold_seconds))
    if path is None:
        return HostSystemdStatusResponse(
            configured=False,
            stale_threshold_seconds=threshold,
        )

    try:
        raw_text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return HostSystemdStatusResponse(
            configured=True,
            stale=True,
            stale_threshold_seconds=threshold,
            error="Host systemd status snapshot file not found. Verify the collector timer.",
        )
    except OSError:
        return HostSystemdStatusResponse(
            configured=True,
            stale=True,
            stale_threshold_seconds=threshold,
            error="Unable to read host systemd status snapshot file.",
        )

    try:
        data = json.loads(raw_text)
    except ValueError:
        return HostSystemdStatusResponse(
            configured=True,
            stale=True,
            stale_threshold_seconds=threshold,
            error="Host systemd status snapshot contains invalid JSON.",
        )

    if not isinstance(data, dict):
        return HostSystemdStatusResponse(
            configured=True,
            stale=True,
            stale_threshold_seconds=threshold,
            error="Host systemd status snapshot has unexpected format.",
        )

    generated_at_raw = data.get("generated_at")
    generated_dt = _parse_iso_utc(generated_at_raw)
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    age_seconds: int | None = None
    if generated_dt is not None:
        age_seconds = max(0, int((ref_now - generated_dt).total_seconds()))
    stale = age_seconds is None or age_seconds > threshold

    raw_units = data.get("units")
    units: list[HostSystemdUnit] = []
    if isinstance(raw_units, list):
        for entry in raw_units:
            if not isinstance(entry, dict):
                continue
            normalized = _normalize_unit(entry)
            if normalized is not None:
                units.append(normalized)

    units.sort(
        key=lambda u: (
            _STATUS_RANK.get(u.status, 9),
            u.kind,
            u.name.lower(),
        )
    )

    return HostSystemdStatusResponse(
        configured=True,
        hostname=str(data["hostname"]) if data.get("hostname") else None,
        generated_at=generated_dt.isoformat() if generated_dt is not None else None,
        age_seconds=age_seconds,
        stale=stale,
        stale_threshold_seconds=threshold,
        collector_interval_seconds=_normalize_optional_int(
            data.get("collector_interval_seconds")
        ),
        summary=_summarize_units(units),
        units=units,
        error=None,
    )
