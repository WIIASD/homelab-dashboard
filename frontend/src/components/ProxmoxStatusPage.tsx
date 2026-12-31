import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Network,
  RefreshCw,
  Server,
  ShieldCheck,
  Thermometer,
  Timer,
  XCircle,
} from "lucide-react";
import { fetchProxmoxGuestDetail, fetchProxmoxNodeDetail } from "../api";
import type {
  DiskUsage,
  HostSystemdStatusResponse,
  HostSystemdUnit,
  HostSystemdUnitStatus,
  MemoryBreakdown,
  ProxmoxGuest,
  ProxmoxGuestDetailResponse,
  ProxmoxNode,
  ProxmoxNodeDetailResponse,
  TrueNasSummary,
} from "../types";
import { StatusBanner } from "./StatusBanner";

export type ProxmoxSelection =
  | { kind: "node"; node: string }
  | { kind: "guest"; node: string; guestType: "qemu" | "lxc"; vmid: number }
  | null;

interface ProxmoxStatusPageProps {
  nodes: ProxmoxNode[];
  guests: ProxmoxGuest[];
  hostSystemd?: HostSystemdStatusResponse | null;
  hostSystemdLoading?: boolean;
  webUrl: string | null;
  loading: boolean;
  configured: boolean;
  error: string | null;
  cached: boolean;
  fetchedAt: string | null;
  autoRefresh: boolean;
  refreshing: boolean;
  selection: ProxmoxSelection;
  onSelect: (selection: ProxmoxSelection) => void;
  onToggleAutoRefresh: () => void;
  onRefresh: () => void;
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

function formatAgeSeconds(seconds: number | null): string {
  if (seconds === null || seconds < 0) return "unknown";
  if (seconds < 60) return `${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatRelativeIso(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const diffSec = Math.round((ms - Date.now()) / 1000);
  const absSec = Math.abs(diffSec);
  const suffix = diffSec >= 0 ? "from now" : "ago";
  if (absSec < 5) return diffSec >= 0 ? "now" : "just now";
  if (absSec < 60) return diffSec >= 0 ? `in ${absSec}s` : `${absSec}s ago`;
  const mins = Math.round(absSec / 60);
  if (mins < 60) return diffSec >= 0 ? `in ${mins}m` : `${mins}m ${suffix}`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return diffSec >= 0 ? `in ${hrs}h` : `${hrs}h ${suffix}`;
  const days = Math.round(hrs / 24);
  return diffSec >= 0 ? `in ${days}d` : `${days}d ${suffix}`;
}

type SystemdFilter = "all" | "timers" | "services" | "issues";

function systemdStatusStyle(status: HostSystemdUnitStatus): {
  label: string;
  badgeClass: string;
  dotClass: string;
  rowClass: string;
  icon: JSX.Element;
} {
  switch (status) {
    case "failed":
      return {
        label: "Failed",
        badgeClass: "border-rose-500/40 bg-rose-500/15 text-rose-200",
        dotClass: "bg-rose-500",
        rowClass: "border-rose-500/35 bg-rose-950/15",
        icon: <XCircle className="h-3 w-3 shrink-0" />,
      };
    case "warning":
      return {
        label: "Warning",
        badgeClass: "border-amber-500/40 bg-amber-500/15 text-amber-200",
        dotClass: "bg-amber-400",
        rowClass: "border-amber-500/25 bg-amber-950/10",
        icon: <AlertTriangle className="h-3 w-3 shrink-0" />,
      };
    case "healthy":
      return {
        label: "Healthy",
        badgeClass: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200",
        dotClass: "bg-emerald-400",
        rowClass: "border-slate-800/90 bg-slate-950/55",
        icon: <CheckCircle2 className="h-3 w-3 shrink-0" />,
      };
    case "inactive":
    default:
      return {
        label: "Inactive",
        badgeClass: "border-slate-700 bg-slate-800/80 text-slate-300",
        dotClass: "bg-slate-500",
        rowClass: "border-slate-800/80 bg-slate-950/40",
        icon: <Clock className="h-3 w-3 shrink-0" />,
      };
  }
}

function HostSystemdUnitRow({ unit }: { unit: HostSystemdUnit }) {
  const style = systemdStatusStyle(unit.status);
  const titleText =
    unit.kind === "timer" && unit.service_name !== unit.name
      ? `${unit.name} → ${unit.service_name}`
      : unit.name;

  return (
    <div className={`space-y-2 rounded-xl border p-3.5 ${style.rowClass}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${style.dotClass}`} />
            <span className="truncate font-mono text-xs font-semibold text-slate-100" title={titleText}>
              {unit.name}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${style.badgeClass}`}
            >
              {style.icon}
              {style.label}
            </span>
            <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
              {unit.scope}
            </span>
            <span className="rounded-md border border-slate-800 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-400">
              {unit.kind}
            </span>
            {unit.schedule && (
              <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                {unit.schedule}
              </span>
            )}
          </div>
          {unit.description && (
            <p className="text-[11px] text-slate-400">{unit.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
          {unit.kind === "timer" ? (
            <>
              <span title={unit.last_run_at ? new Date(unit.last_run_at).toLocaleString() : undefined}>
                <span className="text-slate-500">Last </span>
                <span className="text-slate-200">{formatRelativeIso(unit.last_run_at)}</span>
              </span>
              <span title={unit.next_run_at ? new Date(unit.next_run_at).toLocaleString() : undefined}>
                <span className="text-slate-500">Next </span>
                <span className="text-slate-200">{formatRelativeIso(unit.next_run_at)}</span>
              </span>
            </>
          ) : (
            <>
              <span>
                <span className="text-slate-500">State </span>
                <span className="text-slate-200">
                  {unit.active_state}
                  {unit.sub_state ? `/${unit.sub_state}` : ""}
                </span>
              </span>
              <span title={unit.started_at ? new Date(unit.started_at).toLocaleString() : undefined}>
                <span className="text-slate-500">Started </span>
                <span className="text-slate-200">{formatRelativeIso(unit.started_at)}</span>
              </span>
              {unit.n_restarts !== null && unit.n_restarts > 0 && (
                <span className="text-amber-300">Restarts: {unit.n_restarts}</span>
              )}
            </>
          )}
          {unit.result && unit.result !== "success" && (
            <span className="text-rose-300">
              {unit.result}
              {unit.exit_code !== null ? ` (exit ${unit.exit_code})` : ""}
            </span>
          )}
        </div>
      </div>

      {unit.last_error && (
        <div
          role="alert"
          className="overflow-x-auto rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 font-mono text-[11px] text-rose-200"
        >
          {unit.last_error}
        </div>
      )}
    </div>
  );
}

function HostSystemdSection({
  data,
  loading = false,
}: {
  data: HostSystemdStatusResponse;
  loading?: boolean;
}) {
  const [filter, setFilter] = useState<SystemdFilter>("all");
  const issuesCount = data.summary.failed + data.summary.warning;
  const effectiveFilter = filter === "issues" && issuesCount === 0 ? "all" : filter;

  const filteredUnits = data.units.filter((unit) => {
    if (effectiveFilter === "timers") return unit.kind === "timer";
    if (effectiveFilter === "services") return unit.kind === "service";
    if (effectiveFilter === "issues") return unit.status === "failed" || unit.status === "warning";
    return true;
  });

  const freshnessLabel = data.error
    ? "No snapshot"
    : data.stale
      ? `Stale (${formatAgeSeconds(data.age_seconds)})`
      : `Updated ${formatAgeSeconds(data.age_seconds)}`;

  return (
    <section
      aria-label="Host Services & Timers"
      className="space-y-3 rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Timer className="h-4 w-4 text-indigo-300" />
          <h3 className="text-sm font-semibold text-slate-100">Host Services &amp; Timers</h3>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
            {data.summary.total}
          </span>
          {data.summary.failed > 0 && (
            <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-rose-200">
              {data.summary.failed} failed
            </span>
          )}
          {data.summary.warning > 0 && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-200">
              {data.summary.warning} warning
            </span>
          )}
          {data.summary.healthy > 0 && (
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-200">
              {data.summary.healthy} healthy
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            title={
              data.generated_at
                ? `Snapshot generated ${new Date(data.generated_at).toLocaleString()} (stale after ${data.stale_threshold_seconds}s)`
                : `Stale after ${data.stale_threshold_seconds}s`
            }
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium ${
              data.stale || data.error
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border-slate-700 bg-slate-950/70 text-slate-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                data.stale || data.error ? "bg-amber-400" : "bg-emerald-400"
              }`}
            />
            {freshnessLabel}
          </span>

          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            {(
              [
                ["all", `All (${data.summary.total})`],
                ["timers", `Timers (${data.summary.timers})`],
                ["services", `Services (${data.summary.services})`],
                ...(issuesCount > 0 ? ([["issues", `Issues (${issuesCount})`]] as const) : []),
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition ${
                  effectiveFilter === key
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {data.error ? (
        <StatusBanner
          tone="warning"
          title="Host systemd snapshot unavailable"
          message={data.error}
        />
      ) : data.stale ? (
        <StatusBanner
          tone="warning"
          title="Host systemd snapshot is stale"
          message={`Last updated ${formatAgeSeconds(data.age_seconds)} (threshold: ${Math.round(
            data.stale_threshold_seconds / 60,
          )}m). Check that homelab-systemd-status.timer is running on the host.`}
        />
      ) : null}

      {loading && data.units.length === 0 ? (
        <div className="h-24 animate-pulse rounded-xl border border-slate-800 bg-slate-950/40" />
      ) : filteredUnits.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-400">
          {data.units.length === 0
            ? "No custom host systemd services or timers discovered yet."
            : "No units match the selected filter."}
        </p>
      ) : (
        <div className="space-y-2">
          {filteredUnits.map((unit) => (
            <HostSystemdUnitRow key={`${unit.scope}:${unit.name}`} unit={unit} />
          ))}
        </div>
      )}
    </section>
  );
}

function barColor(percent: number): string {
  if (percent >= 90) return "bg-rose-500";
  if (percent >= 75) return "bg-amber-400";
  return "bg-emerald-400";
}

function diskTempToneClass(tempC: number, diskType?: string): string {
  const lower = (diskType ?? "").toLowerCase();
  const isFlash = lower.includes("nvme") || lower.includes("ssd");
  if ((isFlash && tempC >= 70) || (!isFlash && tempC >= 50)) {
    return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  }
  if ((isFlash && tempC >= 55) || (!isFlash && tempC >= 42)) {
    return "border-amber-500/40 bg-amber-500/15 text-amber-200";
  }
  return "border-emerald-500/35 bg-emerald-500/10 text-emerald-200";
}

function shortDevName(devpath: string): string {
  return devpath.replace(/^\/dev\//, "");
}

function resolveGuestDisk(
  guest: ProxmoxGuest,
  detailDiskUsage?: DiskUsage | null,
): { used: number; total: number; available: number | null; percent: number } | null {
  const usage = detailDiskUsage ?? guest.disk_usage ?? null;
  if (usage && usage.total > 0) {
    return {
      used: usage.used,
      total: usage.total,
      available: usage.available,
      percent: usage.used_percent,
    };
  }
  if (guest.disk_used > 0 && guest.disk_total > 0) {
    return {
      used: guest.disk_used,
      total: guest.disk_total,
      available: Math.max(0, guest.disk_total - guest.disk_used),
      percent: Math.round((guest.disk_used / guest.disk_total) * 1000) / 10,
    };
  }
  return null;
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

function StackedMemoryBar({ breakdown }: { breakdown: MemoryBreakdown }) {
  const usedW = Math.max(0, Math.min(100, breakdown.used_percent));
  const cachedW = Math.max(0, Math.min(100 - usedW, breakdown.cached_percent));
  const usedCls = barColor(breakdown.used_percent);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-slate-300">Memory (Real vs. Cache)</span>
        <span className="font-mono text-[11px] text-slate-400">
          <span className="font-semibold text-slate-100">
            {formatBytes(breakdown.used)}
          </span>{" "}
          / {formatBytes(breakdown.total)}{" "}
          <span className="ml-0.5 font-semibold text-slate-100">
            {breakdown.used_percent.toFixed(1)}%
          </span>
        </span>
      </div>

      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full transition-all duration-300 ${usedCls}`}
          style={{ width: `${usedW}%` }}
          title={`${breakdown.used_label}: ${formatBytes(breakdown.used)} (${breakdown.used_percent.toFixed(1)}%)`}
        />
        <div
          className="h-full bg-sky-500/75 transition-all duration-300"
          style={{ width: `${cachedW}%` }}
          title={`${breakdown.cached_label}: ${formatBytes(breakdown.cached)} (${breakdown.cached_percent.toFixed(1)}%)`}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className={`h-2 w-2 rounded-full ${usedCls}`} />
          {breakdown.used_label} {formatBytes(breakdown.used)} ({breakdown.used_percent.toFixed(0)}%)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-sky-500/80" />
          {breakdown.cached_label} {formatBytes(breakdown.cached)} (
          {breakdown.cached_percent.toFixed(0)}%)
        </span>
        <span className="text-slate-500">
          {breakdown.source === "linux_proc" ? "Avail" : "Free"}{" "}
          {formatBytes(breakdown.source === "linux_proc" ? breakdown.available : breakdown.free)}
        </span>
        {breakdown.swap_total !== null && breakdown.swap_total > 0 && (
          <span className="text-slate-500">
            Swap {formatBytes(breakdown.swap_used ?? 0)}/{formatBytes(breakdown.swap_total)}
          </span>
        )}
      </div>
    </div>
  );
}

function SpecRow({ label, value }: { label: string; value: string | number | null | undefined }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-0.5 break-all font-mono text-xs text-slate-200">{String(value)}</p>
    </div>
  );
}

function alertBadgeClass(level: string): string {
  const upper = level.toUpperCase();
  if (upper === "CRITICAL" || upper === "ALERT" || upper === "ERROR") {
    return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  }
  if (upper === "WARNING" || upper === "NOTICE") {
    return "border-amber-500/40 bg-amber-500/15 text-amber-200";
  }
  return "border-slate-700 bg-slate-800 text-slate-300";
}

function TrueNasCardStrip({ summary }: { summary: TrueNasSummary }) {
  if (summary.error) {
    return (
      <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
        TrueNAS: {summary.error}
      </div>
    );
  }
  const primaryPool = summary.pools[0];
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        <Database className="h-3.5 w-3.5 text-sky-400" />
        {primaryPool ? (
          <span className="font-mono text-slate-200">
            {primaryPool.name}:{" "}
            <span className={primaryPool.used_percent >= 80 ? "text-amber-300" : "text-emerald-300"}>
              {primaryPool.used_percent.toFixed(0)}%
            </span>{" "}
            ({primaryPool.status})
          </span>
        ) : (
          <span className="text-slate-400">TrueNAS online</span>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        {summary.critical_alerts > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-200">
            <AlertTriangle className="h-2.5 w-2.5" />
            {summary.critical_alerts} critical
          </span>
        )}
        {summary.warning_alerts > 0 && (
          <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
            {summary.warning_alerts} notice
          </span>
        )}
        {summary.critical_alerts === 0 && summary.warning_alerts === 0 && (
          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            Healthy
          </span>
        )}
      </div>
    </div>
  );
}

function TrueNasDetailSection({ truenas }: { truenas: TrueNasSummary }) {
  if (truenas.error) {
    return (
      <StatusBanner
        tone="warning"
        title="TrueNAS API unreachable"
        message={truenas.error}
      />
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
          <Database className="h-3.5 w-3.5" />
          TrueNAS Live Status
          {truenas.version && (
            <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-normal normal-case text-slate-300">
              {truenas.version}
            </span>
          )}
        </h3>
        {truenas.uptime && (
          <span className="font-mono text-[11px] text-slate-400">
            TrueNAS uptime: {truenas.uptime}
          </span>
        )}
      </div>

      {/* ZFS Pools */}
      {truenas.pools.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {truenas.pools.map((pool) => (
            <div
              key={pool.name}
              className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-slate-100">{pool.name}</p>
                  <p className="font-mono text-[11px] text-slate-400">
                    ZFS Pool{pool.compression ? ` · ${pool.compression}` : ""}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    pool.healthy
                      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                      : "border-rose-500/40 bg-rose-500/15 text-rose-200"
                  }`}
                >
                  {pool.status}
                </span>
              </div>

              <MetricBar
                label="Pool Space"
                percent={pool.used_percent}
                detail={`${formatBytes(pool.used)} / ${formatBytes(pool.total)}`}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
                <span>Free: {formatBytes(pool.available)}</span>
                {pool.scan_function && (
                  <span>
                    Last {pool.scan_function.toLowerCase()}: {pool.scan_state ?? "—"} (
                    {pool.scan_errors} errors)
                    {pool.scan_end_time
                      ? ` · ${new Date(pool.scan_end_time).toLocaleDateString()}`
                      : ""}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Shares */}
      {truenas.shares.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
            <FolderOpen className="h-3.5 w-3.5 text-slate-400" />
            Shares ({truenas.shares.length})
          </h4>
          <div className="flex flex-wrap gap-2">
            {truenas.shares.map((share) => (
              <div
                key={`${share.protocol}-${share.name}-${share.path}`}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 font-mono text-[11px]"
              >
                <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] uppercase text-indigo-300">
                  {share.protocol}
                </span>
                <span className="font-semibold text-slate-200">{share.name}</span>
                <span className="text-slate-500">{share.path}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active Alerts */}
      <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
          Active Alerts ({truenas.alerts.length})
        </h4>
        {truenas.alerts.length === 0 ? (
          <p className="text-xs text-slate-500">No active TrueNAS alerts.</p>
        ) : (
          <ul className="divide-y divide-slate-800/70">
            {truenas.alerts.slice(0, 8).map((alert) => (
              <li key={alert.id} className="flex items-start gap-2.5 py-2 text-xs">
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${alertBadgeClass(
                    alert.level,
                  )}`}
                >
                  {alert.level}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-slate-200">{alert.message}</p>
                  {alert.timestamp && (
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                      {new Date(alert.timestamp).toLocaleString()}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function ProxmoxStatusPage({
  nodes,
  guests,
  hostSystemd = null,
  hostSystemdLoading = false,
  webUrl,
  loading,
  configured,
  error,
  cached,
  fetchedAt,
  autoRefresh,
  refreshing,
  selection,
  onSelect,
  onToggleAutoRefresh,
  onRefresh,
}: ProxmoxStatusPageProps) {
  const [nodeDetail, setNodeDetail] = useState<ProxmoxNodeDetailResponse | null>(null);
  const [guestDetail, setGuestDetail] = useState<ProxmoxGuestDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTick, setDetailTick] = useState(0);

  useEffect(() => {
    if (!selection) {
      setNodeDetail(null);
      setGuestDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);

    if (selection.kind === "node") {
      setGuestDetail(null);
      fetchProxmoxNodeDetail(selection.node)
        .then((data) => {
          if (!cancelled) setNodeDetail(data);
        })
        .catch((err) => {
          if (!cancelled) {
            setNodeDetail(null);
            setDetailError(err instanceof Error ? err.message : "Failed to load node details");
          }
        })
        .finally(() => {
          if (!cancelled) setDetailLoading(false);
        });
    } else {
      setNodeDetail(null);
      fetchProxmoxGuestDetail(selection.node, selection.guestType, selection.vmid)
        .then((data) => {
          if (!cancelled) setGuestDetail(data);
        })
        .catch((err) => {
          if (!cancelled) {
            setGuestDetail(null);
            setDetailError(err instanceof Error ? err.message : "Failed to load VM details");
          }
        })
        .finally(() => {
          if (!cancelled) setDetailLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [selection, detailTick]);

  // Host node detail view
  if (selection?.kind === "node") {
    const n = nodeDetail?.node;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onSelect(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Server Status
            </button>
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Host: {selection.node}</h2>
              {nodeDetail && (
                <p className="text-xs text-slate-400">
                  Updated {new Date(nodeDetail.fetched_at).toLocaleTimeString()}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDetailTick((t) => t + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${detailLoading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            {(nodeDetail?.web_url ?? webUrl) && (
              <a
                href={nodeDetail?.web_url ?? webUrl ?? "#"}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Open in Proxmox
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>

        {detailLoading && !nodeDetail ? (
          <div className="space-y-4">
            <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        ) : detailError ? (
          <StatusBanner tone="warning" title="Could not load host details" message={detailError} />
        ) : n && nodeDetail ? (
          <>
            <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
              <div className="grid gap-5 md:grid-cols-3">
                <MetricBar
                  label="CPU"
                  percent={n.cpu_percent}
                  detail={`${n.cpu_threads} threads`}
                />
                <MetricBar
                  label="Memory"
                  percent={n.mem_percent}
                  detail={`${formatBytes(n.mem_used)} / ${formatBytes(n.mem_total)}`}
                />
                <MetricBar
                  label="Root Disk"
                  percent={n.disk_percent}
                  detail={`${formatBytes(n.disk_used)} / ${formatBytes(n.disk_total)}`}
                />
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <SpecRow label="CPU Model" value={n.cpu_model} />
                <SpecRow
                  label="Sockets / Cores / Threads"
                  value={`${nodeDetail.cpu_sockets ?? 1}s / ${n.cpu_cores ?? "?"}c / ${n.cpu_threads}t`}
                />
                <SpecRow
                  label="Clock Speed"
                  value={nodeDetail.cpu_mhz ? `${nodeDetail.cpu_mhz} MHz` : null}
                />
                <SpecRow label="Uptime" value={formatUptime(n.uptime)} />
                <SpecRow label="Proxmox Version" value={n.pve_version} />
                <SpecRow label="Kernel" value={nodeDetail.kernel_version} />
                <SpecRow
                  label="Load Average"
                  value={n.loadavg.length > 0 ? n.loadavg.join(" / ") : null}
                />
                <SpecRow
                  label="Swap"
                  value={
                    n.swap_total
                      ? `${formatBytes(n.swap_used ?? 0)} / ${formatBytes(n.swap_total)}`
                      : "None"
                  }
                />
              </div>
            </section>

            {/* Storage Pools */}
            <section className="space-y-3">
              <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Database className="h-3.5 w-3.5" />
                Storage Pools ({nodeDetail.storage.length})
              </h3>
              <div className="grid gap-3 md:grid-cols-3">
                {nodeDetail.storage.map((pool) => (
                  <div
                    key={pool.storage}
                    className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-100">{pool.storage}</p>
                        <p className="font-mono text-[11px] text-slate-400">{pool.type}</p>
                      </div>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          pool.active
                            ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                            : "border-slate-700 bg-slate-800 text-slate-400"
                        }`}
                      >
                        {pool.active ? "Active" : "Inactive"}
                      </span>
                    </div>
                    <MetricBar
                      label="Usage"
                      percent={pool.used_percent}
                      detail={`${formatBytes(pool.used)} / ${formatBytes(pool.total)}`}
                    />
                    {pool.content.length > 0 && (
                      <p className="font-mono text-[10px] text-slate-500">
                        Content: {pool.content.join(", ")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Physical Disks */}
            {nodeDetail.disks.length > 0 && (
              <section className="space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <HardDrive className="h-3.5 w-3.5" />
                  Physical Disks ({nodeDetail.disks.length})
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/75">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">Device</th>
                        <th className="px-4 py-2.5">Model</th>
                        <th className="px-4 py-2.5">Type</th>
                        <th className="px-4 py-2.5">Size</th>
                        <th className="px-4 py-2.5">Temp</th>
                        <th className="px-4 py-2.5">SMART Health</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {nodeDetail.disks.map((disk) => (
                        <tr key={disk.devpath}>
                          <td className="px-4 py-2.5 font-mono text-slate-200">{disk.devpath}</td>
                          <td className="px-4 py-2.5 text-slate-300">{disk.model ?? "—"}</td>
                          <td className="px-4 py-2.5 font-mono uppercase text-slate-400">
                            {disk.type}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-300">
                            {formatBytes(disk.size)}
                          </td>
                          <td className="px-4 py-2.5">
                            {disk.temperature_c !== null && disk.temperature_c !== undefined ? (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${diskTempToneClass(
                                  disk.temperature_c,
                                  disk.type,
                                )}`}
                              >
                                <Thermometer className="h-3 w-3" />
                                {disk.temperature_c} °C
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                disk.health?.toUpperCase() === "PASSED"
                                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                                  : "border-amber-500/35 bg-amber-500/15 text-amber-200"
                              }`}
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {disk.health ?? "Unknown"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Network Interfaces */}
            {nodeDetail.networks.length > 0 && (
              <section className="space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Network className="h-3.5 w-3.5" />
                  Network Interfaces ({nodeDetail.networks.length})
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/75">
                  <table className="w-full min-w-[560px] text-left text-xs">
                    <thead className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">Interface</th>
                        <th className="px-4 py-2.5">Type</th>
                        <th className="px-4 py-2.5">Address / CIDR</th>
                        <th className="px-4 py-2.5">Bridge Ports</th>
                        <th className="px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {nodeDetail.networks.map((iface) => (
                        <tr key={iface.iface}>
                          <td className="px-4 py-2.5 font-mono font-medium text-slate-200">
                            {iface.iface}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-400">{iface.type}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-300">
                            {iface.cidr ?? iface.address ?? "—"}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-400">
                            {iface.bridge_ports ?? "—"}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                iface.active
                                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                                  : "border-slate-700 bg-slate-800 text-slate-400"
                              }`}
                            >
                              {iface.active ? "Active" : "Down"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        ) : null}
      </div>
    );
  }

  // Guest VM/LXC detail view
  if (selection?.kind === "guest") {
    const g = guestDetail?.guest;
    const memBreakdown = guestDetail?.memory_breakdown ?? null;
    const tn = guestDetail?.truenas ?? null;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onSelect(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Server Status
            </button>
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                {g ? g.name : `VM ${selection.vmid}`}{" "}
                <span className="font-mono text-sm font-normal text-slate-400">
                  ({selection.guestType.toUpperCase()} {selection.vmid})
                </span>
              </h2>
              {guestDetail && (
                <p className="text-xs text-slate-400">
                  Node: <span className="font-mono">{selection.node}</span> · Updated{" "}
                  {new Date(guestDetail.fetched_at).toLocaleTimeString()}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDetailTick((t) => t + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${detailLoading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            {tn?.web_url && (
              <a
                href={tn.web_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25"
              >
                Open TrueNAS Web UI
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            {(guestDetail?.web_url ?? webUrl) && (
              <a
                href={guestDetail?.web_url ?? webUrl ?? "#"}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Open in Proxmox
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>

        {detailLoading && !guestDetail ? (
          <div className="space-y-4">
            <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        ) : detailError ? (
          <StatusBanner tone="warning" title="Could not load VM details" message={detailError} />
        ) : g && guestDetail ? (
          <>
            {/* Live metrics & runtime */}
            {(() => {
              const diskUsage = guestDetail.disk_usage ?? g.disk_usage ?? null;
              const guestDisk = resolveGuestDisk(g, diskUsage);
              return (
                <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
                  <div className={`grid gap-5 ${guestDisk ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
                    <MetricBar label="CPU" percent={g.cpu_percent} detail={`${g.maxcpu} vCPU`} />
                    {memBreakdown ? (
                      <StackedMemoryBar breakdown={memBreakdown} />
                    ) : (
                      <MetricBar
                        label="Memory (incl. OS cache)"
                        percent={g.mem_percent}
                        detail={`${formatBytes(g.mem_used)} / ${formatBytes(g.mem_total)}`}
                      />
                    )}
                    {guestDisk && (
                      <MetricBar
                        label="Root Disk"
                        percent={guestDisk.percent}
                        detail={`${formatBytes(guestDisk.used)} / ${formatBytes(guestDisk.total)}`}
                      />
                    )}
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <SpecRow label="Status" value={guestDetail.qmpstatus ?? g.status} />
                    <SpecRow label="Uptime" value={formatUptime(g.uptime)} />
                    <SpecRow label="Allocated Disk" value={formatBytes(g.disk_total)} />
                    {diskUsage && (
                      <SpecRow
                        label="Root Disk Usage"
                        value={`${formatBytes(diskUsage.used)} / ${formatBytes(diskUsage.total)} (${diskUsage.used_percent.toFixed(1)}%)`}
                      />
                    )}
                    {diskUsage && (
                      <SpecRow label="Root Disk Avail" value={formatBytes(diskUsage.available)} />
                    )}
                    <SpecRow label="PID" value={guestDetail.pid} />
                    <SpecRow
                      label="Network I/O"
                      value={`↓${formatBytes(g.netin)} / ↑${formatBytes(g.netout)}`}
                    />
                    <SpecRow
                      label="Disk I/O"
                      value={`R ${formatBytes(g.diskread)} / W ${formatBytes(g.diskwrite)}`}
                    />
                    <SpecRow label="Running QEMU" value={guestDetail.running_qemu} />
                    <SpecRow label="Running Machine" value={guestDetail.running_machine} />
                  </div>
                </section>
              );
            })()}

            {/* TrueNAS Live Section */}
            {tn && <TrueNasDetailSection truenas={tn} />}

            {/* Configuration & Boot */}
            <section className="space-y-3">
              <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Cpu className="h-3.5 w-3.5" />
                Configuration & Boot Settings
              </h3>
              <div className="grid gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:grid-cols-2 lg:grid-cols-4">
                <SpecRow label="BIOS" value={guestDetail.bios} />
                <SpecRow label="Machine" value={guestDetail.machine} />
                <SpecRow label="CPU Type" value={guestDetail.cpu_type} />
                <SpecRow
                  label="Sockets × Cores"
                  value={`${guestDetail.sockets ?? 1} × ${guestDetail.cores ?? g.maxcpu}`}
                />
                <SpecRow
                  label="Configured RAM"
                  value={guestDetail.memory_mb ? `${guestDetail.memory_mb} MiB` : null}
                />
                <SpecRow label="OS Type" value={guestDetail.ostype} />
                <SpecRow label="Boot Order" value={guestDetail.boot_order} />
                <SpecRow label="Start on Boot" value={guestDetail.onboot ? "Yes" : "No"} />
                <SpecRow label="Startup Order" value={guestDetail.startup} />
                <SpecRow label="SCSI Controller" value={guestDetail.scsihw} />
                <SpecRow label="NUMA" value={guestDetail.numa ? "Enabled" : "Disabled"} />
                <SpecRow label="Guest Agent" value={guestDetail.agent} />
              </div>

              {guestDetail.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {guestDetail.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-0.5 font-mono text-[11px] text-indigo-200"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {guestDetail.description && (
                <p className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-300">
                  {guestDetail.description}
                </p>
              )}
            </section>

            {/* Devices */}
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <HardDrive className="h-3.5 w-3.5" />
                  Disks & Media ({guestDetail.disks.length})
                </h3>
                {guestDetail.disks.length === 0 ? (
                  <p className="text-xs text-slate-500">No disks configured.</p>
                ) : (
                  <div className="space-y-2">
                    {guestDetail.disks.map((dev) => (
                      <div
                        key={dev.key}
                        className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 font-mono text-[11px]"
                      >
                        <span className="font-semibold text-indigo-300">{dev.key}</span>
                        <p className="mt-0.5 break-all text-slate-300">{dev.value}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-4">
                <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                  <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <Network className="h-3.5 w-3.5" />
                    Network Adapters ({guestDetail.networks.length})
                  </h3>
                  {guestDetail.networks.length === 0 ? (
                    <p className="text-xs text-slate-500">No network adapters configured.</p>
                  ) : (
                    <div className="space-y-2">
                      {guestDetail.networks.map((dev) => (
                        <div
                          key={dev.key}
                          className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 font-mono text-[11px]"
                        >
                          <span className="font-semibold text-emerald-300">{dev.key}</span>
                          <p className="mt-0.5 break-all text-slate-300">{dev.value}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {guestDetail.passthrough.length > 0 && (
                  <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      PCI / USB Passthrough ({guestDetail.passthrough.length})
                    </h3>
                    <div className="space-y-2">
                      {guestDetail.passthrough.map((dev) => (
                        <div
                          key={dev.key}
                          className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 font-mono text-[11px]"
                        >
                          <span className="font-semibold text-amber-300">{dev.key}</span>
                          <p className="mt-0.5 break-all text-slate-300">{dev.value}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Snapshots */}
            <section className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Snapshots ({guestDetail.snapshots.length})
              </h3>
              {guestDetail.snapshots.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-6 text-center text-xs text-slate-500">
                  No snapshots configured.
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {guestDetail.snapshots.map((snap) => (
                    <div
                      key={snap.name}
                      className="rounded-xl border border-slate-800 bg-slate-900/75 px-4 py-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-100">
                          {snap.name}
                        </span>
                        {snap.snaptime && (
                          <span className="font-mono text-[11px] text-slate-500">
                            {new Date(snap.snaptime * 1000).toLocaleString()}
                          </span>
                        )}
                      </div>
                      {snap.description && (
                        <p className="mt-1 text-xs text-slate-400">{snap.description}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    );
  }

  // Overview page
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">
            Server Status (Proxmox)
          </h2>
          <p className="text-xs text-slate-400">
            {fetchedAt
              ? `Updated ${new Date(fetchedAt).toLocaleTimeString()}${cached ? " (cached)" : ""} · Click any host or VM for full details`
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
          {hostSystemd?.configured && (
            <HostSystemdSection data={hostSystemd} loading={hostSystemdLoading} />
          )}
          <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          <div className="grid gap-4 md:grid-cols-2">
            <div className="h-40 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-40 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        </div>
      ) : (
        <>
          {hostSystemd?.configured &&
            (hostSystemd.summary.failed > 0 || hostSystemd.stale || Boolean(hostSystemd.error)) && (
              <HostSystemdSection data={hostSystemd} loading={hostSystemdLoading} />
            )}
          {nodes.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Server className="h-3.5 w-3.5" />
                Host Machine
              </div>

              <div className="grid gap-4">
                {nodes.map((node) => (
                  <button
                    key={node.node}
                    type="button"
                    onClick={() => onSelect({ kind: "node", node: node.node })}
                    className="group w-full rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 text-left transition hover:border-indigo-500/50 hover:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              node.status === "online" ? "bg-emerald-400" : "bg-rose-500"
                            }`}
                          />
                          <h3 className="text-base font-semibold text-slate-100 group-hover:text-indigo-200">
                            {node.node}
                          </h3>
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
                        <span className="inline-flex items-center gap-0.5 text-xs font-medium text-indigo-300">
                          Details
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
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

                    {node.disk_temperatures && node.disk_temperatures.length > 0 && (
                      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                          <Thermometer className="h-3.5 w-3.5 text-slate-400" />
                          Disk Temps
                        </span>
                        {node.disk_temperatures.map((d) => (
                          <span
                            key={d.devpath}
                            title={`${d.model ?? d.devpath} (${d.type.toUpperCase()})`}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium ${diskTempToneClass(
                              d.temperature_c,
                              d.type,
                            )}`}
                          >
                            <span className="opacity-80">{shortDevName(d.devpath)}</span>
                            <span className="font-semibold">{d.temperature_c}°C</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}

          {guests.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Cpu className="h-3.5 w-3.5" />
                Virtual Machines & Containers ({guests.length})
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {guests.map((guest) => {
                  const guestDisk = resolveGuestDisk(guest);
                  return (
                    <button
                      key={guest.id}
                      type="button"
                      onClick={() =>
                        onSelect({
                          kind: "guest",
                          node: guest.node,
                          guestType: guest.type,
                          vmid: guest.vmid,
                        })
                      }
                      className="group flex w-full flex-col justify-between rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 text-left transition hover:border-indigo-500/50 hover:bg-slate-900"
                    >
                      <div className="w-full">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  guest.status === "running" ? "bg-emerald-400" : "bg-slate-500"
                                }`}
                              />
                              <h3 className="text-base font-semibold text-slate-100 group-hover:text-indigo-200">
                                {guest.name}
                              </h3>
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

                          <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-indigo-300">
                            Details
                            <ChevronRight className="h-3.5 w-3.5" />
                          </span>
                        </div>

                        <div className="mt-4 space-y-3.5">
                          <MetricBar
                            label="CPU"
                            percent={guest.cpu_percent}
                            detail={`${guest.maxcpu} vCPU`}
                          />
                          {guest.memory_breakdown ? (
                            <StackedMemoryBar breakdown={guest.memory_breakdown} />
                          ) : (
                            <MetricBar
                              label="Memory (incl. OS cache)"
                              percent={guest.mem_percent}
                              detail={`${formatBytes(guest.mem_used)} / ${formatBytes(guest.mem_total)}`}
                            />
                          )}
                          {guestDisk && (
                            <MetricBar
                              label="Root Disk"
                              percent={guestDisk.percent}
                              detail={`${formatBytes(guestDisk.used)} / ${formatBytes(guestDisk.total)}`}
                            />
                          )}
                        </div>

                        {guest.truenas_summary && (
                          <TrueNasCardStrip summary={guest.truenas_summary} />
                        )}
                      </div>

                      <div className="mt-4 flex w-full flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 font-mono text-[11px] text-slate-400">
                        <span
                          className="inline-flex items-center gap-1"
                          title={
                            guest.disk_usage
                              ? `Allocated: ${formatBytes(guest.disk_total)}`
                              : undefined
                          }
                        >
                          <HardDrive className="h-3 w-3 text-slate-500" />
                          {guest.disk_usage
                            ? `Disk: ${formatBytes(guest.disk_usage.available)} avail`
                            : `Disk: ${formatBytes(guest.disk_total)}`}
                        </span>
                        <span>
                          Net ↓{formatBytes(guest.netin)} ↑{formatBytes(guest.netout)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {hostSystemd?.configured &&
            !(hostSystemd.summary.failed > 0 || hostSystemd.stale || Boolean(hostSystemd.error)) && (
              <HostSystemdSection data={hostSystemd} loading={hostSystemdLoading} />
            )}
        </>
      )}
    </div>
  );
}
