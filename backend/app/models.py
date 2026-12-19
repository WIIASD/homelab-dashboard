from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ProxyMetadata(BaseModel):
    proxy_id: int
    pinned: bool = False
    display_name: str | None = None
    category: str | None = None
    notes: str | None = None
    updated_at: str | None = None


class ProxyMetadataUpdate(BaseModel):
    pinned: bool | None = None
    display_name: str | None = None
    category: str | None = None
    notes: str | None = None


class ProxyHost(BaseModel):
    id: int
    domain_names: list[str]
    primary_url: str
    forward_scheme: str
    forward_host: str
    forward_port: int
    enabled: bool
    ssl_enabled: bool
    ssl_forced: bool
    cert_name: str | None = None
    cert_expires_on: str | None = None
    cert_days_remaining: int | None = None
    access_list_name: str | None = None
    websocket_support: bool = False
    online: bool | None = None
    nginx_error: str | None = None
    pinned: bool = False
    display_name: str | None = None
    category: str | None = None
    notes: str | None = None


class ProxyListResponse(BaseModel):
    items: list[ProxyHost]
    cached: bool = False
    fetched_at: str | None = None
    configured: bool
    error: str | None = None


class IssueLabel(BaseModel):
    name: str
    color: str
    description: str | None = None


class ActionItem(BaseModel):
    number: int
    title: str
    body: str = ""
    state: Literal["open", "closed"]
    html_url: str
    labels: list[IssueLabel] = Field(default_factory=list)
    comments: int = 0
    created_at: str
    updated_at: str


class ActionItemListResponse(BaseModel):
    items: list[ActionItem]
    configured: bool
    repo: str | None = None
    repo_url: str | None = None
    error: str | None = None


class CreateActionItemRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=256)
    body: str = ""
    labels: list[str] = Field(default_factory=list)


class UpdateActionItemRequest(BaseModel):
    state: Literal["open", "closed"] | None = None
    title: str | None = Field(default=None, min_length=1, max_length=256)
    body: str | None = None
    labels: list[str] | None = None


class ProxmoxNode(BaseModel):
    node: str
    status: str
    cpu_percent: float
    cpu_cores: int | None = None
    cpu_threads: int
    cpu_model: str | None = None
    mem_used: int
    mem_total: int
    mem_percent: float
    swap_used: int | None = None
    swap_total: int | None = None
    disk_used: int
    disk_total: int
    disk_percent: float
    uptime: int = 0
    loadavg: list[str] = Field(default_factory=list)
    pve_version: str | None = None


class ProxmoxGuest(BaseModel):
    id: str
    vmid: int
    name: str
    type: Literal["qemu", "lxc"]
    node: str
    status: str
    cpu_percent: float
    maxcpu: int
    mem_used: int
    mem_total: int
    mem_percent: float
    disk_used: int
    disk_total: int
    uptime: int = 0
    netin: int = 0
    netout: int = 0
    diskread: int = 0
    diskwrite: int = 0


class ProxmoxOverviewResponse(BaseModel):
    nodes: list[ProxmoxNode]
    guests: list[ProxmoxGuest]
    web_url: str | None = None
    cached: bool = False
    fetched_at: str | None = None
    configured: bool
    error: str | None = None


class ContainerPort(BaseModel):
    public_port: int | None = None
    private_port: int
    type: str = "tcp"


class PortainerContainer(BaseModel):
    id: str
    short_id: str
    name: str
    image: str
    state: str
    status: str
    health: Literal["healthy", "unhealthy", "starting"] | None = None
    needs_attention: bool = False
    stack: str | None = None
    created_at: str | None = None
    ports: list[ContainerPort] = Field(default_factory=list)


class ContainerSummary(BaseModel):
    total: int = 0
    running: int = 0
    attention: int = 0
    stopped: int = 0


class PortainerContainerListResponse(BaseModel):
    items: list[PortainerContainer]
    summary: ContainerSummary = Field(default_factory=ContainerSummary)
    endpoint_id: int | None = None
    web_url: str | None = None
    fetched_at: str | None = None
    configured: bool
    error: str | None = None


class ContainerLogLine(BaseModel):
    stream: Literal["stdout", "stderr"]
    timestamp: str | None = None
    message: str


class ContainerLogsResponse(BaseModel):
    container_id: str
    lines: list[ContainerLogLine]
    tail: int
    error: str | None = None


class IntegrationStatus(BaseModel):
    configured: bool
    base_url: str | None = None
    web_url: str | None = None
    repo: str | None = None


class HealthResponse(BaseModel):
    status: str = "ok"
    npm: IntegrationStatus
    github: IntegrationStatus
    proxmox: IntegrationStatus
    portainer: IntegrationStatus
