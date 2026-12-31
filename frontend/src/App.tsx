import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  CheckSquare,
  Cpu,
  ExternalLink,
  GitPullRequest,
  Globe,
  LogOut,
  RefreshCw,
  Server,
  Shield,
  Sparkles,
  Star,
} from "lucide-react";
import {
  fetchAuthStatus,
  fetchContainerStatsAll,
  fetchHealth,
  fetchHostSystemdStatus,
  fetchIssueLabels,
  fetchIssues,
  fetchOpenRouterOverview,
  fetchPortainerContainers,
  fetchPortainerStacks,
  fetchProxmoxOverview,
  fetchProxies,
  fetchPullRequests,
  fetchSecurityOverview,
  fetchTrackedIssueRepos,
  fetchWatchtowerStatus,
  logout,
  reorderTrackedIssueRepos,
  setUnauthorizedHandler,
  updateProxyMetadata,
  updateTrackedIssueRepo,
} from "./api";
import { ActionItemsPage } from "./components/ActionItemsPage";
import { LoginScreen } from "./components/LoginScreen";
import { OpenRouterPage, formatUsd } from "./components/OpenRouterPage";
import { PortainerContainersPage } from "./components/PortainerContainersPage";
import { ProxmoxSelection, ProxmoxStatusPage } from "./components/ProxmoxStatusPage";
import { ProxyDirectory } from "./components/ProxyDirectory";
import { PullRequestsPage } from "./components/PullRequestsPage";
import { SearchBar } from "./components/SearchBar";
import { SecurityPage } from "./components/SecurityPage";
import { normalizeLegacyHash, parseRoute, type RouteState } from "./routes";
import type {
  ActionItem,
  AuthStatusResponse,
  ContainerResourceStats,
  ContainerSummary,
  HealthResponse,
  HostSystemdStatusResponse,
  IssueLabel,
  OpenRouterOverviewResponse,
  PortainerContainer,
  PortainerStackSummary,
  ProxmoxGuest,
  ProxmoxNode,
  ProxyHost,
  ProxyMetadataUpdate,
  PullRequestListResponse,
  SecurityOverviewResponse,
  StackSummaryCounts,
  TrackedIssueRepoStatus,
  WatchtowerStatusResponse,
} from "./types";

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
const EMPTY_STACK_SUMMARY: StackSummaryCounts = { total: 0, active: 0, inactive: 0 };
const LIVE_POLL_INTERVAL_MS = 60_000;
const LIVE_POLL_STORAGE_KEY = "homelab_live_poll";

function readInitialLivePoll(): boolean {
  try {
    return window.localStorage.getItem(LIVE_POLL_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function App() {
  const [route, setRoute] = useState<RouteState>(() =>
    parseRoute(window.location.pathname, window.location.hash),
  );
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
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
  const [openIssueCount, setOpenIssueCount] = useState<number>(0);
  const [trackedRepos, setTrackedRepos] = useState<TrackedIssueRepoStatus[]>([]);

  const [pveNodes, setPveNodes] = useState<ProxmoxNode[]>([]);
  const [pveGuests, setPveGuests] = useState<ProxmoxGuest[]>([]);
  const [pveWebUrl, setPveWebUrl] = useState<string | null>(null);
  const [pveLoading, setPveLoading] = useState(true);
  const [pveConfigured, setPveConfigured] = useState(false);
  const [pveError, setPveError] = useState<string | null>(null);
  const [pveCached, setPveCached] = useState(false);
  const [pveFetchedAt, setPveFetchedAt] = useState<string | null>(null);
  const [pveAutoRefresh, setPveAutoRefresh] = useState(true);

  const [hostSystemd, setHostSystemd] = useState<HostSystemdStatusResponse | null>(null);
  const [hostSystemdLoading, setHostSystemdLoading] = useState(false);

  const [containers, setContainers] = useState<PortainerContainer[]>([]);
  const [containerSummary, setContainerSummary] = useState<ContainerSummary>(EMPTY_SUMMARY);
  const [portainerWebUrl, setPortainerWebUrl] = useState<string | null>(null);
  const [containersLoading, setContainersLoading] = useState(true);
  const [portainerConfigured, setPortainerConfigured] = useState(false);
  const [containersError, setContainersError] = useState<string | null>(null);
  const [containersFetchedAt, setContainersFetchedAt] = useState<string | null>(null);
  const [containerStats, setContainerStats] = useState<Record<string, ContainerResourceStats>>({});
  const [containerStatsLoading, setContainerStatsLoading] = useState(false);
  const [containerStatsError, setContainerStatsError] = useState<string | null>(null);
  const [containerStatsTotals, setContainerStatsTotals] = useState<{
    cpuPercent: number;
    memoryUsedBytes: number;
  } | null>(null);

  const [stacks, setStacks] = useState<PortainerStackSummary[]>([]);
  const [stacksSummary, setStacksSummary] = useState<StackSummaryCounts>(EMPTY_STACK_SUMMARY);
  const [stacksLoading, setStacksLoading] = useState(true);
  const [stacksError, setStacksError] = useState<string | null>(null);

  const [watchtower, setWatchtower] = useState<WatchtowerStatusResponse | null>(null);
  const [watchtowerLoading, setWatchtowerLoading] = useState(true);

  const [securityOverview, setSecurityOverview] = useState<SecurityOverviewResponse | null>(null);
  const [securityLoading, setSecurityLoading] = useState(true);
  const [securityError, setSecurityError] = useState<string | null>(null);

  const [openRouterOverview, setOpenRouterOverview] =
    useState<OpenRouterOverviewResponse | null>(null);
  const [openRouterLoading, setOpenRouterLoading] = useState(true);
  const [openRouterError, setOpenRouterError] = useState<string | null>(null);

  const [prsData, setPrsData] = useState<PullRequestListResponse | null>(null);
  const [prsLoading, setPrsLoading] = useState(true);
  const [prsError, setPrsError] = useState<string | null>(null);
  const [prState, setPrState] = useState<"open" | "closed" | "all">("open");
  const [prQuery, setPrQuery] = useState("");
  const [openPrCount, setOpenPrCount] = useState(0);
  const [unreadPrCount, setUnreadPrCount] = useState(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [issueState, setIssueState] = useState<"open" | "closed">("open");
  const [issueLabels, setIssueLabels] = useState<string[]>([]);
  const [issueQuery, setIssueQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [livePollEnabled, setLivePollEnabled] = useState<boolean>(readInitialLivePoll);
  const [lastAutoSyncedAt, setLastAutoSyncedAt] = useState<string | null>(null);
  const lastPollAtRef = useRef<number>(Date.now());
  const pollInFlightRef = useRef<boolean>(false);
  const loadedTabsRef = useRef({
    proxies: false,
    proxmox: false,
    stacks: false,
    security: false,
  });
  const badgesBootstrappedRef = useRef(false);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname + window.location.hash !== path) {
      window.history.pushState(null, "", path);
    }
    setRoute(parseRoute(window.location.pathname, window.location.hash));
  }, []);

  useEffect(() => {
    const upgradeLegacyHash = () => {
      const legacyTarget = normalizeLegacyHash(window.location.hash);
      if (legacyTarget !== null) {
        window.history.replaceState(null, "", legacyTarget);
      }
      setRoute(parseRoute(window.location.pathname, window.location.hash));
    };

    upgradeLegacyHash();
    const onPopState = () =>
      setRoute(parseRoute(window.location.pathname, window.location.hash));
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", upgradeLegacyHash);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", upgradeLegacyHash);
    };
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

  const activeRepo = useMemo(() => {
    if (trackedRepos.length === 0) return null;
    if (route.issueRepoSlug) {
      return trackedRepos.find((r) => r.slug === route.issueRepoSlug) ?? null;
    }
    if (route.issueNumber !== null) {
      return trackedRepos.find((r) => r.is_default) ?? trackedRepos[0];
    }
    return trackedRepos[0];
  }, [trackedRepos, route.issueRepoSlug, route.issueNumber]);

  const activeRepoParam =
    route.issueRepoSlug ?? (activeRepo && !activeRepo.is_default ? activeRepo.slug : null);

  const loadTrackedRepos = useCallback(async (refresh = false) => {
    try {
      const data = await fetchTrackedIssueRepos(refresh);
      setTrackedRepos(data.items);
      const totalOpen = data.items.reduce((acc, r) => acc + (r.open_count ?? 0), 0);
      if (data.items.length > 0 && data.items.some((r) => r.open_count !== null)) {
        setOpenIssueCount(totalOpen);
      }
    } catch {
      // ignore repo list errors; fall back to default repo fetch
    }
  }, []);

  const loadIssues = useCallback(async () => {
    try {
      const data = await fetchIssues({
        state: issueState,
        labels: issueLabels.length > 0 ? issueLabels : undefined,
        q: issueQuery || undefined,
        repo: activeRepoParam ?? undefined,
      });
      setIssues(data.items);
      setIssuesConfigured(data.configured);
      setIssuesRepo(data.repo);
      setIssuesRepoUrl(data.repo_url);
      setIssuesError(data.error);
      if (
        trackedRepos.length === 0 &&
        issueState === "open" &&
        issueLabels.length === 0 &&
        !issueQuery
      ) {
        setOpenIssueCount(data.items.length);
      }
    } catch (err) {
      setIssuesError(err instanceof Error ? err.message : "Failed to load action items");
    } finally {
      setIssuesLoading(false);
    }
  }, [issueState, issueLabels, issueQuery, activeRepoParam, trackedRepos.length]);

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

  const loadHostSystemd = useCallback(async () => {
    setHostSystemdLoading(true);
    try {
      const data = await fetchHostSystemdStatus();
      setHostSystemd(data);
    } catch {
      // Leave previous snapshot in place if transient fetch fails
    } finally {
      setHostSystemdLoading(false);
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

  const loadContainerStats = useCallback(async (refresh = false) => {
    setContainerStatsLoading(true);
    try {
      const data = await fetchContainerStatsAll(refresh);
      setContainerStats(data.items);
      setContainerStatsError(data.error);
      if (data.configured && !data.error) {
        setContainerStatsTotals({
          cpuPercent: data.total_cpu_percent,
          memoryUsedBytes: data.total_memory_used_bytes,
        });
      } else {
        setContainerStatsTotals(null);
      }
    } catch (err) {
      setContainerStatsError(
        err instanceof Error ? err.message : "Failed to sample container stats",
      );
    } finally {
      setContainerStatsLoading(false);
    }
  }, []);

  const loadStacks = useCallback(async () => {
    try {
      const data = await fetchPortainerStacks();
      setStacks(data.items);
      setStacksSummary(data.summary);
      setStacksError(data.error);
    } catch (err) {
      setStacksError(err instanceof Error ? err.message : "Failed to load stacks");
    } finally {
      setStacksLoading(false);
    }
  }, []);

  const loadWatchtower = useCallback(async () => {
    try {
      const data = await fetchWatchtowerStatus();
      setWatchtower(data);
    } catch {
      setWatchtower(null);
    } finally {
      setWatchtowerLoading(false);
    }
  }, []);

  const loadSecurity = useCallback(async (refresh = false) => {
    try {
      const data = await fetchSecurityOverview(refresh);
      setSecurityOverview(data);
      setSecurityError(null);
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : "Failed to load security overview");
    } finally {
      setSecurityLoading(false);
    }
  }, []);

  const loadOpenRouter = useCallback(async (refresh = false) => {
    try {
      const data = await fetchOpenRouterOverview(refresh);
      setOpenRouterOverview(data);
      setOpenRouterError(null);
    } catch (err) {
      setOpenRouterError(
        err instanceof Error ? err.message : "Failed to load OpenRouter overview",
      );
    } finally {
      setOpenRouterLoading(false);
    }
  }, []);

  const loadPullRequests = useCallback(
    async (refresh = false) => {
      try {
        const data = await fetchPullRequests({
          state: prState,
          repo: route.prRepoSlug,
          refresh,
        });
        setPrsData(data);
        setPrsError(null);
        if (prState === "open" && !route.prRepoSlug) {
          setOpenPrCount(data.open_total);
          setUnreadPrCount(
            data.unread_count ?? data.items.filter((pr) => pr.unread).length,
          );
        }
      } catch (err) {
        setPrsError(err instanceof Error ? err.message : "Failed to load pull requests");
      } finally {
        setPrsLoading(false);
      }
    },
    [prState, route.prRepoSlug],
  );

  const loadGlobalPrBadges = useCallback(async () => {
    try {
      const data = await fetchPullRequests({
        state: "open",
        repo: null,
        refresh: false,
      });
      setOpenPrCount(data.open_total);
      setUnreadPrCount(
        data.unread_count ?? data.items.filter((pr) => pr.unread).length,
      );
    } catch {
      // ignore badge refresh errors
    }
  }, []);

  const runBackgroundPoll = useCallback(async () => {
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    lastPollAtRef.current = Date.now();
    try {
      const tasks: Promise<unknown>[] = [
        loadTrackedRepos(false),
        loadContainers(),
        loadWatchtower(),
        loadOpenRouter(false),
        loadHostSystemd(),
      ];
      if (route.tab === "actions") {
        tasks.push(loadIssues());
      }
      if (prState === "open" && !route.prRepoSlug) {
        tasks.push(loadPullRequests(false));
      } else {
        tasks.push(loadGlobalPrBadges());
        if (route.tab === "prs") {
          tasks.push(loadPullRequests(false));
        }
      }
      if (route.tab === "proxies") {
        tasks.push(loadProxies(false));
      }
      if (route.tab === "security") {
        tasks.push(loadSecurity(false));
      }
      await Promise.allSettled(tasks);
    } finally {
      pollInFlightRef.current = false;
      setLastAutoSyncedAt(new Date().toISOString());
    }
  }, [
    loadTrackedRepos,
    loadIssues,
    loadPullRequests,
    loadGlobalPrBadges,
    loadContainers,
    loadWatchtower,
    loadOpenRouter,
    loadHostSystemd,
    loadProxies,
    loadSecurity,
    route.tab,
    route.prRepoSlug,
    prState,
  ]);

  const isReady = !authLoading && Boolean(authStatus && (!authStatus.auth_enabled || authStatus.authenticated));

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthStatus((prev) =>
        prev
          ? { ...prev, authenticated: false, username: null, auth_method: null, csrf_token: null }
          : {
              auth_enabled: true,
              authenticated: false,
              password_login_enabled: true,
              read_only: false,
            },
      );
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    fetchAuthStatus()
      .then(setAuthStatus)
      .catch(() =>
        setAuthStatus({
          auth_enabled: true,
          authenticated: false,
          password_login_enabled: true,
          read_only: false,
        }),
      )
      .finally(() => setAuthLoading(false));
  }, []);

  const isDetailRoute = route.issueNumber !== null || route.prNumber !== null;

  useEffect(() => {
    if (!isReady) return;
    if (route.tab === "server" && !loadedTabsRef.current.proxmox) {
      loadedTabsRef.current.proxmox = true;
      void loadProxmox(false);
    } else if (route.tab === "proxies" && !loadedTabsRef.current.proxies) {
      loadedTabsRef.current.proxies = true;
      void loadProxies(false);
    } else if (route.tab === "containers" && !loadedTabsRef.current.stacks) {
      loadedTabsRef.current.stacks = true;
      void loadStacks();
    } else if (route.tab === "security" && !loadedTabsRef.current.security) {
      loadedTabsRef.current.security = true;
      void loadSecurity(false);
    }
  }, [isReady, route.tab, loadProxmox, loadProxies, loadStacks, loadSecurity]);

  useEffect(() => {
    if (!isReady || badgesBootstrappedRef.current) return;
    const bootstrap = () => {
      if (badgesBootstrappedRef.current) return;
      badgesBootstrappedRef.current = true;
      fetchHealth()
        .then(setHealth)
        .catch(() => setHealth(null));
      void loadTrackedRepos();
      if (!(route.tab === "prs" && route.prNumber === null)) {
        void loadPullRequests(false);
      }
      void loadContainers();
      void loadWatchtower();
      void loadOpenRouter(false);
      void loadHostSystemd();
    };
    if (!isDetailRoute) {
      bootstrap();
      return;
    }
    const timer = window.setTimeout(bootstrap, 350);
    return () => window.clearTimeout(timer);
  }, [
    isReady,
    isDetailRoute,
    route.tab,
    route.prNumber,
    loadTrackedRepos,
    loadPullRequests,
    loadContainers,
    loadWatchtower,
    loadOpenRouter,
  ]);

  useEffect(() => {
    if (!isReady || route.tab !== "actions" || route.issueNumber !== null) return;
    void loadIssues();
    fetchIssueLabels(activeRepoParam)
      .then(setLabels)
      .catch(() => setLabels([]));
  }, [isReady, route.tab, route.issueNumber, loadIssues, activeRepoParam]);

  useEffect(() => {
    if (!isReady || route.tab !== "prs" || route.prNumber !== null) return;
    void loadPullRequests(false);
  }, [isReady, route.tab, route.prNumber, loadPullRequests]);

  useEffect(() => {
    if (!isReady || route.tab !== "server" || route.proxmoxSelection !== null || !pveAutoRefresh) {
      return;
    }
    const id = window.setInterval(() => {
      loadProxmox(true);
    }, 15000);
    return () => window.clearInterval(id);
  }, [isReady, route.tab, route.proxmoxSelection, pveAutoRefresh, loadProxmox]);

  useEffect(() => {
    if (!isReady || route.tab !== "containers" || !portainerConfigured) return;
    loadContainerStats(false);
  }, [isReady, route.tab, portainerConfigured, loadContainerStats]);

  useEffect(() => {
    if (!isReady || !livePollEnabled) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void runBackgroundPoll();
      }
    }, LIVE_POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastPollAtRef.current >= LIVE_POLL_INTERVAL_MS
      ) {
        void runBackgroundPoll();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isReady, livePollEnabled, runBackgroundPoll]);

  const handleLogout = async () => {
    await logout();
    setAuthStatus((prev) =>
      prev
        ? { ...prev, authenticated: false, username: null, auth_method: null, csrf_token: null }
        : prev,
    );
  };

  const handleToggleLivePoll = () => {
    setLivePollEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(LIVE_POLL_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    loadedTabsRef.current = { proxies: true, proxmox: true, stacks: true, security: true };
    await Promise.all([
      loadProxies(true),
      loadTrackedRepos(true),
      loadIssues(),
      loadProxmox(true),
      loadHostSystemd(),
      loadContainers(),
      loadStacks(),
      loadWatchtower(),
      loadSecurity(true),
      loadOpenRouter(true),
      loadPullRequests(true),
      fetchIssueLabels(activeRepoParam).then(setLabels).catch(() => {}),
    ]);
    lastPollAtRef.current = Date.now();
    setLastAutoSyncedAt(new Date().toISOString());
    setRefreshing(false);
  };

  const handleUpdateProxyMeta = async (proxyId: number, payload: ProxyMetadataUpdate) => {
    await updateProxyMetadata(proxyId, payload);
    await loadProxies(false);
  };

  const handleSelectRepo = (slug: string | null) => {
    setIssueLabels([]);
    setIssueQuery("");
    if (!slug || slug === trackedRepos[0]?.slug) {
      navigate("/actions");
      return;
    }
    navigate(`/actions/${encodeURIComponent(slug)}`);
  };

  const handleSelectIssue = (number: number | null) => {
    if (number === null) {
      if (!activeRepo || activeRepo.slug === trackedRepos[0]?.slug) {
        navigate("/actions");
      } else {
        navigate(`/actions/${encodeURIComponent(activeRepo.slug)}`);
      }
      return;
    }
    const isNonDefault = Boolean(activeRepo && !activeRepo.is_default);
    const base = isNonDefault ? `/actions/${encodeURIComponent(activeRepo!.slug)}` : "/actions";
    navigate(`${base}/${number}`);
  };

  const handleSelectPrRepo = (slug: string | null) => {
    navigate(slug ? `/prs/${encodeURIComponent(slug)}` : "/prs");
  };

  const handleSelectPr = (repoSlug: string | null, number: number | null) => {
    if (repoSlug && number !== null) {
      navigate(`/prs/${encodeURIComponent(repoSlug)}/${number}`);
      return;
    }
    navigate(route.prRepoSlug ? `/prs/${encodeURIComponent(route.prRepoSlug)}` : "/prs");
  };

  const handleSelectProxmox = (selection: ProxmoxSelection) => {
    if (!selection) {
      navigate("/");
    } else if (selection.kind === "node") {
      navigate(`/server/node/${encodeURIComponent(selection.node)}`);
    } else {
      navigate(
        `/server/${selection.guestType}/${encodeURIComponent(selection.node)}/${selection.vmid}`,
      );
    }
  };

  const handleIssueReadStateChange = useCallback(
    (issueNumber: number, unread: boolean, lastReadAt: string | null) => {
      let delta = 0;
      setIssues((prev) =>
        prev.map((item) => {
          if (item.number !== issueNumber) return item;
          const prevUnread = Boolean(item.unread);
          if (item.state === "open" && prevUnread !== unread) {
            delta = unread ? 1 : -1;
          }
          return { ...item, unread, last_read_at: lastReadAt };
        }),
      );
      if (delta !== 0) {
        const targetSlug = activeRepo?.slug ?? null;
        setTrackedRepos((prev) =>
          prev.map((r) => {
            const matches = targetSlug ? r.slug === targetSlug : r.is_default;
            if (!matches || r.unread_count === null || r.unread_count === undefined) return r;
            return { ...r, unread_count: Math.max(0, r.unread_count + delta) };
          }),
        );
      }
      loadTrackedRepos();
    },
    [activeRepo, loadTrackedRepos],
  );

  const handleRepoMarkedAllRead = useCallback(
    (readAllBefore: string) => {
      setIssues((prev) =>
        prev.map((item) => ({ ...item, unread: false, last_read_at: readAllBefore })),
      );
      const targetSlug = activeRepo?.slug ?? null;
      setTrackedRepos((prev) =>
        prev.map((r) => {
          const matches = targetSlug ? r.slug === targetSlug : r.is_default;
          if (!matches) return r;
          return { ...r, unread_count: 0 };
        }),
      );
      loadTrackedRepos();
    },
    [activeRepo, loadTrackedRepos],
  );

  const handlePrReadStateChange = useCallback(
    (repoSlug: string, prNumber: number, unread: boolean, lastReadAt: string | null) => {
      const target = prsData?.items.find(
        (pr) => pr.repo_slug === repoSlug && pr.number === prNumber,
      );
      const openDelta =
        target && target.state === "open" && Boolean(target.unread) !== unread
          ? unread
            ? 1
            : -1
          : 0;
      setPrsData((prev) => {
        if (!prev) return prev;
        const nextItems = prev.items.map((pr) =>
          pr.repo_slug === repoSlug && pr.number === prNumber
            ? { ...pr, unread, last_read_at: lastReadAt }
            : pr,
        );
        const unreadBySlug = new Map<string, number>();
        let totalUnread = 0;
        for (const pr of nextItems) {
          if (pr.unread) {
            totalUnread += 1;
            unreadBySlug.set(pr.repo_slug, (unreadBySlug.get(pr.repo_slug) ?? 0) + 1);
          }
        }
        return {
          ...prev,
          items: nextItems,
          repos: prev.repos.map((r) => ({
            ...r,
            unread_count: unreadBySlug.get(r.slug) ?? 0,
          })),
          unread_count: totalUnread,
        };
      });
      if (openDelta !== 0) {
        setUnreadPrCount((prev) => Math.max(0, prev + openDelta));
      }
    },
    [prsData],
  );

  const handlePrsMarkedAllRead = useCallback(
    (repoSlug: string | null, readAllBefore: string) => {
      const clearedOpenCount =
        repoSlug === null
          ? null
          : (prsData?.items.filter(
              (pr) => pr.repo_slug === repoSlug && pr.state === "open" && pr.unread,
            ).length ?? 0);
      setPrsData((prev) => {
        if (!prev) return prev;
        const nextItems = prev.items.map((pr) =>
          repoSlug === null || pr.repo_slug === repoSlug
            ? { ...pr, unread: false, last_read_at: readAllBefore }
            : pr,
        );
        const unreadBySlug = new Map<string, number>();
        let totalUnread = 0;
        for (const pr of nextItems) {
          if (pr.unread) {
            totalUnread += 1;
            unreadBySlug.set(pr.repo_slug, (unreadBySlug.get(pr.repo_slug) ?? 0) + 1);
          }
        }
        return {
          ...prev,
          items: nextItems,
          repos: prev.repos.map((r) => ({
            ...r,
            unread_count:
              repoSlug === null || r.slug === repoSlug ? 0 : (unreadBySlug.get(r.slug) ?? 0),
          })),
          unread_count: totalUnread,
        };
      });
      if (clearedOpenCount === null) {
        setUnreadPrCount(0);
      } else if (clearedOpenCount > 0) {
        setUnreadPrCount((prev) => Math.max(0, prev - clearedOpenCount));
      }
    },
    [prsData],
  );

  const handleToggleRepoNotifications = useCallback(
    async (slug: string, enabled: boolean) => {
      const updated = await updateTrackedIssueRepo(slug, { notifications_enabled: enabled });
      setTrackedRepos((prev) => prev.map((r) => (r.slug === updated.slug ? updated : r)));
      const refreshes: Promise<unknown>[] = [loadPullRequests(false)];
      if (
        activeRepo?.slug === updated.slug ||
        activeRepoParam === updated.slug ||
        (activeRepoParam === null && updated.is_default)
      ) {
        refreshes.push(loadIssues());
      }
      if (prState !== "open" || Boolean(route.prRepoSlug)) {
        refreshes.push(loadGlobalPrBadges());
      }
      await Promise.allSettled(refreshes);
    },
    [activeRepo, activeRepoParam, loadIssues, loadPullRequests, loadGlobalPrBadges, prState, route.prRepoSlug],
  );

  const handleReorderTrackedRepos = useCallback(
    async (slugs: string[]) => {
      const prevRepos = trackedRepos;
      const bySlug = new Map(trackedRepos.map((r) => [r.slug, r]));
      const nextRepos = slugs
        .map((s) => bySlug.get(s))
        .filter((r): r is TrackedIssueRepoStatus => Boolean(r))
        .map((r, idx) => ({ ...r, sort_order: idx }));
      setTrackedRepos(nextRepos);
      setPrsData((prev) => {
        if (!prev) return prev;
        const order = new Map(slugs.map((s, idx) => [s, idx]));
        const sortedRepos = [...prev.repos].sort(
          (a, b) => (order.get(a.slug) ?? 999) - (order.get(b.slug) ?? 999),
        );
        return { ...prev, repos: sortedRepos };
      });
      try {
        const res = await reorderTrackedIssueRepos(slugs);
        setTrackedRepos(res.items);
        await loadPullRequests(false);
      } catch {
        setTrackedRepos(prevRepos);
        await loadPullRequests(false);
      }
    },
    [trackedRepos, loadPullRequests],
  );

  const unreadIssueCount = useMemo(() => {
    if (trackedRepos.some((r) => r.unread_count !== undefined && r.unread_count !== null)) {
      return trackedRepos.reduce(
        (acc, r) => acc + (r.notifications_enabled === false ? 0 : (r.unread_count ?? 0)),
        0,
      );
    }
    return issues.filter((i) => i.unread).length;
  }, [trackedRepos, issues]);

  useEffect(() => {
    const totalUnread = unreadIssueCount + unreadPrCount;
    document.title = totalUnread > 0 ? `(${totalUnread}) Homelab Dashboard` : "Homelab Dashboard";
  }, [unreadIssueCount, unreadPrCount]);

  const pinnedProxies = useMemo(() => proxies.filter((p) => p.pinned), [proxies]);
  const primaryNode = pveNodes[0];
  const securityP0Open = useMemo(
    () =>
      securityOverview?.remediation.tiers.find((t) => t.tier === "P0")?.open ?? 0,
    [securityOverview],
  );
  const securityOpen = securityOverview?.remediation.open ?? 0;
  const securityTotal = securityOverview?.remediation.total ?? 0;
  const openRouterRemaining =
    openRouterOverview?.configured && openRouterOverview.credits
      ? openRouterOverview.credits.remaining_credits
      : null;

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Loading dashboard...
      </div>
    );
  }

  if (authStatus?.auth_enabled && !authStatus.authenticated) {
    return (
      <LoginScreen
        passwordLoginEnabled={authStatus.password_login_enabled}
        onSuccess={(status) => setAuthStatus(status)}
      />
    );
  }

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

          {route.tab === "proxies" && (
            <SearchBar value={searchQuery} onChange={setSearchQuery} />
          )}

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-1.5 xl:flex">
              <StatusPill
                label="Proxmox"
                ok={Boolean(health?.proxmox.configured && !pveError)}
                onClick={() => navigate("/")}
              />
              <StatusPill
                label="NPM"
                ok={Boolean(health?.npm.configured && !proxiesError)}
                onClick={() => navigate("/proxies")}
              />
              <StatusPill
                label="GitHub"
                ok={Boolean(health?.github.configured && !issuesError)}
                onClick={() => navigate("/actions")}
              />
              <StatusPill
                label="Portainer"
                ok={Boolean(health?.portainer.configured && !containersError)}
                onClick={() => navigate("/containers")}
              />
            </div>
            {authStatus?.read_only && (
              <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200">
                Read-only
              </span>
            )}
            <button
              type="button"
              onClick={handleToggleLivePoll}
              aria-pressed={livePollEnabled}
              aria-label="Toggle 1-minute auto-refresh"
              title={
                livePollEnabled
                  ? `Auto-refreshing feeds every 60s while tab is visible${
                      lastAutoSyncedAt
                        ? ` (last synced ${new Date(lastAutoSyncedAt).toLocaleTimeString()})`
                        : ""
                    }`
                  : "Auto-refresh paused (click to poll every 60s)"
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                livePollEnabled
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15"
                  : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  livePollEnabled ? "bg-emerald-400" : "bg-slate-500"
                }`}
                aria-hidden="true"
              />
              {livePollEnabled ? "Auto 1m" : "Auto off"}
            </button>
            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
            {authStatus?.auth_enabled &&
              authStatus.authenticated &&
              authStatus.auth_method === "session" && (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav
          aria-label="Dashboard sections"
          className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6"
        >
          <button
            type="button"
            onClick={() => navigate("/")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "server"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            Server Status
            {hostSystemd?.configured &&
              (hostSystemd.summary.failed > 0 ? (
                <span
                  title={`${hostSystemd.summary.failed} failed host systemd unit(s)`}
                  className="rounded-full bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] text-rose-300"
                >
                  {hostSystemd.summary.failed}!
                </span>
              ) : hostSystemd.stale ? (
                <span
                  title="Host systemd status snapshot is stale"
                  className="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                >
                  stale
                </span>
              ) : null)}
          </button>

          <button
            type="button"
            onClick={() => navigate("/proxies")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "proxies"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Proxies
          </button>

          <button
            type="button"
            onClick={() => navigate("/actions")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "actions"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Action Items
            {openIssueCount > 0 && (
              <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {openIssueCount}
              </span>
            )}
            {unreadIssueCount > 0 && (
              <span
                title={`${unreadIssueCount} unread open issues`}
                aria-label={`${unreadIssueCount} unread action items`}
                className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden="true" />
                {unreadIssueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate("/prs")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "prs"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <GitPullRequest className="h-3.5 w-3.5" />
            Pull Requests
            {openPrCount > 0 && (
              <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                {openPrCount}
              </span>
            )}
            {unreadPrCount > 0 && (
              <span
                title={`${unreadPrCount} unread open pull requests`}
                aria-label={`${unreadPrCount} unread pull requests`}
                className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden="true" />
                {unreadPrCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate("/containers")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "containers"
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

          <button
            type="button"
            onClick={() => navigate("/security")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "security"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Security
            {securityTotal > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  securityP0Open > 0
                    ? "bg-rose-500/20 text-rose-300"
                    : securityOpen === 0
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-slate-800 text-slate-300"
                }`}
              >
                {securityP0Open > 0
                  ? `${securityP0Open} P0`
                  : securityOpen === 0
                    ? "✓"
                    : securityOpen}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate("/openrouter")}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition ${
              route.tab === "openrouter"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            OpenRouter
            {openRouterRemaining !== null && (
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  openRouterRemaining < 5
                    ? "bg-rose-500/20 text-rose-300"
                    : openRouterRemaining < 10
                      ? "bg-amber-500/20 text-amber-200"
                      : "bg-emerald-500/20 text-emerald-300"
                }`}
              >
                {formatUsd(openRouterRemaining)}
              </span>
            )}
          </button>
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {route.tab === "proxies" && (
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

            <ProxyDirectory
              proxies={proxies}
              loading={proxiesLoading}
              configured={proxiesConfigured}
              error={proxiesError}
              searchQuery={searchQuery}
              cached={proxiesCached}
              fetchedAt={proxiesFetchedAt}
              npmBaseUrl={health?.npm.base_url}
              onUpdateMeta={handleUpdateProxyMeta}
              onReloadProxies={() => loadProxies(true)}
            />
          </>
        )}

        {route.tab === "actions" && (
          <ActionItemsPage
            items={issues}
            labels={labels}
            loading={issuesLoading}
            configured={issuesConfigured}
            repo={issuesRepo}
            repoUrl={issuesRepoUrl}
            error={issuesError}
            stateFilter={issueState}
            selectedLabels={issueLabels}
            issueQuery={issueQuery}
            selectedIssueNumber={route.issueNumber}
            highlightedCommentId={route.commentId}
            trackedRepos={trackedRepos}
            activeRepoSlug={activeRepoParam}
            refreshing={refreshing}
            onSelectRepo={handleSelectRepo}
            onReposChanged={async (nextSlug) => {
              await Promise.all([loadTrackedRepos(), loadPullRequests(true)]);
              if (nextSlug !== undefined) {
                navigate(nextSlug ? `/actions/${encodeURIComponent(nextSlug)}` : "/actions");
              }
            }}
            onStateFilterChange={setIssueState}
            onLabelsFilterChange={setIssueLabels}
            onIssueQueryChange={setIssueQuery}
            onSelectIssue={handleSelectIssue}
            onIssueReadStateChange={handleIssueReadStateChange}
            onRepoMarkedAllRead={handleRepoMarkedAllRead}
            onToggleRepoNotifications={handleToggleRepoNotifications}
            onReorderRepos={handleReorderTrackedRepos}
            githubNotifSyncEnabled={Boolean(health?.github.notifications_sync_configured)}
            onRefresh={async () => {
              setRefreshing(true);
              await Promise.all([
                loadTrackedRepos(true),
                loadIssues(),
                fetchIssueLabels(activeRepoParam).then(setLabels).catch(() => {}),
              ]);
              setRefreshing(false);
            }}
          />
        )}

        {route.tab === "server" && (
          <ProxmoxStatusPage
            nodes={pveNodes}
            guests={pveGuests}
            hostSystemd={hostSystemd}
            hostSystemdLoading={hostSystemdLoading}
            webUrl={pveWebUrl}
            loading={pveLoading}
            configured={pveConfigured}
            error={pveError}
            cached={pveCached}
            fetchedAt={pveFetchedAt}
            autoRefresh={pveAutoRefresh}
            refreshing={refreshing}
            selection={route.proxmoxSelection}
            onSelect={handleSelectProxmox}
            onToggleAutoRefresh={() => setPveAutoRefresh((v) => !v)}
            onRefresh={async () => {
              setRefreshing(true);
              await Promise.all([loadProxmox(true), loadHostSystemd()]);
              setRefreshing(false);
            }}
          />
        )}

        {route.tab === "containers" && (
          <PortainerContainersPage
            containers={containers}
            summary={containerSummary}
            stacks={stacks}
            stacksSummary={stacksSummary}
            stacksLoading={stacksLoading}
            stacksError={stacksError}
            activeSubTab={route.containersView}
            selectedStackId={route.stackId}
            watchtower={watchtower}
            watchtowerLoading={watchtowerLoading}
            containerStats={containerStats}
            containerStatsLoading={containerStatsLoading}
            containerStatsError={containerStatsError}
            containerStatsTotals={containerStatsTotals}
            webUrl={portainerWebUrl}
            loading={containersLoading}
            configured={portainerConfigured}
            error={containersError}
            fetchedAt={containersFetchedAt}
            refreshing={refreshing}
            onSelectSubTab={(view) =>
              navigate(view === "stacks" ? "/containers/stacks" : "/containers")
            }
            onSelectStack={(id) =>
              navigate(id === null ? "/containers/stacks" : `/containers/stacks/${id}`)
            }
            onRefreshWatchtower={loadWatchtower}
            onRefreshStats={() => loadContainerStats(true)}
            onRefresh={async () => {
              setRefreshing(true);
              await Promise.all([
                loadContainers(),
                loadStacks(),
                loadWatchtower(),
                loadContainerStats(true),
              ]);
              setRefreshing(false);
            }}
          />
        )}

        {route.tab === "security" && (
          <SecurityPage
            data={securityOverview}
            loading={securityLoading}
            error={securityError}
            refreshing={refreshing}
            onNavigate={navigate}
            onRefresh={async () => {
              setRefreshing(true);
              await loadSecurity(true);
              setRefreshing(false);
            }}
          />
        )}

        {route.tab === "openrouter" && (
          <OpenRouterPage
            data={openRouterOverview}
            loading={openRouterLoading}
            error={openRouterError}
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadOpenRouter(true);
              setRefreshing(false);
            }}
          />
        )}

        {route.tab === "prs" && (
          <PullRequestsPage
            data={prsData}
            loading={prsLoading}
            error={prsError}
            stateFilter={prState}
            prQuery={prQuery}
            selectedRepoSlug={route.prRepoSlug}
            selectedPrRepoSlug={route.prRepoSlug}
            selectedPrNumber={route.prNumber}
            highlightedCommentId={route.commentId}
            trackedRepos={trackedRepos}
            refreshing={refreshing}
            onStateFilterChange={setPrState}
            onPrQueryChange={setPrQuery}
            onSelectRepo={handleSelectPrRepo}
            onSelectPr={handleSelectPr}
            onPrReadStateChange={handlePrReadStateChange}
            onPrsMarkedAllRead={handlePrsMarkedAllRead}
            onToggleRepoNotifications={handleToggleRepoNotifications}
            onReorderRepos={handleReorderTrackedRepos}
            githubNotifSyncEnabled={Boolean(health?.github.notifications_sync_configured)}
            onRefresh={async () => {
              setRefreshing(true);
              await loadPullRequests(true);
              setRefreshing(false);
            }}
          />
        )}
      </main>
    </div>
  );
}

export default App;
