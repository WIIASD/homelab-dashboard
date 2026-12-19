import { useCallback, useEffect, useMemo, useState } from "react";
import { Box, Cpu, ExternalLink, Globe, RefreshCw, Server, Star } from "lucide-react";
import {
  createIssue,
  fetchHealth,
  fetchIssueLabels,
  fetchIssues,
  fetchPortainerContainers,
  fetchProxmoxOverview,
  fetchProxies,
  updateIssue,
  updateProxyMetadata,
} from "./api";
import { ActionItemsPanel } from "./components/ActionItemsPanel";
import { PortainerContainersPage } from "./components/PortainerContainersPage";
import { ProxmoxStatusPage } from "./components/ProxmoxStatusPage";
import { ProxyDirectory } from "./components/ProxyDirectory";
import { SearchBar } from "./components/SearchBar";
import type {
  ActionItem,
  ContainerSummary,
  CreateActionItemPayload,
  HealthResponse,
  IssueLabel,
  PortainerContainer,
  ProxmoxGuest,
  ProxmoxNode,
  ProxyHost,
  ProxyMetadataUpdate,
} from "./types";

type ActiveTab = "services" | "server" | "containers";

function tabFromHash(): ActiveTab {
  const hash = window.location.hash;
  if (hash === "#/server") return "server";
  if (hash === "#/containers") return "containers";
  return "services";
}

function hashForTab(tab: ActiveTab): string {
  if (tab === "server") return "#/server";
  if (tab === "containers") return "#/containers";
  return "#/";
}

function StatusPill({
  label,
  ok,
  onClick,
}: {
  label: string;
  ok: boolean;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-emerald-400" : "bg-amber-400"}`} />
      {label}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
      >
        {content}
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300">
      {content}
    </span>
  );
}

const EMPTY_SUMMARY: ContainerSummary = { total: 0, running: 0, attention: 0, stopped: 0 };

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => tabFromHash());
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const [proxies, setProxies] = useState<ProxyHost[]>([]);
  const [proxiesLoading, setProxiesLoading] = useState(true);
  const [proxiesConfigured, setProxiesConfigured] = useState(false);
  const [proxiesError, setProxiesError] = useState<string | null>(null);
  const [proxiesCached, setProxiesCached] = useState(false);
  const [proxiesFetchedAt, setProxiesFetchedAt] = useState<string | null>(null);

  const [issues, setIssues] = useState<ActionItem[]>([]);
  const [labels, setLabels] = useState<IssueLabel[]>([]);
  const [issuesLoading, setIssuesLoading] = useState(true);
  const [issuesConfigured, setIssuesConfigured] = useState(false);
  const [issuesRepo, setIssuesRepo] = useState<string | null>(null);
  const [issuesRepoUrl, setIssuesRepoUrl] = useState<string | null>(null);
  const [issuesError, setIssuesError] = useState<string | null>(null);

  const [pveNodes, setPveNodes] = useState<ProxmoxNode[]>([]);
  const [pveGuests, setPveGuests] = useState<ProxmoxGuest[]>([]);
  const [pveWebUrl, setPveWebUrl] = useState<string | null>(null);
  const [pveLoading, setPveLoading] = useState(true);
  const [pveConfigured, setPveConfigured] = useState(false);
  const [pveError, setPveError] = useState<string | null>(null);
  const [pveCached, setPveCached] = useState(false);
  const [pveFetchedAt, setPveFetchedAt] = useState<string | null>(null);
  const [pveAutoRefresh, setPveAutoRefresh] = useState(true);

  const [containers, setContainers] = useState<PortainerContainer[]>([]);
  const [containerSummary, setContainerSummary] = useState<ContainerSummary>(EMPTY_SUMMARY);
  const [portainerWebUrl, setPortainerWebUrl] = useState<string | null>(null);
  const [containersLoading, setContainersLoading] = useState(true);
  const [portainerConfigured, setPortainerConfigured] = useState(false);
  const [containersError, setContainersError] = useState<string | null>(null);
  const [containersFetchedAt, setContainersFetchedAt] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [issueState, setIssueState] = useState<"open" | "closed">("open");
  const [issueLabel, setIssueLabel] = useState<string | null>(null);
  const [issueQuery, setIssueQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [draftIssue, setDraftIssue] = useState<{
    title: string;
    body: string;
    labels: string[];
  } | null>(null);

  const navigateTab = useCallback((tab: ActiveTab) => {
    setActiveTab(tab);
    window.location.hash = hashForTab(tab);
  }, []);

  useEffect(() => {
    const onHashChange = () => setActiveTab(tabFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const loadProxies = useCallback(async (refresh = false) => {
    try {
      const data = await fetchProxies(refresh);
      setProxies(data.items);
      setProxiesConfigured(data.configured);
      setProxiesError(data.error);
      setProxiesCached(data.cached);
      setProxiesFetchedAt(data.fetched_at);
    } catch (err) {
      setProxiesError(err instanceof Error ? err.message : "Failed to load proxy directory");
    } finally {
      setProxiesLoading(false);
    }
  }, []);

  const loadIssues = useCallback(async () => {
    try {
      const data = await fetchIssues({
        state: issueState,
        label: issueLabel ?? undefined,
        q: issueQuery || undefined,
      });
      setIssues(data.items);
      setIssuesConfigured(data.configured);
      setIssuesRepo(data.repo);
      setIssuesRepoUrl(data.repo_url);
      setIssuesError(data.error);
    } catch (err) {
      setIssuesError(err instanceof Error ? err.message : "Failed to load action items");
    } finally {
      setIssuesLoading(false);
    }
  }, [issueState, issueLabel, issueQuery]);

  const loadProxmox = useCallback(async (refresh = false) => {
    try {
      const data = await fetchProxmoxOverview(refresh);
      setPveNodes(data.nodes);
      setPveGuests(data.guests);
      setPveWebUrl(data.web_url);
      setPveConfigured(data.configured);
      setPveError(data.error);
      setPveCached(data.cached);
      setPveFetchedAt(data.fetched_at);
    } catch (err) {
      setPveError(err instanceof Error ? err.message : "Failed to load Proxmox status");
    } finally {
      setPveLoading(false);
    }
  }, []);

  const loadContainers = useCallback(async () => {
    try {
      const data = await fetchPortainerContainers();
      setContainers(data.items);
      setContainerSummary(data.summary);
      setPortainerWebUrl(data.web_url);
      setPortainerConfigured(data.configured);
      setContainersError(data.error);
      setContainersFetchedAt(data.fetched_at);
    } catch (err) {
      setContainersError(err instanceof Error ? err.message : "Failed to load containers");
    } finally {
      setContainersLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
    fetchIssueLabels()
      .then(setLabels)
      .catch(() => setLabels([]));
    loadProxies(false);
    loadProxmox(false);
    loadContainers();
  }, [loadProxies, loadProxmox, loadContainers]);

  useEffect(() => {
    loadIssues();
  }, [loadIssues]);

  useEffect(() => {
    if (activeTab !== "server" || !pveAutoRefresh) return;
    const id = window.setInterval(() => {
      loadProxmox(true);
    }, 15000);
    return () => window.clearInterval(id);
  }, [activeTab, pveAutoRefresh, loadProxmox]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    await Promise.all([
      loadProxies(true),
      loadIssues(),
      loadProxmox(true),
      loadContainers(),
      fetchIssueLabels().then(setLabels).catch(() => {}),
    ]);
    setRefreshing(false);
  };

  const handleUpdateProxyMeta = async (proxyId: number, payload: ProxyMetadataUpdate) => {
    await updateProxyMetadata(proxyId, payload);
    await loadProxies(false);
  };

  const handleCreateIssue = async (payload: CreateActionItemPayload) => {
    await createIssue(payload);
    await loadIssues();
  };

  const handleToggleIssueState = async (item: ActionItem) => {
    const nextState = item.state === "open" ? "closed" : "open";
    await updateIssue(item.number, { state: nextState });
    await loadIssues();
  };

  const handleQuickProxyTask = (proxy: ProxyHost) => {
    const domain = proxy.domain_names[0] || `proxy-${proxy.id}`;
    const target = `${proxy.forward_scheme}://${proxy.forward_host}:${proxy.forward_port}`;
    setDraftIssue({
      title: `[${domain}] `,
      body: `Service: ${proxy.display_name || domain}\nURL: ${proxy.primary_url}\nTarget: ${target}\n\n`,
      labels: [],
    });
    navigateTab("services");
  };

  const handleQuickGuestTask = (guest: ProxmoxGuest) => {
    setDraftIssue({
      title: `[${guest.name}] `,
      body: `Proxmox ${guest.type.toUpperCase()} ${guest.vmid} on ${guest.node}\nStatus: ${guest.status}\nCPU: ${guest.cpu_percent.toFixed(1)}% (${guest.maxcpu} vCPU)\nMemory: ${guest.mem_percent.toFixed(1)}%\n\n`,
      labels: [],
    });
    navigateTab("services");
  };

  const handleQuickContainerTask = (container: PortainerContainer) => {
    setDraftIssue({
      title: `[${container.name}] `,
      body: `Container: ${container.name} (${container.short_id})\nImage: ${container.image}\nStatus: ${container.status}\nStack: ${container.stack ?? "standalone"}\n\n`,
      labels: container.needs_attention ? ["area:docker"] : [],
    });
    navigateTab("services");
  };

  const pinnedProxies = useMemo(() => proxies.filter((p) => p.pinned), [proxies]);
  const primaryNode = pveNodes[0];

  return (
    <div className="min-h-screen text-slate-100">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
              <Server className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-100">
                Homelab Dashboard
              </h1>
              <p className="text-[11px] text-slate-400">
                {primaryNode
                  ? `${primaryNode.node}: CPU ${primaryNode.cpu_percent.toFixed(0)}% · RAM ${primaryNode.mem_percent.toFixed(0)}%`
                  : "Proxies, Status & Tasks"}
              </p>
            </div>
          </div>

          {activeTab === "services" && (
            <SearchBar value={searchQuery} onChange={setSearchQuery} />
          )}

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-1.5 xl:flex">
              <StatusPill
                label="NPM"
                ok={Boolean(health?.npm.configured && !proxiesError)}
                onClick={() => navigateTab("services")}
              />
              <StatusPill
                label="GitHub"
                ok={Boolean(health?.github.configured && !issuesError)}
                onClick={() => navigateTab("services")}
              />
              <StatusPill
                label="Proxmox"
                ok={Boolean(health?.proxmox.configured && !pveError)}
                onClick={() => navigateTab("server")}
              />
              <StatusPill
                label="Portainer"
                ok={Boolean(health?.portainer.configured && !containersError)}
                onClick={() => navigateTab("containers")}
              />
            </div>
            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav aria-label="Dashboard sections" className="mx-auto flex max-w-7xl gap-1 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigateTab("services")}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-medium transition ${
              activeTab === "services"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Services & Tasks
          </button>

          <button
            type="button"
            onClick={() => navigateTab("server")}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-medium transition ${
              activeTab === "server"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            Server Status
          </button>

          <button
            type="button"
            onClick={() => navigateTab("containers")}
            className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-medium transition ${
              activeTab === "containers"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Box className="h-3.5 w-3.5" />
            Containers
            {containerSummary.total > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  containerSummary.attention > 0
                    ? "bg-rose-500/20 text-rose-300"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {containerSummary.attention > 0
                  ? `${containerSummary.attention}!`
                  : containerSummary.running}
              </span>
            )}
          </button>
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {activeTab === "services" && (
          <>
            {pinnedProxies.length > 0 && (
              <section aria-label="Pinned services" className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  Pinned Quick Launch
                </div>
                <div className="flex flex-wrap gap-2">
                  {pinnedProxies.map((proxy) => (
                    <a
                      key={proxy.id}
                      href={proxy.primary_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:border-indigo-500/50 hover:bg-slate-800"
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          proxy.enabled ? "bg-emerald-400" : "bg-slate-500"
                        }`}
                      />
                      <span>{proxy.display_name || proxy.domain_names[0]}</span>
                      <ExternalLink className="h-3 w-3 text-slate-500" />
                    </a>
                  ))}
                </div>
              </section>
            )}

            <div className="grid gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <ProxyDirectory
                  proxies={proxies}
                  loading={proxiesLoading}
                  configured={proxiesConfigured}
                  error={proxiesError}
                  searchQuery={searchQuery}
                  cached={proxiesCached}
                  fetchedAt={proxiesFetchedAt}
                  onUpdateMeta={handleUpdateProxyMeta}
                  onQuickTask={handleQuickProxyTask}
                />
              </div>

              <div className="lg:col-span-4">
                <ActionItemsPanel
                  items={issues}
                  labels={labels}
                  loading={issuesLoading}
                  configured={issuesConfigured}
                  repo={issuesRepo}
                  repoUrl={issuesRepoUrl}
                  error={issuesError}
                  stateFilter={issueState}
                  selectedLabel={issueLabel}
                  issueQuery={issueQuery}
                  draft={draftIssue}
                  onStateFilterChange={setIssueState}
                  onLabelFilterChange={setIssueLabel}
                  onIssueQueryChange={setIssueQuery}
                  onClearDraft={() => setDraftIssue(null)}
                  onCreateIssue={handleCreateIssue}
                  onToggleState={handleToggleIssueState}
                />
              </div>
            </div>
          </>
        )}

        {activeTab === "server" && (
          <ProxmoxStatusPage
            nodes={pveNodes}
            guests={pveGuests}
            webUrl={pveWebUrl}
            loading={pveLoading}
            configured={pveConfigured}
            error={pveError}
            cached={pveCached}
            fetchedAt={pveFetchedAt}
            autoRefresh={pveAutoRefresh}
            refreshing={refreshing}
            onToggleAutoRefresh={() => setPveAutoRefresh((v) => !v)}
            onRefresh={async () => {
              setRefreshing(true);
              await loadProxmox(true);
              setRefreshing(false);
            }}
            onQuickTask={handleQuickGuestTask}
          />
        )}

        {activeTab === "containers" && (
          <PortainerContainersPage
            containers={containers}
            summary={containerSummary}
            webUrl={portainerWebUrl}
            loading={containersLoading}
            configured={portainerConfigured}
            error={containersError}
            fetchedAt={containersFetchedAt}
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadContainers();
              setRefreshing(false);
            }}
            onQuickTask={handleQuickContainerTask}
          />
        )}
      </main>
    </div>
  );
}

export default App;
