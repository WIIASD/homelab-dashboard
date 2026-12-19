import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Box,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FolderOpen,
  Layers,
  Lock,
  RotateCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { fetchPortainerStackDetail, redeployPortainerStack } from "../api";
import type {
  PortainerStackDetailResponse,
  PortainerStackSummary,
  StackSummaryCounts,
} from "../types";
import { StatusBanner } from "./StatusBanner";

type StackFilter = "all" | "active" | "inactive";

interface PortainerStacksViewProps {
  stacks: PortainerStackSummary[];
  summary: StackSummaryCounts;
  loading: boolean;
  configured: boolean;
  error: string | null;
  selectedStackId: number | null;
  onSelectStack: (stackId: number | null) => void;
  onInspectContainer: (containerId: string) => void;
  onStackRedeployed?: () => void;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  return Number.isNaN(dt.getTime()) ? iso : dt.toLocaleString();
}

export function PortainerStacksView({
  stacks,
  summary,
  loading,
  configured,
  error,
  selectedStackId,
  onSelectStack,
  onInspectContainer,
  onStackRedeployed,
}: PortainerStacksViewProps) {
  const [filter, setFilter] = useState<StackFilter>("all");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<PortainerStackDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [copiedCompose, setCopiedCompose] = useState(false);
  const [redeployConfirm, setRedeployConfirm] = useState(false);
  const [redeployBusy, setRedeployBusy] = useState(false);
  const [redeployNotice, setRedeployNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const loadStackDetail = (stackId: number) => {
    setDetailLoading(true);
    setDetailError(null);
    fetchPortainerStackDetail(stackId)
      .then((data) => setDetail(data))
      .catch((err) => {
        setDetail(null);
        setDetailError(err instanceof Error ? err.message : "Failed to load stack details");
      })
      .finally(() => setDetailLoading(false));
  };

  useEffect(() => {
    setRedeployConfirm(false);
    setRedeployNotice(null);
    if (selectedStackId === null) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    fetchPortainerStackDetail(selectedStackId)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : "Failed to load stack details");
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedStackId]);

  const handleRedeploy = async (stackId: number, pullImage: boolean) => {
    setRedeployConfirm(false);
    setRedeployBusy(true);
    setRedeployNotice(null);
    try {
      const res = await redeployPortainerStack(stackId, pullImage);
      setRedeployNotice({ tone: "ok", text: res.message });
      loadStackDetail(stackId);
      onStackRedeployed?.();
    } catch (err) {
      setRedeployNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to redeploy stack",
      });
    } finally {
      setRedeployBusy(false);
    }
  };

  const filteredStacks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stacks.filter((stack) => {
      if (filter !== "all" && stack.status !== filter) return false;
      if (!q) return true;
      const hay = [stack.name, stack.entry_point, ...stack.container_names]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [stacks, filter, search]);

  const handleCopyCompose = async () => {
    if (!detail?.compose_content) return;
    try {
      await navigator.clipboard.writeText(detail.compose_content);
      setCopiedCompose(true);
      window.setTimeout(() => setCopiedCompose(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (selectedStackId !== null) {
    const stack = detail?.stack;
    const hasLocalOnlyImage =
      stack?.name === "homelab-dashboard" ||
      Boolean(
        detail?.services.some(
          (svc) => Boolean(svc.build) || Boolean(svc.image && svc.image.startsWith("local/")),
        ),
      );
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectStack(null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Stacks
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {stack && !redeployConfirm && (
              <button
                type="button"
                onClick={() => setRedeployConfirm(true)}
                disabled={redeployBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-100 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <RotateCw className={`h-3.5 w-3.5 ${redeployBusy ? "animate-spin" : ""}`} />
                {redeployBusy ? "Pulling & redeploying..." : "Pull & Redeploy"}
              </button>
            )}

            {stack?.portainer_url && (
              <a
                href={stack.portainer_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
              >
                Open Stack in Portainer
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>

        {redeployConfirm && stack && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            <span>
              Pull latest images and redeploy <span className="font-semibold">{stack.name}</span>?
              {stack.name === "homelab-dashboard" && " (May briefly interrupt dashboard UI)"}
              {hasLocalOnlyImage &&
                " (Local-only images cannot be pulled from a remote registry.)"}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleRedeploy(stack.id, true)}
                disabled={redeployBusy}
                className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setRedeployConfirm(false)}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {redeployNotice && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
              redeployNotice.tone === "ok"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/35 bg-rose-500/10 text-rose-200"
            }`}
          >
            <span>{redeployNotice.text}</span>
            <button
              type="button"
              onClick={() => setRedeployNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-0.5 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {detailLoading ? (
          <div className="space-y-3">
            <div className="h-24 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-48 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-64 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        ) : detailError ? (
          <StatusBanner tone="warning" title="Could not load stack details" message={detailError} />
        ) : detail && stack ? (
          <>
            {/* Stack Header */}
            <section className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Layers className="h-5 w-5 text-indigo-400" />
                    <h3 className="text-xl font-semibold tracking-tight text-slate-100">
                      {stack.name}
                    </h3>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                        stack.status === "active"
                          ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                          : "border-slate-700 bg-slate-800 text-slate-400"
                      }`}
                    >
                      {stack.status}
                    </span>
                    <span className="rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                      {stack.stack_type === 1 ? "Swarm" : "Compose"}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-slate-400">
                    Entry point: {stack.entry_point} · ID #{stack.id}
                    {stack.updated_at ? ` · Updated ${formatDate(stack.updated_at)}` : ""}
                    {stack.created_at && !stack.updated_at
                      ? ` · Created ${formatDate(stack.created_at)}`
                      : ""}
                  </p>
                </div>

                <span className="rounded-full border border-slate-700 px-2.5 py-1 text-[11px] text-slate-400">
                  Edit Compose in Portainer
                </span>
              </div>
            </section>

            {/* Linked Containers */}
            <section className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 space-y-3">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Box className="h-4 w-4 text-indigo-400" />
                Linked Containers ({detail.containers.length})
              </h4>

              {detail.containers.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No containers currently deployed for this stack.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {detail.containers.map((ctr) => (
                    <div
                      key={ctr.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-slate-100">
                            {ctr.name}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] capitalize ${
                              ctr.needs_attention
                                ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                : ctr.state === "running"
                                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                                  : "border-slate-700 bg-slate-800 text-slate-400"
                            }`}
                          >
                            {ctr.health ?? ctr.state}
                          </span>
                        </div>
                        <p className="truncate font-mono text-[10px] text-slate-400">
                          {ctr.status}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInspectContainer(ctr.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
                      >
                        <Terminal className="h-3 w-3" />
                        Logs &amp; Config
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Services & Path Mappings */}
            <section className="space-y-3">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <FolderOpen className="h-4 w-4 text-indigo-400" />
                Services &amp; Path Mappings ({detail.services.length})
              </h4>

              {detail.services.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-xs text-slate-500">
                  No service definitions parsed from this stack file.
                </div>
              ) : (
                detail.services.map((svc) => (
                  <article
                    key={svc.name}
                    className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h5 className="text-sm font-semibold text-slate-100">
                          {svc.name}
                          {svc.container_name && svc.container_name !== svc.name && (
                            <span className="ml-2 font-mono text-xs font-normal text-slate-400">
                              ({svc.container_name})
                            </span>
                          )}
                        </h5>
                        <p className="font-mono text-[11px] text-slate-400">
                          {svc.image ?? (svc.build ? `build: ${svc.build}` : "—")}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        {svc.restart && (
                          <span className="rounded-md border border-slate-700 bg-slate-950/60 px-2 py-0.5 font-mono text-slate-300">
                            restart: {svc.restart}
                          </span>
                        )}
                        {svc.network_mode && (
                          <span className="rounded-md border border-slate-700 bg-slate-950/60 px-2 py-0.5 font-mono text-slate-300">
                            net: {svc.network_mode}
                          </span>
                        )}
                        {svc.ports.map((p) => (
                          <span
                            key={p}
                            className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-indigo-200"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>

                    {svc.volumes.length > 0 ? (
                      <div className="overflow-x-auto rounded-xl border border-slate-800">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-950/70 text-[10px] uppercase tracking-wider text-slate-400">
                            <tr>
                              <th className="px-3 py-2 font-medium">Host / Source</th>
                              <th className="px-3 py-2 font-medium">Container Path</th>
                              <th className="px-3 py-2 font-medium">Type</th>
                              <th className="px-3 py-2 font-medium">Mode</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/80 bg-slate-900/40 font-mono text-[11px]">
                            {svc.volumes.map((vol, idx) => (
                              <tr key={`${vol.source}-${vol.destination}-${idx}`}>
                                <td className="break-all px-3 py-2 text-slate-200">
                                  {vol.source || "(anonymous)"}
                                </td>
                                <td className="break-all px-3 py-2 text-indigo-200">
                                  {vol.destination}
                                </td>
                                <td className="px-3 py-2 text-slate-400">{vol.type}</td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                                      vol.rw
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : "bg-amber-500/15 text-amber-300"
                                    }`}
                                  >
                                    {vol.rw ? "rw" : "ro"}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500">No volume mounts defined.</p>
                    )}
                  </article>
                ))
              )}
            </section>

            {/* Portainer Stack Environment Variables */}
            {detail.env.length > 0 && (
              <section className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 space-y-3">
                <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Lock className="h-4 w-4 text-amber-400" />
                  Portainer Stack Environment ({detail.env.length})
                </h4>
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/70 text-[10px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-3 py-2 font-medium">Key</th>
                        <th className="px-3 py-2 font-medium">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80 font-mono text-[11px]">
                      {detail.env.map((e) => (
                        <tr key={e.name}>
                          <td className="px-3 py-1.5 text-slate-200">{e.name}</td>
                          <td className="break-all px-3 py-1.5">
                            {e.masked ? (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                                <Lock className="h-2.5 w-2.5" />
                                {e.value}
                              </span>
                            ) : (
                              <span className="text-slate-400">{e.value || '""'}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Compose YAML Viewer */}
            <section className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <FileCode2 className="h-4 w-4 text-indigo-400" />
                  {stack.entry_point}
                </h4>
                <button
                  type="button"
                  onClick={handleCopyCompose}
                  disabled={!detail.compose_content}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  {copiedCompose ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy YAML
                    </>
                  )}
                </button>
              </div>

              {detail.masked_secret_count > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {detail.masked_secret_count} sensitive env value(s) masked — open in Portainer
                    to view or edit.
                  </span>
                </div>
              )}

              {detail.compose_content ? (
                <pre className="max-h-[32rem] overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-200">
                  {detail.compose_content}
                </pre>
              ) : (
                <p className="text-xs text-slate-500">Compose file content unavailable.</p>
              )}
            </section>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["all", `All (${summary.total})`],
            ["active", `Active (${summary.active})`],
            ["inactive", `Inactive (${summary.inactive})`],
          ] as Array<[StackFilter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              filter === key
                ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}

        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter stacks or containers..."
            aria-label="Filter stacks"
            className="w-full rounded-xl border border-slate-800 bg-slate-900/90 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {error && (
        <StatusBanner
          tone={configured ? "warning" : "info"}
          title={configured ? "Portainer stacks unavailable" : "Portainer not configured"}
          message={error}
        />
      )}

      {loading ? (
        <div className="grid gap-3 md:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50"
            />
          ))}
        </div>
      ) : filteredStacks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-10 text-center">
          <p className="text-sm font-medium text-slate-300">No stacks match your filter</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filteredStacks.map((stack) => (
            <article
              key={stack.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 transition hover:border-slate-700"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Layers className="h-4 w-4 shrink-0 text-indigo-400" />
                    <button
                      type="button"
                      onClick={() => onSelectStack(stack.id)}
                      className="truncate text-sm font-semibold text-slate-100 hover:text-indigo-300"
                    >
                      {stack.name}
                    </button>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${
                        stack.status === "active"
                          ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                          : "border-slate-700 bg-slate-800 text-slate-400"
                      }`}
                    >
                      {stack.status}
                    </span>
                    <span className="rounded-full border border-slate-700/80 bg-slate-950/60 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                      {stack.stack_type === 1 ? "Swarm" : "Compose"}
                    </span>
                    {stack.env_count > 0 && (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-200">
                        {stack.env_count} env
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-slate-400">
                  {stack.container_count > 0
                    ? `${stack.running_count}/${stack.container_count} running`
                    : "No containers"}
                  {" · "}
                  <span className="font-mono text-slate-500">{stack.entry_point}</span>
                </p>

                {stack.container_names.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {stack.container_names.map((cname) => (
                      <span
                        key={cname}
                        className="rounded-md border border-slate-800 bg-slate-950/70 px-2 py-0.5 font-mono text-[10px] text-slate-300"
                      >
                        {cname}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
                <span className="font-mono text-[10px] text-slate-500">ID #{stack.id}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectStack(stack.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
                  >
                    <FileCode2 className="h-3 w-3" />
                    Details
                  </button>
                  {stack.portainer_url && (
                    <a
                      href={stack.portainer_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${stack.name} stack in Portainer`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-indigo-200"
                    >
                      Portainer
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
