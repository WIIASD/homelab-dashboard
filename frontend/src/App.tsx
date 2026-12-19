import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw, Server, Star } from "lucide-react";
import {
  createIssue,
  fetchHealth,
  fetchIssueLabels,
  fetchIssues,
  fetchProxies,
  updateIssue,
  updateProxyMetadata,
} from "./api";
import { ActionItemsPanel } from "./components/ActionItemsPanel";
import { ProxyDirectory } from "./components/ProxyDirectory";
import { SearchBar } from "./components/SearchBar";
import type {
  ActionItem,
  CreateActionItemPayload,
  HealthResponse,
  IssueLabel,
  ProxyHost,
  ProxyMetadataUpdate,
} from "./types";

function StatusPill({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300">
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-emerald-400" : "bg-amber-400"}`} />
      {label}
    </span>
  );
}

export function App() {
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

  useEffect(() => {
    fetchHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
    fetchIssueLabels()
      .then(setLabels)
      .catch(() => setLabels([]));
    loadProxies(false);
  }, [loadProxies]);

  useEffect(() => {
    loadIssues();
  }, [loadIssues]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    await Promise.all([
      loadProxies(true),
      loadIssues(),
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

  const handleQuickTask = (proxy: ProxyHost) => {
    const domain = proxy.domain_names[0] || `proxy-${proxy.id}`;
    const target = `${proxy.forward_scheme}://${proxy.forward_host}:${proxy.forward_port}`;
    setDraftIssue({
      title: `[${domain}] `,
      body: `Service: ${proxy.display_name || domain}\nURL: ${proxy.primary_url}\nTarget: ${target}\n\n`,
      labels: [],
    });
  };

  const pinnedProxies = useMemo(() => proxies.filter((p) => p.pinned), [proxies]);

  return (
    <div className="min-h-screen text-slate-100">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
              <Server className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-100">
                Homelab Dashboard
              </h1>
              <p className="text-[11px] text-slate-400">Proxies & Action Items</p>
            </div>
          </div>

          <SearchBar value={searchQuery} onChange={setSearchQuery} />

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-1.5 xl:flex">
              <StatusPill label="NPM" ok={Boolean(health?.npm.configured && !proxiesError)} />
              <StatusPill
                label="GitHub"
                ok={Boolean(health?.github.configured && !issuesError)}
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
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Pinned Quick-Launch Bar */}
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

        {/* Main Two-Column Grid */}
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
              onQuickTask={handleQuickTask}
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
      </main>
    </div>
  );
}

export default App;
