export interface IntegrationStatus {
  configured: boolean;
  base_url?: string | null;
  web_url?: string | null;
  repo?: string | null;
}

export interface HealthResponse {
  status: string;
  npm: IntegrationStatus;
  github: IntegrationStatus;
  proxmox: IntegrationStatus;
  portainer: IntegrationStatus;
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

export interface ActionItem {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  html_url: string;
  labels: IssueLabel[];
  comments: number;
  created_at: string;
  updated_at: string;
}

export interface ActionItemListResponse {
  items: ActionItem[];
  configured: boolean;
  repo: string | null;
  repo_url: string | null;
  error: string | null;
}

export interface CreateActionItemPayload {
  title: string;
  body: string;
  labels: string[];
}

export interface UpdateActionItemPayload {
  state?: "open" | "closed";
  title?: string;
  body?: string;
  labels?: string[];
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
  created_at: string | null;
  ports: ContainerPort[];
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
