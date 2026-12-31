export interface IntegrationStatus {
  configured: boolean;
  base_url?: string | null;
  web_url?: string | null;
  repo?: string | null;
  notifications_sync_configured?: boolean | null;
}

export interface HealthResponse {
  status: string;
  npm: IntegrationStatus;
  github: IntegrationStatus;
  proxmox: IntegrationStatus;
  portainer: IntegrationStatus;
  truenas: IntegrationStatus;
  watchtower?: IntegrationStatus | null;
  openrouter?: IntegrationStatus | null;
  host_systemd?: IntegrationStatus | null;
}

export interface AuthStatusResponse {
  auth_enabled: boolean;
  authenticated: boolean;
  username?: string | null;
  auth_method?: string | null;
  password_login_enabled: boolean;
  read_only: boolean;
  csrf_token?: string | null;
}

export interface ProxyHost {
  id: number;
  domain_names: string[];
  primary_url: string;
  forward_scheme: string;
  forward_host: string;
  forward_port: number;
  enabled: boolean;
  ssl_enabled: boolean;
  ssl_forced: boolean;
  certificate_id?: number;
  access_list_id?: number;
  http2_support?: boolean;
  hsts_enabled?: boolean;
  hsts_subdomains?: boolean;
  block_exploits?: boolean;
  caching_enabled?: boolean;
  advanced_config?: string;
  cert_name: string | null;
  cert_expires_on: string | null;
  cert_days_remaining: number | null;
  access_list_name: string | null;
  websocket_support: boolean;
  online: boolean | null;
  nginx_error: string | null;
  pinned: boolean;
  display_name: string | null;
  category: string | null;
  notes: string | null;
}

export interface NpmCertificateOption {
  id: number;
  nice_name: string;
  domain_names: string[];
  expires_on: string | null;
  days_remaining: number | null;
  provider: string | null;
}

export interface NpmAccessListOption {
  id: number;
  name: string;
}

export interface ProxyOptionsResponse {
  certificates: NpmCertificateOption[];
  access_lists: NpmAccessListOption[];
  configured: boolean;
  error: string | null;
}

export interface ProxyHostWritePayload {
  domain_names: string[];
  forward_scheme: "http" | "https";
  forward_host: string;
  forward_port: number;
  certificate_id: number;
  access_list_id: number;
  ssl_forced: boolean;
  http2_support: boolean;
  hsts_enabled: boolean;
  hsts_subdomains: boolean;
  block_exploits: boolean;
  caching_enabled: boolean;
  allow_websocket_upgrade: boolean;
  advanced_config?: string | null;
}

export interface ProxyListResponse {
  items: ProxyHost[];
  cached: boolean;
  fetched_at: string | null;
  configured: boolean;
  error: string | null;
}

export interface ProxyMetadataUpdate {
  pinned?: boolean;
  display_name?: string | null;
  category?: string | null;
  notes?: string | null;
}

export interface IssueLabel {
  name: string;
  color: string;
  description?: string | null;
}

export interface IssueAssignee {
  login: string;
  avatar_url?: string | null;
  html_url?: string | null;
}

export interface ActionItem {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  html_url: string;
  author?: string | null;
  assignees?: IssueAssignee[];
  labels: IssueLabel[];
  comments: number;
  created_at: string;
  updated_at: string;
  unread?: boolean;
  last_read_at?: string | null;
}

export interface IssueComment {
  id: number;
  author: string;
  body: string;
  html_url: string;
  created_at: string;
  updated_at: string;
}

export interface ActionItemDetailResponse {
  item: ActionItem;
  comments: IssueComment[];
  repo: string | null;
  repo_slug?: string | null;
  repo_url: string | null;
}

export interface ActionItemListResponse {
  items: ActionItem[];
  configured: boolean;
  repo: string | null;
  repo_slug?: string | null;
  repo_url: string | null;
  unread_count?: number;
  error: string | null;
}

export interface IssueReadStateResponse {
  repo: string;
  number: number;
  unread: boolean;
  last_read_at: string | null;
  github_synced?: boolean;
}

export interface MarkAllReadResponse {
  repo: string;
  read_all_before: string;
  github_synced?: boolean;
}

export interface TrackedIssueRepoStatus {
  slug: string;
  full_name: string;
  label: string;
  is_default: boolean;
  sort_order: number;
  created_at: string;
  repo_url: string;
  is_private: boolean | null;
  open_count: number | null;
  unread_count?: number | null;
  notifications_enabled?: boolean;
  error: string | null;
}

export interface TrackedRepoListResponse {
  items: TrackedIssueRepoStatus[];
  configured: boolean;
  error: string | null;
}

export interface AvailableGitHubRepo {
  full_name: string;
  name: string;
  private: boolean;
  open_issues_count: number;
  already_tracked: boolean;
}

export interface DiskTemperature {
  devpath: string;
  model: string | null;
  type: string;
  temperature_c: number;
}

export interface ProxmoxNode {
  node: string;
  status: string;
  cpu_percent: number;
  cpu_cores: number | null;
  cpu_threads: number;
  cpu_model: string | null;
  mem_used: number;
  mem_total: number;
  mem_percent: number;
  swap_used: number | null;
  swap_total: number | null;
  disk_used: number;
  disk_total: number;
  disk_percent: number;
  uptime: number;
  loadavg: string[];
  pve_version: string | null;
  web_url?: string | null;
  disk_temperatures?: DiskTemperature[];
}

export interface MemoryBreakdown {
  source: "linux_proc" | "truenas_zfs";
  total: number;
  used: number;
  cached: number;
  free: number;
  available: number;
  used_percent: number;
  cached_percent: number;
  free_percent: number;
  used_label: string;
  cached_label: string;
  swap_used: number | null;
  swap_total: number | null;
}

export interface DiskUsage {
  source: "linux_statvfs";
  mount_point: string;
  total: number;
  used: number;
  available: number;
  reserved: number;
  used_percent: number;
}

export interface TrueNasPool {
  name: string;
  status: string;
  healthy: boolean;
  used: number;
  available: number;
  total: number;
  used_percent: number;
  compression: string | null;
  scan_function: string | null;
  scan_state: string | null;
  scan_errors: number;
  scan_end_time: string | null;
}

export interface TrueNasAlert {
  id: string;
  level: string;
  message: string;
  timestamp: string | null;
}

export interface TrueNasShare {
  protocol: "smb" | "nfs";
  name: string;
  path: string;
  enabled: boolean;
}

export interface TrueNasSummary {
  version: string | null;
  hostname: string | null;
  uptime: string | null;
  loadavg: number[];
  pools: TrueNasPool[];
  alerts: TrueNasAlert[];
  critical_alerts: number;
  warning_alerts: number;
  shares: TrueNasShare[];
  memory: MemoryBreakdown | null;
  web_url: string | null;
  fetched_at: string | null;
  error: string | null;
}

export interface ProxmoxGuest {
  id: string;
  vmid: number;
  name: string;
  type: "qemu" | "lxc";
  node: string;
  status: string;
  cpu_percent: number;
  maxcpu: number;
  mem_used: number;
  mem_total: number;
  mem_percent: number;
  disk_used: number;
  disk_total: number;
  uptime: number;
  netin: number;
  netout: number;
  diskread: number;
  diskwrite: number;
  web_url?: string | null;
  memory_breakdown?: MemoryBreakdown | null;
  disk_usage?: DiskUsage | null;
  truenas_summary?: TrueNasSummary | null;
}

export interface ProxmoxOverviewResponse {
  nodes: ProxmoxNode[];
  guests: ProxmoxGuest[];
  web_url: string | null;
  cached: boolean;
  fetched_at: string | null;
  configured: boolean;
  error: string | null;
}

export interface ProxmoxStoragePool {
  storage: string;
  type: string;
  content: string[];
  active: boolean;
  enabled: boolean;
  used: number;
  avail: number;
  total: number;
  used_percent: number;
}

export interface ProxmoxNetworkInterface {
  iface: string;
  type: string;
  active: boolean;
  autostart: boolean;
  cidr: string | null;
  address: string | null;
  gateway: string | null;
  bridge_ports: string | null;
  comments: string | null;
}

export interface ProxmoxPhysicalDisk {
  devpath: string;
  model: string | null;
  type: string;
  size: number;
  health: string | null;
  serial: string | null;
  wearout: string | null;
  used: string | null;
  temperature_c?: number | null;
}

export interface ProxmoxNodeDetailResponse {
  node: ProxmoxNode;
  kernel_version: string | null;
  cpu_sockets: number | null;
  cpu_mhz: string | null;
  storage: ProxmoxStoragePool[];
  networks: ProxmoxNetworkInterface[];
  disks: ProxmoxPhysicalDisk[];
  web_url: string | null;
  fetched_at: string;
}

export interface ProxmoxConfigDevice {
  key: string;
  value: string;
}

export interface ProxmoxSnapshot {
  name: string;
  description: string | null;
  snaptime: number | null;
  vmstate: boolean;
}

export interface ProxmoxGuestDetailResponse {
  guest: ProxmoxGuest;
  pid: number | null;
  qmpstatus: string | null;
  running_machine: string | null;
  running_qemu: string | null;
  freemem: number | null;
  balloon: number | null;
  bios: string | null;
  machine: string | null;
  cpu_type: string | null;
  sockets: number | null;
  cores: number | null;
  memory_mb: number | null;
  ostype: string | null;
  boot_order: string | null;
  onboot: boolean;
  startup: string | null;
  scsihw: string | null;
  numa: boolean;
  agent: string | null;
  description: string | null;
  tags: string[];
  disks: ProxmoxConfigDevice[];
  networks: ProxmoxConfigDevice[];
  passthrough: ProxmoxConfigDevice[];
  snapshots: ProxmoxSnapshot[];
  web_url: string | null;
  fetched_at: string;
  memory_breakdown?: MemoryBreakdown | null;
  disk_usage?: DiskUsage | null;
  truenas?: TrueNasSummary | null;
}

export interface ContainerPort {
  public_port: number | null;
  private_port: number;
  type: string;
}

export interface PortainerContainer {
  id: string;
  short_id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  health: "healthy" | "unhealthy" | "starting" | null;
  needs_attention: boolean;
  stack: string | null;
  auto_update?: boolean;
  created_at: string | null;
  ports: ContainerPort[];
  portainer_url?: string | null;
}

export interface ContainerSummary {
  total: number;
  running: number;
  attention: number;
  stopped: number;
}

export interface PortainerContainerListResponse {
  items: PortainerContainer[];
  summary: ContainerSummary;
  endpoint_id: number | null;
  web_url: string | null;
  fetched_at: string | null;
  configured: boolean;
  error: string | null;
}

export interface ContainerLogLine {
  stream: "stdout" | "stderr";
  timestamp: string | null;
  message: string;
}

export interface ContainerLogsResponse {
  container_id: string;
  lines: ContainerLogLine[];
  tail: number;
  error: string | null;
}

export interface ContainerActionResponse {
  container_id: string;
  action: "start" | "stop" | "restart";
  status: string;
  message: string;
}

export interface ContainerResourceStats {
  id: string;
  name: string | null;
  cpu_percent: number;
  online_cpus: number;
  memory_used_bytes: number;
  memory_cache_bytes: number;
  memory_total_bytes: number;
  memory_limit_bytes: number;
  memory_percent: number;
  network_rx_bytes: number;
  network_tx_bytes: number;
  block_read_bytes: number;
  block_write_bytes: number;
  pids: number | null;
  read_at: string | null;
}

export interface PortainerContainerStatsListResponse {
  items: Record<string, ContainerResourceStats>;
  total_cpu_percent: number;
  total_memory_used_bytes: number;
  cached: boolean;
  fetched_at: string | null;
  configured: boolean;
  error: string | null;
}

export interface ContainerMount {
  type: string;
  source: string;
  destination: string;
  mode: string;
  rw: boolean;
}

export interface ContainerEnvVar {
  name: string;
  value: string;
  masked: boolean;
}

export interface PortainerContainerInspectResponse {
  id: string;
  short_id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  stack: string | null;
  restart_policy: string | null;
  network_mode: string | null;
  networks: string[];
  command: string[];
  entrypoint: string[];
  compose_working_dir: string | null;
  compose_config_files: string | null;
  mounts: ContainerMount[];
  ports: ContainerPort[];
  env: ContainerEnvVar[];
  portainer_url: string | null;
}

export interface PortainerStackSummary {
  id: number;
  name: string;
  endpoint_id: number;
  stack_type: number;
  status: "active" | "inactive";
  entry_point: string;
  created_at: string | null;
  updated_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  env_count: number;
  container_count: number;
  running_count: number;
  container_names: string[];
  portainer_url: string | null;
}

export interface StackSummaryCounts {
  total: number;
  active: number;
  inactive: number;
}

export interface PortainerStackListResponse {
  items: PortainerStackSummary[];
  summary: StackSummaryCounts;
  endpoint_id: number | null;
  web_url: string | null;
  fetched_at: string | null;
  configured: boolean;
  error: string | null;
}

export interface StackServiceDefinition {
  name: string;
  container_name: string | null;
  image: string | null;
  build: string | null;
  restart: string | null;
  network_mode: string | null;
  ports: string[];
  volumes: ContainerMount[];
  env: ContainerEnvVar[];
}

export interface PortainerStackDetailResponse {
  stack: PortainerStackSummary;
  compose_content: string;
  masked_secret_count: number;
  services: StackServiceDefinition[];
  env: ContainerEnvVar[];
  containers: PortainerContainer[];
  fetched_at: string;
}

export interface StackRedeployResponse {
  stack_id: number;
  name: string;
  pull_image: boolean;
  status: string;
  message: string;
}

export interface WatchtowerMetrics {
  scanned: number;
  updated: number;
  failed: number;
  skipped: number;
  restarted?: number;
  restarted_total?: number;
  scans_total: number;
  scans_failed_total?: number;
  scans_skipped_total: number;
}

export interface WatchtowerUpdatedContainer {
  name: string;
  image: string | null;
  old_image_id: string | null;
  new_image_id: string | null;
  new_container_id: string | null;
  result: "updated" | "failed";
  error: string | null;
  live_state: string | null;
  live_status: string | null;
  live_health: "healthy" | "unhealthy" | "starting" | null;
  needs_attention: boolean;
  currently_opted_in: boolean | null;
}

export interface WatchtowerSession {
  completed_at: string | null;
  trigger: "manual" | "scheduled";
  scanned: number;
  updated: number;
  failed: number;
  skipped: number;
  containers: WatchtowerUpdatedContainer[];
}

export interface WatchtowerMonitoredContainer {
  id: string;
  name: string;
  image: string;
  stack: string | null;
  state: string;
  status: string;
  health: "healthy" | "unhealthy" | "starting" | null;
  needs_attention: boolean;
  updated_in_last_scan: boolean;
}

export interface WatchtowerStatusResponse {
  configured: boolean;
  reachable: boolean;
  schedule: string | null;
  version?: string | null;
  next_run?: string | null;
  last_run_at?: string | null;
  post_update_attention?: number;
  metrics: WatchtowerMetrics | null;
  recent_sessions?: WatchtowerSession[];
  monitored_containers?: WatchtowerMonitoredContainer[];
  fetched_at: string | null;
  error: string | null;
}

export interface WatchtowerTriggerResponse {
  status: string;
  message: string;
  metrics: WatchtowerMetrics | null;
  triggered_at: string;
}

export type SecuritySeverity = "P0" | "P1" | "P2" | "P3" | "other";
export type SecurityCheckStatus = "pass" | "warn" | "fail" | "info";

export interface SecurityCheck {
  id: string;
  category: "dashboard" | "proxies" | "storage" | "containers";
  title: string;
  status: SecurityCheckStatus;
  summary: string;
  detail: string | null;
  affected_items: string[];
  action_path: string | null;
  action_label: string | null;
}

export interface SecurityTierProgress {
  tier: SecuritySeverity;
  label: string;
  total: number;
  open: number;
  closed: number;
  percent: number;
}

export interface SecurityActionItem {
  number: number;
  title: string;
  state: "open" | "closed";
  severity: SecuritySeverity;
  repo: string;
  repo_slug: string;
  repo_label: string;
  is_default_repo: boolean;
  dashboard_path: string;
  html_url: string;
  labels: IssueLabel[];
  comments: number;
  checklist_done: number;
  checklist_total: number;
  created_at: string;
  updated_at: string;
}

export interface SecurityRemediationSummary {
  total: number;
  open: number;
  closed: number;
  percent: number;
  checklist_done: number;
  checklist_total: number;
  checklist_percent: number;
  tiers: SecurityTierProgress[];
}

export interface SecurityPostureSummary {
  passed: number;
  warn: number;
  fail: number;
  info: number;
  scored_total: number;
  percent: number;
}

export interface ProxySecuritySummary {
  configured: boolean;
  total_enabled: number;
  ssl_enabled: number;
  ssl_forced: number;
  hsts_enabled: number;
  block_exploits: number;
  with_access_list: number;
  expiring_soon: number;
}

export interface SecurityOverviewResponse {
  posture: SecurityPostureSummary;
  remediation: SecurityRemediationSummary;
  proxy_summary: ProxySecuritySummary;
  checks: SecurityCheck[];
  issues: SecurityActionItem[];
  github_configured: boolean;
  errors: string[];
  fetched_at: string;
}

export interface OpenRouterCredits {
  total_credits: number;
  total_usage: number;
  remaining_credits: number;
  used_percent: number;
}

export interface OpenRouterFreeQuota {
  used: number;
  limit: number;
  remaining: number;
}

export interface OpenRouterDataPolicy {
  free_model_training_disabled: boolean | null;
  paid_model_training_disabled: boolean | null;
  zdr_required: Record<string, boolean>;
}

export interface OpenRouterKeyInfo {
  label: string | null;
  is_management_key: boolean;
  is_provisioning_key: boolean;
  is_free_tier: boolean;
  limit: number | null;
  limit_reset: string | null;
  limit_remaining: number | null;
  usage: number;
  usage_daily: number;
  usage_weekly: number;
  usage_monthly: number;
  byok_usage: number;
  byok_usage_daily: number;
  byok_usage_weekly: number;
  byok_usage_monthly: number;
  expires_at: string | null;
  allowed_data_regions: string[];
  effective_budget: number | null;
  budgets: Array<Record<string, unknown>>;
  free_model_daily_requests: OpenRouterFreeQuota | null;
  data_policy: OpenRouterDataPolicy | null;
}

export interface OpenRouterDailyActivity {
  date: string;
  usage: number;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

export interface OpenRouterModelUsage {
  model: string;
  providers: string[];
  usage: number;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  share_percent: number;
}

export interface OpenRouterManagedKey {
  name: string | null;
  label: string | null;
  disabled: boolean;
  limit: number | null;
  limit_remaining: number | null;
  limit_reset: string | null;
  usage: number;
  usage_daily: number;
  usage_weekly: number;
  usage_monthly: number;
  expires_at: string | null;
}

export interface OpenRouterSnapshot {
  date_utc: string;
  total_credits: number | null;
  total_usage: number | null;
  remaining_credits: number | null;
  usage_daily: number | null;
  usage_weekly: number | null;
  usage_monthly: number | null;
  key_usage_total: number | null;
  recorded_at: string;
}

export interface OpenRouterActivitySummary {
  total_usage: number;
  total_requests: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  total_reasoning_tokens: number;
  total_tokens: number;
  avg_cost_per_request: number;
  days_active: number;
}

export interface OpenRouterOverviewResponse {
  configured: boolean;
  management_configured: boolean;
  web_url: string;
  credits: OpenRouterCredits | null;
  key_info: OpenRouterKeyInfo | null;
  activity_summary: OpenRouterActivitySummary | null;
  daily_activity: OpenRouterDailyActivity[];
  model_breakdown: OpenRouterModelUsage[];
  managed_keys: OpenRouterManagedKey[];
  snapshots: OpenRouterSnapshot[];
  warnings: string[];
  cached: boolean;
  fetched_at: string | null;
  error: string | null;
}

export type PullRequestCheckState = "success" | "failure" | "pending" | "neutral" | "unknown";

export interface PullRequestCheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string | null;
  source: "check_run" | "workflow_run";
}

export interface PullRequestChecksSummary {
  state: PullRequestCheckState;
  total: number;
  passed: number;
  failed: number;
  pending: number;
  items: PullRequestCheckRun[];
}

export interface PullRequestItem {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  html_url: string;
  author: string | null;
  labels: IssueLabel[];
  head_ref: string;
  base_ref: string;
  head_sha: string;
  repo: string;
  repo_slug: string;
  repo_label: string;
  repo_url: string;
  is_private: boolean | null;
  comments: number;
  review_comments: number;
  commits: number | null;
  additions: number | null;
  deletions: number | null;
  changed_files: number | null;
  mergeable: boolean | null;
  mergeable_state: string | null;
  checks: PullRequestChecksSummary | null;
  created_at: string;
  updated_at: string;
  merged_at: string | null;
  closed_at: string | null;
  unread?: boolean;
  last_read_at?: string | null;
}

export interface PullRequestRepoSummary {
  slug: string;
  full_name: string;
  label: string;
  repo_url: string;
  open_count: number;
  pr_count: number;
  unread_count?: number;
  notifications_enabled?: boolean;
  error: string | null;
}

export interface PullRequestListResponse {
  items: PullRequestItem[];
  repos: PullRequestRepoSummary[];
  open_total: number;
  unread_count?: number;
  configured: boolean;
  errors: string[];
  cached: boolean;
  fetched_at: string | null;
}

export interface PullRequestReadStateResponse {
  repo: string;
  repo_slug: string;
  number: number;
  unread: boolean;
  last_read_at: string | null;
  github_synced?: boolean;
}

export interface PullRequestMarkAllReadResponse {
  repos: string[];
  read_all_before: string;
  github_synced?: boolean;
}

export interface PullRequestFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  previous_filename: string | null;
  blob_url: string | null;
}

export interface PullRequestReview {
  id: number;
  author: string;
  state: string;
  body: string;
  html_url: string;
  submitted_at: string;
}

export interface PullRequestReviewComment {
  id: number;
  author: string;
  body: string;
  path: string;
  line: number | null;
  html_url: string;
  created_at: string;
}

export interface PullRequestDetailResponse {
  item: PullRequestItem;
  checks: PullRequestChecksSummary;
  files: PullRequestFile[];
  comments: IssueComment[];
  reviews: PullRequestReview[];
  review_comments: PullRequestReviewComment[];
}

export type HostSystemdUnitStatus = "healthy" | "warning" | "failed" | "inactive";

export interface HostSystemdUnit {
  name: string;
  service_name: string;
  scope: "user" | "system";
  kind: "timer" | "service";
  description: string;
  schedule: string | null;
  enabled_state: string;
  active_state: string;
  sub_state: string;
  service_active_state: string | null;
  service_sub_state: string | null;
  result: string | null;
  exit_code: number | null;
  n_restarts: number | null;
  last_run_at: string | null;
  next_run_at: string | null;
  started_at: string | null;
  status: HostSystemdUnitStatus;
  last_error: string | null;
}

export interface HostSystemdSummary {
  total: number;
  healthy: number;
  warning: number;
  failed: number;
  inactive: number;
  timers: number;
  services: number;
}

export interface HostSystemdStatusResponse {
  configured: boolean;
  hostname: string | null;
  generated_at: string | null;
  age_seconds: number | null;
  stale: boolean;
  stale_threshold_seconds: number;
  collector_interval_seconds: number | null;
  summary: HostSystemdSummary;
  units: HostSystemdUnit[];
  error: string | null;
}
