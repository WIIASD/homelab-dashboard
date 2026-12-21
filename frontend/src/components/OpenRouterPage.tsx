import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Clock,
  CreditCard,
  ExternalLink,
  Info,
  KeyRound,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import type {
  OpenRouterDailyActivity,
  OpenRouterOverviewResponse,
} from "../types";

interface OpenRouterPageProps {
  data: OpenRouterOverviewResponse | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  onRefresh: () => void;
}

type ActivityMetric = "usage" | "requests" | "tokens";
type ModelSortKey = "usage" | "requests" | "tokens" | "model";

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (value === 0) return "$0.00";
  if (Math.abs(value) < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString();
}

function formatFetchedTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function balanceTone(remaining: number): {
  text: string;
  bar: string;
  badge: string;
  low: boolean;
} {
  if (remaining < 5) {
    return {
      text: "text-rose-400",
      bar: "bg-rose-500",
      badge: "border-rose-500/40 bg-rose-500/15 text-rose-200",
      low: true,
    };
  }
  if (remaining < 10) {
    return {
      text: "text-amber-300",
      bar: "bg-amber-400",
      badge: "border-amber-500/40 bg-amber-500/15 text-amber-200",
      low: false,
    };
  }
  return {
    text: "text-emerald-400",
    bar: "bg-emerald-500",
    badge: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200",
    low: false,
  };
}

function metricValue(day: OpenRouterDailyActivity, metric: ActivityMetric): number {
  if (metric === "requests") return day.requests;
  if (metric === "tokens") return day.total_tokens;
  return day.usage;
}

function formatMetricValue(value: number, metric: ActivityMetric): string {
  if (metric === "usage") return formatUsd(value);
  if (metric === "tokens") return formatTokens(value);
  return value.toLocaleString();
}

export function OpenRouterPage({
  data,
  loading,
  error,
  refreshing,
  onRefresh,
}: OpenRouterPageProps) {
  const [metric, setMetric] = useState<ActivityMetric>("usage");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [modelSort, setModelSort] = useState<ModelSortKey>("usage");

  const filteredModels = useMemo(() => {
    if (!data) return [];
    const needle = modelSearch.trim().toLowerCase();
    const list = data.model_breakdown.filter((item) => {
      if (!needle) return true;
      return (
        item.model.toLowerCase().includes(needle) ||
        item.providers.some((p) => p.toLowerCase().includes(needle))
      );
    });
    return [...list].sort((a, b) => {
      if (modelSort === "model") return a.model.localeCompare(b.model);
      if (modelSort === "requests") return b.requests - a.requests || b.usage - a.usage;
      if (modelSort === "tokens") return b.total_tokens - a.total_tokens || b.usage - a.usage;
      return b.usage - a.usage || b.requests - a.requests;
    });
  }, [data, modelSearch, modelSort]);

  const activeDayDetail = useMemo(() => {
    if (!data || data.daily_activity.length === 0) return null;
    if (selectedDay) {
      const found = data.daily_activity.find((d) => d.date === selectedDay);
      if (found) return found;
    }
    return data.daily_activity[data.daily_activity.length - 1];
  }, [data, selectedDay]);

  const maxDailyMetric = useMemo(() => {
    if (!data || data.daily_activity.length === 0) return 0;
    return Math.max(...data.daily_activity.map((d) => metricValue(d, metric)), 0);
  }, [data, metric]);

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
        Loading OpenRouter usage...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-200">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span>Failed to load OpenRouter usage: {error}</span>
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

  if (!data.configured) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-slate-100">
              OpenRouter Usage
            </h2>
            <p className="text-xs text-slate-400">LLM credit balance, spend windows, and activity</p>
          </div>
        </div>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6">
          <h3 className="text-sm font-semibold text-slate-100">OpenRouter is not configured</h3>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            Mount an environment file via <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200">OPENROUTER_ENV_FILE</code>{" "}
            or set <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200">OPENROUTER_API_KEY</code>{" "}
            to monitor account credit balance, spend windows, free-model daily quota, and local daily snapshots.
            Optionally add a read-only <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200">OPENROUTER_MANAGEMENT_KEY</code>{" "}
            to unlock 30-day activity charts, per-model breakdowns, and multi-key spend tables.
          </p>
        </section>
      </div>
    );
  }

  const credits = data.credits;
  const keyInfo = data.key_info;
  const tone = credits ? balanceTone(credits.remaining_credits) : null;
  const keyLimitUsed =
    keyInfo && keyInfo.limit !== null && keyInfo.limit_remaining !== null
      ? Math.max(0, keyInfo.limit - keyInfo.limit_remaining)
      : null;
  const keyLimitPercent =
    keyInfo && keyInfo.limit && keyLimitUsed !== null
      ? Math.min(100, Math.round((keyLimitUsed / keyInfo.limit) * 100))
      : 0;
  const freeQuota = keyInfo?.free_model_daily_requests ?? null;
  const freeQuotaPct =
    freeQuota && freeQuota.limit > 0
      ? Math.min(100, Math.round((freeQuota.used / freeQuota.limit) * 100))
      : 0;
  const hasByok = Boolean(
    keyInfo &&
      (keyInfo.byok_usage > 0 ||
        keyInfo.byok_usage_daily > 0 ||
        keyInfo.byok_usage_weekly > 0 ||
        keyInfo.byok_usage_monthly > 0),
  );
  const zdrEnabledProviders = keyInfo?.data_policy
    ? Object.entries(keyInfo.data_policy.zdr_required)
        .filter(([, enabled]) => enabled)
        .map(([provider]) => provider)
    : [];
  const keyTypeLabel = keyInfo?.is_management_key
    ? "Management"
    : keyInfo?.is_provisioning_key
      ? "Provisioning"
      : "Standard";

  const activitySummary = data.activity_summary;
  const displayError = error || data.error;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-100">
                OpenRouter Usage
              </h2>
              {keyInfo?.label && (
                <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  {keyInfo.label}
                </span>
              )}
              {data.cached && (
                <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                  Cached
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Credit balance, spend tracking, and API policy · Updated{" "}
              {formatFetchedTime(data.fetched_at)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={data.web_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
          >
            Activity
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href="https://openrouter.ai/settings/credits"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
          >
            Add Credits
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {displayError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>OpenRouter error: {displayError}</span>
          </div>
        </div>
      )}

      {/* Warnings */}
      {data.warnings.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <div className="font-semibold">Some OpenRouter data could not be loaded:</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {data.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Top Summary Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Account Credit Balance */}
        <section
          aria-label="Account credit balance"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-100">Account Credit Balance</h3>
                {tone?.low && (
                  <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                    Low balance
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {credits
                  ? `${formatUsd(credits.total_usage)} spent of ${formatUsd(credits.total_credits)} purchased`
                  : "Account credit balance unavailable"}
              </p>
            </div>
            <span className={`font-mono text-2xl font-bold ${tone?.text ?? "text-slate-400"}`}>
              {credits ? formatUsd(credits.remaining_credits) : "—"}
            </span>
          </div>

          {credits && (
            <>
              <div className="mt-4 flex items-center justify-between text-[11px] text-slate-400">
                <span>Credit depletion</span>
                <span className="font-mono text-slate-300">{credits.used_percent.toFixed(1)}% used</span>
              </div>
              <div
                role="progressbar"
                aria-label="Credits used"
                aria-valuenow={Math.round(credits.used_percent)}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${tone?.bar ?? "bg-indigo-500"}`}
                  style={{ width: `${Math.min(100, Math.max(0, credits.used_percent))}%` }}
                />
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
                  <div className="text-[10px] text-slate-400">Total Purchased</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                    {formatUsd(credits.total_credits)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
                  <div className="text-[10px] text-slate-400">All-Time Spent</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                    {formatUsd(credits.total_usage)}
                  </div>
                </div>
              </div>
            </>
          )}

          {keyInfo && keyInfo.limit !== null && (
            <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  API Key Limit{keyInfo.limit_reset ? ` (${keyInfo.limit_reset})` : ""}
                </span>
                <span className="font-mono text-slate-200">
                  {keyLimitUsed !== null ? formatUsd(keyLimitUsed) : "—"} /{" "}
                  {formatUsd(keyInfo.limit)}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full ${
                    keyLimitPercent >= 90
                      ? "bg-rose-500"
                      : keyLimitPercent >= 70
                        ? "bg-amber-400"
                        : "bg-indigo-500"
                  }`}
                  style={{ width: `${keyLimitPercent}%` }}
                />
              </div>
            </div>
          )}
        </section>

        {/* Spend Windows & Free Quota */}
        <section
          aria-label="Spend windows and free quota"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-100">Spend Windows</h3>
            </div>
            {keyInfo && (
              <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                Active Key
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5">
              <div className="text-[10px] text-slate-400">Today</div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                {keyInfo ? formatUsd(keyInfo.usage_daily) : "—"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5">
              <div className="text-[10px] text-slate-400">This Week</div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                {keyInfo ? formatUsd(keyInfo.usage_weekly) : "—"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5">
              <div className="text-[10px] text-slate-400">This Month</div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                {keyInfo ? formatUsd(keyInfo.usage_monthly) : "—"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5">
              <div className="text-[10px] text-slate-400">All-Time</div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                {keyInfo ? formatUsd(keyInfo.usage) : "—"}
              </div>
            </div>
          </div>

          {hasByok && keyInfo && (
            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400">
              BYOK usage — Today:{" "}
              <span className="font-mono text-slate-200">{formatUsd(keyInfo.byok_usage_daily)}</span>{" "}
              · Week:{" "}
              <span className="font-mono text-slate-200">{formatUsd(keyInfo.byok_usage_weekly)}</span>{" "}
              · Month:{" "}
              <span className="font-mono text-slate-200">{formatUsd(keyInfo.byok_usage_monthly)}</span>{" "}
              · Total:{" "}
              <span className="font-mono text-slate-200">{formatUsd(keyInfo.byok_usage)}</span>
            </div>
          )}

          {freeQuota && (
            <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Free-Model Daily Quota</span>
                <span className="font-mono text-slate-200">
                  {freeQuota.used.toLocaleString()} / {freeQuota.limit.toLocaleString()} used (
                  {freeQuota.remaining.toLocaleString()} left)
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Free-model daily quota"
                aria-valuenow={freeQuotaPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                  style={{ width: `${freeQuotaPct}%` }}
                />
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 30-Day Activity & Model Breakdown (management key) */}
      {data.management_configured && data.daily_activity.length > 0 && activitySummary && (
        <section
          aria-label="30-day activity and model breakdown"
          className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-indigo-300" />
              <div>
                <h3 className="text-sm font-semibold text-slate-100">30-Day Activity</h3>
                <p className="text-xs text-slate-400">
                  {activitySummary.days_active} active day(s) grouped by UTC date and model
                </p>
              </div>
            </div>

            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
              {(
                [
                  ["usage", "Spend"],
                  ["requests", "Requests"],
                  ["tokens", "Tokens"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMetric(key)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    metric === key
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="text-[10px] text-slate-400">30d Spend</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                {formatUsd(activitySummary.total_usage)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="text-[10px] text-slate-400">Requests</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                {activitySummary.total_requests.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="text-[10px] text-slate-400">Total Tokens</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                {formatTokens(activitySummary.total_tokens)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                {formatTokens(activitySummary.total_prompt_tokens)} in ·{" "}
                {formatTokens(activitySummary.total_completion_tokens)} out
                {activitySummary.total_reasoning_tokens > 0
                  ? ` · ${formatTokens(activitySummary.total_reasoning_tokens)} think`
                  : ""}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="text-[10px] text-slate-400">Avg / Req</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                {formatUsd(activitySummary.avg_cost_per_request)}
              </div>
            </div>
          </div>

          {/* Interactive Bar Chart */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex h-36 items-end gap-1.5 overflow-x-auto pb-1">
              {data.daily_activity.map((day) => {
                const value = metricValue(day, metric);
                const heightPct =
                  maxDailyMetric > 0 ? Math.max(value > 0 ? 6 : 2, (value / maxDailyMetric) * 100) : 2;
                const isSelected = activeDayDetail?.date === day.date;
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setSelectedDay(day.date)}
                    onMouseEnter={() => setSelectedDay(day.date)}
                    aria-label={`${day.date}: ${formatMetricValue(value, metric)}`}
                    className="group flex h-full min-w-[14px] flex-1 flex-col items-center justify-end gap-1 focus:outline-none"
                  >
                    <div
                      className={`w-full rounded-t-md transition-all ${
                        isSelected
                          ? "bg-indigo-400"
                          : "bg-indigo-500/60 group-hover:bg-indigo-400/90"
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="font-mono text-[9px] text-slate-500">
                      {day.date.slice(5)}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeDayDetail && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5 text-[11px] text-slate-300">
                <span className="font-mono font-semibold text-indigo-300">
                  {activeDayDetail.date}
                </span>
                <div className="flex flex-wrap gap-3 font-mono">
                  <span>Spend: {formatUsd(activeDayDetail.usage)}</span>
                  <span>Req: {activeDayDetail.requests.toLocaleString()}</span>
                  <span>Prompt: {formatTokens(activeDayDetail.prompt_tokens)}</span>
                  <span>Completion: {formatTokens(activeDayDetail.completion_tokens)}</span>
                  {activeDayDetail.reasoning_tokens > 0 && (
                    <span>Reasoning: {formatTokens(activeDayDetail.reasoning_tokens)}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Model Breakdown Table */}
          {data.model_breakdown.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-200">Usage by Model</h4>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300">
                    <ArrowUpDown className="h-3 w-3 text-slate-500" />
                    <select
                      aria-label="Sort models"
                      value={modelSort}
                      onChange={(e) => setModelSort(e.target.value as ModelSortKey)}
                      className="bg-transparent text-xs text-slate-200 focus:outline-none"
                    >
                      <option value="usage">Spend</option>
                      <option value="requests">Requests</option>
                      <option value="tokens">Tokens</option>
                      <option value="model">Model</option>
                    </select>
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      type="search"
                      aria-label="Search models"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Filter models..."
                      className="w-44 rounded-lg border border-slate-700 bg-slate-950 py-1 pl-8 pr-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
                <table className="w-full border-collapse text-left text-xs text-slate-200">
                  <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Model</th>
                      <th className="px-3 py-2 font-semibold">Providers</th>
                      <th className="px-3 py-2 text-right font-semibold">Requests</th>
                      <th className="px-3 py-2 text-right font-semibold">Tokens</th>
                      <th className="px-3 py-2 text-right font-semibold">Spend</th>
                      <th className="px-3 py-2 font-semibold">Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {filteredModels.map((item) => (
                      <tr key={item.model} className="hover:bg-slate-900/50">
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-100">
                          {item.model}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {item.providers.map((provider) => (
                              <span
                                key={provider}
                                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
                              >
                                {provider}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-300">
                          {item.requests.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-300">
                          {formatTokens(item.total_tokens)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-100">
                          {formatUsd(item.usage)}
                        </td>
                        <td className="w-28 px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-indigo-500"
                                style={{
                                  width: `${Math.min(100, Math.max(0, item.share_percent))}%`,
                                }}
                              />
                            </div>
                            <span className="w-10 text-right font-mono text-[10px] text-slate-400">
                              {item.share_percent.toFixed(1)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Managed API Keys Table */}
      {data.managed_keys.length > 0 && (
        <section
          aria-label="API keys"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="mb-3 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-100">API Keys</h3>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
            <table className="w-full border-collapse text-left text-xs text-slate-200">
              <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-semibold">Name / Label</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Today</th>
                  <th className="px-3 py-2 text-right font-semibold">Week</th>
                  <th className="px-3 py-2 text-right font-semibold">Month</th>
                  <th className="px-3 py-2 text-right font-semibold">All-Time</th>
                  <th className="px-3 py-2 text-right font-semibold">Limit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {data.managed_keys.map((k, idx) => (
                  <tr key={`${k.label || k.name || idx}`} className="hover:bg-slate-900/50">
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-100">{k.name || "Unnamed key"}</div>
                      {k.label && (
                        <div className="font-mono text-[10px] text-slate-500">{k.label}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          k.disabled
                            ? "border-slate-700 bg-slate-800 text-slate-400"
                            : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {k.disabled ? "Disabled" : "Active"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300">
                      {formatUsd(k.usage_daily)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300">
                      {formatUsd(k.usage_weekly)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-200">
                      {formatUsd(k.usage_monthly)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-slate-100">
                      {formatUsd(k.usage)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-400">
                      {k.limit !== null ? formatUsd(k.limit) : "Unlimited"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Local Spend History & Key Policy */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section
          aria-label="Local spend history"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-100">Local Spend History</h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Daily UTC snapshots stored locally in SQLite
          </p>

          {data.snapshots.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-4 text-center text-xs text-slate-500">
              No snapshots recorded yet.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
              <table className="w-full border-collapse text-left text-xs text-slate-200">
                <thead className="border-b border-slate-800 bg-slate-900/90 text-[11px] text-slate-400">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Date (UTC)</th>
                    <th className="px-3 py-2 text-right font-semibold">Remaining</th>
                    <th className="px-3 py-2 text-right font-semibold">Day</th>
                    <th className="px-3 py-2 text-right font-semibold">Month</th>
                    <th className="px-3 py-2 text-right font-semibold">All-Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {[...data.snapshots].reverse().map((snap) => (
                    <tr key={snap.date_utc} className="hover:bg-slate-900/50">
                      <td className="px-3 py-1.5 font-mono text-[11px] text-slate-200">
                        {snap.date_utc}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-emerald-300">
                        {formatUsd(snap.remaining_credits)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-slate-300">
                        {formatUsd(snap.usage_daily)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-slate-300">
                        {formatUsd(snap.usage_monthly)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-slate-400">
                        {formatUsd(snap.total_usage ?? snap.key_usage_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.snapshots.length === 1 && (
            <p className="mt-2.5 text-[11px] text-slate-500">
              First snapshot recorded today. Additional days will accumulate automatically as the
              dashboard loads or refreshes.
            </p>
          )}
        </section>

        <section
          aria-label="Key and data policy"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-100">Key & Data Policy</h3>
          </div>
          {!keyInfo ? (
            <p className="mt-3 text-xs text-slate-500">Key metadata unavailable.</p>
          ) : (
            <dl className="mt-3 divide-y divide-slate-800/80 text-xs">
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-400">Key Label</dt>
                <dd className="font-mono text-slate-200">{keyInfo.label || "—"}</dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-400">Tier / Type</dt>
                <dd className="flex items-center gap-1.5">
                  <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200">
                    {keyInfo.is_free_tier ? "Free tier" : "Paid tier"}
                  </span>
                  <span className="rounded-full border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-200">
                    {keyTypeLabel}
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-400">Expires</dt>
                <dd className="font-mono text-slate-200">{keyInfo.expires_at || "Never"}</dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-400">Allowed Regions</dt>
                <dd className="text-slate-200">
                  {keyInfo.allowed_data_regions.length > 0
                    ? keyInfo.allowed_data_regions.join(", ")
                    : "Default"}
                </dd>
              </div>
              {keyInfo.data_policy && (
                <>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-slate-400">Paid-Model Training Opt-Out</dt>
                    <dd
                      className={
                        keyInfo.data_policy.paid_model_training_disabled
                          ? "font-medium text-emerald-300"
                          : "font-medium text-amber-300"
                      }
                    >
                      {keyInfo.data_policy.paid_model_training_disabled === null
                        ? "—"
                        : keyInfo.data_policy.paid_model_training_disabled
                          ? "Disabled (opted out)"
                          : "Allowed"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-slate-400">Free-Model Training Opt-Out</dt>
                    <dd
                      className={
                        keyInfo.data_policy.free_model_training_disabled
                          ? "font-medium text-emerald-300"
                          : "font-medium text-amber-300"
                      }
                    >
                      {keyInfo.data_policy.free_model_training_disabled === null
                        ? "—"
                        : keyInfo.data_policy.free_model_training_disabled
                          ? "Disabled (opted out)"
                          : "Allowed"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-slate-400">ZDR Enforced Providers</dt>
                    <dd className="text-slate-200">
                      {zdrEnabledProviders.length > 0 ? zdrEnabledProviders.join(", ") : "None"}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          )}
        </section>
      </div>

      {/* Optional Management Key Hint */}
      {!data.management_configured && (
        <section
          aria-label="Unlock detailed activity"
          className="rounded-2xl border border-indigo-500/25 bg-indigo-500/5 p-4 text-xs text-slate-300"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-300" />
              <div className="space-y-1">
                <h3 className="font-semibold text-indigo-200">Unlock Detailed Activity</h3>
                <p className="leading-relaxed text-slate-400">
                  Add an optional read-only{" "}
                  <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200">
                    OPENROUTER_MANAGEMENT_KEY
                  </code>{" "}
                  to enable 30-day daily spend/request/token charts, per-model provider breakdowns,
                  and multi-key spend tracking.
                </p>
              </div>
            </div>
            <a
              href="https://openrouter.ai/settings/keys"
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/20"
            >
              Manage Keys
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </section>
      )}
    </div>
  );
}
