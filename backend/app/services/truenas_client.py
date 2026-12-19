from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import Settings
from app.models import (
    MemoryBreakdown,
    TrueNasAlert,
    TrueNasPool,
    TrueNasShare,
    TrueNasSummary,
)

_SEVERITY_ORDER = {
    "CRITICAL": 0,
    "ALERT": 1,
    "ERROR": 2,
    "WARNING": 3,
    "NOTICE": 4,
    "INFO": 5,
}


class TrueNasClientError(Exception):
    """Sanitized error raised when communicating with TrueNAS API."""


def _pct(part: float, total: float) -> float:
    if total <= 0:
        return 0.0
    return round((part / total) * 100.0, 1)


def _parse_tn_date(raw: Any) -> str | None:
    if isinstance(raw, dict) and "$date" in raw:
        try:
            ms = float(raw["$date"])
            return datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc).isoformat()
        except (TypeError, ValueError, OSError):
            return None
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _latest_valid_row(
    rows: Any, predicate
) -> list[Any] | None:
    if not isinstance(rows, list):
        return None
    for row in reversed(rows):
        if isinstance(row, list) and predicate(row):
            return row
    return None


def _parse_memory_reporting(reporting: Any, physmem: int) -> MemoryBreakdown | None:
    if not isinstance(reporting, list):
        return None
    by_name = {g.get("name"): g for g in reporting if isinstance(g, dict)}
    mem_graph = by_name.get("memory")
    arc_graph = by_name.get("arcsize")
    if not mem_graph:
        return None

    mem_legend = mem_graph.get("legend") or []
    mem_row = _latest_valid_row(
        mem_graph.get("data"),
        lambda r: sum(float(v) for v in r if isinstance(v, (int, float))) > 0,
    )
    if mem_row is None or not isinstance(mem_legend, list):
        return None

    mem_map = {
        str(label): float(mem_row[idx])
        for idx, label in enumerate(mem_legend)
        if idx < len(mem_row) and isinstance(mem_row[idx], (int, float))
    }

    row_sum = sum(v for v in mem_map.values() if v > 0)
    total = int(physmem if physmem > 0 else row_sum)
    if total <= 0:
        return None

    free = int(max(0.0, mem_map.get("memory-free_value", 0.0)))
    arc = 0
    if arc_graph:
        arc_legend = arc_graph.get("legend") or []
        arc_row = _latest_valid_row(
            arc_graph.get("data"),
            lambda r: any(isinstance(v, (int, float)) and v > 0 for v in r),
        )
        if arc_row is not None and isinstance(arc_legend, list):
            arc_map = {
                str(label): float(arc_row[idx])
                for idx, label in enumerate(arc_legend)
                if idx < len(arc_row) and isinstance(arc_row[idx], (int, float))
            }
            arc = int(max(0.0, arc_map.get("cache_size-arc_value", 0.0)))

    cached = min(max(0, total - free), arc)
    used = max(0, total - free - cached)
    available = min(total, free + cached)

    return MemoryBreakdown(
        source="truenas_zfs",
        total=total,
        used=used,
        cached=cached,
        free=free,
        available=available,
        used_percent=_pct(used, total),
        cached_percent=_pct(cached, total),
        free_percent=_pct(free, total),
        used_label="Services",
        cached_label="ZFS ARC",
    )


def _normalize_pools(pools_raw: Any, datasets_raw: Any) -> list[TrueNasPool]:
    if not isinstance(pools_raw, list):
        return []
    ds_map: dict[str, dict[str, Any]] = {}
    if isinstance(datasets_raw, list):
        for ds in datasets_raw:
            if isinstance(ds, dict) and ds.get("id"):
                ds_map[str(ds["id"])] = ds

    pools: list[TrueNasPool] = []
    for raw in pools_raw:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("name") or "")
        ds = ds_map.get(name, {})

        used_obj = ds.get("used") if isinstance(ds.get("used"), dict) else {}
        avail_obj = ds.get("available") if isinstance(ds.get("available"), dict) else {}
        comp_obj = ds.get("compression") if isinstance(ds.get("compression"), dict) else {}

        used = int(raw.get("allocated") or used_obj.get("parsed") or 0)
        avail = int(raw.get("free") or avail_obj.get("parsed") or 0)
        size = int(raw.get("size") or (used + avail))
        scan = raw.get("scan") if isinstance(raw.get("scan"), dict) else {}

        pools.append(
            TrueNasPool(
                name=name,
                status=str(raw.get("status") or "UNKNOWN"),
                healthy=bool(raw.get("healthy")),
                used=used,
                available=avail,
                total=size,
                used_percent=_pct(used, size),
                compression=str(comp_obj["value"]) if comp_obj.get("value") else None,
                scan_function=str(scan["function"]) if scan.get("function") else None,
                scan_state=str(scan["state"]) if scan.get("state") else None,
                scan_errors=int(scan.get("errors") or 0),
                scan_end_time=_parse_tn_date(scan.get("end_time")),
            )
        )
    pools.sort(key=lambda p: p.name.lower())
    return pools


def _normalize_alerts(alerts_raw: Any) -> tuple[list[TrueNasAlert], int, int]:
    if not isinstance(alerts_raw, list):
        return [], 0, 0
    alerts: list[TrueNasAlert] = []
    for raw in alerts_raw:
        if not isinstance(raw, dict) or raw.get("dismissed"):
            continue
        level = str(raw.get("level") or "INFO").upper()
        alerts.append(
            TrueNasAlert(
                id=str(raw.get("id") or ""),
                level=level,
                message=str(raw.get("formatted") or raw.get("text") or ""),
                timestamp=_parse_tn_date(raw.get("datetime")),
            )
        )
    # Within same severity, newest first
    alerts.sort(key=lambda a: a.timestamp or "", reverse=True)
    alerts.sort(key=lambda a: _SEVERITY_ORDER.get(a.level, 99))

    critical = sum(1 for a in alerts if a.level in ("CRITICAL", "ALERT", "ERROR"))
    warning = sum(1 for a in alerts if a.level in ("WARNING", "NOTICE"))
    return alerts, critical, warning


def _normalize_shares(smb_raw: Any, nfs_raw: Any) -> list[TrueNasShare]:
    shares: list[TrueNasShare] = []
    if isinstance(smb_raw, list):
        for raw in smb_raw:
            if isinstance(raw, dict):
                shares.append(
                    TrueNasShare(
                        protocol="smb",
                        name=str(raw.get("name") or ""),
                        path=str(raw.get("path") or ""),
                        enabled=bool(raw.get("enabled", True)),
                    )
                )
    if isinstance(nfs_raw, list):
        for raw in nfs_raw:
            if isinstance(raw, dict):
                paths = raw.get("paths") or []
                path = str(paths[0]) if paths else str(raw.get("path") or "")
                shares.append(
                    TrueNasShare(
                        protocol="nfs",
                        name=str(raw.get("comment") or path or "NFS"),
                        path=path,
                        enabled=bool(raw.get("enabled", True)),
                    )
                )
    return shares


class TrueNasClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._cached: TrueNasSummary | None = None
        self._cached_at_monotonic: float = 0.0

    @property
    def web_url(self) -> str | None:
        return self.settings.truenas_web_url or self.settings.truenas_url

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.settings.truenas_api_key}",
            "Accept": "application/json",
        }

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            verify=self.settings.truenas_verify_ssl,
            timeout=10.0,
            transport=self._transport,
        )

    async def _get_json(self, client: httpx.AsyncClient, path: str) -> Any:
        resp = await client.get(
            f"{self.settings.truenas_url}/api/v2.0{path}",
            headers=self._headers(),
        )
        if resp.status_code in (401, 403):
            raise TrueNasClientError("TrueNAS API authentication failed")
        if resp.status_code >= 400:
            raise TrueNasClientError(f"TrueNAS API request failed (HTTP {resp.status_code})")
        return resp.json()

    async def _get_optional(self, client: httpx.AsyncClient, path: str) -> Any:
        try:
            resp = await client.get(
                f"{self.settings.truenas_url}/api/v2.0{path}",
                headers=self._headers(),
            )
            if resp.status_code >= 400:
                return None
            return resp.json()
        except (httpx.HTTPError, ValueError):
            return None

    async def _post_optional(
        self, client: httpx.AsyncClient, path: str, payload: dict[str, Any]
    ) -> Any:
        try:
            resp = await client.post(
                f"{self.settings.truenas_url}/api/v2.0{path}",
                json=payload,
                headers=self._headers(),
            )
            if resp.status_code >= 400:
                return None
            return resp.json()
        except (httpx.HTTPError, ValueError):
            return None

    async def get_summary(self, refresh: bool = False) -> TrueNasSummary:
        if not self.settings.truenas_configured or not self.settings.truenas_url:
            raise TrueNasClientError("TrueNAS API credentials are not configured")

        ttl = self.settings.truenas_cache_ttl_seconds
        if (
            not refresh
            and self._cached is not None
            and ttl > 0
            and (time.monotonic() - self._cached_at_monotonic) < ttl
        ):
            return self._cached.model_copy(deep=True)

        async with self._build_client() as client:
            try:
                sysinfo = await self._get_json(client, "/system/info")
            except httpx.HTTPError as exc:
                raise TrueNasClientError(
                    f"Unable to reach TrueNAS at {self.settings.truenas_url}"
                ) from exc

            pools_raw = await self._get_optional(client, "/pool")
            datasets_raw = await self._get_optional(client, "/pool/dataset")
            alerts_raw = await self._get_optional(client, "/alert/list")
            smb_raw = await self._get_optional(client, "/sharing/smb")
            nfs_raw = await self._get_optional(client, "/sharing/nfs")
            reporting_raw = await self._post_optional(
                client,
                "/reporting/get_data",
                {
                    "graphs": [{"name": "memory"}, {"name": "arcsize"}],
                    "reporting_query": {"unit": "HOUR", "aggregate": True},
                },
            )

        info = sysinfo if isinstance(sysinfo, dict) else {}
        physmem = int(info.get("physmem") or 0)
        loadavg_raw = info.get("loadavg")
        loadavg = (
            [round(float(x), 2) for x in loadavg_raw if isinstance(x, (int, float))]
            if isinstance(loadavg_raw, list)
            else []
        )

        alerts, critical_alerts, warning_alerts = _normalize_alerts(alerts_raw)
        summary = TrueNasSummary(
            version=str(info["version"]) if info.get("version") else None,
            hostname=str(info["hostname"]) if info.get("hostname") else None,
            uptime=str(info["uptime"]) if info.get("uptime") else None,
            loadavg=loadavg,
            pools=_normalize_pools(pools_raw, datasets_raw),
            alerts=alerts,
            critical_alerts=critical_alerts,
            warning_alerts=warning_alerts,
            shares=_normalize_shares(smb_raw, nfs_raw),
            memory=_parse_memory_reporting(reporting_raw, physmem),
            web_url=self.web_url,
            fetched_at=datetime.now(timezone.utc).isoformat(),
            error=None,
        )
        self._cached = summary
        self._cached_at_monotonic = time.monotonic()
        return summary.model_copy(deep=True)
