import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderOpen,
  Layers,
  Lock,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal,
  X,
} from "lucide-react";
import {
  fetchContainerInspect,
  fetchContainerLogs,
  fetchContainerStats,
  performContainerAction,
  triggerWatchtowerUpdate,
} from "../api";
import type { ContainersView } from "../routes";
import type {
  ContainerLogLine,
  ContainerResourceStats,
  ContainerSummary,
  PortainerContainer,
  PortainerContainerInspectResponse,
  PortainerStackSummary,
  StackSummaryCounts,
  WatchtowerStatusResponse,
} from "../types";
import { PortainerStacksView } from "./PortainerStacksView";
import { StatusBanner } from "./StatusBanner";

type ContainerFilter = "all" | "running" | "attention" | "stopped";
type ContainerSort = "status" | "cpu" | "memory" | "name";
type StreamFilter = "all" | "stdout" | "stderr";
type PanelTab = "logs" | "config";
type PendingConfirm = { id: string; action: "stop" | "restart" } | null;

interface PortainerContainersPageProps {
  containers: PortainerContainer[];
  summary: ContainerSummary;
  stacks: PortainerStackSummary[];
  stacksSummary: StackSummaryCounts;
  stacksLoading: boolean;
  stacksError: string | null;
  activeSubTab: ContainersView;
  selectedStackId: number | null;
  watchtower?: WatchtowerStatusResponse | null;
  watchtowerLoading?: boolean;
  containerStats?: Record<string, ContainerResourceStats>;
  containerStatsLoading?: boolean;
  containerStatsError?: string | null;
  containerStatsTotals?: { cpuPercent: number; memoryUsedBytes: number } | null;
  webUrl: string | null;
  loading: boolean;
  configured: boolean;
  error: string | null;
  fetchedAt: string | null;
  refreshing: boolean;
  onSelectSubTab: (view: ContainersView) => void;
  onSelectStack: (stackId: number | null) => void;
  onRefreshWatchtower?: () => void;
  onRefreshStats?: () => void;
  onRefresh: () => void;
}

const SELF_PROTECTED = new Set(["homelab-dashboard", "portainer"]);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  const decimals = unitIdx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[unitIdx]}`;
}

function cpuToneClass(cpuPercent: number): string {
  if (cpuPercent >= 100) return "border-rose-500/45 bg-rose-500/15 text-rose-200";
  if (cpuPercent >= 50) return "border-amber-500/45 bg-amber-500/15 text-amber-200";
  return "border-sky-500/35 bg-sky-500/10 text-sky-200";
}

function ramToneClass(memoryPercent: number): string {
  if (memoryPercent >= 90) return "border-rose-500/45 bg-rose-500/15 text-rose-200";
  if (memoryPercent >= 75) return "border-amber-500/45 bg-amber-500/15 text-amber-200";
  return "border-violet-500/35 bg-violet-500/10 text-violet-200";
}

function stateBadge(container: PortainerContainer) {
  if (container.needs_attention) {
    return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  }
  if (container.state === "running") {
    return "border-emerald-500/35 bg-emerald-500/15 text-emerald-200";
  }
  return "border-slate-700 bg-slate-800 text-slate-400";
}

function formatPorts(container: PortainerContainer): string[] {
  return container.ports
    .filter((p) => p.public_port !== null)
    .map((p) => `${p.public_port}:${p.private_port}/${p.type}`);
}

export function PortainerContainersPage({
  containers,
  summary,
  stacks,
  stacksSummary,
  stacksLoading,
  stacksError,
  activeSubTab,
  selectedStackId,
  watchtower = null,
  watchtowerLoading = false,
  containerStats = {},
  containerStatsLoading = false,
  containerStatsError = null,
  containerStatsTotals = null,
  webUrl,
  loading,
  configured,
  error,
  fetchedAt,
  refreshing,
  onSelectSubTab,
  onSelectStack,
  onRefreshWatchtower,
  onRefreshStats,
  onRefresh,
}: PortainerContainersPageProps) {
  const [filter, setFilter] = useState<ContainerFilter>("all");
  const [sortBy, setSortBy] = useState<ContainerSort>("status");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<PortainerContainer | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab>("logs");

  const [tail, setTail] = useState(250);
  const [timestamps, setTimestamps] = useState(true);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>("all");
  const [logSearch, setLogSearch] = useState("");
  const [logs, setLogs] = useState<ContainerLogLine[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const [inspectData, setInspectData] = useState<PortainerContainerInspectResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [selectedStats, setSelectedStats] = useState<ContainerResourceStats | null>(null);
  const [selectedStatsLoading, setSelectedStatsLoading] = useState(false);
  const [selectedStatsError, setSelectedStatsError] = useState<string | null>(null);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [busyAction, setBusyAction] = useState<{ id: string; action: string } | null>(null);
  const [watchtowerConfirm, setWatchtowerConfirm] = useState(false);
  const [watchtowerBusy, setWatchtowerBusy] = useState(false);
  const [watchtowerExpanded, setWatchtowerExpanded] = useState(false);
  const [selectedSessionIdx, setSelectedSessionIdx] = useState(0);
  const [actionNotice, setActionNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const optedInCount = useMemo(
    () => containers.filter((c) => Boolean(c.auto_update)).length,
    [containers],
  );
  const watchtowerContainer = useMemo(
    () => containers.find((c) => c.name === "watchtower") ?? null,
    [containers],
  );

  const handleRunWatchtower = async () => {
    setWatchtowerConfirm(false);
    setWatchtowerBusy(true);
    setActionNotice(null);
    try {
      const res = await triggerWatchtowerUpdate();
      const summaryText = res.metrics
        ? ` (${res.metrics.scanned} scanned, ${res.metrics.updated} updated, ${res.metrics.failed} failed)`
        : "";
      setActionNotice({ tone: "ok", text: `${res.message}${summaryText}` });
      onRefresh();
      onRefreshWatchtower?.();
    } catch (err) {
      setActionNotice({
        tone: "error",
        text: `Watchtower: ${err instanceof Error ? err.message : "Failed to trigger update"}`,
      });
    } finally {
      setWatchtowerBusy(false);
    }
  };

  const stackByName = useMemo(() => {
    const map = new Map<string, PortainerStackSummary>();
    for (const s of stacks) {
      map.set(s.name, s);
    }
    return map;
  }, [stacks]);

  const filteredContainers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = containers.filter((c) => {
      if (filter === "running" && c.state !== "running") return false;
      if (filter === "attention" && !c.needs_attention) return false;
      if (filter === "stopped" && (c.state === "running" || c.state === "restarting")) return false;
      if (!q) return true;
      const hay = [c.name, c.image, c.stack ?? "", c.status, ...formatPorts(c)]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    if (sortBy === "status") return list;
    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      const sa = containerStats[a.id];
      const sb = containerStats[b.id];
      if (!sa && !sb) return a.name.localeCompare(b.name);
      if (!sa) return 1;
      if (!sb) return -1;
      const diff =
        sortBy === "cpu"
          ? sb.cpu_percent - sa.cpu_percent
          : sb.memory_used_bytes - sa.memory_used_bytes;
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
  }, [containers, filter, search, sortBy, containerStats]);

  const loadLogs = async (container: PortainerContainer, tailCount: number, showTs: boolean) => {
    setLogsLoading(true);
    setLogsError(null);
    try {
      const resp = await fetchContainerLogs(container.id, {
        tail: tailCount,
        timestamps: showTs,
      });
      setLogs(resp.lines);
      setLogsError(resp.error);
    } catch (err) {
      setLogs([]);
      setLogsError(err instanceof Error ? err.message : "Failed to load container logs");
    } finally {
      setLogsLoading(false);
    }
  };

  const loadInspect = async (container: PortainerContainer) => {
    setInspectLoading(true);
    setInspectError(null);
    try {
      const data = await fetchContainerInspect(container.id);
      setInspectData(data);
    } catch (err) {
      setInspectData(null);
      setInspectError(err instanceof Error ? err.message : "Failed to inspect container");
    } finally {
      setInspectLoading(false);
    }
  };

  const loadSelectedStats = async (container: PortainerContainer) => {
    if (container.state !== "running") {
      setSelectedStats(null);
      setSelectedStatsError(null);
      setSelectedStatsLoading(false);
      return;
    }
    setSelectedStatsLoading(true);
    setSelectedStatsError(null);
    try {
      const data = await fetchContainerStats(container.id);
      setSelectedStats(data);
    } catch (err) {
      setSelectedStatsError(
        err instanceof Error ? err.message : "Failed to load container resource stats",
      );
    } finally {
      setSelectedStatsLoading(false);
    }
  };

  useEffect(() => {
    if (!selected) return;
    if (panelTab === "logs") {
      loadLogs(selected, tail, timestamps);
    } else {
      setSelectedStats(containerStats[selected.id] ?? null);
      loadInspect(selected);
      loadSelectedStats(selected);
    }
    // Only re-fetch when the selected container or panel controls change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, panelTab, tail, timestamps]);

  const handleInspectFromStack = (containerId: string) => {
    const matched = containers.find((c) => c.id === containerId) ?? null;
    if (matched) {
      setSelected(matched);
      setPanelTab("config");
    }
    onSelectSubTab("containers");
  };

  const executeAction = async (
    container: PortainerContainer,
    action: "start" | "stop" | "restart",
  ) => {
    setPendingConfirm(null);
    setBusyAction({ id: container.id, action });
    setActionNotice(null);
    try {
      const res = await performContainerAction(container.id, action);
      setActionNotice({ tone: "ok", text: `${container.name}: ${res.message}` });
      onRefresh();
      if (selected?.id === container.id) {
        loadLogs(container, tail, timestamps);
      }
    } catch (err) {
      setActionNotice({
        tone: "error",
        text: `${container.name}: ${err instanceof Error ? err.message : `Failed to ${action}`}`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const visibleLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((line) => {
      if (streamFilter !== "all" && line.stream !== streamFilter) return false;
      if (q && !line.message.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, streamFilter, logSearch]);

  const handleCopyLogs = async () => {
    const text = visibleLogs
      .map((l) => (l.timestamp ? `${l.timestamp} ${l.message}` : l.message))
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1500);
    } catch {
      // ignore clipboard errors on non-secure origins
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">
            Containers (Portainer)
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>
              {fetchedAt
                ? `Synced ${new Date(fetchedAt).toLocaleTimeString()}`
                : "Docker container health and live log viewer"}
            </span>
            {containerStatsTotals ? (
              <span className="rounded-full border border-slate-700 bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] text-slate-200">
                CPU {containerStatsTotals.cpuPercent.toFixed(1)}% · RAM{" "}
                {formatBytes(containerStatsTotals.memoryUsedBytes)}
              </span>
            ) : containerStatsLoading ? (
              <span className="text-[11px] text-slate-500">Sampling stats...</span>
            ) : containerStatsError ? (
              <span className="text-[11px] text-amber-300">{containerStatsError}</span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>

          {webUrl && (
            <a
              href={webUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
            >
              Open Portainer Web UI
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      {actionNotice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
            actionNotice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span>{actionNotice.text}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Dismiss notice"
            className="rounded p-0.5 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Sub-tabs */}
      <div
        role="tablist"
        aria-label="Portainer sections"
        className="flex items-center gap-2 border-b border-slate-800 pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === "containers"}
          onClick={() => onSelectSubTab("containers")}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
            activeSubTab === "containers"
              ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
              : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
          }`}
        >
          <Box className="h-3.5 w-3.5" />
          Containers
          <span className="rounded-full bg-slate-950/60 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            {summary.total}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === "stacks"}
          onClick={() => onSelectSubTab("stacks")}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
            activeSubTab === "stacks"
              ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
              : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          Stacks
          <span className="rounded-full bg-slate-950/60 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            {stacksSummary.total}
          </span>
        </button>
      </div>

      {activeSubTab === "stacks" ? (
        <PortainerStacksView
          stacks={stacks}
          summary={stacksSummary}
          loading={stacksLoading}
          configured={configured}
          error={stacksError}
          selectedStackId={selectedStackId}
          onSelectStack={onSelectStack}
          onInspectContainer={handleInspectFromStack}
          onStackRedeployed={onRefresh}
        />
      ) : (
        <>
          {/* Expandable Watchtower auto-updates panel */}
          {watchtower?.configured &&
            (() => {
              const sessions = watchtower.recent_sessions ?? [];
              const activeSession = sessions[selectedSessionIdx] ?? sessions[0] ?? null;
              const postUpdateAttention = watchtower.post_update_attention ?? 0;
              const monitored = watchtower.monitored_containers ?? [];
              const updatedInLastSet = new Set(
                (sessions[0]?.containers ?? [])
                  .filter((c) => c.result === "updated")
                  .map((c) => c.name),
              );
              const fallbackMonitored =
                monitored.length > 0
                  ? monitored
                  : containers
                      .filter((c) => Boolean(c.auto_update))
                      .map((c) => ({
                        id: c.id,
                        name: c.name,
                        image: c.image,
                        stack: c.stack,
                        state: c.state,
                        status: c.status,
                        health: c.health,
                        needs_attention: c.needs_attention,
                        updated_in_last_scan: updatedInLastSet.has(c.name),
                      }));

              const openLogsByName = (name: string) => {
                const match = containers.find((c) => c.name === name);
                if (match) {
                  setSelected(match);
                  setPanelTab("logs");
                }
              };

              return (
                <section
                  aria-label="Watchtower auto-updates"
                  className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/75 text-xs"
                >
                  {/* Summary header row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-100">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            watchtower.reachable ? "bg-emerald-400" : "bg-amber-400"
                          }`}
                        />
                        Watchtower
                        <span className="font-normal text-slate-400">
                          {watchtowerLoading
                            ? "checking..."
                            : watchtower.reachable
                              ? "Online"
                              : "Unavailable"}
                        </span>
                      </span>

                      {watchtower.version && (
                        <span className="rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                          v{watchtower.version}
                        </span>
                      )}

                      {watchtower.schedule && (
                        <span className="rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                          {watchtower.schedule}
                        </span>
                      )}

                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
                        {optedInCount} opted in
                      </span>

                      {watchtower.metrics && (
                        <>
                          <span className="rounded-full border border-slate-700/80 bg-slate-950/60 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                            {watchtower.metrics.scanned} scanned
                          </span>
                          <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] text-indigo-200">
                            {watchtower.metrics.updated} updated
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                              watchtower.metrics.failed > 0
                                ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                : "border-slate-700/80 bg-slate-950/60 text-slate-400"
                            }`}
                          >
                            {watchtower.metrics.failed} failed
                          </span>
                        </>
                      )}

                      {postUpdateAttention > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/45 bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-rose-200">
                          <AlertTriangle className="h-3 w-3" />
                          {postUpdateAttention} post-update{" "}
                          {postUpdateAttention === 1 ? "issue" : "issues"}
                        </span>
                      )}

                      {!watchtower.reachable && watchtower.error && (
                        <span className="text-[11px] text-amber-300">{watchtower.error}</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {watchtowerConfirm ? (
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="font-medium text-amber-200">
                            Run Watchtower update check now?
                          </span>
                          <button
                            type="button"
                            onClick={handleRunWatchtower}
                            disabled={watchtowerBusy}
                            className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setWatchtowerConfirm(false)}
                            className="rounded-md border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-expanded={watchtowerExpanded}
                            aria-label="Toggle Watchtower details"
                            onClick={() => setWatchtowerExpanded((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
                          >
                            Details
                            {watchtowerExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {watchtowerContainer && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelected(watchtowerContainer);
                                setPanelTab("logs");
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
                            >
                              <Terminal className="h-3 w-3" />
                              View Logs
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setWatchtowerConfirm(true)}
                            disabled={watchtowerBusy || !watchtower.reachable}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-100 transition hover:bg-indigo-500/25 disabled:opacity-45"
                          >
                            <RotateCw
                              className={`h-3 w-3 ${watchtowerBusy ? "animate-spin" : ""}`}
                            />
                            {watchtowerBusy ? "Checking..." : "Check for Updates Now"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Expanded details */}
                  {watchtowerExpanded && (
                    <div className="space-y-5 border-t border-slate-800/80 bg-slate-950/40 p-4">
                      {/* Prometheus Metrics Grid */}
                      {watchtower.metrics && (
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Last Scanned
                            </p>
                            <p className="mt-1 font-mono text-lg font-semibold text-slate-100">
                              {watchtower.metrics.scanned}
                            </p>
                            <p className="text-[10px] text-slate-500">containers checked</p>
                          </div>

                          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Last Updated
                            </p>
                            <p className="mt-1 font-mono text-lg font-semibold text-indigo-300">
                              {watchtower.metrics.updated}
                            </p>
                            <p className="text-[10px] text-slate-500">images pulled</p>
                          </div>

                          <div
                            className={`rounded-xl border p-3 ${
                              watchtower.metrics.failed > 0
                                ? "border-rose-500/40 bg-rose-500/10"
                                : "border-slate-800 bg-slate-900/75"
                            }`}
                          >
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Update Errors
                            </p>
                            <p
                              className={`mt-1 font-mono text-lg font-semibold ${
                                watchtower.metrics.failed > 0 ? "text-rose-300" : "text-slate-100"
                              }`}
                            >
                              {watchtower.metrics.failed}
                            </p>
                            <p className="text-[10px] text-slate-500">pull / recreate errors</p>
                          </div>

                          <div
                            className={`rounded-xl border p-3 ${
                              postUpdateAttention > 0
                                ? "border-rose-500/40 bg-rose-500/10"
                                : "border-slate-800 bg-slate-900/75"
                            }`}
                          >
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Post-Update Issues
                            </p>
                            <p
                              className={`mt-1 font-mono text-lg font-semibold ${
                                postUpdateAttention > 0 ? "text-rose-300" : "text-emerald-300"
                              }`}
                            >
                              {postUpdateAttention}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {postUpdateAttention > 0
                                ? "restarting or unhealthy"
                                : "All healthy"}
                            </p>
                          </div>

                          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Total Scans
                            </p>
                            <p className="mt-1 font-mono text-lg font-semibold text-slate-100">
                              {watchtower.metrics.scans_total}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {watchtower.metrics.scans_failed_total ?? 0} failed ·{" "}
                              {watchtower.metrics.scans_skipped_total} skipped
                            </p>
                          </div>

                          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-slate-400">
                              Next Run
                            </p>
                            <p className="mt-1 break-words font-mono text-[11px] font-semibold text-slate-200">
                              {watchtower.next_run ?? watchtower.schedule ?? "—"}
                            </p>
                            {watchtower.last_run_at && (
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                Last: {new Date(watchtower.last_run_at).toLocaleString()}
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Recent Update Run Details */}
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-xs font-semibold text-slate-200">
                              {selectedSessionIdx === 0 ? "Last Update Run" : "Update Run"}
                            </h4>
                            {activeSession && (
                              <>
                                <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] capitalize text-slate-300">
                                  {activeSession.trigger}
                                </span>
                                {activeSession.completed_at && (
                                  <span className="font-mono text-[10px] text-slate-400">
                                    {new Date(activeSession.completed_at).toLocaleString()}
                                  </span>
                                )}
                                <span className="font-mono text-[10px] text-slate-500">
                                  ({activeSession.scanned} scanned · {activeSession.updated}{" "}
                                  updated · {activeSession.failed} failed)
                                </span>
                              </>
                            )}
                          </div>

                          {sessions.length > 1 && (
                            <div className="flex flex-wrap items-center gap-1">
                              {sessions.map((s, idx) => (
                                <button
                                  key={`${s.completed_at ?? idx}-${idx}`}
                                  type="button"
                                  onClick={() => setSelectedSessionIdx(idx)}
                                  className={`rounded-md border px-2 py-0.5 font-mono text-[10px] transition ${
                                    idx === selectedSessionIdx
                                      ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
                                      : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                                  }`}
                                >
                                  #{sessions.length - idx}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {!activeSession ? (
                          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-4 text-[11px] text-slate-500">
                            No completed Watchtower scans recorded in recent logs yet.
                          </div>
                        ) : activeSession.containers.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-4 text-[11px] text-slate-400">
                            Scanned {activeSession.scanned} container(s) — all already up to date.
                          </div>
                        ) : (
                          <div className="overflow-x-auto rounded-xl border border-slate-800">
                            <table className="w-full text-left text-[11px]">
                              <thead className="bg-slate-900/90 text-[10px] uppercase tracking-wider text-slate-400">
                                <tr>
                                  <th className="px-3 py-2 font-medium">Container &amp; Image</th>
                                  <th className="px-3 py-2 font-medium">Watchtower</th>
                                  <th className="px-3 py-2 font-medium">Current Live Health</th>
                                  <th className="px-3 py-2 text-right font-medium">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
                                {activeSession.containers.map((item) => {
                                  const canOpenLogs = containers.some((c) => c.name === item.name);
                                  return (
                                    <tr key={item.name}>
                                      <td className="px-3 py-2">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="font-semibold text-slate-100">
                                            {item.name}
                                          </span>
                                          {item.currently_opted_in === false && (
                                            <span className="rounded-full border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">
                                              Opted out
                                            </span>
                                          )}
                                        </div>
                                        <p className="truncate font-mono text-[10px] text-slate-400">
                                          {item.image ?? "—"}
                                        </p>
                                        {(item.old_image_id || item.new_image_id) && (
                                          <p className="font-mono text-[10px] text-slate-500">
                                            {item.old_image_id ?? "?"} → {item.new_image_id ?? "?"}
                                          </p>
                                        )}
                                      </td>
                                      <td className="px-3 py-2 align-top">
                                        {item.result === "failed" ? (
                                          <div>
                                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-200">
                                              Failed
                                            </span>
                                            {item.error && (
                                              <p className="mt-1 max-w-xs break-words text-[10px] text-rose-300">
                                                {item.error}
                                              </p>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                                            Updated
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-3 py-2 align-top">
                                        {item.needs_attention ? (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-200">
                                            <AlertTriangle className="h-3 w-3 shrink-0" />
                                            {item.live_status ?? item.live_state ?? "attention"}
                                          </span>
                                        ) : item.live_state === "running" ? (
                                          <div>
                                            <span className="inline-flex items-center rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium capitalize text-emerald-200">
                                              {item.live_health ?? item.live_state}
                                            </span>
                                            {item.live_status && (
                                              <p className="mt-0.5 text-[10px] text-slate-500">
                                                {item.live_status}
                                              </p>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                                            {item.live_status ?? "not found"}
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-3 py-2 text-right align-top">
                                        {canOpenLogs && (
                                          <button
                                            type="button"
                                            onClick={() => openLogsByName(item.name)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-[10px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
                                          >
                                            <Terminal className="h-3 w-3" />
                                            Logs
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Currently Monitored Containers */}
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold text-slate-200">
                          Currently Monitored ({fallbackMonitored.length})
                        </h4>
                        {fallbackMonitored.length === 0 ? (
                          <p className="text-[11px] text-slate-500">
                            No containers currently carry the Watchtower opt-in label.
                          </p>
                        ) : (
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {fallbackMonitored.map((m) => (
                              <div
                                key={m.id}
                                className="flex items-start justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate font-semibold text-slate-100">
                                      {m.name}
                                    </span>
                                    <span
                                      className={`rounded-full border px-1.5 py-0.5 text-[9px] font-medium capitalize ${
                                        m.needs_attention
                                          ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                          : m.state === "running"
                                            ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                                            : "border-slate-700 bg-slate-800 text-slate-400"
                                      }`}
                                    >
                                      {m.health ?? m.state}
                                    </span>
                                  </div>
                                  <p className="truncate font-mono text-[10px] text-slate-500">
                                    {m.image}
                                  </p>
                                  <p className="mt-0.5 text-[10px] text-slate-400">
                                    {m.updated_in_last_scan ? "Updated in last run" : "Up to date"}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => openLogsByName(m.name)}
                                  className="shrink-0 rounded-md border border-slate-700 bg-slate-950/60 px-2 py-1 text-[10px] text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
                                >
                                  Logs
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}

          {/* Summary pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["all", `All (${summary.total})`],
            ["running", `Running (${summary.running})`],
            ["attention", `Attention (${summary.attention})`],
            ["stopped", `Stopped (${summary.stopped})`],
          ] as Array<[ContainerFilter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
              filter === key
                ? key === "attention" && summary.attention > 0
                  ? "border-rose-500/60 bg-rose-500/20 text-rose-100"
                  : "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
                : key === "attention" && summary.attention > 0
                  ? "border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                  : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
            }`}
          >
            {key === "attention" && summary.attention > 0 && (
              <AlertTriangle className="h-3 w-3" />
            )}
            {label}
          </button>
        ))}

        <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ContainerSort)}
            aria-label="Sort containers"
            className="rounded-xl border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
          >
            <option value="status">Sort: Status</option>
            <option value="cpu">Sort: CPU (highest)</option>
            <option value="memory">Sort: RAM (highest)</option>
            <option value="name">Sort: Name (A–Z)</option>
          </select>

          <div className="relative flex-1 sm:w-64 sm:flex-initial">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter containers..."
              aria-label="Filter containers"
              className="w-full rounded-xl border border-slate-800 bg-slate-900/90 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
            />
          </div>
        </div>
      </div>

      {error && (
        <StatusBanner
          tone={configured ? "warning" : "info"}
          title={configured ? "Portainer API unreachable" : "Portainer not configured"}
          message={error}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Container list */}
        <div className="space-y-2.5 lg:col-span-7">
          {loading ? (
            [1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50"
              />
            ))
          ) : filteredContainers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-10 text-center">
              <p className="text-sm font-medium text-slate-300">No containers match your filter</p>
            </div>
          ) : (
            filteredContainers.map((container) => {
              const active = selected?.id === container.id;
              const ports = formatPorts(container);
              const isRunning =
                container.state === "running" || container.state === "restarting";
              const isBusy = busyAction?.id === container.id;
              const confirming =
                pendingConfirm?.id === container.id ? pendingConfirm.action : null;

              return (
                <article
                  key={container.id}
                  className={`rounded-2xl border p-3.5 transition ${
                    active
                      ? "border-indigo-500/60 bg-slate-900"
                      : container.needs_attention
                        ? "border-rose-500/40 bg-rose-500/5 hover:border-rose-500/60"
                        : "border-slate-800/90 bg-slate-900/75 hover:border-slate-700"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Box className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <h3 className="truncate text-sm font-semibold text-slate-100">
                          {container.name}
                        </h3>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${stateBadge(
                            container,
                          )}`}
                        >
                          {container.health ?? container.state}
                        </span>
                        {container.stack &&
                          (stackByName.has(container.stack) ? (
                            <button
                              type="button"
                              onClick={() => onSelectStack(stackByName.get(container.stack!)!.id)}
                              aria-label={`Open stack ${container.stack}`}
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] text-indigo-300 transition hover:border-indigo-400 hover:bg-indigo-500/20 hover:text-indigo-100"
                            >
                              <Layers className="h-2.5 w-2.5" />
                              {container.stack}
                            </button>
                          ) : (
                            <span className="rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] text-indigo-300">
                              {container.stack}
                            </span>
                          ))}
                        {container.auto_update && (
                          <span className="rounded-full border border-teal-500/35 bg-teal-500/10 px-2 py-0.5 text-[10px] font-medium text-teal-200">
                            Auto-update
                          </span>
                        )}
                      </div>

                      <p className="mt-1 truncate font-mono text-[11px] text-slate-400">
                        {container.image}
                      </p>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                        <span>{container.status}</span>
                        {ports.length > 0 && (
                          <span className="font-mono text-slate-300">
                            {ports.slice(0, 3).join(", ")}
                            {ports.length > 3 ? ` +${ports.length - 3}` : ""}
                          </span>
                        )}
                      </div>

                      {container.state === "running" &&
                        (() => {
                          const stat = containerStats[container.id];
                          if (stat) {
                            return (
                              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                <span
                                  className={`rounded-full border px-2 py-0.5 font-medium ${cpuToneClass(
                                    stat.cpu_percent,
                                  )}`}
                                  title={`${stat.online_cpus} host CPU core(s)`}
                                >
                                  CPU {stat.cpu_percent.toFixed(1)}%
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 font-medium ${ramToneClass(
                                    stat.memory_percent,
                                  )}`}
                                  title={
                                    stat.memory_limit_bytes > 0
                                      ? `${stat.memory_percent.toFixed(1)}% of ${formatBytes(stat.memory_limit_bytes)}`
                                      : undefined
                                  }
                                >
                                  RAM {formatBytes(stat.memory_used_bytes)}
                                  {stat.memory_limit_bytes > 0
                                    ? ` (${stat.memory_percent.toFixed(1)}%)`
                                    : ""}
                                </span>
                                {stat.memory_cache_bytes > 0 && (
                                  <span className="text-slate-500">
                                    +{formatBytes(stat.memory_cache_bytes)} cache
                                  </span>
                                )}
                              </div>
                            );
                          }
                          if (containerStatsLoading) {
                            return (
                              <p className="mt-2 text-[10px] text-slate-500">
                                Sampling CPU &amp; RAM...
                              </p>
                            );
                          }
                          return null;
                        })()}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(container);
                          setPanelTab("logs");
                        }}
                        aria-label={`View logs for ${container.name}`}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          active && panelTab === "logs"
                            ? "border-indigo-500 bg-indigo-600 text-white"
                            : "border-slate-700 bg-slate-950/60 text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
                        }`}
                      >
                        <Terminal className="h-3 w-3" />
                        Logs
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelected(container);
                          setPanelTab("config");
                        }}
                        aria-label={`View config for ${container.name}`}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          active && panelTab === "config"
                            ? "border-indigo-500 bg-indigo-600 text-white"
                            : "border-slate-700 bg-slate-950/60 text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
                        }`}
                      >
                        <FolderOpen className="h-3 w-3" />
                        Config
                      </button>

                      {container.portainer_url && (
                        <a
                          href={container.portainer_url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open ${container.name} in Portainer`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-indigo-200"
                        >
                          Portainer
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Lifecycle Controls */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
                    {confirming ? (
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-medium text-amber-200">
                          {confirming === "stop" ? "Stop" : "Restart"} {container.name}?
                          {SELF_PROTECTED.has(container.name) ? " (May interrupt UI)" : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => executeAction(container, confirming)}
                          disabled={isBusy}
                          className="rounded-md bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingConfirm(null)}
                          className="rounded-md border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        {isRunning ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setPendingConfirm({ id: container.id, action: "restart" })
                              }
                              aria-label={`Restart ${container.name}`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950/60 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-40"
                            >
                              <RotateCw
                                className={`h-3 w-3 ${
                                  isBusy && busyAction?.action === "restart" ? "animate-spin" : ""
                                }`}
                              />
                              Restart
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setPendingConfirm({ id: container.id, action: "stop" })
                              }
                              aria-label={`Stop ${container.name}`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950/60 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-rose-500/50 hover:text-rose-200 disabled:opacity-40"
                            >
                              <Square className="h-2.5 w-2.5" />
                              Stop
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => executeAction(container, "start")}
                            aria-label={`Start ${container.name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-40"
                          >
                            <Play className="h-3 w-3" />
                            {isBusy && busyAction?.action === "start" ? "Starting..." : "Start"}
                          </button>
                        )}
                      </div>
                    )}

                    <span className="font-mono text-[10px] text-slate-500">
                      {container.short_id}
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Inspector panel (Logs | Config & Mounts) */}
        <aside className="lg:col-span-5">
          <div className="sticky top-20 flex flex-col gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                  {panelTab === "config" ? (
                    <FolderOpen className="h-4 w-4 text-indigo-400" />
                  ) : (
                    <Terminal className="h-4 w-4 text-indigo-400" />
                  )}
                  {selected ? selected.name : "Container Inspector"}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {selected
                    ? panelTab === "logs"
                      ? `${selected.status} · showing ${visibleLogs.length} lines`
                      : `${selected.status} · mounts, config & env`
                    : "Select a container to inspect logs or mounts"}
                </p>
              </div>

              {selected && (
                <div className="flex items-center gap-1">
                  {panelTab === "logs" && (
                    <button
                      type="button"
                      onClick={handleCopyLogs}
                      disabled={visibleLogs.length === 0}
                      aria-label="Copy logs"
                      className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                    >
                      {copiedLogs ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (panelTab === "logs") {
                        loadLogs(selected, tail, timestamps);
                      } else {
                        loadInspect(selected);
                        loadSelectedStats(selected);
                        onRefreshStats?.();
                      }
                    }}
                    disabled={
                      panelTab === "logs" ? logsLoading : inspectLoading || selectedStatsLoading
                    }
                    aria-label={panelTab === "logs" ? "Refresh logs" : "Refresh config"}
                    className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        (panelTab === "logs" ? logsLoading : inspectLoading) ? "animate-spin" : ""
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>

            {selected && (
              <>
                <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1">
                  <button
                    type="button"
                    onClick={() => setPanelTab("logs")}
                    className={`flex-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      panelTab === "logs"
                        ? "bg-slate-800 text-slate-100"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Logs
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanelTab("config")}
                    className={`flex-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      panelTab === "config"
                        ? "bg-slate-800 text-slate-100"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Config &amp; Mounts
                  </button>
                </div>

                {panelTab === "logs" ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={tail}
                        onChange={(e) => setTail(Number(e.target.value))}
                        aria-label="Tail lines"
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-indigo-500"
                      >
                        <option value={100}>Last 100</option>
                        <option value={250}>Last 250</option>
                        <option value={500}>Last 500</option>
                      </select>

                      <select
                        value={streamFilter}
                        onChange={(e) => setStreamFilter(e.target.value as StreamFilter)}
                        aria-label="Log stream filter"
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-indigo-500"
                      >
                        <option value="all">All streams</option>
                        <option value="stdout">stdout</option>
                        <option value="stderr">stderr</option>
                      </select>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                        <input
                          type="checkbox"
                          checked={timestamps}
                          onChange={(e) => setTimestamps(e.target.checked)}
                          className="rounded border-slate-600 bg-slate-950"
                        />
                        Timestamps
                      </label>
                    </div>

                    <input
                      type="search"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Filter log lines..."
                      aria-label="Filter log lines"
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-indigo-500"
                    />

                    {logsError ? (
                      <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                        {logsError}
                      </p>
                    ) : logsLoading ? (
                      <div className="h-80 animate-pulse rounded-xl bg-slate-950" />
                    ) : (
                      <div className="max-h-[32rem] overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed">
                        {visibleLogs.length === 0 ? (
                          <p className="text-slate-500">No log lines returned.</p>
                        ) : (
                          visibleLogs.map((line, idx) => (
                            <div
                              key={`${idx}-${line.timestamp ?? ""}`}
                              className={`whitespace-pre-wrap break-all ${
                                line.stream === "stderr" ? "text-rose-300" : "text-slate-200"
                              }`}
                            >
                              {line.timestamp && (
                                <span className="mr-2 select-none text-slate-500">
                                  {line.timestamp.replace("T", " ").replace("Z", "")}
                                </span>
                              )}
                              <span>{line.message}</span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </>
                ) : inspectError ? (
                  <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                    {inspectError}
                  </p>
                ) : inspectLoading ? (
                  <div className="h-80 animate-pulse rounded-xl bg-slate-950" />
                ) : inspectData ? (
                  <div className="max-h-[36rem] space-y-4 overflow-auto pr-1 text-[11px]">
                    {/* Resource Usage */}
                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-200">Resource Usage</h4>
                      {selected.state !== "running" ? (
                        <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 px-2.5 py-2 text-slate-500">
                          Live stats are only available while the container is running.
                        </p>
                      ) : selectedStats ? (
                        (() => {
                          const limit = selectedStats.memory_limit_bytes;
                          const usedPct =
                            limit > 0
                              ? Math.min(100, (selectedStats.memory_used_bytes / limit) * 100)
                              : 0;
                          const cachePct =
                            limit > 0
                              ? Math.min(
                                  Math.max(0, 100 - usedPct),
                                  (selectedStats.memory_cache_bytes / limit) * 100,
                                )
                              : 0;
                          return (
                            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">CPU</span>
                                <span className="font-mono text-slate-100">
                                  {selectedStats.cpu_percent.toFixed(2)}%{" "}
                                  <span className="text-slate-500">
                                    ({selectedStats.online_cpus} cores)
                                  </span>
                                </span>
                              </div>

                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400">Memory</span>
                                  <span className="font-mono text-slate-100">
                                    {formatBytes(selectedStats.memory_used_bytes)}
                                    {limit > 0 ? ` / ${formatBytes(limit)}` : ""}{" "}
                                    {limit > 0 && (
                                      <span className="text-slate-400">
                                        ({selectedStats.memory_percent.toFixed(1)}%)
                                      </span>
                                    )}
                                  </span>
                                </div>
                                {limit > 0 && (
                                  <div
                                    aria-label="Container memory breakdown"
                                    className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800"
                                  >
                                    <div
                                      className="h-full bg-violet-500"
                                      style={{ width: `${usedPct}%` }}
                                    />
                                    <div
                                      className="h-full bg-sky-400/60"
                                      style={{ width: `${cachePct}%` }}
                                    />
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
                                  <span className="inline-flex items-center gap-1">
                                    <span className="h-1.5 w-1.5 rounded-full bg-violet-500" />
                                    Working Set: {formatBytes(selectedStats.memory_used_bytes)}
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <span className="h-1.5 w-1.5 rounded-full bg-sky-400/60" />
                                    Reclaimable Cache:{" "}
                                    {formatBytes(selectedStats.memory_cache_bytes)}
                                  </span>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2 border-t border-slate-800/80 pt-2 font-mono text-[10px]">
                                <div>
                                  <p className="font-sans text-slate-500">Network I/O</p>
                                  <p className="text-slate-200">
                                    RX {formatBytes(selectedStats.network_rx_bytes)} · TX{" "}
                                    {formatBytes(selectedStats.network_tx_bytes)}
                                  </p>
                                </div>
                                <div>
                                  <p className="font-sans text-slate-500">Block I/O</p>
                                  <p className="text-slate-200">
                                    Read {formatBytes(selectedStats.block_read_bytes)} · Write{" "}
                                    {formatBytes(selectedStats.block_write_bytes)}
                                  </p>
                                </div>
                              </div>

                              {selectedStats.pids !== null && (
                                <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5 text-[10px]">
                                  <span className="text-slate-500">PIDs</span>
                                  <span className="font-mono text-slate-200">
                                    {selectedStats.pids}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })()
                      ) : selectedStatsLoading ? (
                        <div className="h-24 animate-pulse rounded-lg bg-slate-950/70" />
                      ) : selectedStatsError ? (
                        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-amber-200">
                          {selectedStatsError}
                        </p>
                      ) : null}
                    </div>

                    {/* Mounts */}
                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-200">
                        Volume / Path Mappings ({inspectData.mounts.length})
                      </h4>
                      {inspectData.mounts.length === 0 ? (
                        <p className="text-slate-500">No mounts configured.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {inspectData.mounts.map((m, idx) => (
                            <div
                              key={`${m.source}-${m.destination}-${idx}`}
                              className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 font-mono"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] uppercase text-slate-500">
                                  {m.type}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-medium uppercase ${
                                    m.rw
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : "bg-amber-500/15 text-amber-300"
                                  }`}
                                >
                                  {m.rw ? "rw" : "ro"}
                                </span>
                              </div>
                              <p className="mt-1 break-all text-slate-300">
                                {m.source || "(anonymous)"}
                              </p>
                              <p className="break-all text-indigo-300">→ {m.destination}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Configuration */}
                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-200">Configuration</h4>
                      <dl className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/70">
                        <div className="flex justify-between gap-3 px-2.5 py-1.5">
                          <dt className="text-slate-500">Image</dt>
                          <dd className="break-all text-right font-mono text-slate-200">
                            {inspectData.image}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-3 px-2.5 py-1.5">
                          <dt className="text-slate-500">Restart</dt>
                          <dd className="font-mono text-slate-200">
                            {inspectData.restart_policy ?? "—"}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-3 px-2.5 py-1.5">
                          <dt className="text-slate-500">Networks</dt>
                          <dd className="break-all text-right font-mono text-slate-200">
                            {inspectData.networks.length > 0
                              ? inspectData.networks.join(", ")
                              : (inspectData.network_mode ?? "—")}
                          </dd>
                        </div>
                        {inspectData.stack && (
                          <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
                            <dt className="text-slate-500">Stack</dt>
                            <dd>
                              {stackByName.has(inspectData.stack) ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectStack(stackByName.get(inspectData.stack!)!.id)
                                  }
                                  className="inline-flex items-center gap-1 font-mono text-indigo-300 hover:underline"
                                >
                                  <Layers className="h-3 w-3" />
                                  {inspectData.stack}
                                </button>
                              ) : (
                                <span className="font-mono text-slate-200">
                                  {inspectData.stack}
                                </span>
                              )}
                            </dd>
                          </div>
                        )}
                        {inspectData.compose_working_dir && (
                          <div className="flex justify-between gap-3 px-2.5 py-1.5">
                            <dt className="text-slate-500">Working Dir</dt>
                            <dd className="break-all text-right font-mono text-slate-300">
                              {inspectData.compose_working_dir}
                            </dd>
                          </div>
                        )}
                        {inspectData.compose_config_files && (
                          <div className="flex justify-between gap-3 px-2.5 py-1.5">
                            <dt className="text-slate-500">Compose File</dt>
                            <dd className="break-all text-right font-mono text-slate-300">
                              {inspectData.compose_config_files}
                            </dd>
                          </div>
                        )}
                        {inspectData.entrypoint.length > 0 && (
                          <div className="flex justify-between gap-3 px-2.5 py-1.5">
                            <dt className="text-slate-500">Entrypoint</dt>
                            <dd className="break-all text-right font-mono text-slate-300">
                              {inspectData.entrypoint.join(" ")}
                            </dd>
                          </div>
                        )}
                        {inspectData.command.length > 0 && (
                          <div className="flex justify-between gap-3 px-2.5 py-1.5">
                            <dt className="text-slate-500">Command</dt>
                            <dd className="break-all text-right font-mono text-slate-300">
                              {inspectData.command.join(" ")}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </div>

                    {/* Env Vars */}
                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-200">
                        Environment ({inspectData.env.length})
                      </h4>
                      {inspectData.env.length === 0 ? (
                        <p className="text-slate-500">No environment variables.</p>
                      ) : (
                        <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/70 font-mono text-[10px]">
                          {inspectData.env.map((e) => (
                            <div
                              key={e.name}
                              className="flex items-start justify-between gap-2 px-2.5 py-1.5"
                            >
                              <span className="shrink-0 text-slate-300">{e.name}</span>
                              {e.masked ? (
                                <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-200">
                                  <Lock className="h-2.5 w-2.5" />
                                  {e.value}
                                </span>
                              ) : (
                                <span className="break-all text-right text-slate-400">
                                  {e.value || '""'}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            )}

            {!selected && (
              <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/50 text-center">
                <p className="px-4 text-xs text-slate-500">
                  Click <span className="font-semibold text-slate-300">Logs</span> or{" "}
                  <span className="font-semibold text-slate-300">Config</span> on any container to
                  inspect stdout/stderr, mounts, and settings without logging into Portainer.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
        </>
      )}
    </div>
  );
}
