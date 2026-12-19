from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import Settings
from app.models import ProxmoxGuest, ProxmoxNode


class ProxmoxClientError(Exception):
    """Sanitized error raised when communicating with Proxmox API."""


def _percent(used: float, total: float) -> float:
    if total <= 0:
        return 0.0
    return round((used / total) * 100.0, 1)


def _normalize_node(raw: dict[str, Any], detail: dict[str, Any] | None = None) -> ProxmoxNode:
    detail = detail or {}
    cpuinfo = detail.get("cpuinfo") if isinstance(detail.get("cpuinfo"), dict) else {}
    memory_detail = detail.get("memory") if isinstance(detail.get("memory"), dict) else {}
    swap_detail = detail.get("swap") if isinstance(detail.get("swap"), dict) else {}
    rootfs_detail = detail.get("rootfs") if isinstance(detail.get("rootfs"), dict) else {}

    mem_used = int(raw.get("mem") or memory_detail.get("used") or 0)
    mem_total = int(raw.get("maxmem") or memory_detail.get("total") or 0)
    disk_used = int(raw.get("disk") or rootfs_detail.get("used") or 0)
    disk_total = int(raw.get("maxdisk") or rootfs_detail.get("total") or 0)

    swap_total = int(swap_detail["total"]) if "total" in swap_detail else None
    swap_used = int(swap_detail["used"]) if "used" in swap_detail else None

    loadavg_raw = detail.get("loadavg")
    loadavg = [str(x) for x in loadavg_raw] if isinstance(loadavg_raw, list) else []

    cpu_threads = int(raw.get("maxcpu") or cpuinfo.get("cpus") or 0)
    cpu_cores = int(cpuinfo["cores"]) if cpuinfo.get("cores") is not None else None

    # Prefer /cluster/resources cpu fraction because /nodes/{node}/status can report transient 0
    cpu_fraction = float(raw.get("cpu") if raw.get("cpu") is not None else detail.get("cpu") or 0.0)

    return ProxmoxNode(
        node=str(raw.get("node") or ""),
        status=str(raw.get("status") or "unknown"),
        cpu_percent=round(cpu_fraction * 100.0, 1),
        cpu_cores=cpu_cores,
        cpu_threads=cpu_threads,
        cpu_model=str(cpuinfo["model"]) if cpuinfo.get("model") else None,
        mem_used=mem_used,
        mem_total=mem_total,
        mem_percent=_percent(mem_used, mem_total),
        swap_used=swap_used,
        swap_total=swap_total,
        disk_used=disk_used,
        disk_total=disk_total,
        disk_percent=_percent(disk_used, disk_total),
        uptime=int(raw.get("uptime") or detail.get("uptime") or 0),
        loadavg=loadavg,
        pve_version=str(detail["pveversion"]) if detail.get("pveversion") else None,
    )


def _normalize_guest(raw: dict[str, Any]) -> ProxmoxGuest:
    mem_used = int(raw.get("mem") or 0)
    mem_total = int(raw.get("maxmem") or 0)
    guest_type = "lxc" if raw.get("type") == "lxc" else "qemu"
    vmid = int(raw.get("vmid") or 0)
    return ProxmoxGuest(
        id=str(raw.get("id") or f"{guest_type}/{vmid}"),
        vmid=vmid,
        name=str(raw.get("name") or f"vm-{vmid}"),
        type=guest_type,
        node=str(raw.get("node") or ""),
        status=str(raw.get("status") or "unknown"),
        cpu_percent=round(float(raw.get("cpu") or 0.0) * 100.0, 1),
        maxcpu=int(raw.get("maxcpu") or 0),
        mem_used=mem_used,
        mem_total=mem_total,
        mem_percent=_percent(mem_used, mem_total),
        disk_used=int(raw.get("disk") or 0),
        disk_total=int(raw.get("maxdisk") or 0),
        uptime=int(raw.get("uptime") or 0),
        netin=int(raw.get("netin") or 0),
        netout=int(raw.get("netout") or 0),
        diskread=int(raw.get("diskread") or 0),
        diskwrite=int(raw.get("diskwrite") or 0),
    )


class ProxmoxClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._cached: tuple[list[ProxmoxNode], list[ProxmoxGuest]] | None = None
        self._cached_at_monotonic: float = 0.0
        self._cached_at_iso: str | None = None

    @property
    def web_url(self) -> str | None:
        return self.settings.proxmox_web_url or self.settings.proxmox_url

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": (
                f"PVEAPIToken={self.settings.proxmox_token_id}="
                f"{self.settings.proxmox_token_secret}"
            ),
            "Accept": "application/json",
        }

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            verify=self.settings.proxmox_verify_ssl,
            timeout=10.0,
            transport=self._transport,
        )

    async def get_overview(
        self, refresh: bool = False
    ) -> tuple[list[ProxmoxNode], list[ProxmoxGuest], bool, str]:
        if not self.settings.proxmox_configured or not self.settings.proxmox_url:
            raise ProxmoxClientError("Proxmox API credentials are not configured")

        ttl = self.settings.proxmox_cache_ttl_seconds
        if (
            not refresh
            and self._cached is not None
            and self._cached_at_iso is not None
            and ttl > 0
            and (time.monotonic() - self._cached_at_monotonic) < ttl
        ):
            nodes, guests = self._cached
            return list(nodes), list(guests), True, self._cached_at_iso

        async with self._build_client() as client:
            try:
                resp = await client.get(
                    f"{self.settings.proxmox_url}/api2/json/cluster/resources",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise ProxmoxClientError(
                    f"Unable to reach Proxmox at {self.settings.proxmox_url}"
                ) from exc

            if resp.status_code in (401, 403):
                raise ProxmoxClientError("Proxmox API authentication failed")
            if resp.status_code >= 400:
                raise ProxmoxClientError(
                    f"Proxmox cluster resources request failed (HTTP {resp.status_code})"
                )

            payload = resp.json()
            resources = payload.get("data") if isinstance(payload, dict) else None
            if not isinstance(resources, list):
                raise ProxmoxClientError("Unexpected response format from Proxmox API")

            raw_nodes = [
                r for r in resources if isinstance(r, dict) and r.get("type") == "node"
            ]
            raw_guests = [
                r
                for r in resources
                if isinstance(r, dict)
                and r.get("type") in ("qemu", "lxc")
                and int(r.get("template") or 0) != 1
            ]

            nodes: list[ProxmoxNode] = []
            for raw_node in raw_nodes:
                detail: dict[str, Any] | None = None
                node_name = str(raw_node.get("node") or "")
                if node_name and raw_node.get("status") == "online":
                    detail = await self._fetch_node_status(client, node_name)
                nodes.append(_normalize_node(raw_node, detail))

        nodes.sort(key=lambda n: n.node.lower())
        guests = [_normalize_guest(r) for r in raw_guests]
        guests.sort(key=lambda g: g.vmid)

        fetched_at = datetime.now(timezone.utc).isoformat()
        self._cached = (nodes, guests)
        self._cached_at_monotonic = time.monotonic()
        self._cached_at_iso = fetched_at
        return list(nodes), list(guests), False, fetched_at

    async def _fetch_node_status(
        self, client: httpx.AsyncClient, node_name: str
    ) -> dict[str, Any] | None:
        try:
            resp = await client.get(
                f"{self.settings.proxmox_url}/api2/json/nodes/{node_name}/status",
                headers=self._headers(),
            )
            if resp.status_code >= 400:
                return None
            payload = resp.json()
            data = payload.get("data") if isinstance(payload, dict) else None
            return data if isinstance(data, dict) else None
        except (httpx.HTTPError, ValueError):
            return None
