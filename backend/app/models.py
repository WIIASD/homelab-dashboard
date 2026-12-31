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
    certificate_id: int = 0
    access_list_id: int = 0
    http2_support: bool = False
    hsts_enabled: bool = False
    hsts_subdomains: bool = False
    block_exploits: bool = False
    caching_enabled: bool = False
    advanced_config: str = ""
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


class NpmCertificateOption(BaseModel):
    id: int
    nice_name: str
    domain_names: list[str] = Field(default_factory=list)
    expires_on: str | None = None
    days_remaining: int | None = None
    provider: str | None = None


class NpmAccessListOption(BaseModel):
    id: int
    name: str


class ProxyOptionsResponse(BaseModel):
    certificates: list[NpmCertificateOption] = Field(default_factory=list)
    access_lists: list[NpmAccessListOption] = Field(default_factory=list)
    configured: bool
    error: str | None = None


class ProxyHostWriteRequest(BaseModel):
    domain_names: list[str] = Field(..., min_length=1)
    forward_scheme: Literal["http", "https"] = "http"
    forward_host: str = Field(..., min_length=1, max_length=255)
    forward_port: int = Field(..., ge=1, le=65535)
    certificate_id: int = Field(default=0, ge=0)
    access_list_id: int = Field(default=0, ge=0)
    ssl_forced: bool = False
    http2_support: bool = False
    hsts_enabled: bool = False
    hsts_subdomains: bool = False
    block_exploits: bool = True
    caching_enabled: bool = False
    allow_websocket_upgrade: bool = True
    advanced_config: str | None = None


class ProxyToggleResponse(BaseModel):
    id: int
    enabled: bool
    status: str = "ok"


class ProxyDeleteResponse(BaseModel):
    id: int
    deleted: bool = True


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


class IssueAssignee(BaseModel):
    login: str
    avatar_url: str | None = None
    html_url: str | None = None


class ActionItem(BaseModel):
    number: int
    title: str
    body: str = ""
    state: Literal["open", "closed"]
    html_url: str
    author: str | None = None
    assignees: list[IssueAssignee] = Field(default_factory=list)
    labels: list[IssueLabel] = Field(default_factory=list)
    comments: int = 0
    created_at: str
    updated_at: str
    unread: bool = False
    last_read_at: str | None = None


class IssueComment(BaseModel):
    id: int
    author: str
    body: str = ""
    html_url: str
    created_at: str
    updated_at: str


class ActionItemDetailResponse(BaseModel):
    item: ActionItem
    comments: list[IssueComment] = Field(default_factory=list)
    repo: str | None = None
    repo_slug: str | None = None
    repo_url: str | None = None


class ActionItemListResponse(BaseModel):
    items: list[ActionItem]
    configured: bool
    repo: str | None = None
    repo_slug: str | None = None
    repo_url: str | None = None
    unread_count: int = 0
    error: str | None = None


class IssueReadStateRequest(BaseModel):
    unread: bool = False
    seen_updated_at: str | None = None


class IssueReadStateResponse(BaseModel):
    repo: str
    number: int
    unread: bool
    last_read_at: str | None = None
    github_synced: bool = False


class MarkAllReadRequest(BaseModel):
    up_to: str | None = None


class MarkAllReadResponse(BaseModel):
    repo: str
    read_all_before: str
    github_synced: bool = False


class TrackedIssueRepo(BaseModel):
    slug: str
    full_name: str
    label: str
    is_default: bool = False
    sort_order: int = 0
    notifications_enabled: bool = True
    created_at: str


class UpdateTrackedRepoRequest(BaseModel):
    notifications_enabled: bool


class ReorderTrackedReposRequest(BaseModel):
    slugs: list[str] = Field(..., min_length=1)


class TrackedIssueRepoStatus(TrackedIssueRepo):
    repo_url: str
    is_private: bool | None = None
    open_count: int | None = None
    unread_count: int | None = None
    error: str | None = None


class TrackedRepoListResponse(BaseModel):
    items: list[TrackedIssueRepoStatus]
    configured: bool
    error: str | None = None


class AddTrackedRepoRequest(BaseModel):
    full_name: str = Field(..., min_length=3, max_length=200)
    label: str | None = Field(default=None, max_length=80)


class AvailableGitHubRepo(BaseModel):
    full_name: str
    name: str
    private: bool = False
    open_issues_count: int = 0
    already_tracked: bool = False


class CreateActionItemRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=256)
    body: str = ""
    labels: list[str] = Field(default_factory=list)


class UpdateActionItemRequest(BaseModel):
    state: Literal["open", "closed"] | None = None
    title: str | None = Field(default=None, min_length=1, max_length=256)
    body: str | None = None
    labels: list[str] | None = None


class DiskTemperature(BaseModel):
    devpath: str
    model: str | None = None
    type: str = "unknown"
    temperature_c: int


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
    web_url: str | None = None
    disk_temperatures: list[DiskTemperature] = Field(default_factory=list)


class MemoryBreakdown(BaseModel):
    source: Literal["linux_proc", "truenas_zfs"]
    total: int
    used: int
    cached: int
    free: int
    available: int
    used_percent: float
    cached_percent: float
    free_percent: float
    used_label: str
    cached_label: str
    swap_used: int | None = None
    swap_total: int | None = None


class DiskUsage(BaseModel):
    source: Literal["linux_statvfs"]
    mount_point: str = "/"
    total: int
    used: int
    available: int
    reserved: int = 0
    used_percent: float


class TrueNasPool(BaseModel):
    name: str
    status: str
    healthy: bool = False
    used: int = 0
    available: int = 0
    total: int = 0
    used_percent: float = 0.0
    compression: str | None = None
    scan_function: str | None = None
    scan_state: str | None = None
    scan_errors: int = 0
    scan_end_time: str | None = None


class TrueNasAlert(BaseModel):
    id: str
    level: str
    message: str
    timestamp: str | None = None


class TrueNasShare(BaseModel):
    protocol: Literal["smb", "nfs"]
    name: str
    path: str
    enabled: bool = True


class TrueNasSummary(BaseModel):
    version: str | None = None
    hostname: str | None = None
    uptime: str | None = None
    loadavg: list[float] = Field(default_factory=list)
    pools: list[TrueNasPool] = Field(default_factory=list)
    alerts: list[TrueNasAlert] = Field(default_factory=list)
    critical_alerts: int = 0
    warning_alerts: int = 0
    shares: list[TrueNasShare] = Field(default_factory=list)
    memory: MemoryBreakdown | None = None
    web_url: str | None = None
    fetched_at: str | None = None
    error: str | None = None


class TrueNasOverviewResponse(BaseModel):
    configured: bool
    summary: TrueNasSummary | None = None
    error: str | None = None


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
    web_url: str | None = None
    memory_breakdown: MemoryBreakdown | None = None
    disk_usage: DiskUsage | None = None
    truenas_summary: TrueNasSummary | None = None


class ProxmoxOverviewResponse(BaseModel):
    nodes: list[ProxmoxNode]
    guests: list[ProxmoxGuest]
    web_url: str | None = None
    cached: bool = False
    fetched_at: str | None = None
    configured: bool
    error: str | None = None


class ProxmoxStoragePool(BaseModel):
    storage: str
    type: str
    content: list[str] = Field(default_factory=list)
    active: bool = False
    enabled: bool = False
    used: int = 0
    avail: int = 0
    total: int = 0
    used_percent: float = 0.0


class ProxmoxNetworkInterface(BaseModel):
    iface: str
    type: str
    active: bool = False
    autostart: bool = False
    cidr: str | None = None
    address: str | None = None
    gateway: str | None = None
    bridge_ports: str | None = None
    comments: str | None = None


class ProxmoxPhysicalDisk(BaseModel):
    devpath: str
    model: str | None = None
    type: str = "unknown"
    size: int = 0
    health: str | None = None
    serial: str | None = None
    wearout: str | None = None
    used: str | None = None
    temperature_c: int | None = None


class ProxmoxNodeDetailResponse(BaseModel):
    node: ProxmoxNode
    kernel_version: str | None = None
    cpu_sockets: int | None = None
    cpu_mhz: str | None = None
    storage: list[ProxmoxStoragePool] = Field(default_factory=list)
    networks: list[ProxmoxNetworkInterface] = Field(default_factory=list)
    disks: list[ProxmoxPhysicalDisk] = Field(default_factory=list)
    web_url: str | None = None
    fetched_at: str


class ProxmoxConfigDevice(BaseModel):
    key: str
    value: str


class ProxmoxSnapshot(BaseModel):
    name: str
    description: str | None = None
    snaptime: int | None = None
    vmstate: bool = False


class ProxmoxGuestDetailResponse(BaseModel):
    guest: ProxmoxGuest
    pid: int | None = None
    qmpstatus: str | None = None
    running_machine: str | None = None
    running_qemu: str | None = None
    freemem: int | None = None
    balloon: int | None = None
    bios: str | None = None
    machine: str | None = None
    cpu_type: str | None = None
    sockets: int | None = None
    cores: int | None = None
    memory_mb: int | None = None
    ostype: str | None = None
    boot_order: str | None = None
    onboot: bool = False
    startup: str | None = None
    scsihw: str | None = None
    numa: bool = False
    agent: str | None = None
    description: str | None = None
    tags: list[str] = Field(default_factory=list)
    disks: list[ProxmoxConfigDevice] = Field(default_factory=list)
    networks: list[ProxmoxConfigDevice] = Field(default_factory=list)
    passthrough: list[ProxmoxConfigDevice] = Field(default_factory=list)
    snapshots: list[ProxmoxSnapshot] = Field(default_factory=list)
    web_url: str | None = None
    fetched_at: str
    memory_breakdown: MemoryBreakdown | None = None
    disk_usage: DiskUsage | None = None
    truenas: TrueNasSummary | None = None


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
    auto_update: bool = False
    created_at: str | None = None
    ports: list[ContainerPort] = Field(default_factory=list)
    portainer_url: str | None = None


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


class ContainerActionResponse(BaseModel):
    container_id: str
    action: Literal["start", "stop", "restart"]
    status: str = "ok"
    message: str


class ContainerResourceStats(BaseModel):
    id: str
    name: str | None = None
    cpu_percent: float = 0.0
    online_cpus: int = 1
    memory_used_bytes: int = 0
    memory_cache_bytes: int = 0
    memory_total_bytes: int = 0
    memory_limit_bytes: int = 0
    memory_percent: float = 0.0
    network_rx_bytes: int = 0
    network_tx_bytes: int = 0
    block_read_bytes: int = 0
    block_write_bytes: int = 0
    pids: int | None = None
    read_at: str | None = None


class PortainerContainerStatsListResponse(BaseModel):
    items: dict[str, ContainerResourceStats] = Field(default_factory=dict)
    total_cpu_percent: float = 0.0
    total_memory_used_bytes: int = 0
    cached: bool = False
    fetched_at: str | None = None
    configured: bool
    error: str | None = None


class ContainerMount(BaseModel):
    type: str = "bind"
    source: str = ""
    destination: str
    mode: str = ""
    rw: bool = True


class ContainerEnvVar(BaseModel):
    name: str
    value: str
    masked: bool = False


class PortainerContainerInspectResponse(BaseModel):
    id: str
    short_id: str
    name: str
    image: str
    state: str
    status: str
    stack: str | None = None
    restart_policy: str | None = None
    network_mode: str | None = None
    networks: list[str] = Field(default_factory=list)
    command: list[str] = Field(default_factory=list)
    entrypoint: list[str] = Field(default_factory=list)
    compose_working_dir: str | None = None
    compose_config_files: str | None = None
    mounts: list[ContainerMount] = Field(default_factory=list)
    ports: list[ContainerPort] = Field(default_factory=list)
    env: list[ContainerEnvVar] = Field(default_factory=list)
    portainer_url: str | None = None


class PortainerStackSummary(BaseModel):
    id: int
    name: str
    endpoint_id: int
    stack_type: int = 2
    status: Literal["active", "inactive"]
    entry_point: str = "docker-compose.yml"
    created_at: str | None = None
    updated_at: str | None = None
    created_by: str | None = None
    updated_by: str | None = None
    env_count: int = 0
    container_count: int = 0
    running_count: int = 0
    container_names: list[str] = Field(default_factory=list)
    portainer_url: str | None = None


class StackSummaryCounts(BaseModel):
    total: int = 0
    active: int = 0
    inactive: int = 0


class PortainerStackListResponse(BaseModel):
    items: list[PortainerStackSummary]
    summary: StackSummaryCounts = Field(default_factory=StackSummaryCounts)
    endpoint_id: int | None = None
    web_url: str | None = None
    fetched_at: str | None = None
    configured: bool
    error: str | None = None


class StackServiceDefinition(BaseModel):
    name: str
    container_name: str | None = None
    image: str | None = None
    build: str | None = None
    restart: str | None = None
    network_mode: str | None = None
    ports: list[str] = Field(default_factory=list)
    volumes: list[ContainerMount] = Field(default_factory=list)
    env: list[ContainerEnvVar] = Field(default_factory=list)


class PortainerStackDetailResponse(BaseModel):
    stack: PortainerStackSummary
    compose_content: str
    masked_secret_count: int = 0
    services: list[StackServiceDefinition] = Field(default_factory=list)
    env: list[ContainerEnvVar] = Field(default_factory=list)
    containers: list[PortainerContainer] = Field(default_factory=list)
    fetched_at: str


class StackRedeployResponse(BaseModel):
    stack_id: int
    name: str
    pull_image: bool = True
    status: str = "ok"
    message: str


class WatchtowerMetrics(BaseModel):
    scanned: int = 0
    updated: int = 0
    failed: int = 0
    skipped: int = 0
    restarted: int = 0
    restarted_total: int = 0
    scans_total: int = 0
    scans_failed_total: int = 0
    scans_skipped_total: int = 0


class WatchtowerUpdatedContainer(BaseModel):
    name: str
    image: str | None = None
    old_image_id: str | None = None
    new_image_id: str | None = None
    new_container_id: str | None = None
    result: Literal["updated", "failed"] = "updated"
    error: str | None = None
    live_state: str | None = None
    live_status: str | None = None
    live_health: Literal["healthy", "unhealthy", "starting"] | None = None
    needs_attention: bool = False
    currently_opted_in: bool | None = None


class WatchtowerSession(BaseModel):
    completed_at: str | None = None
    trigger: Literal["manual", "scheduled"] = "scheduled"
    scanned: int = 0
    updated: int = 0
    failed: int = 0
    skipped: int = 0
    containers: list[WatchtowerUpdatedContainer] = Field(default_factory=list)


class WatchtowerMonitoredContainer(BaseModel):
    id: str
    name: str
    image: str
    stack: str | None = None
    state: str
    status: str
    health: Literal["healthy", "unhealthy", "starting"] | None = None
    needs_attention: bool = False
    updated_in_last_scan: bool = False


class WatchtowerStatusResponse(BaseModel):
    configured: bool
    reachable: bool = False
    schedule: str | None = None
    version: str | None = None
    next_run: str | None = None
    last_run_at: str | None = None
    post_update_attention: int = 0
    metrics: WatchtowerMetrics | None = None
    recent_sessions: list[WatchtowerSession] = Field(default_factory=list)
    monitored_containers: list[WatchtowerMonitoredContainer] = Field(default_factory=list)
    fetched_at: str | None = None
    error: str | None = None


class WatchtowerTriggerResponse(BaseModel):
    status: str = "ok"
    message: str
    metrics: WatchtowerMetrics | None = None
    triggered_at: str


class IntegrationStatus(BaseModel):
    configured: bool
    base_url: str | None = None
    web_url: str | None = None
    repo: str | None = None
    notifications_sync_configured: bool | None = None


class HealthResponse(BaseModel):
    status: str = "ok"
    npm: IntegrationStatus
    github: IntegrationStatus
    proxmox: IntegrationStatus
    portainer: IntegrationStatus
    truenas: IntegrationStatus
    watchtower: IntegrationStatus | None = None
    openrouter: IntegrationStatus | None = None
    host_systemd: IntegrationStatus | None = None


class AuthStatusResponse(BaseModel):
    auth_enabled: bool
    authenticated: bool
    username: str | None = None
    auth_method: str | None = None
    password_login_enabled: bool = False
    read_only: bool = False
    csrf_token: str | None = None


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=128)
    password: str = Field(..., min_length=1, max_length=512)


SecuritySeverity = Literal["P0", "P1", "P2", "P3", "other"]
SecurityCheckStatus = Literal["pass", "warn", "fail", "info"]


class SecurityCheck(BaseModel):
    id: str
    category: Literal["dashboard", "proxies", "storage", "containers"]
    title: str
    status: SecurityCheckStatus
    summary: str
    detail: str | None = None
    affected_items: list[str] = Field(default_factory=list)
    action_path: str | None = None
    action_label: str | None = None


class SecurityTierProgress(BaseModel):
    tier: SecuritySeverity
    label: str
    total: int = 0
    open: int = 0
    closed: int = 0
    percent: float = 0.0


class SecurityActionItem(BaseModel):
    number: int
    title: str
    state: Literal["open", "closed"]
    severity: SecuritySeverity
    repo: str
    repo_slug: str
    repo_label: str
    is_default_repo: bool = False
    dashboard_path: str
    html_url: str
    labels: list[IssueLabel] = Field(default_factory=list)
    comments: int = 0
    checklist_done: int = 0
    checklist_total: int = 0
    created_at: str
    updated_at: str


class SecurityRemediationSummary(BaseModel):
    total: int = 0
    open: int = 0
    closed: int = 0
    percent: float = 0.0
    checklist_done: int = 0
    checklist_total: int = 0
    checklist_percent: float = 0.0
    tiers: list[SecurityTierProgress] = Field(default_factory=list)


class SecurityPostureSummary(BaseModel):
    passed: int = 0
    warn: int = 0
    fail: int = 0
    info: int = 0
    scored_total: int = 0
    percent: float = 0.0


class ProxySecuritySummary(BaseModel):
    configured: bool = False
    total_enabled: int = 0
    ssl_enabled: int = 0
    ssl_forced: int = 0
    hsts_enabled: int = 0
    block_exploits: int = 0
    with_access_list: int = 0
    expiring_soon: int = 0


class SecurityOverviewResponse(BaseModel):
    posture: SecurityPostureSummary
    remediation: SecurityRemediationSummary
    proxy_summary: ProxySecuritySummary
    checks: list[SecurityCheck] = Field(default_factory=list)
    issues: list[SecurityActionItem] = Field(default_factory=list)
    github_configured: bool = False
    errors: list[str] = Field(default_factory=list)
    fetched_at: str


class OpenRouterCredits(BaseModel):
    total_credits: float = 0.0
    total_usage: float = 0.0
    remaining_credits: float = 0.0
    used_percent: float = 0.0


class OpenRouterFreeQuota(BaseModel):
    used: int = 0
    limit: int = 0
    remaining: int = 0


class OpenRouterDataPolicy(BaseModel):
    free_model_training_disabled: bool | None = None
    paid_model_training_disabled: bool | None = None
    zdr_required: dict[str, bool] = Field(default_factory=dict)


class OpenRouterKeyInfo(BaseModel):
    label: str | None = None
    is_management_key: bool = False
    is_provisioning_key: bool = False
    is_free_tier: bool = False
    limit: float | None = None
    limit_reset: str | None = None
    limit_remaining: float | None = None
    usage: float = 0.0
    usage_daily: float = 0.0
    usage_weekly: float = 0.0
    usage_monthly: float = 0.0
    byok_usage: float = 0.0
    byok_usage_daily: float = 0.0
    byok_usage_weekly: float = 0.0
    byok_usage_monthly: float = 0.0
    expires_at: str | None = None
    allowed_data_regions: list[str] = Field(default_factory=list)
    effective_budget: float | None = None
    budgets: list[dict[str, object]] = Field(default_factory=list)
    free_model_daily_requests: OpenRouterFreeQuota | None = None
    data_policy: OpenRouterDataPolicy | None = None


class OpenRouterDailyActivity(BaseModel):
    date: str
    usage: float = 0.0
    requests: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0
    total_tokens: int = 0


class OpenRouterModelUsage(BaseModel):
    model: str
    providers: list[str] = Field(default_factory=list)
    usage: float = 0.0
    requests: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0
    total_tokens: int = 0
    share_percent: float = 0.0


class OpenRouterManagedKey(BaseModel):
    name: str | None = None
    label: str | None = None
    disabled: bool = False
    limit: float | None = None
    limit_remaining: float | None = None
    limit_reset: str | None = None
    usage: float = 0.0
    usage_daily: float = 0.0
    usage_weekly: float = 0.0
    usage_monthly: float = 0.0
    expires_at: str | None = None


class OpenRouterSnapshot(BaseModel):
    date_utc: str
    total_credits: float | None = None
    total_usage: float | None = None
    remaining_credits: float | None = None
    usage_daily: float | None = None
    usage_weekly: float | None = None
    usage_monthly: float | None = None
    key_usage_total: float | None = None
    recorded_at: str


class OpenRouterActivitySummary(BaseModel):
    total_usage: float = 0.0
    total_requests: int = 0
    total_prompt_tokens: int = 0
    total_completion_tokens: int = 0
    total_reasoning_tokens: int = 0
    total_tokens: int = 0
    avg_cost_per_request: float = 0.0
    days_active: int = 0


class OpenRouterOverviewResponse(BaseModel):
    configured: bool = False
    management_configured: bool = False
    web_url: str = "https://openrouter.ai/activity"
    credits: OpenRouterCredits | None = None
    key_info: OpenRouterKeyInfo | None = None
    activity_summary: OpenRouterActivitySummary | None = None
    daily_activity: list[OpenRouterDailyActivity] = Field(default_factory=list)
    model_breakdown: list[OpenRouterModelUsage] = Field(default_factory=list)
    managed_keys: list[OpenRouterManagedKey] = Field(default_factory=list)
    snapshots: list[OpenRouterSnapshot] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    cached: bool = False
    fetched_at: str | None = None
    error: str | None = None


PullRequestCheckState = Literal["success", "failure", "pending", "neutral", "unknown"]


class PullRequestCheckRun(BaseModel):
    name: str
    status: str
    conclusion: str | None = None
    html_url: str | None = None
    source: Literal["check_run", "workflow_run"] = "check_run"


class PullRequestChecksSummary(BaseModel):
    state: PullRequestCheckState = "unknown"
    total: int = 0
    passed: int = 0
    failed: int = 0
    pending: int = 0
    items: list[PullRequestCheckRun] = Field(default_factory=list)


class PullRequestItem(BaseModel):
    number: int
    title: str
    body: str = ""
    state: Literal["open", "closed", "merged"]
    draft: bool = False
    html_url: str
    author: str | None = None
    labels: list[IssueLabel] = Field(default_factory=list)
    head_ref: str = ""
    base_ref: str = ""
    head_sha: str = ""
    repo: str
    repo_slug: str
    repo_label: str
    repo_url: str
    is_private: bool | None = None
    comments: int = 0
    review_comments: int = 0
    commits: int | None = None
    additions: int | None = None
    deletions: int | None = None
    changed_files: int | None = None
    mergeable: bool | None = None
    mergeable_state: str | None = None
    checks: PullRequestChecksSummary | None = None
    created_at: str
    updated_at: str
    merged_at: str | None = None
    closed_at: str | None = None
    unread: bool = False
    last_read_at: str | None = None


class PullRequestRepoSummary(BaseModel):
    slug: str
    full_name: str
    label: str
    repo_url: str
    open_count: int = 0
    pr_count: int = 0
    unread_count: int = 0
    notifications_enabled: bool = True
    error: str | None = None


class PullRequestListResponse(BaseModel):
    items: list[PullRequestItem] = Field(default_factory=list)
    repos: list[PullRequestRepoSummary] = Field(default_factory=list)
    open_total: int = 0
    unread_count: int = 0
    configured: bool = False
    errors: list[str] = Field(default_factory=list)
    cached: bool = False
    fetched_at: str | None = None


class PullRequestReadStateResponse(BaseModel):
    repo: str
    repo_slug: str
    number: int
    unread: bool
    last_read_at: str | None = None
    github_synced: bool = False


class PullRequestMarkAllReadResponse(BaseModel):
    repos: list[str]
    read_all_before: str
    github_synced: bool = False


class PullRequestFile(BaseModel):
    filename: str
    status: str
    additions: int = 0
    deletions: int = 0
    changes: int = 0
    previous_filename: str | None = None
    blob_url: str | None = None


class PullRequestReview(BaseModel):
    id: int
    author: str
    state: str
    body: str = ""
    html_url: str = ""
    submitted_at: str = ""


class PullRequestReviewComment(BaseModel):
    id: int
    author: str
    body: str = ""
    path: str = ""
    line: int | None = None
    html_url: str = ""
    created_at: str = ""


class PullRequestDetailResponse(BaseModel):
    item: PullRequestItem
    checks: PullRequestChecksSummary
    files: list[PullRequestFile] = Field(default_factory=list)
    comments: list[IssueComment] = Field(default_factory=list)
    reviews: list[PullRequestReview] = Field(default_factory=list)
    review_comments: list[PullRequestReviewComment] = Field(default_factory=list)


HostSystemdUnitStatus = Literal["healthy", "warning", "failed", "inactive"]


class HostSystemdUnit(BaseModel):
    name: str
    service_name: str
    scope: Literal["user", "system"] = "user"
    kind: Literal["timer", "service"] = "service"
    description: str = ""
    schedule: str | None = None
    enabled_state: str = ""
    active_state: str = "unknown"
    sub_state: str = ""
    service_active_state: str | None = None
    service_sub_state: str | None = None
    result: str | None = None
    exit_code: int | None = None
    n_restarts: int | None = None
    last_run_at: str | None = None
    next_run_at: str | None = None
    started_at: str | None = None
    status: HostSystemdUnitStatus = "warning"
    last_error: str | None = None


class HostSystemdSummary(BaseModel):
    total: int = 0
    healthy: int = 0
    warning: int = 0
    failed: int = 0
    inactive: int = 0
    timers: int = 0
    services: int = 0


class HostSystemdStatusResponse(BaseModel):
    configured: bool = False
    hostname: str | None = None
    generated_at: str | None = None
    age_seconds: int | None = None
    stale: bool = False
    stale_threshold_seconds: int = 300
    collector_interval_seconds: int | None = None
    summary: HostSystemdSummary = Field(default_factory=HostSystemdSummary)
    units: list[HostSystemdUnit] = Field(default_factory=list)
    error: str | None = None
