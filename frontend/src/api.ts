import type {
  ActionItemDetailResponse,
  ActionItemListResponse,
  AuthStatusResponse,
  AvailableGitHubRepo,
  ContainerActionResponse,
  ContainerLogsResponse,
  ContainerResourceStats,
  HealthResponse,
  HostSystemdStatusResponse,
  IssueLabel,
  IssueReadStateResponse,
  MarkAllReadResponse,
  OpenRouterOverviewResponse,
  PortainerContainerInspectResponse,
  PortainerContainerListResponse,
  PortainerContainerStatsListResponse,
  PortainerStackDetailResponse,
  PortainerStackListResponse,
  ProxmoxGuestDetailResponse,
  ProxmoxNodeDetailResponse,
  ProxmoxOverviewResponse,
  ProxyHost,
  ProxyHostWritePayload,
  ProxyListResponse,
  ProxyMetadataUpdate,
  ProxyOptionsResponse,
  PullRequestDetailResponse,
  PullRequestListResponse,
  PullRequestMarkAllReadResponse,
  PullRequestReadStateResponse,
  SecurityOverviewResponse,
  StackRedeployResponse,
  TrackedIssueRepoStatus,
  TrackedRepoListResponse,
  WatchtowerStatusResponse,
  WatchtowerTriggerResponse,
} from "./types";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_COOKIE_NAME = "homelab_csrf";

let currentCsrfToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  currentCsrfToken = token;
}

export function getCsrfToken(): string | null {
  if (currentCsrfToken) return currentCsrfToken;
  if (typeof document === "undefined") return null;
  const cookies = document.cookie ? document.cookie.split(";") : [];
  for (const rawCookie of cookies) {
    const idx = rawCookie.indexOf("=");
    if (idx === -1) continue;
    const key = rawCookie.slice(0, idx).trim();
    if (key === CSRF_COOKIE_NAME) {
      return decodeURIComponent(rawCookie.slice(idx + 1).trim());
    }
  }
  return null;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (MUTATING_METHODS.has(method)) {
    const csrf = getCsrfToken();
    if (csrf && !headers.has("X-CSRF-Token")) {
      headers.set("X-CSRF-Token", csrf);
    }
  }
  const response = await fetch(input, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  if (response.status === 401 && !input.startsWith("/api/auth/") && unauthorizedHandler) {
    unauthorizedHandler();
  }
  return response;
}

async function parseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === "string") return data.detail;
    if (typeof data?.error === "string") return data.error;
  } catch {
    // ignore JSON parse errors
  }
  return `Request failed (${response.status})`;
}

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  const res = await apiFetch("/api/auth/status");
  if (!res.ok) throw new Error(await parseError(res));
  const data: AuthStatusResponse = await res.json();
  setCsrfToken(data.csrf_token ?? null);
  return data;
}

export async function login(username: string, password: string): Promise<AuthStatusResponse> {
  const res = await apiFetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data: AuthStatusResponse = await res.json();
  setCsrfToken(data.csrf_token ?? null);
  return data;
}

export async function logout(): Promise<void> {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } finally {
    setCsrfToken(null);
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await apiFetch("/api/health");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchProxies(refresh = false): Promise<ProxyListResponse> {
  const url = refresh ? "/api/proxies?refresh=true" : "/api/proxies";
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function updateProxyMetadata(
  proxyId: number,
  payload: ProxyMetadataUpdate,
): Promise<void> {
  const res = await apiFetch(`/api/proxies/${proxyId}/meta`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function fetchProxyOptions(): Promise<ProxyOptionsResponse> {
  const res = await apiFetch("/api/proxies/options");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function createProxyHost(payload: ProxyHostWritePayload): Promise<ProxyHost> {
  const res = await apiFetch("/api/proxies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function updateProxyHost(
  proxyId: number,
  payload: ProxyHostWritePayload,
): Promise<ProxyHost> {
  const res = await apiFetch(`/api/proxies/${proxyId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function toggleProxyHost(proxyId: number, enabled: boolean): Promise<void> {
  const action = enabled ? "enable" : "disable";
  const res = await apiFetch(`/api/proxies/${proxyId}/${action}`, { method: "POST" });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function deleteProxyHost(proxyId: number): Promise<void> {
  const res = await apiFetch(`/api/proxies/${proxyId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function fetchIssues(params: {
  state: "open" | "closed" | "all";
  label?: string;
  labels?: string[];
  q?: string;
  assignee?: string;
  repo?: string | null;
}): Promise<ActionItemListResponse> {
  const search = new URLSearchParams({ state: params.state });
  if (params.labels && params.labels.length > 0) {
    for (const lbl of params.labels) {
      const trimmed = lbl.trim();
      if (trimmed) search.append("label", trimmed);
    }
  } else if (params.label) {
    search.set("label", params.label);
  }
  if (params.q) search.set("q", params.q);
  if (params.assignee) search.set("assignee", params.assignee);
  if (params.repo) search.set("repo", params.repo);
  const res = await apiFetch(`/api/issues?${search.toString()}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchIssueDetail(
  number: number,
  repo?: string | null,
): Promise<ActionItemDetailResponse> {
  const query = repo ? `?repo=${encodeURIComponent(repo)}` : "";
  const res = await apiFetch(`/api/issues/${number}${query}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchIssueLabels(repo?: string | null): Promise<IssueLabel[]> {
  const query = repo ? `?repo=${encodeURIComponent(repo)}` : "";
  const res = await apiFetch(`/api/issues/labels${query}`);
  if (!res.ok) return [];
  return res.json();
}

export async function setIssueReadState(
  number: number,
  options: { repo?: string | null; unread?: boolean; seen_updated_at?: string | null } = {},
): Promise<IssueReadStateResponse> {
  const query = options.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
  const res = await apiFetch(`/api/issues/${number}/read${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      unread: Boolean(options.unread),
      seen_updated_at: options.seen_updated_at ?? null,
    }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function markAllIssuesRead(
  options: { repo?: string | null; up_to?: string | null } = {},
): Promise<MarkAllReadResponse> {
  const query = options.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
  const res = await apiFetch(`/api/issues/mark-all-read${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ up_to: options.up_to ?? null }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchTrackedIssueRepos(refresh = false): Promise<TrackedRepoListResponse> {
  const url = refresh ? "/api/issues/repos?refresh=true" : "/api/issues/repos";
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchAvailableGitHubRepos(): Promise<AvailableGitHubRepo[]> {
  const res = await apiFetch("/api/issues/repos/available");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function addTrackedIssueRepo(payload: {
  full_name: string;
  label?: string | null;
}): Promise<TrackedIssueRepoStatus> {
  const res = await apiFetch("/api/issues/repos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function updateTrackedIssueRepo(
  slug: string,
  payload: { notifications_enabled: boolean },
): Promise<TrackedIssueRepoStatus> {
  const res = await apiFetch(`/api/issues/repos/${encodeURIComponent(slug)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function reorderTrackedIssueRepos(
  slugs: string[],
): Promise<TrackedRepoListResponse> {
  const res = await apiFetch("/api/issues/repos/order", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slugs }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function removeTrackedIssueRepo(slug: string): Promise<void> {
  const res = await apiFetch(`/api/issues/repos/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function fetchProxmoxOverview(refresh = false): Promise<ProxmoxOverviewResponse> {
  const url = refresh ? "/api/proxmox/overview?refresh=true" : "/api/proxmox/overview";
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchProxmoxNodeDetail(node: string): Promise<ProxmoxNodeDetailResponse> {
  const res = await apiFetch(`/api/proxmox/nodes/${encodeURIComponent(node)}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchProxmoxGuestDetail(
  node: string,
  guestType: "qemu" | "lxc",
  vmid: number,
): Promise<ProxmoxGuestDetailResponse> {
  const res = await apiFetch(
    `/api/proxmox/nodes/${encodeURIComponent(node)}/${guestType}/${vmid}`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchHostSystemdStatus(): Promise<HostSystemdStatusResponse> {
  const res = await apiFetch("/api/host/systemd");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPortainerContainers(): Promise<PortainerContainerListResponse> {
  const res = await apiFetch("/api/portainer/containers");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerStatsAll(
  refresh = false,
): Promise<PortainerContainerStatsListResponse> {
  const url = refresh ? "/api/portainer/containers/stats?refresh=true" : "/api/portainer/containers/stats";
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerStats(containerId: string): Promise<ContainerResourceStats> {
  const res = await apiFetch(`/api/portainer/containers/${encodeURIComponent(containerId)}/stats`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerLogs(
  containerId: string,
  options: { tail: number; timestamps: boolean },
): Promise<ContainerLogsResponse> {
  const search = new URLSearchParams({
    tail: String(options.tail),
    timestamps: String(options.timestamps),
  });
  const res = await apiFetch(
    `/api/portainer/containers/${encodeURIComponent(containerId)}/logs?${search.toString()}`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function performContainerAction(
  containerId: string,
  action: "start" | "stop" | "restart",
): Promise<ContainerActionResponse> {
  const res = await apiFetch(
    `/api/portainer/containers/${encodeURIComponent(containerId)}/${action}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerInspect(
  containerId: string,
): Promise<PortainerContainerInspectResponse> {
  const res = await apiFetch(
    `/api/portainer/containers/${encodeURIComponent(containerId)}/inspect`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPortainerStacks(): Promise<PortainerStackListResponse> {
  const res = await apiFetch("/api/portainer/stacks");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPortainerStackDetail(
  stackId: number,
): Promise<PortainerStackDetailResponse> {
  const res = await apiFetch(`/api/portainer/stacks/${stackId}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function redeployPortainerStack(
  stackId: number,
  pullImage = true,
): Promise<StackRedeployResponse> {
  const res = await apiFetch(
    `/api/portainer/stacks/${stackId}/redeploy?pull_image=${String(pullImage)}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchWatchtowerStatus(): Promise<WatchtowerStatusResponse> {
  const res = await apiFetch("/api/portainer/watchtower/status");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function triggerWatchtowerUpdate(): Promise<WatchtowerTriggerResponse> {
  const res = await apiFetch("/api/portainer/watchtower/update", { method: "POST" });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchSecurityOverview(refresh = false): Promise<SecurityOverviewResponse> {
  const url = refresh ? "/api/security/overview?refresh=true" : "/api/security/overview";
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchOpenRouterOverview(
  refresh = false,
): Promise<OpenRouterOverviewResponse> {
  const url = refresh ? "/api/openrouter/overview?refresh=true" : "/api/openrouter/overview";
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPullRequests(options: {
  state?: "open" | "closed" | "all";
  repo?: string | null;
  q?: string;
  refresh?: boolean;
} = {}): Promise<PullRequestListResponse> {
  const params = new URLSearchParams();
  params.set("state", options.state ?? "open");
  if (options.repo) params.set("repo", options.repo);
  if (options.q) params.set("q", options.q);
  if (options.refresh) params.set("refresh", "true");
  const res = await apiFetch(`/api/prs?${params.toString()}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPullRequestDetail(
  repoSlug: string,
  number: number,
): Promise<PullRequestDetailResponse> {
  const res = await apiFetch(`/api/prs/${encodeURIComponent(repoSlug)}/${number}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function setPullRequestReadState(
  repoSlug: string,
  number: number,
  options: { unread?: boolean; seen_updated_at?: string | null } = {},
): Promise<PullRequestReadStateResponse> {
  const res = await apiFetch(`/api/prs/${encodeURIComponent(repoSlug)}/${number}/read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      unread: Boolean(options.unread),
      seen_updated_at: options.seen_updated_at ?? null,
    }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function markAllPullRequestsRead(
  options: { repo?: string | null; up_to?: string | null } = {},
): Promise<PullRequestMarkAllReadResponse> {
  const query = options.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
  const res = await apiFetch(`/api/prs/mark-all-read${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ up_to: options.up_to ?? null }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}
