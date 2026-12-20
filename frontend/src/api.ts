import type {
  ActionItemDetailResponse,
  ActionItemListResponse,
  AvailableGitHubRepo,
  ContainerActionResponse,
  ContainerLogsResponse,
  ContainerResourceStats,
  HealthResponse,
  IssueLabel,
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
  StackRedeployResponse,
  TrackedIssueRepoStatus,
  TrackedRepoListResponse,
  WatchtowerStatusResponse,
  WatchtowerTriggerResponse,
} from "./types";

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

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchProxies(refresh = false): Promise<ProxyListResponse> {
  const url = refresh ? "/api/proxies?refresh=true" : "/api/proxies";
  const res = await fetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function updateProxyMetadata(
  proxyId: number,
  payload: ProxyMetadataUpdate,
): Promise<void> {
  const res = await fetch(`/api/proxies/${proxyId}/meta`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function fetchProxyOptions(): Promise<ProxyOptionsResponse> {
  const res = await fetch("/api/proxies/options");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function createProxyHost(payload: ProxyHostWritePayload): Promise<ProxyHost> {
  const res = await fetch("/api/proxies", {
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
  const res = await fetch(`/api/proxies/${proxyId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function toggleProxyHost(proxyId: number, enabled: boolean): Promise<void> {
  const action = enabled ? "enable" : "disable";
  const res = await fetch(`/api/proxies/${proxyId}/${action}`, { method: "POST" });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function deleteProxyHost(proxyId: number): Promise<void> {
  const res = await fetch(`/api/proxies/${proxyId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function fetchIssues(params: {
  state: "open" | "closed" | "all";
  label?: string;
  labels?: string[];
  q?: string;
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
  if (params.repo) search.set("repo", params.repo);
  const res = await fetch(`/api/issues?${search.toString()}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchIssueDetail(
  number: number,
  repo?: string | null,
): Promise<ActionItemDetailResponse> {
  const query = repo ? `?repo=${encodeURIComponent(repo)}` : "";
  const res = await fetch(`/api/issues/${number}${query}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchIssueLabels(repo?: string | null): Promise<IssueLabel[]> {
  const query = repo ? `?repo=${encodeURIComponent(repo)}` : "";
  const res = await fetch(`/api/issues/labels${query}`);
  if (!res.ok) return [];
  return res.json();
}

export async function fetchTrackedIssueRepos(): Promise<TrackedRepoListResponse> {
  const res = await fetch("/api/issues/repos");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchAvailableGitHubRepos(): Promise<AvailableGitHubRepo[]> {
  const res = await fetch("/api/issues/repos/available");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function addTrackedIssueRepo(payload: {
  full_name: string;
  label?: string | null;
}): Promise<TrackedIssueRepoStatus> {
  const res = await fetch("/api/issues/repos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function removeTrackedIssueRepo(slug: string): Promise<void> {
  const res = await fetch(`/api/issues/repos/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function fetchProxmoxOverview(refresh = false): Promise<ProxmoxOverviewResponse> {
  const url = refresh ? "/api/proxmox/overview?refresh=true" : "/api/proxmox/overview";
  const res = await fetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchProxmoxNodeDetail(node: string): Promise<ProxmoxNodeDetailResponse> {
  const res = await fetch(`/api/proxmox/nodes/${encodeURIComponent(node)}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchProxmoxGuestDetail(
  node: string,
  guestType: "qemu" | "lxc",
  vmid: number,
): Promise<ProxmoxGuestDetailResponse> {
  const res = await fetch(
    `/api/proxmox/nodes/${encodeURIComponent(node)}/${guestType}/${vmid}`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPortainerContainers(): Promise<PortainerContainerListResponse> {
  const res = await fetch("/api/portainer/containers");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerStatsAll(
  refresh = false,
): Promise<PortainerContainerStatsListResponse> {
  const url = refresh ? "/api/portainer/containers/stats?refresh=true" : "/api/portainer/containers/stats";
  const res = await fetch(url);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerStats(containerId: string): Promise<ContainerResourceStats> {
  const res = await fetch(`/api/portainer/containers/${encodeURIComponent(containerId)}/stats`);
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
  const res = await fetch(
    `/api/portainer/containers/${encodeURIComponent(containerId)}/logs?${search.toString()}`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function performContainerAction(
  containerId: string,
  action: "start" | "stop" | "restart",
): Promise<ContainerActionResponse> {
  const res = await fetch(
    `/api/portainer/containers/${encodeURIComponent(containerId)}/${action}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchContainerInspect(
  containerId: string,
): Promise<PortainerContainerInspectResponse> {
  const res = await fetch(
    `/api/portainer/containers/${encodeURIComponent(containerId)}/inspect`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPortainerStacks(): Promise<PortainerStackListResponse> {
  const res = await fetch("/api/portainer/stacks");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchPortainerStackDetail(
  stackId: number,
): Promise<PortainerStackDetailResponse> {
  const res = await fetch(`/api/portainer/stacks/${stackId}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function redeployPortainerStack(
  stackId: number,
  pullImage = true,
): Promise<StackRedeployResponse> {
  const res = await fetch(
    `/api/portainer/stacks/${stackId}/redeploy?pull_image=${String(pullImage)}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchWatchtowerStatus(): Promise<WatchtowerStatusResponse> {
  const res = await fetch("/api/portainer/watchtower/status");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function triggerWatchtowerUpdate(): Promise<WatchtowerTriggerResponse> {
  const res = await fetch("/api/portainer/watchtower/update", { method: "POST" });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}
