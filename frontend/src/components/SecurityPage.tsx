import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Info,
  MessageSquare,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type {
  SecurityCheck,
  SecurityCheckStatus,
  SecurityOverviewResponse,
  SecuritySeverity,
  SecurityTierProgress,
} from "../types";

interface SecurityPageProps {
  data: SecurityOverviewResponse | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  onNavigate: (path: string) => void;
  onRefresh: () => void;
}

const SEVERITY_BADGE: Record<SecuritySeverity, string> = {
  P0: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  P1: "border-orange-500/40 bg-orange-500/15 text-orange-200",
  P2: "border-amber-500/40 bg-amber-500/15 text-amber-200",
  P3: "border-sky-500/40 bg-sky-500/15 text-sky-200",
  other: "border-slate-700 bg-slate-800 text-slate-300",
};

const TIER_BAR_COLOR: Record<SecuritySeverity, string> = {
  P0: "bg-rose-500",
  P1: "bg-orange-400",
  P2: "bg-amber-400",
  P3: "bg-sky-400",
  other: "bg-slate-400",
};

const CATEGORY_LABEL: Record<SecurityCheck["category"], string> = {
  dashboard: "Dashboard",
  proxies: "Proxies",
  storage: "Storage",
  containers: "Containers",
};

function StatusIcon({ status }: { status: SecurityCheckStatus }) {
  if (status === "pass") {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />;
  }
  if (status === "warn") {
    return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />;
  }
  if (status === "fail") {
    return <XCircle className="h-4 w-4 shrink-0 text-rose-400" />;
  }
  return <Info className="h-4 w-4 shrink-0 text-sky-400" />;
}

function statusBorder(status: SecurityCheckStatus): string {
  if (status === "pass") return "border-emerald-500/25 bg-emerald-500/5";
  if (status === "warn") return "border-amber-500/35 bg-amber-500/5";
  if (status === "fail") return "border-rose-500/40 bg-rose-500/10";
  return "border-slate-800 bg-slate-900/70";
}

function formatFetchedTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function postureBarColor(percent: number, hasFail: boolean): string {
  if (hasFail) return "bg-rose-500";
  if (percent >= 80) return "bg-emerald-500";
  if (percent >= 50) return "bg-amber-400";
  return "bg-rose-500";
}

function TierCard({
  tier,
  active,
  onClick,
}: {
  tier: SecurityTierProgress;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl border p-3 text-left transition ${
        active
          ? "border-indigo-500/70 bg-indigo-500/10"
          : "border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-900/70"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${SEVERITY_BADGE[tier.tier]}`}
        >
          {tier.tier === "other" ? "Other" : tier.tier}
        </span>
        <span className="font-mono text-[11px] text-slate-400">
          {tier.closed}/{tier.total}
        </span>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-slate-200">{tier.label.replace(/^P\d\s+/, "")}</span>
        <span className="font-mono text-xs text-slate-300">
          {tier.open > 0 ? `${tier.open} open` : tier.total > 0 ? "Done" : "—"}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            tier.open === 0 && tier.total > 0 ? "bg-emerald-500" : TIER_BAR_COLOR[tier.tier]
          }`}
          style={{ width: `${tier.total > 0 ? Math.min(100, Math.max(0, tier.percent)) : 0}%` }}
        />
      </div>
    </button>
  );
}

export function SecurityPage({
  data,
  loading,
  error,
  refreshing,
  onNavigate,
  onRefresh,
}: SecurityPageProps) {
  const [stateFilter, setStateFilter] = useState<"open" | "closed" | "all">("open");
  const [severityFilter, setSeverityFilter] = useState<SecuritySeverity | "all">("all");
  const [repoFilter, setRepoFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  const repos = useMemo(() => {
    if (!data) return [];
    const seen = new Map<string, string>();
    for (const issue of data.issues) {
      if (!seen.has(issue.repo_slug)) {
        seen.set(issue.repo_slug, issue.repo_label);
      }
    }
    return Array.from(seen.entries()).map(([slug, label]) => ({ slug, label }));
  }, [data]);

  const filteredIssues = useMemo(() => {
    if (!data) return [];
    const needle = search.trim().toLowerCase();
    return data.issues.filter((item) => {
      if (stateFilter !== "all" && item.state !== stateFilter) return false;
      if (severityFilter !== "all" && item.severity !== severityFilter) return false;
      if (repoFilter !== "all" && item.repo_slug !== repoFilter) return false;
      if (needle) {
        const hay = [
          item.title,
          `#${item.number}`,
          item.repo,
          item.repo_label,
          ...item.labels.map((l) => l.name),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [data, stateFilter, severityFilter, repoFilter, search]);

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
        Loading security status...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-200">
        <div className="flex items-center justify-between gap-4">
          <span>Failed to load security overview: {error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium hover:bg-rose-500/30"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { posture, remediation, proxy_summary: proxySummary, checks } = data;
  const hasCriticalFail = posture.fail > 0;
  const HeaderIcon = hasCriticalFail
    ? ShieldAlert
    : remediation.open === 0 && posture.warn === 0
      ? ShieldCheck
      : Shield;

  const handleToggleTier = (tier: SecuritySeverity) => {
    setSeverityFilter((cur) => (cur === tier ? "all" : tier));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl border ${
              hasCriticalFail
                ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                : posture.warn > 0 || remediation.open > 0
                  ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                  : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
            }`}
          >
            <HeaderIcon className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-slate-100">
              Security Dashboard
            </h2>
            <p className="text-xs text-slate-400">
              Live infrastructure posture and security remediation progress · Updated{" "}
              {formatFetchedTime(data.fetched_at)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          Refresh Security
        </button>
      </div>

      {/* Partial Errors */}
      {data.errors.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <div className="font-semibold">Some integrations reported errors:</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {data.errors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Two-column Progress Overview */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Remediation Progress */}
        <section
          aria-label="Remediation progress"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Remediation Progress</h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {data.github_configured
                  ? `${remediation.closed} of ${remediation.total} security issues resolved (${remediation.open} open)`
                  : "GitHub integration not configured"}
              </p>
            </div>
            <span className="font-mono text-2xl font-bold text-emerald-400">
              {remediation.total > 0 ? `${Math.round(remediation.percent)}%` : "—"}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="Issues resolved"
            aria-valuenow={Math.round(remediation.percent)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-800"
          >
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, remediation.percent))}%` }}
            />
          </div>

          {remediation.checklist_total > 0 && (
            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Checklist tasks completed</span>
                <span className="font-mono text-slate-300">
                  {remediation.checklist_done}/{remediation.checklist_total} (
                  {Math.round(remediation.checklist_percent)}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Checklist progress"
                aria-valuenow={Math.round(remediation.checklist_percent)}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(0, remediation.checklist_percent))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {remediation.tiers.length > 0 && (
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {remediation.tiers.map((tier) => (
                <TierCard
                  key={tier.tier}
                  tier={tier}
                  active={severityFilter === tier.tier}
                  onClick={() => handleToggleTier(tier.tier)}
                />
              ))}
            </div>
          )}
        </section>

        {/* Live Posture Checks */}
        <section
          aria-label="Live posture checks"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Live Posture Checks</h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {posture.passed} of {posture.scored_total} scored checks passing
              </p>
            </div>
            <span
              className={`font-mono text-2xl font-bold ${
                hasCriticalFail
                  ? "text-rose-400"
                  : posture.percent >= 80
                    ? "text-emerald-400"
                    : "text-amber-300"
              }`}
            >
              {posture.scored_total > 0 ? `${Math.round(posture.percent)}%` : "—"}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="Posture checks passing"
            aria-valuenow={Math.round(posture.percent)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-800"
          >
            <div
              className={`h-full rounded-full transition-all duration-300 ${postureBarColor(
                posture.percent,
                hasCriticalFail,
              )}`}
              style={{ width: `${Math.min(100, Math.max(0, posture.percent))}%` }}
            />
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {posture.passed} Passing
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5" />
              {posture.warn} Warnings
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-200">
              <XCircle className="h-3.5 w-3.5" />
              {posture.fail} Critical
            </span>
            {posture.info > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-300">
                <Info className="h-3.5 w-3.5" />
                {posture.info} Info
              </span>
            )}
          </div>

          {proxySummary.configured && (
            <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-slate-400">
                <span>Reverse Proxy TLS Summary</span>
                <button
                  type="button"
                  onClick={() => onNavigate("/proxies")}
                  className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200"
                >
                  Open Proxies
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">HTTPS</div>
                  <div className="font-mono text-xs font-semibold text-slate-100">
                    {proxySummary.ssl_enabled}/{proxySummary.total_enabled}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Force SSL</div>
                  <div className="font-mono text-xs font-semibold text-slate-100">
                    {proxySummary.ssl_forced}/{proxySummary.ssl_enabled}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Exploit Block</div>
                  <div className="font-mono text-xs font-semibold text-slate-100">
                    {proxySummary.block_exploits}/{proxySummary.total_enabled}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-400">Access Lists</div>
                  <div className="font-mono text-xs font-semibold text-slate-100">
                    {proxySummary.with_access_list}/{proxySummary.total_enabled}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Live Infrastructure Checks */}
      <section aria-label="Live infrastructure checks" className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-200">Live Infrastructure Checks</h3>
        <div className="grid gap-3 md:grid-cols-2">
          {checks.map((check) => {
            const visibleItems = check.affected_items.slice(0, 6);
            const overflow = check.affected_items.length - visibleItems.length;
            return (
              <div
                key={check.id}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 ${statusBorder(
                  check.status,
                )}`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StatusIcon status={check.status} />
                      <h4 className="text-sm font-medium text-slate-100">{check.title}</h4>
                    </div>
                    <span className="shrink-0 rounded-full border border-slate-700/80 bg-slate-900/80 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                      {CATEGORY_LABEL[check.category]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">{check.summary}</p>
                  {check.detail && <p className="text-[11px] text-slate-400">{check.detail}</p>}
                  {visibleItems.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {visibleItems.map((item) => (
                        <span
                          key={item}
                          className="max-w-full truncate rounded-md border border-slate-700/70 bg-slate-950/70 px-2 py-0.5 font-mono text-[10px] text-slate-300"
                          title={item}
                        >
                          {item}
                        </span>
                      ))}
                      {overflow > 0 && (
                        <span className="rounded-md border border-slate-700/70 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400">
                          +{overflow} more
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {check.action_path && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onNavigate(check.action_path!)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
                    >
                      {check.action_label || "View"}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Security Action Items */}
      <section
        aria-label="Security action items"
        className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Security Action Items</h3>
            <p className="text-xs text-slate-400">
              Showing {filteredIssues.length} of {data.issues.length} tracked security issue(s)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
              {(["open", "closed", "all"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStateFilter(st)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition ${
                    stateFilter === st
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
              {(["all", "P0", "P1", "P2", "P3"] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`rounded-lg px-2 py-1 text-xs font-medium transition ${
                    severityFilter === sev
                      ? "bg-slate-700 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {sev === "all" ? "All" : sev}
                </button>
              ))}
            </div>

            {repos.length > 1 && (
              <select
                aria-label="Filter by repository"
                value={repoFilter}
                onChange={(e) => setRepoFilter(e.target.value)}
                className="rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="all">All repos</option>
                {repos.map((r) => (
                  <option key={r.slug} value={r.slug}>
                    {r.label}
                  </option>
                ))}
              </select>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                aria-label="Search security issues"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter issues..."
                className="w-44 rounded-xl border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {!data.github_configured ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
              Configure GitHub integration (`GITHUB_TOKEN` and `GITHUB_ISSUES_REPOS`) to track
              security remediation issues here.
            </div>
          ) : filteredIssues.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
              No security issues match the current filters.
            </div>
          ) : (
            filteredIssues.map((issue) => {
              const checklistDone =
                issue.state === "closed" ? issue.checklist_total : issue.checklist_done;
              const checklistPct =
                issue.checklist_total > 0
                  ? Math.round((checklistDone / issue.checklist_total) * 100)
                  : 0;
              return (
                <div
                  key={`${issue.repo_slug}-${issue.number}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 transition hover:border-slate-700 hover:bg-slate-900/80"
                >
                  <button
                    type="button"
                    onClick={() => onNavigate(issue.dashboard_path)}
                    className="min-w-0 flex-1 space-y-1.5 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${SEVERITY_BADGE[issue.severity]}`}
                      >
                        {issue.severity === "other" ? "Other" : issue.severity}
                      </span>
                      {issue.state === "closed" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      )}
                      <span className="truncate text-sm font-medium text-slate-100 hover:text-indigo-200">
                        {issue.title}
                      </span>
                      <span className="font-mono text-xs text-slate-500">#{issue.number}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                        {issue.repo_label}
                      </span>
                      {issue.labels.slice(0, 4).map((lbl) => (
                        <span
                          key={lbl.name}
                          className="rounded-full border border-slate-700/80 bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300"
                        >
                          {lbl.name}
                        </span>
                      ))}
                      {issue.checklist_total > 0 && (
                        <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-400">
                          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800">
                            <span
                              className={`block h-full rounded-full ${
                                checklistPct === 100 ? "bg-emerald-500" : "bg-indigo-500"
                              }`}
                              style={{ width: `${checklistPct}%` }}
                            />
                          </span>
                          <span className="font-mono">
                            {checklistDone}/{issue.checklist_total}
                          </span>
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-3 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                      <MessageSquare className="h-3.5 w-3.5" />
                      {issue.comments}
                    </span>
                    <a
                      href={issue.html_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open #${issue.number} on GitHub`}
                      className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-slate-600 hover:text-slate-100"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
