import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  LayoutGrid,
  List,
  Lock,
  LockOpen,
  Plus,
  Power,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  createProxyHost,
  deleteProxyHost,
  fetchProxyOptions,
  toggleProxyHost,
  updateProxyHost,
} from "../api";
import type {
  NpmAccessListOption,
  NpmCertificateOption,
  ProxyHost,
  ProxyHostWritePayload,
  ProxyMetadataUpdate,
} from "../types";
import { ProxyEditModal } from "./ProxyEditModal";
import { ProxyHostModal } from "./ProxyHostModal";
import { StatusBanner } from "./StatusBanner";

type StatusFilter = "all" | "pinned" | "https" | "disabled";
type PendingConfirm = { id: number; action: "disable" | "delete" } | null;

interface ProxyDirectoryProps {
  proxies: ProxyHost[];
  loading: boolean;
  configured: boolean;
  error: string | null;
  searchQuery: string;
  cached: boolean;
  fetchedAt: string | null;
  npmBaseUrl?: string | null;
  onUpdateMeta: (proxyId: number, payload: ProxyMetadataUpdate) => Promise<void>;
  onReloadProxies: () => Promise<void>;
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

function extractHostname(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function ProxyDirectory({
  proxies,
  loading,
  configured,
  error,
  searchQuery,
  cached,
  fetchedAt,
  npmBaseUrl,
  onUpdateMeta,
  onReloadProxies,
}: ProxyDirectoryProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [editingMetaProxy, setEditingMetaProxy] = useState<ProxyHost | null>(null);
  const [hostModal, setHostModal] = useState<{ mode: "create" | "edit"; proxy?: ProxyHost } | null>(
    null,
  );
  const [certs, setCerts] = useState<NpmCertificateOption[]>([]);
  const [acls, setAcls] = useState<NpmAccessListOption[]>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const npmHostname = useMemo(() => extractHostname(npmBaseUrl), [npmBaseUrl]);

  const isNpmSelf = (proxy: ProxyHost) =>
    Boolean(npmHostname && proxy.domain_names.some((d) => d.toLowerCase() === npmHostname));

  const openHostModal = async (mode: "create" | "edit", proxy?: ProxyHost) => {
    setHostModal({ mode, proxy });
    try {
      const opts = await fetchProxyOptions();
      setCerts(opts.certificates);
      setAcls(opts.access_lists);
    } catch {
      // Keep existing options if fetch fails temporarily
    }
  };

  const handleSaveHost = async (payload: ProxyHostWritePayload, proxyId?: number) => {
    if (proxyId !== undefined) {
      await updateProxyHost(proxyId, payload);
      setNotice({ tone: "ok", text: `Updated proxy host ${payload.domain_names[0]}.` });
    } else {
      await createProxyHost(payload);
      setNotice({ tone: "ok", text: `Created proxy host ${payload.domain_names[0]}.` });
    }
    await onReloadProxies();
  };

  const handleToggle = async (proxy: ProxyHost, enable: boolean) => {
    setPendingConfirm(null);
    setBusyId(proxy.id);
    setNotice(null);
    try {
      await toggleProxyHost(proxy.id, enable);
      setNotice({
        tone: "ok",
        text: `${proxy.domain_names[0]} ${enable ? "enabled" : "disabled"}.`,
      });
      await onReloadProxies();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to toggle proxy host",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (proxy: ProxyHost) => {
    setPendingConfirm(null);
    setBusyId(proxy.id);
    setNotice(null);
    try {
      await deleteProxyHost(proxy.id);
      setNotice({ tone: "ok", text: `Deleted proxy host ${proxy.domain_names[0]}.` });
      await onReloadProxies();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to delete proxy host",
      });
    } finally {
      setBusyId(null);
    }
  };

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!configured || Boolean(error)}
            onClick={() => openHostModal("create")}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Proxy
          </button>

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
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
            notice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="rounded p-0.5 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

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
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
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
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((proxy) => {
            const dot = statusDot(proxy);
            const target = `${proxy.forward_scheme}://${proxy.forward_host}:${proxy.forward_port}`;
            const title = proxy.display_name || proxy.domain_names[0] || `Host #${proxy.id}`;
            const confirming = pendingConfirm?.id === proxy.id ? pendingConfirm.action : null;
            const busy = busyId === proxy.id;
            const selfHost = isNpmSelf(proxy);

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
                    {confirming ? (
                      <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-amber-200">
                          {confirming === "delete" ? "Delete?" : "Disable?"}
                          {selfHost ? " (Controls NPM itself!)" : ""}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              confirming === "delete"
                                ? handleDelete(proxy)
                                : handleToggle(proxy, false)
                            }
                            className="rounded-md bg-rose-600 px-2 py-0.5 font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingConfirm(null)}
                            className="rounded-md border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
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

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => openHostModal("edit", proxy)}
                            aria-label={`Edit proxy ${title}`}
                            title="Edit NPM proxy settings"
                            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-indigo-200"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMetaProxy(proxy)}
                            aria-label={`Label ${title}`}
                            title="Edit local label / category"
                            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                          >
                            <Tag className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              proxy.enabled
                                ? setPendingConfirm({ id: proxy.id, action: "disable" })
                                : handleToggle(proxy, true)
                            }
                            aria-label={proxy.enabled ? `Disable ${title}` : `Enable ${title}`}
                            title={proxy.enabled ? "Disable proxy host" : "Enable proxy host"}
                            className={`rounded-md p-1.5 transition disabled:opacity-40 ${
                              proxy.enabled
                                ? "text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                                : "text-emerald-400 hover:bg-emerald-500/15"
                            }`}
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPendingConfirm({ id: proxy.id, action: "delete" })}
                            aria-label={`Delete ${title}`}
                            title="Delete proxy host"
                            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/75">
          <table className="w-full min-w-[700px] text-left text-xs">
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
                const confirming = pendingConfirm?.id === proxy.id ? pendingConfirm.action : null;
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
                      {confirming ? (
                        <div className="flex justify-end gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              confirming === "delete"
                                ? handleDelete(proxy)
                                : handleToggle(proxy, false)
                            }
                            className="rounded-md bg-rose-600 px-2 py-0.5 font-medium text-white"
                          >
                            Confirm {confirming}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingConfirm(null)}
                            className="rounded-md border border-slate-700 px-2 py-0.5 text-slate-300"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openHostModal("edit", proxy)}
                            aria-label={`Edit proxy ${title}`}
                            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-indigo-200"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMetaProxy(proxy)}
                            aria-label={`Label ${title}`}
                            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                          >
                            <Tag className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              proxy.enabled
                                ? setPendingConfirm({ id: proxy.id, action: "disable" })
                                : handleToggle(proxy, true)
                            }
                            aria-label={proxy.enabled ? `Disable ${title}` : `Enable ${title}`}
                            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingConfirm({ id: proxy.id, action: "delete" })}
                            aria-label={`Delete ${title}`}
                            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editingMetaProxy && (
        <ProxyEditModal
          proxy={editingMetaProxy}
          onClose={() => setEditingMetaProxy(null)}
          onSave={onUpdateMeta}
        />
      )}

      {hostModal && (
        <ProxyHostModal
          mode={hostModal.mode}
          proxy={hostModal.proxy}
          certificates={certs}
          accessLists={acls}
          onClose={() => setHostModal(null)}
          onSubmit={handleSaveHost}
        />
      )}
    </section>
  );
}
