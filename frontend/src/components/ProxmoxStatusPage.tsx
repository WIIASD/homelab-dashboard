import { Activity, Cpu, ExternalLink, HardDrive, Plus, RefreshCw, Server } from "lucide-react";
import type { ProxmoxGuest, ProxmoxNode } from "../types";
import { StatusBanner } from "./StatusBanner";

interface ProxmoxStatusPageProps {
  nodes: ProxmoxNode[];
  guests: ProxmoxGuest[];
  webUrl: string | null;
  loading: boolean;
  configured: boolean;
  error: string | null;
  cached: boolean;
  fetchedAt: string | null;
  autoRefresh: boolean;
  refreshing: boolean;
  onToggleAutoRefresh: () => void;
  onRefresh: () => void;
  onQuickTask: (guest: ProxmoxGuest) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 10 || exp === 0 ? val.toFixed(1) : val.toFixed(2)} ${units[exp]}`;
}

function formatUptime(seconds: number): string {
  if (!seconds || seconds <= 0) return "—";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function barColor(percent: number): string {
  if (percent >= 90) return "bg-rose-500";
  if (percent >= 75) return "bg-amber-400";
  return "bg-emerald-400";
}

function MetricBar({
  label,
  percent,
  detail,
}: {
  label: string;
  percent: number;
  detail: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-slate-300">{label}</span>
        <span className="font-mono text-[11px] text-slate-400">
          {detail} <span className="ml-1 font-semibold text-slate-100">{percent.toFixed(1)}%</span>
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor(clamped)}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export function ProxmoxStatusPage({
  nodes,
  guests,
  webUrl,
  loading,
  configured,
  error,
  cached,
  fetchedAt,
  autoRefresh,
  refreshing,
  onToggleAutoRefresh,
  onRefresh,
  onQuickTask,
}: ProxmoxStatusPageProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">
            Server Status (Proxmox)
          </h2>
          <p className="text-xs text-slate-400">
            {fetchedAt
              ? `Updated ${new Date(fetchedAt).toLocaleTimeString()}${cached ? " (cached)" : ""}`
              : "Host and virtual machine CPU & memory overview"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleAutoRefresh}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              autoRefresh
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Auto 15s: {autoRefresh ? "On" : "Off"}
          </button>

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
              Open Proxmox Web UI
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      {error && (
        <StatusBanner
          tone={configured ? "warning" : "info"}
          title={configured ? "Proxmox API unreachable" : "Proxmox not configured"}
          message={error}
        />
      )}

      {loading ? (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          <div className="grid gap-4 md:grid-cols-2">
            <div className="h-40 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-40 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        </div>
      ) : (
        <>
          {/* Host Machine Cards */}
          {nodes.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Server className="h-3.5 w-3.5" />
                Host Machine
              </div>

              <div className="grid gap-4">
                {nodes.map((node) => (
                  <article
                    key={node.node}
                    className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              node.status === "online" ? "bg-emerald-400" : "bg-rose-500"
                            }`}
                          />
                          <h3 className="text-base font-semibold text-slate-100">{node.node}</h3>
                          <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                            {node.status}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">
                          {[
                            node.cpu_model,
                            node.cpu_cores
                              ? `${node.cpu_cores}c / ${node.cpu_threads}t`
                              : `${node.cpu_threads} threads`,
                            node.pve_version,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                        <div>
                          <span className="text-slate-500">Uptime </span>
                          <span className="font-mono text-slate-200">
                            {formatUptime(node.uptime)}
                          </span>
                        </div>
                        {node.loadavg.length > 0 && (
                          <div>
                            <span className="text-slate-500">Load </span>
                            <span className="font-mono text-slate-200">
                              {node.loadavg.join(" / ")}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-5 grid gap-5 md:grid-cols-3">
                      <MetricBar
                        label="CPU"
                        percent={node.cpu_percent}
                        detail={`${node.cpu_threads} threads`}
                      />
                      <MetricBar
                        label="Memory"
                        percent={node.mem_percent}
                        detail={`${formatBytes(node.mem_used)} / ${formatBytes(node.mem_total)}`}
                      />
                      <MetricBar
                        label="Root Disk"
                        percent={node.disk_percent}
                        detail={`${formatBytes(node.disk_used)} / ${formatBytes(node.disk_total)}`}
                      />
                    </div>

                    {node.swap_total !== null && node.swap_total > 0 && (
                      <p className="mt-3 font-mono text-[11px] text-slate-500">
                        Swap: {formatBytes(node.swap_used ?? 0)} / {formatBytes(node.swap_total)}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* VMs & LXCs */}
          {guests.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Cpu className="h-3.5 w-3.5" />
                Virtual Machines & Containers ({guests.length})
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {guests.map((guest) => (
                  <article
                    key={guest.id}
                    className="flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                guest.status === "running" ? "bg-emerald-400" : "bg-slate-500"
                              }`}
                            />
                            <h3 className="text-base font-semibold text-slate-100">{guest.name}</h3>
                            <span className="rounded-md border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                              {guest.type} {guest.vmid}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-400">
                            Node: <span className="font-mono text-slate-300">{guest.node}</span> ·
                            Uptime:{" "}
                            <span className="font-mono text-slate-300">
                              {formatUptime(guest.uptime)}
                            </span>
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => onQuickTask(guest)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-indigo-200"
                        >
                          <Plus className="h-3 w-3" />
                          Task
                        </button>
                      </div>

                      <div className="mt-4 space-y-3.5">
                        <MetricBar
                          label="CPU"
                          percent={guest.cpu_percent}
                          detail={`${guest.maxcpu} vCPU`}
                        />
                        <MetricBar
                          label="Memory"
                          percent={guest.mem_percent}
                          detail={`${formatBytes(guest.mem_used)} / ${formatBytes(guest.mem_total)}`}
                        />
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 font-mono text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="h-3 w-3 text-slate-500" />
                        Disk: {formatBytes(guest.disk_total)}
                      </span>
                      <span>
                        Net ↓{formatBytes(guest.netin)} ↑{formatBytes(guest.netout)}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
