from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import Settings
from app.models import (
    NpmAccessListOption,
    NpmCertificateOption,
    ProxyHost,
    ProxyHostWriteRequest,
)


class NpmClientError(Exception):
    """Sanitized error raised when communicating with Nginx Proxy Manager."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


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


def _extract_npm_error(resp: httpx.Response, fallback: str) -> str:
    try:
        payload = resp.json()
        if isinstance(payload, dict):
            err = payload.get("error")
            if isinstance(err, dict) and err.get("message"):
                return str(err["message"])
            if isinstance(err, str) and err.strip():
                return err.strip()
            if isinstance(payload.get("message"), str):
                return payload["message"].strip()
    except ValueError:
        pass
    return f"{fallback} (HTTP {resp.status_code})"


def normalize_proxy_host(raw: dict[str, Any]) -> ProxyHost:
    domains = [str(d).strip() for d in (raw.get("domain_names") or []) if str(d).strip()]
    certificate = raw.get("certificate") if isinstance(raw.get("certificate"), dict) else None
    access_list = raw.get("access_list") if isinstance(raw.get("access_list"), dict) else None
    meta = raw.get("meta") if isinstance(raw.get("meta"), dict) else {}

    ssl_forced = bool(raw.get("ssl_forced"))
    cert_id = int(raw.get("certificate_id") or 0)
    acl_id = int(raw.get("access_list_id") or 0)
    ssl_enabled = cert_id > 0 or ssl_forced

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
        certificate_id=cert_id,
        access_list_id=acl_id,
        http2_support=bool(raw.get("http2_support")),
        hsts_enabled=bool(raw.get("hsts_enabled")),
        hsts_subdomains=bool(raw.get("hsts_subdomains")),
        block_exploits=bool(raw.get("block_exploits")),
        caching_enabled=bool(raw.get("caching_enabled")),
        advanced_config=str(raw.get("advanced_config") or ""),
        cert_name=certificate.get("nice_name") if certificate else None,
        cert_expires_on=cert_expires_on,
        cert_days_remaining=_days_remaining(cert_expires_on),
        access_list_name=access_list.get("name") if access_list else None,
        websocket_support=bool(raw.get("allow_websocket_upgrade")),
        online=online,
        nginx_error=str(nginx_err).strip() if nginx_err else None,
    )


def _clean_domains(domains: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for d in domains:
        val = d.strip().lower()
        if not val or val in seen:
            continue
        seen.add(val)
        cleaned.append(val)
    if not cleaned:
        raise NpmClientError("At least one domain name is required", status_code=400)
    return cleaned


def _build_write_payload(
    payload: ProxyHostWriteRequest,
    existing: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build exact 16-key payload matching NPM's additionalProperties:false schema."""
    domains = _clean_domains(payload.domain_names)
    forward_host = payload.forward_host.strip()
    if not forward_host:
        raise NpmClientError("Forward host is required", status_code=400)

    cert_id = int(payload.certificate_id or 0)
    has_cert = cert_id > 0

    existing_locations: list[Any] = []
    existing_advanced = ""
    clean_meta: dict[str, Any] = {
        "letsencrypt_agree": False,
        "dns_challenge": False,
    }

    if isinstance(existing, dict):
        if isinstance(existing.get("locations"), list):
            existing_locations = existing["locations"]
        existing_advanced = str(existing.get("advanced_config") or "")
        raw_meta = existing.get("meta")
        if isinstance(raw_meta, dict):
            clean_meta = {
                "letsencrypt_agree": bool(raw_meta.get("letsencrypt_agree", False)),
                "dns_challenge": bool(raw_meta.get("dns_challenge", False)),
            }
            if raw_meta.get("letsencrypt_email"):
                clean_meta["letsencrypt_email"] = str(raw_meta["letsencrypt_email"])

    advanced_config = (
        existing_advanced if payload.advanced_config is None else payload.advanced_config
    )

    hsts_enabled = bool(payload.hsts_enabled and has_cert)
    return {
        "domain_names": domains,
        "forward_scheme": payload.forward_scheme,
        "forward_host": forward_host,
        "forward_port": int(payload.forward_port),
        "access_list_id": int(payload.access_list_id or 0),
        "certificate_id": cert_id,
        "ssl_forced": bool(payload.ssl_forced and has_cert),
        "caching_enabled": bool(payload.caching_enabled),
        "block_exploits": bool(payload.block_exploits),
        "allow_websocket_upgrade": bool(payload.allow_websocket_upgrade),
        "http2_support": bool(payload.http2_support and has_cert),
        "hsts_enabled": hsts_enabled,
        "hsts_subdomains": bool(payload.hsts_subdomains and hsts_enabled),
        "advanced_config": advanced_config,
        "locations": existing_locations,
        "meta": clean_meta,
    }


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

    def invalidate_cache(self) -> None:
        self._cached_hosts = None
        self._cached_at_monotonic = 0.0
        self._cached_at_iso = None

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            verify=self.settings.npm_verify_ssl,
            timeout=15.0,
            transport=self._transport,
        )

    def _token_is_valid(self) -> bool:
        if not self._token:
            return False
        if self._token_expires_at is None:
            return True
        return time.monotonic() < (self._token_expires_at - 60)

    def _ensure_configured(self) -> None:
        if not self.settings.npm_configured or not self.settings.npm_base_url:
            raise NpmClientError("Nginx Proxy Manager credentials are not configured", 503)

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
                raise NpmClientError("Nginx Proxy Manager base URL is not configured", 503)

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
                raise NpmClientError("Nginx Proxy Manager authentication failed", 502)
            if resp.status_code >= 400:
                raise NpmClientError(
                    f"Nginx Proxy Manager token request failed (HTTP {resp.status_code})", 502
                )

            payload = resp.json()
            token = payload.get("token")
            if not token:
                raise NpmClientError("Nginx Proxy Manager returned no token", 502)

            self._token = str(token)
            expires_dt = _parse_datetime(payload.get("expires"))
            if expires_dt is not None:
                ttl = max(0.0, (expires_dt - datetime.now(timezone.utc)).total_seconds())
                self._token_expires_at = time.monotonic() + ttl
            else:
                self._token_expires_at = time.monotonic() + 3600
            return self._token

    async def _request_with_auth(
        self,
        client: httpx.AsyncClient,
        method: str,
        path: str,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> httpx.Response:
        token = await self._get_token(client)
        url = f"{self.settings.npm_base_url}{path}"
        try:
            resp = await client.request(
                method,
                url,
                params=params,
                json=json_body,
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code in (401, 403) and (
                self.settings.npm_identity and self.settings.npm_secret
            ):
                token = await self._get_token(client, force_refresh=True)
                resp = await client.request(
                    method,
                    url,
                    params=params,
                    json=json_body,
                    headers={"Authorization": f"Bearer {token}"},
                )
        except httpx.HTTPError as exc:
            raise NpmClientError(
                f"Unable to reach Nginx Proxy Manager at {self.settings.npm_base_url}"
            ) from exc
        return resp

    async def list_proxy_hosts(self, refresh: bool = False) -> tuple[list[ProxyHost], bool, str]:
        self._ensure_configured()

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
            resp = await self._request_with_auth(
                client,
                "GET",
                "/api/nginx/proxy-hosts",
                params={"expand": "certificate,access_list"},
            )

        if resp.status_code in (401, 403):
            raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
        if resp.status_code >= 400:
            raise NpmClientError(
                _extract_npm_error(resp, "Nginx Proxy Manager proxy host request failed"), 502
            )

        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise NpmClientError("Unexpected response format from Nginx Proxy Manager", 502)

        hosts = [normalize_proxy_host(item) for item in raw_items if isinstance(item, dict)]
        fetched_at = datetime.now(timezone.utc).isoformat()
        self._cached_hosts = hosts
        self._cached_at_monotonic = time.monotonic()
        self._cached_at_iso = fetched_at
        return list(hosts), False, fetched_at

    async def get_options(
        self,
    ) -> tuple[list[NpmCertificateOption], list[NpmAccessListOption]]:
        self._ensure_configured()

        async with self._build_client() as client:
            cert_resp = await self._request_with_auth(client, "GET", "/api/nginx/certificates")
            if cert_resp.status_code in (401, 403):
                raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
            if cert_resp.status_code >= 400:
                raise NpmClientError(
                    _extract_npm_error(cert_resp, "Failed to load NPM certificates"), 502
                )
            certs_raw = cert_resp.json()

            acl_raw: Any = []
            try:
                acl_resp = await self._request_with_auth(client, "GET", "/api/nginx/access-lists")
                if acl_resp.status_code == 200:
                    acl_raw = acl_resp.json()
            except NpmClientError:
                acl_raw = []

        certs: list[NpmCertificateOption] = []
        if isinstance(certs_raw, list):
            for c in certs_raw:
                if not isinstance(c, dict) or c.get("id") is None:
                    continue
                expires_on = c.get("expires_on")
                certs.append(
                    NpmCertificateOption(
                        id=int(c["id"]),
                        nice_name=str(c.get("nice_name") or f"Certificate #{c['id']}"),
                        domain_names=[
                            str(d).strip() for d in (c.get("domain_names") or []) if str(d).strip()
                        ],
                        expires_on=expires_on if isinstance(expires_on, str) else None,
                        days_remaining=_days_remaining(
                            expires_on if isinstance(expires_on, str) else None
                        ),
                        provider=str(c["provider"]) if c.get("provider") else None,
                    )
                )
        certs.sort(key=lambda c: c.nice_name.lower())

        acls: list[NpmAccessListOption] = []
        if isinstance(acl_raw, list):
            for a in acl_raw:
                if not isinstance(a, dict) or a.get("id") is None:
                    continue
                acls.append(
                    NpmAccessListOption(
                        id=int(a["id"]),
                        name=str(a.get("name") or f"Access List #{a['id']}"),
                    )
                )
        acls.sort(key=lambda a: a.name.lower())
        return certs, acls

    async def _fetch_expanded_host(
        self, client: httpx.AsyncClient, proxy_id: int, fallback: dict[str, Any]
    ) -> ProxyHost:
        resp = await self._request_with_auth(
            client,
            "GET",
            f"/api/nginx/proxy-hosts/{proxy_id}",
            params={"expand": "certificate,access_list"},
        )
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and data.get("id") is not None:
                return normalize_proxy_host(data)
        return normalize_proxy_host(fallback)

    async def create_proxy_host(self, payload: ProxyHostWriteRequest) -> ProxyHost:
        self._ensure_configured()
        body = _build_write_payload(payload, existing=None)

        async with self._build_client() as client:
            resp = await self._request_with_auth(
                client, "POST", "/api/nginx/proxy-hosts", json_body=body
            )
            if resp.status_code in (400, 422):
                raise NpmClientError(
                    _extract_npm_error(resp, "Invalid proxy host configuration"), 400
                )
            if resp.status_code in (401, 403):
                raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
            if resp.status_code >= 400:
                raise NpmClientError(
                    _extract_npm_error(resp, "Failed to create proxy host"), 502
                )

            created = resp.json()
            if not isinstance(created, dict) or created.get("id") is None:
                raise NpmClientError("Unexpected response creating proxy host", 502)
            host = await self._fetch_expanded_host(client, int(created["id"]), fallback=created)

        self.invalidate_cache()
        return host

    async def update_proxy_host(
        self, proxy_id: int, payload: ProxyHostWriteRequest
    ) -> ProxyHost:
        self._ensure_configured()

        async with self._build_client() as client:
            get_resp = await self._request_with_auth(
                client, "GET", f"/api/nginx/proxy-hosts/{proxy_id}"
            )
            if get_resp.status_code == 404:
                raise NpmClientError(f"Proxy host #{proxy_id} not found", 404)
            if get_resp.status_code in (401, 403):
                raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
            if get_resp.status_code >= 400:
                raise NpmClientError(
                    _extract_npm_error(get_resp, f"Failed to fetch proxy host #{proxy_id}"), 502
                )
            existing = get_resp.json() if isinstance(get_resp.json(), dict) else {}
            body = _build_write_payload(payload, existing=existing)

            put_resp = await self._request_with_auth(
                client, "PUT", f"/api/nginx/proxy-hosts/{proxy_id}", json_body=body
            )
            if put_resp.status_code == 404:
                raise NpmClientError(f"Proxy host #{proxy_id} not found", 404)
            if put_resp.status_code in (400, 422):
                raise NpmClientError(
                    _extract_npm_error(put_resp, "Invalid proxy host configuration"), 400
                )
            if put_resp.status_code in (401, 403):
                raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
            if put_resp.status_code >= 400:
                raise NpmClientError(
                    _extract_npm_error(put_resp, f"Failed to update proxy host #{proxy_id}"), 502
                )

            updated = put_resp.json() if isinstance(put_resp.json(), dict) else existing
            host = await self._fetch_expanded_host(client, proxy_id, fallback=updated)

        self.invalidate_cache()
        return host

    async def set_proxy_host_enabled(self, proxy_id: int, enabled: bool) -> bool:
        self._ensure_configured()
        action = "enable" if enabled else "disable"

        async with self._build_client() as client:
            resp = await self._request_with_auth(
                client, "POST", f"/api/nginx/proxy-hosts/{proxy_id}/{action}"
            )

        if resp.status_code == 404:
            raise NpmClientError(f"Proxy host #{proxy_id} not found", 404)
        if resp.status_code in (401, 403):
            raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
        if resp.status_code >= 400:
            raise NpmClientError(
                _extract_npm_error(resp, f"Failed to {action} proxy host #{proxy_id}"), 502
            )

        self.invalidate_cache()
        return enabled

    async def delete_proxy_host(self, proxy_id: int) -> None:
        self._ensure_configured()

        async with self._build_client() as client:
            resp = await self._request_with_auth(
                client, "DELETE", f"/api/nginx/proxy-hosts/{proxy_id}"
            )

        if resp.status_code == 404:
            raise NpmClientError(f"Proxy host #{proxy_id} not found", 404)
        if resp.status_code in (401, 403):
            raise NpmClientError("Nginx Proxy Manager rejected authorization", 502)
        if resp.status_code >= 400:
            raise NpmClientError(
                _extract_npm_error(resp, f"Failed to delete proxy host #{proxy_id}"), 502
            )

        self.invalidate_cache()
