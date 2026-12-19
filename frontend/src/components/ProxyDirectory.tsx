import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  LayoutGrid,
  List,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Star,
} from "lucide-react";
import type { ProxyHost, ProxyMetadataUpdate } from "../types";
import { ProxyEditModal } from "./ProxyEditModal";
import { StatusBanner } from "./StatusBanner";

type StatusFilter = "all" | "pinned" | "https" | "disabled";

interface ProxyDirectoryProps {
  proxies: ProxyHost[];
  loading: boolean;
  configured: boolean;
  error: string | null;
  searchQuery: string;
  cached: boolean;
  fetchedAt: string | null;
  onUpdateMeta: (proxyId: number, payload: ProxyMetadataUpdate) => Promise<void>;
  onQuickTask: (proxy: ProxyHost) => void;
}

function formatSslBadge(proxy: ProxyHost) {
  if (!proxy.ssl_enabled) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-400">
        <LockOpen className="h-3 w-3" />
        HTTP
      </span>
    );
  }
  const days = proxy.cert_days_remaining;
  if (days !== null && days < 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
        <Lock className="h-3 w-3" />
        Expired
      </span>
    );
  }
  if (days !== null && days < 14) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
        <Lock className="h-3 w-3" />
        {days}d left
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
      <Lock className="h-3 w-3" />
      {days !== null ? `TLS · ${days}d` : "HTTPS"}
    </span>
  );
}

function statusDot(proxy: ProxyHost) {
  if (!proxy.enabled) {
    return { cls: "bg-slate-500", label: "Disabled" };
  }
  if (proxy.online === false || proxy.nginx_error) {
    return { cls: "bg-rose-500", label: proxy.nginx_error || "Offline" };
  }
  return { cls: "bg-emerald-400", label: "Active" };
}

export function ProxyDirectory({
  proxies,
  loading,
  configured,
  error,
  searchQuery,
  cached,
  fetchedAt,
  onUpdateMeta,
  onQuickTask,
}: ProxyDirectoryProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [editingProxy, setEditingProxy] = useState<ProxyHost | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    proxies.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [proxies]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return proxies.filter((p) => {
      if (statusFilter === "pinned" && !p.pinned) return false;
      if (statusFilter === "https" && !p.ssl_enabled) return false;
      if (statusFilter === "disabled" && p.enabled) return false;
      if (categoryFilter && p.category !== categoryFilter) return false;

      if (!q) return true;
      const haystack = [
        ...p.domain_names,
        p.forward_host,
        String(p.forward_port),
        `${p.forward_scheme}://${p.forward_host}:${p.forward_port}`,
        p.display_name ?? "",
        p.category ?? "",
        p.notes ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [proxies, searchQuery, statusFilter, categoryFilter]);

  const handleCopyTarget = async (proxy: ProxyHost) => {
    const target = `${proxy.forward_scheme}://${proxy.forward_host}:${proxy.forward_port}`;
    try {
      await navigator.clipboard.writeText(target);
      setCopiedId(proxy.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // clipboard API unavailable in insecure context
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">
            Proxy Directory
            <span className="ml-2 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300">
              {filtered.length}
              {filtered.length !== proxies.length ? ` / ${proxies.length}` : ""}
            </span>
          </h2>
          {fetchedAt && (
            <p className="text-xs text-slate-400">
              Synced {new Date(fetchedAt).toLocaleTimeString()}
              {cached ? " (cached)" : ""}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("cards")}
            aria-label="Cards view"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
              viewMode === "cards"
                ? "bg-slate-800 text-slate-100 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Cards
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            aria-label="Table view"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
              viewMode === "table"
                ? "bg-slate-800 text-slate-100 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <List className="h-3.5 w-3.5" />
            Table
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ["all", "All"],
            ["pinned", "Pinned"],
            ["https", "HTTPS"],
            ["disabled", "Disabled"],
          ] as Array<[StatusFilter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              statusFilter === key
                ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-200"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}

        {categories.length > 0 && <span className="mx-1 h-4 w-px bg-slate-800" />}

        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter((prev) => (prev === cat ? null : cat))}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              categoryFilter === cat
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {error && (
        <StatusBanner
          tone={configured ? "warning" : "info"}
          title={
            configured ? "Nginx Proxy Manager unreachable" : "Nginx Proxy Manager not configured"
          }
          message={error}
        />
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-2xl border border-slate-800/80 bg-slate-900/50"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-300">No proxy hosts match your filter</p>
          <p className="mt-1 text-xs text-slate-500">
            Try clearing your search query or switching status filters.
          </p>
        </div>
      ) : viewMode === "cards" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {filtered.map((proxy) => {
            const dot = statusDot(proxy);
            const target = `${proxy.forward_scheme}://${proxy.forward_host}:${proxy.forward_port}`;
            const title = proxy.display_name || proxy.domain_names[0] || `Host #${proxy.id}`;
            return (
              <article
                key={proxy.id}
                className="group flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 transition hover:border-slate-700 hover:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${dot.cls}`}
                          title={dot.label}
                        />
                        <a
                          href={proxy.primary_url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate text-sm font-semibold text-slate-100 hover:text-indigo-300"
                        >
                          {title}
                        </a>
                        <ExternalLink className="h-3 w-3 shrink-0 text-slate-500 opacity-0 transition group-hover:opacity-100" />
                      </div>
                      {proxy.display_name && (
                        <a
                          href={proxy.primary_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 block truncate font-mono text-xs text-indigo-300/90 hover:underline"
                        >
                          {proxy.domain_names[0]}
                        </a>
                      )}
                      {proxy.domain_names.length > 1 && (
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                          +{proxy.domain_names.slice(1).join(", ")}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onUpdateMeta(proxy.id, { pinned: !proxy.pinned })}
                      aria-label={proxy.pinned ? `Unpin ${title}` : `Pin ${title}`}
                      className={`rounded-lg p-1.5 transition ${
                        proxy.pinned
                          ? "bg-amber-500/15 text-amber-400"
                          : "text-slate-500 hover:bg-slate-800 hover:text-amber-300"
                      }`}
                    >
                      <Star className={`h-4 w-4 ${proxy.pinned ? "fill-current" : ""}`} />
                    </button>
                  </div>

                  {proxy.notes && (
                    <p className="mt-2 line-clamp-2 text-xs text-slate-400">{proxy.notes}</p>
                  )}
                </div>

                <div className="mt-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {formatSslBadge(proxy)}
                    {!proxy.enabled && (
                      <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                        Disabled
                      </span>
                    )}
                    {proxy.category && (
                      <span className="rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                        {proxy.category}
                      </span>
                    )}
                    {proxy.access_list_name && (
                      <span className="rounded-full border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-300">
                        ACL: {proxy.access_list_name}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
                    <button
                      type="button"
                      onClick={() => handleCopyTarget(proxy)}
                      title="Copy forward address"
                      className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-slate-950/70 px-2 py-1 font-mono text-[11px] text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
                    >
                      <span className="truncate">{target}</span>
                      {copiedId === proxy.id ? (
                        <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0 text-slate-500" />
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onQuickTask(proxy)}
                        title="Create action item for this service"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-indigo-200"
                      >
                        <Plus className="h-3 w-3" />
                        Task
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingProxy(proxy)}
                        aria-label={`Edit ${title}`}
                        className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/75">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Domain</th>
                <th className="px-3 py-2.5">Target</th>
                <th className="px-3 py-2.5">SSL</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((proxy) => {
                const dot = statusDot(proxy);
                const target = `${proxy.forward_scheme}://${proxy.forward_host}:${proxy.forward_port}`;
                const title = proxy.display_name || proxy.domain_names[0] || `Host #${proxy.id}`;
                return (
                  <tr key={proxy.id} className="transition hover:bg-slate-800/40">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onUpdateMeta(proxy.id, { pinned: !proxy.pinned })}
                          aria-label={proxy.pinned ? `Unpin ${title}` : `Pin ${title}`}
                          className={
                            proxy.pinned
                              ? "text-amber-400"
                              : "text-slate-600 hover:text-amber-300"
                          }
                        >
                          <Star className={`h-3.5 w-3.5 ${proxy.pinned ? "fill-current" : ""}`} />
                        </button>
                        <div className="min-w-0">
                          <a
                            href={proxy.primary_url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono font-medium text-indigo-300 hover:underline"
                          >
                            {proxy.domain_names[0]}
                          </a>
                          {proxy.display_name && (
                            <span className="ml-2 text-slate-400">{proxy.display_name}</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => handleCopyTarget(proxy)}
                        className="inline-flex items-center gap-1.5 font-mono text-slate-300 hover:text-slate-100"
                      >
                        {target}
                        {copiedId === proxy.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-500" />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-2.5">{formatSslBadge(proxy)}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-slate-300">
                        <span className={`h-2 w-2 rounded-full ${dot.cls}`} />
                        {dot.label}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onQuickTask(proxy)}
                          className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
                        >
                          + Task
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingProxy(proxy)}
                          aria-label={`Edit ${title}`}
                          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editingProxy && (
        <ProxyEditModal
          proxy={editingProxy}
          onClose={() => setEditingProxy(null)}
          onSave={onUpdateMeta}
        />
      )}
    </section>
  );
}
