from __future__ import annotations

import asyncio
import re
import time
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import quote

import httpx
import yaml

from app.config import Settings
from app.models import (
    ContainerEnvVar,
    ContainerLogLine,
    ContainerMount,
    ContainerPort,
    ContainerResourceStats,
    ContainerSummary,
    PortainerContainer,
    PortainerContainerInspectResponse,
    PortainerStackDetailResponse,
    PortainerStackSummary,
    StackRedeployResponse,
    StackServiceDefinition,
    StackSummaryCounts,
)

_CONTAINER_ID_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
_TIMESTAMP_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s?(.*)$")
_SENSITIVE_KEY_RE = re.compile(
    r"(?:PASS|PASSWORD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|COOKIE|CREDENTIAL|AUTH|JWT|SIGNING)",
    re.IGNORECASE,
)
_SAFE_KEY_SUFFIXES = (
    "_FILE",
    "_PATH",
    "_MODE",
    "_DRIVER",
    "_USER",
    "_USERNAME",
    "_URL",
    "_HOST",
    "_PORT",
    "_ENABLED",
    "_DISABLE",
)
_MASK_VALUE = "••••••••"
_ENV_BLOCK_RE = re.compile(r"^environment\s*:\s*(?:#.*)?$")
_ENV_LIST_RE = re.compile(
    r'^(\s*-\s*)([\"\']?)([A-Za-z_][A-Za-z0-9_.-]*)=(.*?)(\s+#.*)?$'
)
_ENV_MAP_RE = re.compile(
    r'^(\s*)([\"\']?)([A-Za-z_][A-Za-z0-9_.-]*)(\2)(\s*:\s*)(.*?)(\s+#.*)?$'
)


class PortainerClientError(Exception):
    """Sanitized error raised when communicating with Portainer API."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _parse_health(status_text: str) -> Literal["healthy", "unhealthy", "starting"] | None:
    lower = status_text.lower()
    if "(unhealthy)" in lower:
        return "unhealthy"
    if "(health: starting)" in lower:
        return "starting"
    if "(healthy)" in lower:
        return "healthy"
    return None


def _parse_ports(raw_ports: Any) -> list[ContainerPort]:
    if not isinstance(raw_ports, list):
        return []
    seen: set[tuple[int | None, int, str]] = set()
    ports: list[ContainerPort] = []
    for p in raw_ports:
        if not isinstance(p, dict):
            continue
        priv = p.get("PrivatePort")
        if priv is None:
            continue
        pub = int(p["PublicPort"]) if p.get("PublicPort") is not None else None
        proto = str(p.get("Type") or "tcp")
        key = (pub, int(priv), proto)
        if key in seen:
            continue
        seen.add(key)
        ports.append(ContainerPort(public_port=pub, private_port=int(priv), type=proto))
    ports.sort(
        key=lambda item: (item.public_port is None, item.public_port or 0, item.private_port)
    )
    return ports


def _normalize_container(
    raw: dict[str, Any], endpoint_id: int | None = None, web_url: str | None = None
) -> PortainerContainer:
    full_id = str(raw.get("Id") or "")
    names = raw.get("Names") or []
    name = str(names[0]).lstrip("/") if names else full_id[:12]
    state = str(raw.get("State") or "unknown").lower()
    status_text = str(raw.get("Status") or state)
    health = _parse_health(status_text)
    needs_attention = state in ("restarting", "dead") or health == "unhealthy"

    labels = raw.get("Labels") if isinstance(raw.get("Labels"), dict) else {}
    stack = labels.get("com.docker.compose.project")
    auto_update = (
        str(labels.get("com.centurylinklabs.watchtower.enable") or "").strip().lower() == "true"
    )

    created_raw = raw.get("Created")
    created_at: str | None = None
    if isinstance(created_raw, (int, float)) and created_raw > 0:
        created_at = datetime.fromtimestamp(created_raw, tz=timezone.utc).isoformat()

    portainer_url = (
        f"{web_url.rstrip('/')}/#!/{endpoint_id}/docker/containers/{full_id}"
        if web_url and endpoint_id is not None and full_id
        else None
    )

    return PortainerContainer(
        id=full_id,
        short_id=full_id[:12],
        name=name,
        image=str(raw.get("Image") or ""),
        state=state,
        status=status_text,
        health=health,
        needs_attention=needs_attention,
        stack=str(stack) if stack else None,
        auto_update=auto_update,
        created_at=created_at,
        ports=_parse_ports(raw.get("Ports")),
        portainer_url=portainer_url,
    )


def _split_log_line(
    stream: Literal["stdout", "stderr"],
    text: str,
    has_timestamps: bool,
) -> ContainerLogLine:
    cleaned = _ANSI_RE.sub("", text.rstrip("\r"))
    if has_timestamps:
        match = _TIMESTAMP_RE.match(cleaned)
        if match:
            return ContainerLogLine(
                stream=stream,
                timestamp=match.group(1),
                message=match.group(2),
            )
    return ContainerLogLine(stream=stream, timestamp=None, message=cleaned)


def _is_multiplexed_stream(raw: bytes) -> bool:
    if len(raw) < 8:
        return False
    return raw[0] in (0, 1, 2) and raw[1:4] == b"\x00\x00\x00"


def demux_docker_logs(raw: bytes, has_timestamps: bool = True) -> list[ContainerLogLine]:
    """Decode Docker multiplexed 8-byte framed logs, falling back to plain TTY text."""
    if not raw:
        return []

    lines: list[ContainerLogLine] = []
    if _is_multiplexed_stream(raw):
        offset = 0
        total = len(raw)
        valid = True
        while offset + 8 <= total:
            stream_type = raw[offset]
            if stream_type not in (0, 1, 2) or raw[offset + 1 : offset + 4] != b"\x00\x00\x00":
                valid = False
                break
            length = int.from_bytes(raw[offset + 4 : offset + 8], "big")
            offset += 8
            if offset + length > total:
                valid = False
                break
            chunk = raw[offset : offset + length].decode("utf-8", errors="replace")
            offset += length
            stream: Literal["stdout", "stderr"] = "stderr" if stream_type == 2 else "stdout"
            for line in chunk.splitlines():
                lines.append(_split_log_line(stream, line, has_timestamps))
        if valid and offset == total:
            return lines
        lines = []

    text = raw.decode("utf-8", errors="replace")
    for line in text.splitlines():
        lines.append(_split_log_line("stdout", line, has_timestamps))
    return lines


def _epoch_to_iso(raw: Any) -> str | None:
    if isinstance(raw, (int, float)) and raw > 0:
        return datetime.fromtimestamp(raw, tz=timezone.utc).isoformat()
    return None


def _build_stack_url(
    web_url: str | None, endpoint_id: int, name: str, stack_id: int, stack_type: int
) -> str | None:
    if not web_url:
        return None
    encoded = quote(name, safe="")
    return (
        f"{web_url.rstrip('/')}/#!/{endpoint_id}/docker/stacks/{encoded}"
        f"?id={stack_id}&type={stack_type}&regular=true"
    )


def is_sensitive_env_key(key: str) -> bool:
    if key.upper().endswith(_SAFE_KEY_SUFFIXES):
        return False
    return bool(_SENSITIVE_KEY_RE.search(key))


def mask_env_value(key: str, value: str) -> tuple[str, bool]:
    stripped = value.strip()
    if (
        is_sensitive_env_key(key)
        and stripped
        and not (stripped.startswith("${") and stripped.endswith("}"))
    ):
        return _MASK_VALUE, True
    return value, False


def redact_compose_yaml(content: str) -> tuple[str, int]:
    """Mask sensitive inline environment values inside Docker Compose YAML."""
    if not content:
        return "", 0
    lines = content.splitlines(keepends=True)
    out: list[str] = []
    env_indent: int | None = None
    masked_count = 0

    for line in lines:
        ending = ""
        body = line
        if body.endswith("\r\n"):
            body, ending = body[:-2], "\r\n"
        elif body.endswith("\n"):
            body, ending = body[:-1], "\n"

        stripped = body.lstrip(" ")
        if not stripped or stripped.startswith("#"):
            out.append(line)
            continue

        indent = len(body) - len(stripped)
        if env_indent is not None and indent <= env_indent:
            env_indent = None

        if env_indent is None:
            if _ENV_BLOCK_RE.match(stripped):
                env_indent = indent
            out.append(line)
            continue

        if stripped.startswith("-"):
            m = _ENV_LIST_RE.match(body)
            if m:
                prefix, quote_ch, key, raw_val, comment = m.groups()
                comment = comment or ""
                inner = raw_val
                end_q = ""
                val_wrapped = (
                    not quote_ch
                    and len(raw_val) >= 2
                    and raw_val[0] == raw_val[-1]
                    and raw_val[0] in ("'", '"')
                )
                if quote_ch and raw_val.endswith(quote_ch):
                    inner = raw_val[:-1]
                    end_q = quote_ch
                elif val_wrapped:
                    inner = raw_val[1:-1]
                    quote_ch = ""
                    end_q = ""
                new_val, masked = mask_env_value(key, inner)
                if masked:
                    masked_count += 1
                    wrapped_val = f"{raw_val[0]}{new_val}{raw_val[-1]}" if val_wrapped else new_val
                    out.append(f"{prefix}{quote_ch}{key}={wrapped_val}{end_q}{comment}{ending}")
                    continue
        else:
            m = _ENV_MAP_RE.match(body)
            if m:
                ws, key_q, key, _, sep, raw_val, comment = m.groups()
                comment = comment or ""
                val_q = ""
                inner = raw_val
                if len(raw_val) >= 2 and raw_val[0] == raw_val[-1] and raw_val[0] in ("'", '"'):
                    val_q = raw_val[0]
                    inner = raw_val[1:-1]
                new_val, masked = mask_env_value(key, inner)
                if masked:
                    masked_count += 1
                    out.append(f"{ws}{key_q}{key}{key_q}{sep}{val_q}{new_val}{val_q}{comment}{ending}")
                    continue

        out.append(line)

    return "".join(out), masked_count


def _parse_volume_entry(entry: Any) -> ContainerMount | None:
    if isinstance(entry, dict):
        dest = str(entry.get("target") or "").strip()
        if not dest:
            return None
        source = str(entry.get("source") or "")
        default_type = "bind" if source.startswith(("/", ".", "~")) else "volume"
        mtype = str(entry.get("type") or default_type)
        rw = not bool(entry.get("read_only", False))
        mode = "rw" if rw else "ro"
        return ContainerMount(type=mtype, source=source, destination=dest, mode=mode, rw=rw)
    if isinstance(entry, str):
        text = entry.strip()
        if not text:
            return None
        parts = text.split(":")
        if len(parts) == 1:
            return ContainerMount(
                type="volume", source="", destination=parts[0], mode="rw", rw=True
            )
        # Handle Windows-style drive letters cleanly only if needed; standard POSIX here.
        if len(parts) == 2:
            source, dest = parts
            mode = "rw"
        else:
            source, dest, mode = parts[0], parts[1], ":".join(parts[2:])
        mtype = "bind" if source.startswith(("/", ".", "~")) else "volume"
        rw = "ro" not in mode.split(",")
        return ContainerMount(type=mtype, source=source, destination=dest, mode=mode, rw=rw)
    return None


def _parse_env_block(raw_env: Any) -> list[ContainerEnvVar]:
    items: list[ContainerEnvVar] = []
    if isinstance(raw_env, dict):
        for k, v in raw_env.items():
            key = str(k)
            val = "" if v is None else str(v)
            masked_val, masked = mask_env_value(key, val)
            items.append(ContainerEnvVar(name=key, value=masked_val, masked=masked))
    elif isinstance(raw_env, list):
        for entry in raw_env:
            if not isinstance(entry, str):
                continue
            if "=" in entry:
                key, val = entry.split("=", 1)
            else:
                key, val = entry, ""
            masked_val, masked = mask_env_value(key, val)
            items.append(ContainerEnvVar(name=key, value=masked_val, masked=masked))
    items.sort(key=lambda e: e.name.lower())
    return items


def parse_compose_services(content: str) -> list[StackServiceDefinition]:
    if not content.strip():
        return []
    try:
        parsed = yaml.safe_load(content)
    except yaml.YAMLError:
        return []
    if not isinstance(parsed, dict):
        return []
    services_raw = parsed.get("services")
    if not isinstance(services_raw, dict):
        return []

    services: list[StackServiceDefinition] = []
    for svc_name, svc in services_raw.items():
        if not isinstance(svc, dict):
            continue
        build_raw = svc.get("build")
        build_str: str | None = None
        if isinstance(build_raw, str):
            build_str = build_raw
        elif isinstance(build_raw, dict) and build_raw.get("context"):
            build_str = str(build_raw["context"])

        ports: list[str] = []
        raw_ports = svc.get("ports")
        if isinstance(raw_ports, list):
            for p in raw_ports:
                if isinstance(p, dict):
                    target = p.get("target")
                    published = p.get("published")
                    proto = p.get("protocol") or "tcp"
                    if target is not None:
                        if published is not None:
                            ports.append(f"{published}:{target}/{proto}")
                        else:
                            ports.append(f"{target}/{proto}")
                elif p is not None:
                    ports.append(str(p))

        volumes: list[ContainerMount] = []
        raw_vols = svc.get("volumes")
        if isinstance(raw_vols, list):
            for entry in raw_vols:
                mount = _parse_volume_entry(entry)
                if mount is not None:
                    volumes.append(mount)

        services.append(
            StackServiceDefinition(
                name=str(svc_name),
                container_name=str(svc["container_name"]) if svc.get("container_name") else None,
                image=str(svc["image"]) if svc.get("image") else None,
                build=build_str,
                restart=str(svc["restart"]) if svc.get("restart") else None,
                network_mode=str(svc["network_mode"]) if svc.get("network_mode") else None,
                ports=ports,
                volumes=volumes,
                env=_parse_env_block(svc.get("environment")),
            )
        )
    return services


def _parse_inspect_ports(raw_ports: Any) -> list[ContainerPort]:
    if not isinstance(raw_ports, dict):
        return []
    seen: set[tuple[int | None, int, str]] = set()
    ports: list[ContainerPort] = []
    for key, bindings in raw_ports.items():
        if "/" in str(key):
            priv_str, proto = str(key).split("/", 1)
        else:
            priv_str, proto = str(key), "tcp"
        try:
            priv = int(priv_str)
        except ValueError:
            continue
        if isinstance(bindings, list) and bindings:
            for b in bindings:
                if not isinstance(b, dict):
                    continue
                hp_raw = b.get("HostPort")
                pub = int(hp_raw) if hp_raw and str(hp_raw).isdigit() else None
                dedup = (pub, priv, proto)
                if dedup not in seen:
                    seen.add(dedup)
                    ports.append(ContainerPort(public_port=pub, private_port=priv, type=proto))
        else:
            dedup = (None, priv, proto)
            if dedup not in seen:
                seen.add(dedup)
                ports.append(ContainerPort(public_port=None, private_port=priv, type=proto))
    ports.sort(
        key=lambda item: (item.public_port is None, item.public_port or 0, item.private_port)
    )
    return ports


def _normalize_stack_summary(
    raw: dict[str, Any],
    containers_by_stack: dict[str, list[PortainerContainer]],
    fallback_endpoint_id: int,
    web_url: str | None,
) -> PortainerStackSummary:
    stack_id = int(raw["Id"])
    name = str(raw.get("Name") or f"stack-{stack_id}")
    endpoint_id = int(raw.get("EndpointId") or fallback_endpoint_id)
    stack_type = int(raw.get("Type") or 2)
    status: Literal["active", "inactive"] = "active" if raw.get("Status") == 1 else "inactive"
    linked = containers_by_stack.get(name, [])
    running_count = sum(1 for c in linked if c.state == "running")
    env_list = raw.get("Env")
    env_count = len(env_list) if isinstance(env_list, list) else 0
    return PortainerStackSummary(
        id=stack_id,
        name=name,
        endpoint_id=endpoint_id,
        stack_type=stack_type,
        status=status,
        entry_point=str(raw.get("EntryPoint") or "docker-compose.yml"),
        created_at=_epoch_to_iso(raw.get("CreationDate")),
        updated_at=_epoch_to_iso(raw.get("UpdateDate")),
        created_by=str(raw["CreatedBy"]) if raw.get("CreatedBy") else None,
        updated_by=str(raw["UpdatedBy"]) if raw.get("UpdatedBy") else None,
        env_count=env_count,
        container_count=len(linked),
        running_count=running_count,
        container_names=sorted(c.name for c in linked),
        portainer_url=_build_stack_url(web_url, endpoint_id, name, stack_id, stack_type),
    )


def parse_docker_stats(
    container_id: str,
    raw: dict[str, Any],
    name: str | None = None,
) -> ContainerResourceStats:
    """Parse Docker Engine /containers/{id}/stats JSON (cgroup v1 and v2)."""
    cpu_stats = raw.get("cpu_stats") if isinstance(raw.get("cpu_stats"), dict) else {}
    precpu_stats = raw.get("precpu_stats") if isinstance(raw.get("precpu_stats"), dict) else {}
    cpu_usage = (
        cpu_stats.get("cpu_usage") if isinstance(cpu_stats.get("cpu_usage"), dict) else {}
    )
    precpu_usage = (
        precpu_stats.get("cpu_usage") if isinstance(precpu_stats.get("cpu_usage"), dict) else {}
    )

    total_usage = int(cpu_usage.get("total_usage") or 0)
    pre_total_usage = int(precpu_usage.get("total_usage") or 0)
    sys_usage = int(cpu_stats.get("system_cpu_usage") or 0)
    pre_sys_usage = int(precpu_stats.get("system_cpu_usage") or 0)

    percpu = cpu_usage.get("percpu_usage")
    online_cpus_raw = cpu_stats.get("online_cpus")
    if isinstance(online_cpus_raw, (int, float)) and int(online_cpus_raw) > 0:
        online_cpus = int(online_cpus_raw)
    elif isinstance(percpu, list) and len(percpu) > 0:
        online_cpus = len(percpu)
    else:
        online_cpus = 1

    cpu_delta = total_usage - pre_total_usage
    system_delta = sys_usage - pre_sys_usage
    if cpu_delta > 0 and system_delta > 0:
        cpu_percent = round((cpu_delta / system_delta) * online_cpus * 100.0, 2)
    else:
        cpu_percent = 0.0

    mem = raw.get("memory_stats") if isinstance(raw.get("memory_stats"), dict) else {}
    mem_usage = max(0, int(mem.get("usage") or 0))
    mem_limit = max(0, int(mem.get("limit") or 0))
    mem_detail = mem.get("stats") if isinstance(mem.get("stats"), dict) else {}

    if "total_inactive_file" in mem_detail and mem_detail.get("total_inactive_file") is not None:
        raw_cache = int(mem_detail["total_inactive_file"] or 0)
    elif "inactive_file" in mem_detail and mem_detail.get("inactive_file") is not None:
        raw_cache = int(mem_detail["inactive_file"] or 0)
    elif "cache" in mem_detail and mem_detail.get("cache") is not None:
        raw_cache = int(mem_detail["cache"] or 0)
    else:
        raw_cache = 0

    cache_bytes = max(0, min(mem_usage, raw_cache))
    used_bytes = max(0, mem_usage - cache_bytes)
    mem_percent = round((used_bytes / mem_limit) * 100.0, 2) if mem_limit > 0 else 0.0

    rx_bytes = 0
    tx_bytes = 0
    networks = raw.get("networks")
    if isinstance(networks, dict):
        for iface in networks.values():
            if not isinstance(iface, dict):
                continue
            rx_bytes += max(0, int(iface.get("rx_bytes") or 0))
            tx_bytes += max(0, int(iface.get("tx_bytes") or 0))

    block_read = 0
    block_write = 0
    blkio = raw.get("blkio_stats") if isinstance(raw.get("blkio_stats"), dict) else {}
    io_entries = blkio.get("io_service_bytes_recursive")
    if isinstance(io_entries, list):
        for entry in io_entries:
            if not isinstance(entry, dict):
                continue
            op = str(entry.get("op") or "").lower()
            val = max(0, int(entry.get("value") or 0))
            if op == "read":
                block_read += val
            elif op == "write":
                block_write += val

    pids_stats = raw.get("pids_stats") if isinstance(raw.get("pids_stats"), dict) else {}
    pids_raw = pids_stats.get("current")
    pids = int(pids_raw) if isinstance(pids_raw, (int, float)) else None

    raw_name = raw.get("name")
    resolved_name = name or (str(raw_name).lstrip("/") if raw_name else None)
    read_at = str(raw["read"]) if raw.get("read") else None

    return ContainerResourceStats(
        id=container_id,
        name=resolved_name,
        cpu_percent=cpu_percent,
        online_cpus=online_cpus,
        memory_used_bytes=used_bytes,
        memory_cache_bytes=cache_bytes,
        memory_total_bytes=mem_usage,
        memory_limit_bytes=mem_limit,
        memory_percent=mem_percent,
        network_rx_bytes=rx_bytes,
        network_tx_bytes=tx_bytes,
        block_read_bytes=block_read,
        block_write_bytes=block_write,
        pids=pids,
        read_at=read_at,
    )


class PortainerClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._endpoint_id: int | None = settings.portainer_endpoint_id
        self._stats_cache: tuple[float, dict[str, ContainerResourceStats], str] | None = None
        self._stats_lock = asyncio.Lock()

    @property
    def web_url(self) -> str | None:
        return self.settings.portainer_web_url or self.settings.portainer_url

    def _headers(self) -> dict[str, str]:
        return {
            "X-API-Key": str(self.settings.portainer_api_key),
            "Accept": "application/json",
        }

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            verify=self.settings.portainer_verify_ssl,
            timeout=15.0,
            transport=self._transport,
        )

    async def _resolve_endpoint_id(self, client: httpx.AsyncClient) -> int:
        if self._endpoint_id is not None:
            return self._endpoint_id
        try:
            resp = await client.get(
                f"{self.settings.portainer_url}/api/endpoints",
                headers=self._headers(),
            )
        except httpx.HTTPError as exc:
            raise PortainerClientError(
                f"Unable to reach Portainer at {self.settings.portainer_url}"
            ) from exc

        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed")
        if resp.status_code >= 400:
            raise PortainerClientError(
                f"Portainer endpoints request failed (HTTP {resp.status_code})"
            )

        endpoints = resp.json()
        if not isinstance(endpoints, list) or not endpoints:
            raise PortainerClientError("No Portainer endpoints found")

        self._endpoint_id = int(endpoints[0]["Id"])
        return self._endpoint_id

    async def list_containers(self) -> tuple[list[PortainerContainer], ContainerSummary, int, str]:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        async with self._build_client() as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                resp = await client.get(
                    f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}/docker/containers/json",
                    params={"all": 1},
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed")
        if resp.status_code >= 400:
            raise PortainerClientError(
                f"Portainer containers request failed (HTTP {resp.status_code})"
            )

        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise PortainerClientError("Unexpected response format from Portainer API")

        containers = [
            _normalize_container(c, endpoint_id=endpoint_id, web_url=self.web_url)
            for c in raw_items
            if isinstance(c, dict)
        ]
        containers.sort(
            key=lambda c: (
                not c.needs_attention,
                c.state != "running",
                c.name.lower(),
            )
        )

        running = sum(1 for c in containers if c.state == "running")
        attention = sum(1 for c in containers if c.needs_attention)
        stopped = sum(1 for c in containers if c.state not in ("running", "restarting"))
        summary = ContainerSummary(
            total=len(containers),
            running=running,
            attention=attention,
            stopped=stopped,
        )
        fetched_at = datetime.now(timezone.utc).isoformat()
        return containers, summary, endpoint_id, fetched_at

    async def get_container_logs(
        self,
        container_id: str,
        tail: int = 200,
        timestamps: bool = True,
    ) -> tuple[list[ContainerLogLine], int]:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        if not _CONTAINER_ID_RE.match(container_id):
            raise PortainerClientError("Invalid container identifier", 400)

        clamped_tail = max(1, min(2000, int(tail)))

        async with self._build_client() as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                resp = await client.get(
                    f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}"
                    f"/docker/containers/{container_id}/logs",
                    params={
                        "stdout": 1,
                        "stderr": 1,
                        "tail": clamped_tail,
                        "timestamps": 1 if timestamps else 0,
                    },
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

        if resp.status_code == 404:
            raise PortainerClientError(f"Container '{container_id}' not found", 404)
        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed", 502)
        if resp.status_code >= 400:
            raise PortainerClientError(
                f"Portainer container logs request failed (HTTP {resp.status_code})", 502
            )

        return demux_docker_logs(resp.content, has_timestamps=timestamps), clamped_tail

    async def get_all_container_stats(
        self, force_refresh: bool = False
    ) -> tuple[dict[str, ContainerResourceStats], bool, str]:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        ttl = self.settings.portainer_stats_cache_ttl_seconds
        async with self._stats_lock:
            if not force_refresh and self._stats_cache is not None and ttl > 0:
                cached_ts, cached_items, cached_at = self._stats_cache
                if (time.monotonic() - cached_ts) < ttl:
                    return cached_items, True, cached_at

            limits = httpx.Limits(max_connections=24, max_keepalive_connections=16)
            async with httpx.AsyncClient(
                verify=self.settings.portainer_verify_ssl,
                timeout=15.0,
                limits=limits,
                transport=self._transport,
            ) as client:
                endpoint_id = await self._resolve_endpoint_id(client)
                containers = await self._fetch_containers_raw(client, endpoint_id)
                running = [c for c in containers if c.state == "running"]

                semaphore = asyncio.Semaphore(16)

                async def fetch_one(
                    ctr: PortainerContainer,
                ) -> tuple[str, ContainerResourceStats] | None:
                    async with semaphore:
                        try:
                            resp = await client.get(
                                f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}"
                                f"/docker/containers/{ctr.id}/stats",
                                params={"stream": "false"},
                                headers=self._headers(),
                            )
                        except httpx.HTTPError:
                            return None
                        if resp.status_code != 200:
                            return None
                        try:
                            raw = resp.json()
                        except ValueError:
                            return None
                        if not isinstance(raw, dict):
                            return None
                        return ctr.id, parse_docker_stats(ctr.id, raw, name=ctr.name)

                results = await asyncio.gather(*(fetch_one(c) for c in running))

            items = {cid: stats for res in results if res is not None for cid, stats in [res]}
            fetched_at = datetime.now(timezone.utc).isoformat()
            self._stats_cache = (time.monotonic(), items, fetched_at)
            return items, False, fetched_at

    async def get_container_stats(self, container_id: str) -> ContainerResourceStats:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        if not _CONTAINER_ID_RE.match(container_id):
            raise PortainerClientError("Invalid container identifier", 400)

        async with self._build_client() as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                resp = await client.get(
                    f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}"
                    f"/docker/containers/{container_id}/stats",
                    params={"stream": "false"},
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

        if resp.status_code == 404:
            raise PortainerClientError(f"Container '{container_id}' not found", 404)
        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed", 502)
        if resp.status_code >= 400:
            raise PortainerClientError(
                f"Portainer container stats request failed (HTTP {resp.status_code})", 502
            )

        raw = resp.json()
        if not isinstance(raw, dict):
            raise PortainerClientError("Unexpected response format from Portainer stats API")

        stats = parse_docker_stats(container_id, raw)
        if self._stats_cache is not None:
            cached_ts, cached_items, cached_at = self._stats_cache
            cached_items[container_id] = stats
            self._stats_cache = (cached_ts, cached_items, cached_at)
        return stats

    async def perform_container_action(
        self,
        container_id: str,
        action: Literal["start", "stop", "restart"],
    ) -> str:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        if not _CONTAINER_ID_RE.match(container_id):
            raise PortainerClientError("Invalid container identifier", 400)

        if action not in ("start", "stop", "restart"):
            raise PortainerClientError("Unsupported container action", 400)

        async with httpx.AsyncClient(
            verify=self.settings.portainer_verify_ssl,
            timeout=30.0,
            transport=self._transport,
        ) as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                resp = await client.post(
                    f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}"
                    f"/docker/containers/{container_id}/{action}",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

        if resp.status_code == 204:
            self._stats_cache = None
            past = {"start": "started", "stop": "stopped", "restart": "restarted"}[action]
            return f"Container {past}."
        if resp.status_code == 304:
            self._stats_cache = None
            return f"Container is already in the requested state for '{action}'."
        if resp.status_code == 404:
            raise PortainerClientError(f"Container '{container_id}' not found", 404)
        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed", 502)
        raise PortainerClientError(
            f"Portainer {action} request failed (HTTP {resp.status_code})", 502
        )

    async def _fetch_containers_raw(
        self, client: httpx.AsyncClient, endpoint_id: int
    ) -> list[PortainerContainer]:
        try:
            resp = await client.get(
                f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}/docker/containers/json",
                params={"all": 1},
                headers=self._headers(),
            )
        except httpx.HTTPError as exc:
            raise PortainerClientError(
                f"Unable to reach Portainer at {self.settings.portainer_url}"
            ) from exc

        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed")
        if resp.status_code >= 400:
            raise PortainerClientError(
                f"Portainer containers request failed (HTTP {resp.status_code})"
            )

        raw_items = resp.json()
        if not isinstance(raw_items, list):
            raise PortainerClientError("Unexpected response format from Portainer API")
        return [
            _normalize_container(c, endpoint_id=endpoint_id, web_url=self.web_url)
            for c in raw_items
            if isinstance(c, dict)
        ]

    async def list_stacks(
        self,
    ) -> tuple[list[PortainerStackSummary], StackSummaryCounts, int, str]:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        async with self._build_client() as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                stacks_resp = await client.get(
                    f"{self.settings.portainer_url}/api/stacks",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

            if stacks_resp.status_code in (401, 403):
                raise PortainerClientError("Portainer API authentication failed")
            if stacks_resp.status_code >= 400:
                raise PortainerClientError(
                    f"Portainer stacks request failed (HTTP {stacks_resp.status_code})"
                )

            raw_stacks = stacks_resp.json()
            if not isinstance(raw_stacks, list):
                raise PortainerClientError("Unexpected response format from Portainer stacks API")

            containers = await self._fetch_containers_raw(client, endpoint_id)

        by_stack: dict[str, list[PortainerContainer]] = {}
        for ctr in containers:
            if ctr.stack:
                by_stack.setdefault(ctr.stack, []).append(ctr)

        matching_raw = [
            s
            for s in raw_stacks
            if isinstance(s, dict) and int(s.get("EndpointId", endpoint_id)) == endpoint_id
        ]
        selected_raw = matching_raw or [s for s in raw_stacks if isinstance(s, dict)]

        stacks = [
            _normalize_stack_summary(s, by_stack, endpoint_id, self.web_url) for s in selected_raw
        ]
        stacks.sort(key=lambda s: (s.status != "active", s.name.lower()))
        active = sum(1 for s in stacks if s.status == "active")
        counts = StackSummaryCounts(total=len(stacks), active=active, inactive=len(stacks) - active)
        return stacks, counts, endpoint_id, datetime.now(timezone.utc).isoformat()

    async def get_stack_detail(self, stack_id: int) -> PortainerStackDetailResponse:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        async with self._build_client() as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                stack_resp = await client.get(
                    f"{self.settings.portainer_url}/api/stacks/{stack_id}",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

            if stack_resp.status_code == 404:
                raise PortainerClientError(f"Stack '{stack_id}' not found", 404)
            if stack_resp.status_code in (401, 403):
                raise PortainerClientError("Portainer API authentication failed", 502)
            if stack_resp.status_code >= 400:
                raise PortainerClientError(
                    f"Portainer stack request failed (HTTP {stack_resp.status_code})", 502
                )
            stack_raw = stack_resp.json()
            if not isinstance(stack_raw, dict):
                raise PortainerClientError("Unexpected response format from Portainer stack API")

            compose_raw = ""
            try:
                file_resp = await client.get(
                    f"{self.settings.portainer_url}/api/stacks/{stack_id}/file",
                    headers=self._headers(),
                )
                if file_resp.status_code == 200:
                    file_json = file_resp.json()
                    if isinstance(file_json, dict):
                        compose_raw = str(file_json.get("StackFileContent") or "")
            except httpx.HTTPError:
                compose_raw = ""

            containers = await self._fetch_containers_raw(client, endpoint_id)

        by_stack: dict[str, list[PortainerContainer]] = {}
        for ctr in containers:
            if ctr.stack:
                by_stack.setdefault(ctr.stack, []).append(ctr)

        stack_summary = _normalize_stack_summary(stack_raw, by_stack, endpoint_id, self.web_url)
        linked = sorted(
            by_stack.get(stack_summary.name, []),
            key=lambda c: (not c.needs_attention, c.state != "running", c.name.lower()),
        )

        redacted_yaml, yaml_masked = redact_compose_yaml(compose_raw)
        services = parse_compose_services(compose_raw)

        stack_env: list[ContainerEnvVar] = []
        raw_env = stack_raw.get("Env")
        if isinstance(raw_env, list):
            for entry in raw_env:
                if not isinstance(entry, dict) or not entry.get("name"):
                    continue
                key = str(entry["name"])
                val = "" if entry.get("value") is None else str(entry["value"])
                masked_val, masked = mask_env_value(key, val)
                stack_env.append(ContainerEnvVar(name=key, value=masked_val, masked=masked))
            stack_env.sort(key=lambda e: e.name.lower())

        total_masked = yaml_masked + sum(1 for e in stack_env if e.masked)
        return PortainerStackDetailResponse(
            stack=stack_summary,
            compose_content=redacted_yaml,
            masked_secret_count=total_masked,
            services=services,
            env=stack_env,
            containers=linked,
            fetched_at=datetime.now(timezone.utc).isoformat(),
        )

    async def inspect_container(self, container_id: str) -> PortainerContainerInspectResponse:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        if not _CONTAINER_ID_RE.match(container_id):
            raise PortainerClientError("Invalid container identifier", 400)

        async with self._build_client() as client:
            endpoint_id = await self._resolve_endpoint_id(client)
            try:
                resp = await client.get(
                    f"{self.settings.portainer_url}/api/endpoints/{endpoint_id}"
                    f"/docker/containers/{container_id}/json",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

        if resp.status_code == 404:
            raise PortainerClientError(f"Container '{container_id}' not found", 404)
        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed", 502)
        if resp.status_code >= 400:
            raise PortainerClientError(
                f"Portainer container inspect failed (HTTP {resp.status_code})", 502
            )

        raw = resp.json()
        if not isinstance(raw, dict):
            raise PortainerClientError("Unexpected response format from Portainer inspect API")

        full_id = str(raw.get("Id") or container_id)
        name = str(raw.get("Name") or full_id[:12]).lstrip("/")
        state_obj = raw.get("State") if isinstance(raw.get("State"), dict) else {}
        state_str = str(state_obj.get("Status") or "unknown").lower()
        health_obj = state_obj.get("Health") if isinstance(state_obj.get("Health"), dict) else {}
        health_status = str(health_obj.get("Status") or "")
        status_str = f"{state_str} ({health_status})" if health_status else state_str

        config = raw.get("Config") if isinstance(raw.get("Config"), dict) else {}
        host_cfg = raw.get("HostConfig") if isinstance(raw.get("HostConfig"), dict) else {}
        net_settings = (
            raw.get("NetworkSettings") if isinstance(raw.get("NetworkSettings"), dict) else {}
        )
        labels = config.get("Labels") if isinstance(config.get("Labels"), dict) else {}

        restart_obj = (
            host_cfg.get("RestartPolicy") if isinstance(host_cfg.get("RestartPolicy"), dict) else {}
        )
        restart_policy = str(restart_obj["Name"]) if restart_obj.get("Name") else None

        networks_dict = (
            net_settings.get("Networks") if isinstance(net_settings.get("Networks"), dict) else {}
        )
        mounts: list[ContainerMount] = []
        raw_mounts = raw.get("Mounts")
        if isinstance(raw_mounts, list):
            for m in raw_mounts:
                if not isinstance(m, dict) or not m.get("Destination"):
                    continue
                mounts.append(
                    ContainerMount(
                        type=str(m.get("Type") or "bind"),
                        source=str(m.get("Source") or m.get("Name") or ""),
                        destination=str(m["Destination"]),
                        mode=str(m.get("Mode") or ("rw" if m.get("RW", True) else "ro")),
                        rw=bool(m.get("RW", True)),
                    )
                )
        mounts.sort(key=lambda m: m.destination)

        cmd_raw = config.get("Cmd")
        if isinstance(cmd_raw, list):
            cmd = [str(x) for x in cmd_raw]
        else:
            cmd = [str(cmd_raw)] if cmd_raw else []
        ep_raw = config.get("Entrypoint")
        if isinstance(ep_raw, list):
            ep = [str(x) for x in ep_raw]
        else:
            ep = [str(ep_raw)] if ep_raw else []

        portainer_url = (
            f"{self.web_url.rstrip('/')}/#!/{endpoint_id}/docker/containers/{full_id}"
            if self.web_url and full_id
            else None
        )

        return PortainerContainerInspectResponse(
            id=full_id,
            short_id=full_id[:12],
            name=name,
            image=str(config.get("Image") or raw.get("Image") or ""),
            state=state_str,
            status=status_str,
            stack=str(labels["com.docker.compose.project"])
            if labels.get("com.docker.compose.project")
            else None,
            restart_policy=restart_policy,
            network_mode=str(host_cfg["NetworkMode"]) if host_cfg.get("NetworkMode") else None,
            networks=sorted(str(k) for k in networks_dict.keys()),
            command=cmd,
            entrypoint=ep,
            compose_working_dir=str(labels["com.docker.compose.project.working_dir"])
            if labels.get("com.docker.compose.project.working_dir")
            else None,
            compose_config_files=str(labels["com.docker.compose.project.config_files"])
            if labels.get("com.docker.compose.project.config_files")
            else None,
            mounts=mounts,
            ports=_parse_inspect_ports(net_settings.get("Ports")),
            env=_parse_env_block(config.get("Env")),
            portainer_url=portainer_url,
        )

    async def redeploy_stack(
        self, stack_id: int, pull_image: bool = True
    ) -> StackRedeployResponse:
        if not self.settings.portainer_configured or not self.settings.portainer_url:
            raise PortainerClientError("Portainer API credentials are not configured", 503)

        async with httpx.AsyncClient(
            verify=self.settings.portainer_verify_ssl,
            timeout=120.0,
            transport=self._transport,
        ) as client:
            fallback_ep = await self._resolve_endpoint_id(client)
            try:
                stack_resp = await client.get(
                    f"{self.settings.portainer_url}/api/stacks/{stack_id}",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

            if stack_resp.status_code == 404:
                raise PortainerClientError(f"Stack '{stack_id}' not found", 404)
            if stack_resp.status_code in (401, 403):
                raise PortainerClientError("Portainer API authentication failed", 502)
            if stack_resp.status_code >= 400:
                raise PortainerClientError(
                    f"Portainer stack lookup failed (HTTP {stack_resp.status_code})", 502
                )
            stack_raw = stack_resp.json()
            if not isinstance(stack_raw, dict):
                raise PortainerClientError("Unexpected response format from Portainer stack API")

            try:
                file_resp = await client.get(
                    f"{self.settings.portainer_url}/api/stacks/{stack_id}/file",
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

            if file_resp.status_code >= 400:
                raise PortainerClientError(
                    f"Portainer stack file request failed (HTTP {file_resp.status_code})", 502
                )
            file_json = file_resp.json()
            compose_content = (
                str(file_json.get("StackFileContent") or "") if isinstance(file_json, dict) else ""
            )
            if not compose_content.strip():
                raise PortainerClientError("Stack Compose file is empty", 502)

            name = str(stack_raw.get("Name") or f"stack-{stack_id}")
            endpoint_id = int(stack_raw.get("EndpointId") or fallback_ep)
            existing_env = stack_raw.get("Env") if isinstance(stack_raw.get("Env"), list) else []

            try:
                put_resp = await client.put(
                    f"{self.settings.portainer_url}/api/stacks/{stack_id}",
                    params={"endpointId": endpoint_id},
                    json={
                        "stackFileContent": compose_content,
                        "env": existing_env,
                        "prune": False,
                        "pullImage": pull_image,
                    },
                    headers=self._headers(),
                )
            except httpx.HTTPError as exc:
                raise PortainerClientError(
                    f"Unable to reach Portainer at {self.settings.portainer_url}"
                ) from exc

        if put_resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed", 502)
        if put_resp.status_code >= 400:
            detail = ""
            try:
                err_json = put_resp.json()
                if isinstance(err_json, dict):
                    detail = str(err_json.get("message") or err_json.get("details") or "")
            except ValueError:
                detail = ""
            suffix = f": {detail}" if detail else ""
            raise PortainerClientError(
                f"Portainer stack redeploy failed (HTTP {put_resp.status_code}){suffix}", 502
            )

        action_text = "pulled and redeployed" if pull_image else "redeployed"
        return StackRedeployResponse(
            stack_id=stack_id,
            name=name,
            pull_image=pull_image,
            status="ok",
            message=f"Stack '{name}' {action_text}.",
        )
