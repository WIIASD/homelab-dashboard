from __future__ import annotations

import asyncio
import re
import time
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import quote

import httpx

from app.config import Settings
from app.models import (
    DiskTemperature,
    ProxmoxConfigDevice,
    ProxmoxGuest,
    ProxmoxGuestDetailResponse,
    ProxmoxNetworkInterface,
    ProxmoxNode,
    ProxmoxNodeDetailResponse,
    ProxmoxPhysicalDisk,
    ProxmoxSnapshot,
    ProxmoxStoragePool,
)

_NODE_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
_DISK_KEY_RE = re.compile(
    r"^(scsi\d+|virtio\d+|sata\d+|ide\d+|efidisk\d+|tpmstate\d+|unused\d+|rootfs|mp\d+)$"
)
_NET_KEY_RE = re.compile(r"^net\d+$")
_PASSTHROUGH_KEY_RE = re.compile(r"^(hostpci\d+|usb\d+)$")
_SMART_CACHE_TTL_SECONDS = 120.0
_SMART_ATTR_TEMP_RE = re.compile(r"^\s*(-?\d+)")
_SMART_TEXT_TEMP_RE = re.compile(
    r"(?im)^\s*Temperature(?:\s+Sensor\s+1)?\s*:\s*(-?\d+)\s*Celsius\b"
)


def parse_smart_temperature_c(raw: dict[str, Any] | None) -> int | None:
    """Extract disk temperature in Celsius from Proxmox /disks/smart output."""
    if not isinstance(raw, dict):
        return None

    attrs = raw.get("attributes")
    if isinstance(attrs, list):
        preferred: list[dict[str, Any]] = []
        fallback: list[dict[str, Any]] = []
        for entry in attrs:
            if not isinstance(entry, dict):
                continue
            attr_id = entry.get("id")
            name = str(entry.get("name") or "").lower()
            if attr_id in (194, 190):
                preferred.append(entry)
            elif "temperature" in name:
                fallback.append(entry)
        for entry in preferred + fallback:
            match = _SMART_ATTR_TEMP_RE.match(str(entry.get("raw") or ""))
            if match:
                val = int(match.group(1))
                if -20 <= val <= 150:
                    return val

    text = raw.get("text")
    if isinstance(text, str):
        match = _SMART_TEXT_TEMP_RE.search(text)
        if match:
            val = int(match.group(1))
            if -20 <= val <= 150:
                return val

    return None


class ProxmoxClientError(Exception):
    """Sanitized error raised when communicating with Proxmox API."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _percent(used: float, total: float) -> float:
    if total <= 0:
        return 0.0
    return round((used / total) * 100.0, 1)


def _node_web_url(base: str | None, node: str) -> str | None:
    if not base or not node:
        return None
    return f"{base.rstrip('/')}/#v1:0:=node/{node}"


def _guest_web_url(base: str | None, guest_type: str, vmid: int) -> str | None:
    if not base or not vmid:
        return None
    return f"{base.rstrip('/')}/#v1:0:={guest_type}/{vmid}"


def _normalize_node(
    raw: dict[str, Any], detail: dict[str, Any] | None = None, web_base: str | None = None
) -> ProxmoxNode:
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
    node_name = str(raw.get("node") or "")

    return ProxmoxNode(
        node=node_name,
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
        web_url=_node_web_url(web_base, node_name),
    )


def _normalize_guest(raw: dict[str, Any], web_base: str | None = None) -> ProxmoxGuest:
    mem_used = int(raw.get("mem") or 0)
    mem_total = int(raw.get("maxmem") or 0)
    guest_type: Literal["qemu", "lxc"] = "lxc" if raw.get("type") == "lxc" else "qemu"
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
        web_url=_guest_web_url(web_base, guest_type, vmid),
    )


def _normalize_storage(items: list[Any]) -> list[ProxmoxStoragePool]:
    pools: list[ProxmoxStoragePool] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        used = int(raw.get("used") or 0)
        total = int(raw.get("total") or 0)
        content_raw = str(raw.get("content") or "")
        content = [part.strip() for part in content_raw.split(",") if part.strip()]
        pools.append(
            ProxmoxStoragePool(
                storage=str(raw.get("storage") or ""),
                type=str(raw.get("type") or "unknown"),
                content=content,
                active=bool(raw.get("active")),
                enabled=bool(raw.get("enabled", True)),
                used=used,
                avail=int(raw.get("avail") or 0),
                total=total,
                used_percent=_percent(used, total),
            )
        )
    pools.sort(key=lambda p: p.storage.lower())
    return pools


def _normalize_networks(items: list[Any]) -> list[ProxmoxNetworkInterface]:
    nets: list[ProxmoxNetworkInterface] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        nets.append(
            ProxmoxNetworkInterface(
                iface=str(raw.get("iface") or ""),
                type=str(raw.get("type") or "unknown"),
                active=bool(raw.get("active")),
                autostart=bool(raw.get("autostart")),
                cidr=str(raw["cidr"]) if raw.get("cidr") else None,
                address=str(raw["address"]) if raw.get("address") else None,
                gateway=str(raw["gateway"]) if raw.get("gateway") else None,
                bridge_ports=str(raw["bridge_ports"]) if raw.get("bridge_ports") else None,
                comments=str(raw["comments"]).strip() if raw.get("comments") else None,
            )
        )
    nets.sort(key=lambda n: (not n.active, n.iface.lower()))
    return nets


def _normalize_disks(items: list[Any]) -> list[ProxmoxPhysicalDisk]:
    disks: list[ProxmoxPhysicalDisk] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        wearout = raw.get("wearout")
        disks.append(
            ProxmoxPhysicalDisk(
                devpath=str(raw.get("devpath") or ""),
                model=str(raw["model"]).strip() if raw.get("model") else None,
                type=str(raw.get("type") or "unknown"),
                size=int(raw.get("size") or 0),
                health=str(raw["health"]) if raw.get("health") else None,
                serial=str(raw["serial"]) if raw.get("serial") else None,
                wearout=str(wearout) if wearout is not None and str(wearout) != "N/A" else None,
                used=str(raw["used"]) if raw.get("used") else None,
            )
        )
    disks.sort(key=lambda d: d.devpath.lower())
    return disks


def _normalize_snapshots(items: list[Any]) -> list[ProxmoxSnapshot]:
    snaps: list[ProxmoxSnapshot] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("name") or "")
        if not name or name == "current":
            continue
        snaps.append(
            ProxmoxSnapshot(
                name=name,
                description=str(raw["description"]).strip() if raw.get("description") else None,
                snaptime=int(raw["snaptime"]) if raw.get("snaptime") is not None else None,
                vmstate=bool(raw.get("vmstate")),
            )
        )
    snaps.sort(key=lambda s: s.snaptime or 0, reverse=True)
    return snaps


def _sort_device_key(key: str) -> tuple[str, int]:
    match = re.match(r"^([a-z]+)(\d*)$", key)
    if not match:
        return (key, 0)
    return (match.group(1), int(match.group(2)) if match.group(2) else 0)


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
        self._smart_cache: dict[
            str, tuple[float, list[DiskTemperature], dict[str, int | None]]
        ] = {}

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

    def _validate_node(self, node: str) -> None:
        if not _NODE_NAME_RE.match(node):
            raise ProxmoxClientError("Invalid Proxmox node name", status_code=400)

    def _ensure_configured(self) -> str:
        if not self.settings.proxmox_configured or not self.settings.proxmox_url:
            raise ProxmoxClientError("Proxmox API credentials are not configured", status_code=503)
        return self.settings.proxmox_url

    async def _fetch_optional_data(self, client: httpx.AsyncClient, path: str) -> Any:
        try:
            resp = await client.get(
                f"{self.settings.proxmox_url}/api2/json{path}",
                headers=self._headers(),
            )
            if resp.status_code >= 400:
                return None
            payload = resp.json()
            return payload.get("data") if isinstance(payload, dict) else None
        except (httpx.HTTPError, ValueError):
            return None

    async def _fetch_cluster_resources(self, client: httpx.AsyncClient) -> list[dict[str, Any]]:
        base = self._ensure_configured()
        try:
            resp = await client.get(
                f"{base}/api2/json/cluster/resources",
                headers=self._headers(),
            )
        except httpx.HTTPError as exc:
            raise ProxmoxClientError(f"Unable to reach Proxmox at {base}") from exc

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
        return [r for r in resources if isinstance(r, dict)]

    async def _get_node_disk_temps(
        self,
        client: httpx.AsyncClient,
        node: str,
        disks: list[ProxmoxPhysicalDisk] | None = None,
    ) -> tuple[list[DiskTemperature], dict[str, int | None]]:
        cached = self._smart_cache.get(node)
        if cached is not None and (time.monotonic() - cached[0]) < _SMART_CACHE_TTL_SECONDS:
            return list(cached[1]), dict(cached[2])

        resolved_disks = disks
        if resolved_disks is None:
            disks_raw = await self._fetch_optional_data(client, f"/nodes/{node}/disks/list")
            resolved_disks = _normalize_disks(disks_raw) if isinstance(disks_raw, list) else []

        with_paths = [d for d in resolved_disks if d.devpath]

        async def fetch_one(disk: ProxmoxPhysicalDisk) -> tuple[str, int | None]:
            encoded = quote(disk.devpath, safe="")
            smart_raw = await self._fetch_optional_data(
                client, f"/nodes/{node}/disks/smart?disk={encoded}"
            )
            return disk.devpath, parse_smart_temperature_c(
                smart_raw if isinstance(smart_raw, dict) else None
            )

        results = await asyncio.gather(*(fetch_one(d) for d in with_paths))
        temp_by_dev: dict[str, int | None] = dict(results)
        summary = [
            DiskTemperature(
                devpath=d.devpath,
                model=d.model,
                type=d.type,
                temperature_c=temp_by_dev[d.devpath],  # type: ignore[arg-type]
            )
            for d in with_paths
            if temp_by_dev.get(d.devpath) is not None
        ]
        self._smart_cache[node] = (time.monotonic(), summary, temp_by_dev)
        return list(summary), dict(temp_by_dev)

    async def get_overview(
        self, refresh: bool = False
    ) -> tuple[list[ProxmoxNode], list[ProxmoxGuest], bool, str]:
        self._ensure_configured()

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
            resources = await self._fetch_cluster_resources(client)
            raw_nodes = [r for r in resources if r.get("type") == "node"]
            raw_guests = [
                r
                for r in resources
                if r.get("type") in ("qemu", "lxc") and int(r.get("template") or 0) != 1
            ]

            nodes: list[ProxmoxNode] = []
            for raw_node in raw_nodes:
                detail: dict[str, Any] | None = None
                disk_temps: list[DiskTemperature] = []
                node_name = str(raw_node.get("node") or "")
                if node_name and raw_node.get("status") == "online":
                    maybe, temps_res = await asyncio.gather(
                        self._fetch_optional_data(client, f"/nodes/{node_name}/status"),
                        self._get_node_disk_temps(client, node_name),
                    )
                    detail = maybe if isinstance(maybe, dict) else None
                    disk_temps = temps_res[0]
                node_model = _normalize_node(raw_node, detail, web_base=self.web_url)
                if disk_temps:
                    node_model = node_model.model_copy(update={"disk_temperatures": disk_temps})
                nodes.append(node_model)

        nodes.sort(key=lambda n: n.node.lower())
        guests = [_normalize_guest(r, web_base=self.web_url) for r in raw_guests]
        guests.sort(key=lambda g: g.vmid)

        fetched_at = datetime.now(timezone.utc).isoformat()
        self._cached = (nodes, guests)
        self._cached_at_monotonic = time.monotonic()
        self._cached_at_iso = fetched_at
        return list(nodes), list(guests), False, fetched_at

    async def get_node_detail(self, node: str) -> ProxmoxNodeDetailResponse:
        self._ensure_configured()
        self._validate_node(node)

        async with self._build_client() as client:
            resources = await self._fetch_cluster_resources(client)
            raw_node = next(
                (r for r in resources if r.get("type") == "node" and r.get("node") == node),
                None,
            )
            if raw_node is None:
                raise ProxmoxClientError(f"Proxmox node '{node}' not found", status_code=404)

            status_raw = await self._fetch_optional_data(client, f"/nodes/{node}/status")
            storage_raw = await self._fetch_optional_data(client, f"/nodes/{node}/storage")
            network_raw = await self._fetch_optional_data(client, f"/nodes/{node}/network")
            disks_raw = await self._fetch_optional_data(client, f"/nodes/{node}/disks/list")
            disks = _normalize_disks(disks_raw) if isinstance(disks_raw, list) else []
            disk_temps, temp_by_dev = await self._get_node_disk_temps(client, node, disks=disks)

        detail_dict = status_raw if isinstance(status_raw, dict) else {}
        cpuinfo = detail_dict.get("cpuinfo") if isinstance(detail_dict.get("cpuinfo"), dict) else {}
        node_model = _normalize_node(raw_node, detail_dict, web_base=self.web_url)
        if disk_temps:
            node_model = node_model.model_copy(update={"disk_temperatures": disk_temps})
        enriched_disks = [
            d.model_copy(update={"temperature_c": temp_by_dev.get(d.devpath)}) for d in disks
        ]

        return ProxmoxNodeDetailResponse(
            node=node_model,
            kernel_version=str(detail_dict["kversion"]) if detail_dict.get("kversion") else None,
            cpu_sockets=int(cpuinfo["sockets"]) if cpuinfo.get("sockets") is not None else None,
            cpu_mhz=str(cpuinfo["mhz"]) if cpuinfo.get("mhz") is not None else None,
            storage=_normalize_storage(storage_raw) if isinstance(storage_raw, list) else [],
            networks=_normalize_networks(network_raw) if isinstance(network_raw, list) else [],
            disks=enriched_disks,
            web_url=node_model.web_url,
            fetched_at=datetime.now(timezone.utc).isoformat(),
        )

    async def get_guest_detail(
        self, node: str, guest_type: Literal["qemu", "lxc"], vmid: int
    ) -> ProxmoxGuestDetailResponse:
        self._ensure_configured()
        self._validate_node(node)

        async with self._build_client() as client:
            resources = await self._fetch_cluster_resources(client)
            raw_guest = next(
                (
                    r
                    for r in resources
                    if r.get("type") == guest_type
                    and r.get("node") == node
                    and int(r.get("vmid") or 0) == vmid
                ),
                None,
            )
            if raw_guest is None:
                raise ProxmoxClientError(
                    f"Proxmox {guest_type}/{vmid} not found on '{node}'", status_code=404
                )

            base_path = f"/nodes/{node}/{guest_type}/{vmid}"
            current_raw = await self._fetch_optional_data(client, f"{base_path}/status/current")
            config_raw = await self._fetch_optional_data(client, f"{base_path}/config")
            # Proxmox API uses singular '/snapshot'
            snapshot_raw = await self._fetch_optional_data(client, f"{base_path}/snapshot")

        current = current_raw if isinstance(current_raw, dict) else {}
        config = config_raw if isinstance(config_raw, dict) else {}
        guest_model = _normalize_guest(raw_guest, web_base=self.web_url)

        disks: list[ProxmoxConfigDevice] = []
        networks: list[ProxmoxConfigDevice] = []
        passthrough: list[ProxmoxConfigDevice] = []
        for key in sorted(config.keys(), key=_sort_device_key):
            val = config.get(key)
            if val is None:
                continue
            val_str = str(val)
            if _DISK_KEY_RE.match(key):
                disks.append(ProxmoxConfigDevice(key=key, value=val_str))
            elif _NET_KEY_RE.match(key):
                networks.append(ProxmoxConfigDevice(key=key, value=val_str))
            elif _PASSTHROUGH_KEY_RE.match(key):
                passthrough.append(ProxmoxConfigDevice(key=key, value=val_str))

        tags_raw = str(config.get("tags") or "")
        tags = [t.strip() for t in re.split(r"[;,]", tags_raw) if t.strip()]

        memory_val = config.get("memory")
        memory_mb = (
            int(memory_val) if memory_val is not None and str(memory_val).isdigit() else None
        )

        return ProxmoxGuestDetailResponse(
            guest=guest_model,
            pid=int(current["pid"]) if current.get("pid") is not None else None,
            qmpstatus=str(current["qmpstatus"]) if current.get("qmpstatus") else None,
            running_machine=(
                str(current["running-machine"]) if current.get("running-machine") else None
            ),
            running_qemu=str(current["running-qemu"]) if current.get("running-qemu") else None,
            freemem=int(current["freemem"]) if current.get("freemem") is not None else None,
            balloon=int(current["balloon"]) if current.get("balloon") is not None else None,
            bios=str(config["bios"]) if config.get("bios") else None,
            machine=str(config["machine"]) if config.get("machine") else None,
            cpu_type=str(config["cpu"]) if config.get("cpu") else None,
            sockets=int(config["sockets"]) if config.get("sockets") is not None else None,
            cores=int(config["cores"]) if config.get("cores") is not None else None,
            memory_mb=memory_mb,
            ostype=str(config["ostype"]) if config.get("ostype") else None,
            boot_order=str(config["boot"]) if config.get("boot") else None,
            onboot=bool(config.get("onboot")),
            startup=str(config["startup"]) if config.get("startup") else None,
            scsihw=str(config["scsihw"]) if config.get("scsihw") else None,
            numa=bool(config.get("numa")),
            agent=str(config["agent"]) if config.get("agent") is not None else None,
            description=str(config["description"]).strip() if config.get("description") else None,
            tags=tags,
            disks=disks,
            networks=networks,
            passthrough=passthrough,
            snapshots=_normalize_snapshots(snapshot_raw) if isinstance(snapshot_raw, list) else [],
            web_url=guest_model.web_url,
            fetched_at=datetime.now(timezone.utc).isoformat(),
        )
