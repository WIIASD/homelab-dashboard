export interface IntegrationStatus {
  configured: boolean;
  base_url?: string | null;
  repo?: string | null;
}

export interface HealthResponse {
  status: string;
  npm: IntegrationStatus;
  github: IntegrationStatus;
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
