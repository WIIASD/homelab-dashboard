import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  Copy,
  ExternalLink,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { fetchContainerLogs, performContainerAction } from "../api";
import type {
  ContainerLogLine,
  ContainerSummary,
  PortainerContainer,
} from "../types";
import { StatusBanner } from "./StatusBanner";

type ContainerFilter = "all" | "running" | "attention" | "stopped";
type StreamFilter = "all" | "stdout" | "stderr";
type PendingConfirm = { id: string; action: "stop" | "restart" } | null;

interface PortainerContainersPageProps {
  containers: PortainerContainer[];
  summary: ContainerSummary;
  webUrl: string | null;
  loading: boolean;
  configured: boolean;
  error: string | null;
  fetchedAt: string | null;
  refreshing: boolean;
  onRefresh: () => void;
}

const SELF_PROTECTED = new Set(["homelab-dashboard", "portainer"]);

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
  webUrl,
  loading,
  configured,
  error,
  fetchedAt,
  refreshing,
  onRefresh,
}: PortainerContainersPageProps) {
  const [filter, setFilter] = useState<ContainerFilter>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<PortainerContainer | null>(null);

  const [tail, setTail] = useState(250);
  const [timestamps, setTimestamps] = useState(true);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>("all");
  const [logSearch, setLogSearch] = useState("");
  const [logs, setLogs] = useState<ContainerLogLine[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [busyAction, setBusyAction] = useState<{ id: string; action: string } | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const filteredContainers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return containers.filter((c) => {
      if (filter === "running" && c.state !== "running") return false;
      if (filter === "attention" && !c.needs_attention) return false;
      if (filter === "stopped" && (c.state === "running" || c.state === "restarting")) return false;
      if (!q) return true;
      const hay = [c.name, c.image, c.stack ?? "", c.status, ...formatPorts(c)]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [containers, filter, search]);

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

  useEffect(() => {
    if (selected) {
      loadLogs(selected, tail, timestamps);
    }
  }, [selected, tail, timestamps]);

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
          <p className="text-xs text-slate-400">
            {fetchedAt
              ? `Synced ${new Date(fetchedAt).toLocaleTimeString()}`
              : "Docker container health and live log viewer"}
          </p>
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

        <div className="relative ml-auto w-full sm:w-64">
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
                        {container.stack && (
                          <span className="rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] text-indigo-300">
                            {container.stack}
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
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelected(container)}
                        aria-label={`View logs for ${container.name}`}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          active
                            ? "border-indigo-500 bg-indigo-600 text-white"
                            : "border-slate-700 bg-slate-950/60 text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
                        }`}
                      >
                        <Terminal className="h-3 w-3" />
                        Logs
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

        {/* Log viewer panel */}
        <aside className="lg:col-span-5">
          <div className="sticky top-20 flex flex-col gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                  <Terminal className="h-4 w-4 text-indigo-400" />
                  {selected ? selected.name : "Container Logs"}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {selected
                    ? `${selected.status} · showing ${visibleLogs.length} lines`
                    : "Select a container to inspect recent logs"}
                </p>
              </div>

              {selected && (
                <div className="flex items-center gap-1">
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
                  <button
                    type="button"
                    onClick={() => loadLogs(selected, tail, timestamps)}
                    disabled={logsLoading}
                    aria-label="Refresh logs"
                    className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${logsLoading ? "animate-spin" : ""}`} />
                  </button>
                </div>
              )}
            </div>

            {selected && (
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
            )}

            {!selected && (
              <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/50 text-center">
                <p className="px-4 text-xs text-slate-500">
                  Click <span className="font-semibold text-slate-300">Logs</span> on any container
                  to inspect stdout and stderr without logging into Portainer.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
