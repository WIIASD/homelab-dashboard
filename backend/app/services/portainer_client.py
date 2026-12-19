from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Literal

import httpx

from app.config import Settings
from app.models import ContainerLogLine, ContainerPort, ContainerSummary, PortainerContainer

_CONTAINER_ID_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
_TIMESTAMP_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s?(.*)$")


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


class PortainerClient:
    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._endpoint_id: int | None = settings.portainer_endpoint_id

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
            past = {"start": "started", "stop": "stopped", "restart": "restarted"}[action]
            return f"Container {past}."
        if resp.status_code == 304:
            return f"Container is already in the requested state for '{action}'."
        if resp.status_code == 404:
            raise PortainerClientError(f"Container '{container_id}' not found", 404)
        if resp.status_code in (401, 403):
            raise PortainerClientError("Portainer API authentication failed", 502)
        raise PortainerClientError(
            f"Portainer {action} request failed (HTTP {resp.status_code})", 502
        )
