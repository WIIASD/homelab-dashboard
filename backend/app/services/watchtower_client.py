from __future__ import annotations

import re
from typing import Literal

import httpx

from app.config import Settings
from app.models import (
    ContainerLogLine,
    WatchtowerMetrics,
    WatchtowerSession,
    WatchtowerUpdatedContainer,
)

_METRIC_LINE_RE = re.compile(
    r"^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+([-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)"
)
_LOGFMT_RE = re.compile(r'([A-Za-z0-9_.-]+)=(?:"((?:\\.|[^"\\])*)"|(\S+))')
_VERSION_RE = re.compile(r"^Watchtower\s+([^\s]+)")
_NEXT_RUN_RE = re.compile(r"^Next scheduled run:\s+(.+?)(?:\s+in\s+.+)?$")

_METRIC_FIELD_MAP = {
    "watchtower_containers_scanned": "scanned",
    "watchtower_containers_updated": "updated",
    "watchtower_containers_failed": "failed",
    "watchtower_containers_skipped": "skipped",
    "watchtower_containers_restarted": "restarted",
    "watchtower_containers_restarted_total": "restarted_total",
    "watchtower_scans_total": "scans_total",
    "watchtower_scans_failed_total": "scans_failed_total",
    "watchtower_scans_skipped_total": "scans_skipped_total",
}


class WatchtowerClientError(Exception):
    """Sanitized error raised when communicating with Watchtower HTTP API."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def parse_watchtower_metrics(text: str) -> WatchtowerMetrics:
    values: dict[str, int] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        match = _METRIC_LINE_RE.match(line)
        if not match:
            continue
        metric_name, raw_val = match.groups()
        field_name = _METRIC_FIELD_MAP.get(metric_name)
        if field_name is None:
            continue
        try:
            values[field_name] = int(float(raw_val))
        except ValueError:
            continue
    return WatchtowerMetrics(**values)


def parse_logfmt(text: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for match in _LOGFMT_RE.finditer(text):
        key, quoted_val, bare_val = match.groups()
        if quoted_val is not None:
            fields[key] = quoted_val.replace('\\"', '"').replace("\\\\", "\\")
        else:
            fields[key] = bare_val or ""
    return fields


def _safe_int(raw: str | None) -> int:
    if raw is None:
        return 0
    try:
        return int(raw)
    except ValueError:
        return 0


def parse_watchtower_logs(
    lines: list[ContainerLogLine], max_sessions: int = 5
) -> tuple[str | None, str | None, list[WatchtowerSession]]:
    version: str | None = None
    next_run: str | None = None
    sessions: list[WatchtowerSession] = []

    pending_trigger: Literal["manual", "scheduled"] = "scheduled"
    pending_containers: dict[str, WatchtowerUpdatedContainer] = {}

    for line in lines:
        fields = parse_logfmt(line.message)
        if not fields:
            continue
        if fields.get("path") == "/v1/metrics":
            continue

        msg = fields.get("msg", "")
        level = fields.get("level", "").lower()

        ver_match = _VERSION_RE.match(msg)
        if ver_match:
            version = ver_match.group(1)
            continue

        next_match = _NEXT_RUN_RE.match(msg)
        if next_match:
            next_run = next_match.group(1).strip()
            continue

        if msg == "Received HTTP API update request":
            pending_trigger = "manual"
            continue

        if msg == "Found new image":
            cname = fields.get("container")
            if cname:
                entry = pending_containers.get(cname) or WatchtowerUpdatedContainer(name=cname)
                if fields.get("image"):
                    entry.image = fields["image"]
                if fields.get("new_id"):
                    entry.new_image_id = fields["new_id"]
                pending_containers[cname] = entry
            continue

        if msg == "Started new container":
            cname = fields.get("container")
            if cname:
                entry = pending_containers.get(cname) or WatchtowerUpdatedContainer(name=cname)
                if fields.get("image"):
                    entry.image = fields["image"]
                if fields.get("new_id"):
                    entry.new_container_id = fields["new_id"]
                entry.result = "updated"
                pending_containers[cname] = entry
            continue

        if msg == "Removing image":
            cname = fields.get("container_name") or fields.get("container")
            if cname:
                entry = pending_containers.get(cname) or WatchtowerUpdatedContainer(name=cname)
                if fields.get("image_id"):
                    entry.old_image_id = fields["image_id"]
                if not entry.image and fields.get("image_name"):
                    entry.image = fields["image_name"]
                pending_containers[cname] = entry
            continue

        if level == "error":
            cname = fields.get("container") or fields.get("container_name")
            if cname:
                entry = pending_containers.get(cname) or WatchtowerUpdatedContainer(name=cname)
                if fields.get("image") and not entry.image:
                    entry.image = fields["image"]
                entry.result = "failed"
                entry.error = fields.get("error") or msg
                pending_containers[cname] = entry
            continue

        if msg == "Update session completed":
            ordered = sorted(pending_containers.values(), key=lambda c: c.name.lower())
            sessions.append(
                WatchtowerSession(
                    completed_at=line.timestamp or fields.get("time"),
                    trigger=pending_trigger,
                    scanned=_safe_int(fields.get("scanned")),
                    updated=_safe_int(fields.get("updated")),
                    failed=_safe_int(fields.get("failed")),
                    skipped=_safe_int(fields.get("skipped")),
                    containers=ordered,
                )
            )
            pending_trigger = "scheduled"
            pending_containers = {}

    recent = list(reversed(sessions[-max_sessions:]))
    return version, next_run, recent


class WatchtowerClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.settings.watchtower_token}",
        }

    async def get_metrics(self) -> WatchtowerMetrics:
        if not self.settings.watchtower_configured or not self.settings.watchtower_url:
            raise WatchtowerClientError("Watchtower HTTP API is not configured", 503)

        async with httpx.AsyncClient(
            verify=self.settings.watchtower_verify_ssl,
            timeout=10.0,
            transport=self._transport,
        ) as client:
            try:
                resp = await client.get(
                    f"{self.settings.watchtower_url}/v1/metrics",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise WatchtowerClientError(
                    f"Unable to reach Watchtower at {self.settings.watchtower_url}"
                ) from exc

        if resp.status_code in (401, 403):
            raise WatchtowerClientError("Watchtower API authentication failed", 502)
        if resp.status_code >= 400:
            raise WatchtowerClientError(
                f"Watchtower metrics request failed (HTTP {resp.status_code})", 502
            )
        return parse_watchtower_metrics(resp.text)

    async def trigger_update(self) -> tuple[str, WatchtowerMetrics | None]:
        if not self.settings.watchtower_configured or not self.settings.watchtower_url:
            raise WatchtowerClientError("Watchtower HTTP API is not configured", 503)

        async with httpx.AsyncClient(
            verify=self.settings.watchtower_verify_ssl,
            timeout=120.0,
            transport=self._transport,
        ) as client:
            try:
                resp = await client.post(
                    f"{self.settings.watchtower_url}/v1/update",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise WatchtowerClientError(
                    f"Unable to reach Watchtower at {self.settings.watchtower_url}"
                ) from exc

        if resp.status_code in (401, 403):
            raise WatchtowerClientError("Watchtower API authentication failed", 502)
        if resp.status_code not in (200, 204):
            raise WatchtowerClientError(
                f"Watchtower update request failed (HTTP {resp.status_code})", 502
            )

        metrics: WatchtowerMetrics | None = None
        try:
            metrics = await self.get_metrics()
        except WatchtowerClientError:
            metrics = None
        return "Watchtower update check completed.", metrics
