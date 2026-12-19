from __future__ import annotations

import re

import httpx

from app.config import Settings
from app.models import WatchtowerMetrics

_METRIC_LINE_RE = re.compile(
    r"^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+([-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)"
)

_METRIC_FIELD_MAP = {
    "watchtower_containers_scanned": "scanned",
    "watchtower_containers_updated": "updated",
    "watchtower_containers_failed": "failed",
    "watchtower_containers_skipped": "skipped",
    "watchtower_scans_total": "scans_total",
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
