from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import Settings
from app.models import ProxyHost


class NpmClientError(Exception):
    """Sanitized error raised when communicating with Nginx Proxy Manager."""


def _parse_datetime(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    candidate = raw.strip()
    if candidate.endswith("Z"):
        candidate = candidate[:-1] + "+00:00"
    if " " in candidate and "T" not in candidate:
        candidate = candidate.replace(" ", "T", 1)
    try:
        dt = datetime.fromisoformat(candidate)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _days_remaining(expires_on: str | None) -> int | None:
    dt = _parse_datetime(expires_on)
    if dt is None:
        return None
    delta = dt - datetime.now(timezone.utc)
    return delta.days


def normalize_proxy_host(raw: dict[str, Any]) -> ProxyHost:
    domains = [str(d).strip() for d in (raw.get("domain_names") or []) if str(d).strip()]
    certificate = raw.get("certificate") if isinstance(raw.get("certificate"), dict) else None
    access_list = raw.get("access_list") if isinstance(raw.get("access_list"), dict) else None
    meta = raw.get("meta") if isinstance(raw.get("meta"), dict) else {}

    ssl_forced = bool(raw.get("ssl_forced"))
    cert_id = raw.get("certificate_id")
    ssl_enabled = bool(cert_id) or ssl_forced

    primary_domain = domains[0] if domains else ""
    primary_scheme = "https" if ssl_enabled else "http"
    primary_url = f"{primary_scheme}://{primary_domain}" if primary_domain else ""

    cert_expires_on = certificate.get("expires_on") if certificate else None
    nginx_online_raw = meta.get("nginx_online")
    online = bool(nginx_online_raw) if isinstance(nginx_online_raw, bool) else None
    nginx_err = meta.get("nginx_err")

    return ProxyHost(
        id=int(raw["id"]),
        domain_names=domains,
        primary_url=primary_url,
        forward_scheme=str(raw.get("forward_scheme") or "http"),
        forward_host=str(raw.get("forward_host") or ""),
        forward_port=int(raw.get("forward_port") or 80),
        enabled=bool(raw.get("enabled", True)),
        ssl_enabled=ssl_enabled,
        ssl_forced=ssl_forced,
        cert_name=certificate.get("nice_name") if certificate else None,
        cert_expires_on=cert_expires_on,
        cert_days_remaining=_days_remaining(cert_expires_on),
        access_list_name=access_list.get("name") if access_list else None,
        websocket_support=bool(raw.get("allow_websocket_upgrade")),
        online=online,
        nginx_error=str(nginx_err).strip() if nginx_err else None,
    )


class NpmClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._token: str | None = settings.npm_token
        self._token_expires_at: float | None = None
        self._token_lock = asyncio.Lock()

        self._cached_hosts: list[ProxyHost] | None = None
        self._cached_at_monotonic: float = 0.0
        self._cached_at_iso: str | None = None

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            verify=self.settings.npm_verify_ssl,
            timeout=10.0,
            transport=self._transport,
        )

    def _token_is_valid(self) -> bool:
        if not self._token:
            return False
        if self._token_expires_at is None:
            return True
        return time.monotonic() < (self._token_expires_at - 60)

    async def _get_token(self, client: httpx.AsyncClient, force_refresh: bool = False) -> str:
        async with self._token_lock:
            if not force_refresh and self._token_is_valid() and self._token:
                return self._token

            if self.settings.npm_token and not (
                self.settings.npm_identity and self.settings.npm_secret
            ):
                self._token = self.settings.npm_token
                self._token_expires_at = None
                return self._token

            if not self.settings.npm_base_url:
                raise NpmClientError("Nginx Proxy Manager base URL is not configured")

            try:
                resp = await client.post(
                    f"{self.settings.npm_base_url}/api/tokens",
                    json={
                        "identity": self.settings.npm_identity,
                        "secret": self.settings.npm_secret,
                    },
                )
            except httpx.HTTPError as exc:
                raise NpmClientError(
                    f"Unable to reach Nginx Proxy Manager at {self.settings.npm_base_url}"
                ) from exc

            if resp.status_code in (400, 401, 403):
                raise NpmClientError("Nginx Proxy Manager authentication failed")
            if resp.status_code >= 400:
                raise NpmClientError(
                    f"Nginx Proxy Manager token request failed (HTTP {resp.status_code})"
                )

            payload = resp.json()
            token = payload.get("token")
            if not token:
                raise NpmClientError("Nginx Proxy Manager returned no token")

            self._token = str(token)
            expires_dt = _parse_datetime(payload.get("expires"))
            if expires_dt is not None:
                ttl = max(0.0, (expires_dt - datetime.now(timezone.utc)).total_seconds())
                self._token_expires_at = time.monotonic() + ttl
            else:
                self._token_expires_at = time.monotonic() + 3600
            return self._token

    async def list_proxy_hosts(self, refresh: bool = False) -> tuple[list[ProxyHost], bool, str]:
        if not self.settings.npm_configured:
            raise NpmClientError("Nginx Proxy Manager credentials are not configured")

        ttl = self.settings.npm_cache_ttl_seconds
        if (
            not refresh
            and self._cached_hosts is not None
            and self._cached_at_iso is not None
            and ttl > 0
            and (time.monotonic() - self._cached_at_monotonic) < ttl
        ):
            return list(self._cached_hosts), True, self._cached_at_iso

        async with self._build_client() as client:
            token = await self._get_token(client)
            resp = await self._fetch_hosts(client, token)

            if resp.status_code in (401, 403) and (
                self.settings.npm_identity and self.settings.npm_secret
            ):
                token = await self._get_token(client, force_refresh=True)
                resp = await self._fetch_hosts(client, token)

            if resp.status_code in (401, 403):
                raise NpmClientError("Nginx Proxy Manager rejected authorization")
            if resp.status_code >= 400:
                raise NpmClientError(
                    f"Nginx Proxy Manager proxy host request failed (HTTP {resp.status_code})"
                )

            raw_items = resp.json()
            if not isinstance(raw_items, list):
                raise NpmClientError("Unexpected response format from Nginx Proxy Manager")

        hosts = [normalize_proxy_host(item) for item in raw_items if isinstance(item, dict)]
        fetched_at = datetime.now(timezone.utc).isoformat()
        self._cached_hosts = hosts
        self._cached_at_monotonic = time.monotonic()
        self._cached_at_iso = fetched_at
        return list(hosts), False, fetched_at

    async def _fetch_hosts(self, client: httpx.AsyncClient, token: str) -> httpx.Response:
        try:
            return await client.get(
                f"{self.settings.npm_base_url}/api/nginx/proxy-hosts",
                params={"expand": "certificate,access_list"},
                headers={"Authorization": f"Bearer {token}"},
            )
        except httpx.HTTPError as exc:
            raise NpmClientError(
                f"Unable to reach Nginx Proxy Manager at {self.settings.npm_base_url}"
            ) from exc
