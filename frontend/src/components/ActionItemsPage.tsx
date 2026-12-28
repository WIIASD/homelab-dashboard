import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  CircleDot,
  ExternalLink,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  addTrackedIssueRepo,
  fetchAvailableGitHubRepos,
  fetchIssueDetail,
  removeTrackedIssueRepo,
} from "../api";
import type {
  ActionItem,
  ActionItemDetailResponse,
  AvailableGitHubRepo,
  IssueLabel,
  TrackedIssueRepoStatus,
} from "../types";
import { MarkdownView } from "./MarkdownView";
import { StatusBanner } from "./StatusBanner";

interface ActionItemsPageProps {
  items: ActionItem[];
  labels: IssueLabel[];
  loading: boolean;
  configured: boolean;
  repo: string | null;
  repoUrl: string | null;
  error: string | null;
  stateFilter: "open" | "closed";
  selectedLabels: string[];
  issueQuery: string;
  selectedIssueNumber: number | null;
  highlightedCommentId?: number | null;
  trackedRepos?: TrackedIssueRepoStatus[];
  activeRepoSlug?: string | null;
  refreshing: boolean;
  onSelectRepo?: (slug: string | null) => void;
  onReposChanged?: (nextSlug?: string | null) => void | Promise<void>;
  onStateFilterChange: (state: "open" | "closed") => void;
  onLabelsFilterChange: (labels: string[]) => void;
  onIssueQueryChange: (q: string) => void;
  onSelectIssue: (number: number | null) => void;
  onRefresh: () => void;
}

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays}d ago`;
}

function formatDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString();
}

export function ActionItemsPage({
  items,
  labels,
  loading,
  configured,
  repo,
  repoUrl,
  error,
  stateFilter,
  selectedLabels,
  issueQuery,
  selectedIssueNumber,
  highlightedCommentId = null,
  trackedRepos = [],
  activeRepoSlug = null,
  refreshing,
  onSelectRepo,
  onReposChanged,
  onStateFilterChange,
  onLabelsFilterChange,
  onIssueQueryChange,
  onSelectIssue,
  onRefresh,
}: ActionItemsPageProps) {
  const [detail, setDetail] = useState<ActionItemDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [manageOpen, setManageOpen] = useState(false);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoLabel, setNewRepoLabel] = useState("");
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [confirmRemoveSlug, setConfirmRemoveSlug] = useState<string | null>(null);
  const [availableRepos, setAvailableRepos] = useState<AvailableGitHubRepo[]>([]);
  const [availableLoading, setAvailableLoading] = useState(false);
  const [availableFilter, setAvailableFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("all");

  useEffect(() => {
    setAssigneeFilter("all");
  }, [activeRepoSlug, stateFilter]);

  const { availableAssignees, assignedCount, unassignedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let assigned = 0;
    let unassigned = 0;
    for (const item of items) {
      const list = item.assignees ?? [];
      if (list.length === 0) {
        unassigned += 1;
      } else {
        assigned += 1;
        for (const a of list) {
          counts.set(a.login, (counts.get(a.login) ?? 0) + 1);
        }
      }
    }
    const sorted = Array.from(counts.entries())
      .map(([login, count]) => ({ login, count }))
      .sort((a, b) => a.login.toLowerCase().localeCompare(b.login.toLowerCase()));
    return { availableAssignees: sorted, assignedCount: assigned, unassignedCount: unassigned };
  }, [items]);

  const displayedItems = useMemo(() => {
    if (assigneeFilter === "all") return items;
    if (assigneeFilter === "assigned") {
      return items.filter((item) => (item.assignees ?? []).length > 0);
    }
    if (assigneeFilter === "unassigned") {
      return items.filter((item) => (item.assignees ?? []).length === 0);
    }
    return items.filter((item) =>
      (item.assignees ?? []).some((a) => a.login.toLowerCase() === assigneeFilter.toLowerCase()),
    );
  }, [items, assigneeFilter]);

  useEffect(() => {
    if (selectedIssueNumber === null) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    fetchIssueDetail(selectedIssueNumber, activeRepoSlug)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : "Failed to load issue details");
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedIssueNumber, activeRepoSlug]);

  useEffect(() => {
    if (!manageOpen) return;
    let cancelled = false;
    setAvailableLoading(true);
    fetchAvailableGitHubRepos()
      .then((list) => {
        if (!cancelled) setAvailableRepos(list);
      })
      .catch(() => {
        if (!cancelled) setAvailableRepos([]);
      })
      .finally(() => {
        if (!cancelled) setAvailableLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [manageOpen]);

  const filteredAvailable = useMemo(() => {
    const q = availableFilter.trim().toLowerCase();
    return availableRepos
      .filter((r) => !r.already_tracked)
      .filter((r) => !q || r.full_name.toLowerCase().includes(q));
  }, [availableRepos, availableFilter]);

  const handleAddRepo = async (fullName: string, label?: string | null) => {
    setRepoBusy(true);
    setRepoError(null);
    try {
      const added = await addTrackedIssueRepo({
        full_name: fullName.trim(),
        label: label?.trim() || null,
      });
      setNewRepoName("");
      setNewRepoLabel("");
      setAvailableRepos((prev) =>
        prev.map((r) =>
          r.full_name.toLowerCase() === added.full_name.toLowerCase()
            ? { ...r, already_tracked: true }
            : r,
        ),
      );
      await onReposChanged?.(added.is_default ? null : added.slug);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : "Failed to add repository");
    } finally {
      setRepoBusy(false);
    }
  };

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    await handleAddRepo(newRepoName, newRepoLabel);
  };

  const handleRemoveRepo = async (slug: string) => {
    setRepoBusy(true);
    setRepoError(null);
    try {
      await removeTrackedIssueRepo(slug);
      setConfirmRemoveSlug(null);
      const removedActive =
        activeRepoSlug === slug ||
        (activeRepoSlug === null && trackedRepos.find((r) => r.is_default)?.slug === slug);
      await onReposChanged?.(removedActive ? null : undefined);
      setAvailableRepos((prev) =>
        prev.map((r) => {
          const matched = trackedRepos.find((t) => t.slug === slug);
          if (matched && r.full_name.toLowerCase() === matched.full_name.toLowerCase()) {
            return { ...r, already_tracked: false };
          }
          return r;
        }),
      );
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : "Failed to remove repository");
    } finally {
      setRepoBusy(false);
    }
  };

  useEffect(() => {
    if (detailLoading || !detail || highlightedCommentId === null) return;
    const el = document.getElementById(`comment-${highlightedCommentId}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [detail, detailLoading, highlightedCommentId]);

  if (selectedIssueNumber !== null) {
    const issue = detail?.item;
    const isClosed = issue?.state === "closed";

    return (
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectIssue(null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Action Items
          </button>

          {issue?.html_url && (
            <a
              href={issue.html_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
            >
              Open in GitHub
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {detailLoading ? (
          <div className="space-y-4">
            <div className="h-24 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-52 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        ) : detailError ? (
          <StatusBanner tone="warning" title="Could not load action item" message={detailError} />
        ) : issue ? (
          <>
            {/* Issue Header */}
            <header className="space-y-3 border-b border-slate-800 pb-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="text-2xl font-semibold tracking-tight text-slate-100">
                  {issue.title}{" "}
                  <span className="font-mono text-xl font-normal text-slate-500">
                    #{issue.number}
                  </span>
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium capitalize ${
                    isClosed
                      ? "border-purple-500/40 bg-purple-500/15 text-purple-200"
                      : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                  }`}
                >
                  {isClosed ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <CircleDot className="h-3.5 w-3.5" />
                  )}
                  {issue.state}
                </span>

                <span>
                  {issue.author && (
                    <>
                      <span className="font-semibold text-slate-200">{issue.author}</span> opened
                      this{" "}
                    </>
                  )}
                  <span title={formatDate(issue.created_at)}>{relativeTime(issue.created_at)}</span>
                  {" · "}
                  updated {relativeTime(issue.updated_at)}
                  {" · "}
                  {detail?.comments.length ?? 0} comment
                  {(detail?.comments.length ?? 0) === 1 ? "" : "s"}
                </span>
              </div>

              {issue.labels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {issue.labels.map((lbl) => (
                    <span
                      key={lbl.name}
                      className="rounded-full border px-2.5 py-0.5 text-xs font-medium"
                      style={{
                        borderColor: `#${lbl.color}66`,
                        backgroundColor: `#${lbl.color}24`,
                        color: "#f1f5f9",
                      }}
                    >
                      {lbl.name}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 text-slate-400">
                  <User className="h-3.5 w-3.5 text-slate-500" />
                  {(issue.assignees ?? []).length > 0 ? "Assigned to" : "Unassigned"}
                </span>
                {(issue.assignees ?? []).map((assignee) => {
                  const content = (
                    <>
                      {assignee.avatar_url ? (
                        <img
                          src={assignee.avatar_url}
                          alt=""
                          className="h-4 w-4 rounded-full object-cover"
                        />
                      ) : (
                        <User className="h-3 w-3 text-indigo-300" />
                      )}
                      <span className="font-mono text-[11px]">@{assignee.login}</span>
                    </>
                  );
                  return assignee.html_url ? (
                    <a
                      key={assignee.login}
                      href={assignee.html_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
                    >
                      {content}
                    </a>
                  ) : (
                    <span
                      key={assignee.login}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-slate-200"
                    >
                      {content}
                    </span>
                  );
                })}
              </div>
            </header>

            {/* Body Card */}
            <article className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75">
              <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-xs text-slate-400">
                <span>
                  <span className="font-semibold text-slate-200">{issue.author ?? "Author"}</span>{" "}
                  <span className="ml-1 text-slate-500">
                    commented {formatDate(issue.created_at)}
                  </span>
                </span>
                <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400">
                  Read-only
                </span>
              </div>
              <div className="p-5">
                <MarkdownView content={issue.body} />
              </div>
            </article>

            {/* Comments Timeline */}
            <section className="space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-300">
                <MessageSquare className="h-4 w-4 text-slate-400" />
                Comments ({detail?.comments.length ?? 0})
              </h3>

              {detail && detail.comments.length > 0 ? (
                detail.comments.map((comment) => {
                  const isHighlighted = highlightedCommentId === comment.id;
                  return (
                    <article
                      key={comment.id}
                      id={`comment-${comment.id}`}
                      className={`scroll-mt-24 overflow-hidden rounded-2xl border transition ${
                        isHighlighted
                          ? "border-indigo-500/70 bg-indigo-950/25 ring-1 ring-indigo-500/40"
                          : "border-slate-800 bg-slate-900/65"
                      }`}
                    >
                      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-400">
                        <span>
                          <span className="font-semibold text-slate-200">{comment.author}</span>{" "}
                          <a
                            href={`#comment-${comment.id}`}
                            className="ml-1 text-slate-500 hover:text-indigo-300 hover:underline"
                          >
                            {formatDate(comment.created_at)}
                          </a>
                        </span>
                        <a
                          href={comment.html_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-500 hover:text-indigo-300"
                          aria-label="Open comment on GitHub"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                      <div className="p-4">
                        <MarkdownView content={comment.body} />
                      </div>
                    </article>
                  );
                })
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 px-4 py-6 text-center text-xs text-slate-500">
                  No comments yet. Add notes or close this item directly in GitHub.
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">
            Action Items
            <span className="ml-2 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300">
              {displayedItems.length}
            </span>
          </h2>
          <p className="text-xs text-slate-400">
            Read-only view of homelab issues from{" "}
            {repo && repoUrl ? (
              <a
                href={`${repoUrl}/issues`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-indigo-300 hover:underline"
              >
                {repo}
              </a>
            ) : (
              "GitHub"
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>

          {repoUrl && (
            <a
              href={`${repoUrl}/issues`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
            >
              Open Issues on GitHub
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      {error && (
        <StatusBanner
          tone="info"
          title={
            configured ? "Action items temporarily unavailable" : "GitHub Issues not configured"
          }
          message={error}
        />
      )}

      {/* Repository Sub-Tabs */}
      {(trackedRepos.length > 0 || configured) && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div
              role="tablist"
              aria-label="Tracked GitHub repositories"
              className="flex flex-wrap items-center gap-2"
            >
              {trackedRepos.map((t) => {
                const isActive =
                  activeRepoSlug === null ? t.is_default : activeRepoSlug === t.slug;
                return (
                  <button
                    key={t.slug}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onSelectRepo?.(t.is_default ? null : t.slug)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                      isActive
                        ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
                        : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                    }`}
                  >
                    {t.is_private && (
                      <Lock className="h-3 w-3 text-slate-400" aria-label="Private repository" />
                    )}
                    <span>{t.label}</span>
                    {t.open_count !== null && (
                      <span className="rounded-full bg-slate-950/60 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {t.open_count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setManageOpen((v) => !v);
                setRepoError(null);
                setConfirmRemoveSlug(null);
              }}
              aria-expanded={manageOpen}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
            >
              {manageOpen ? (
                <>
                  <X className="h-3.5 w-3.5" />
                  Close
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  Add Repo
                </>
              )}
            </button>
          </div>

          {manageOpen && (
            <section
              aria-label="Manage tracked repositories"
              className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
            >
              <form onSubmit={handleAddSubmit} className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-[200px] flex-1 flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-400">
                    GitHub Repository (owner/repo)
                  </span>
                  <input
                    type="text"
                    value={newRepoName}
                    onChange={(e) => setNewRepoName(e.target.value)}
                    placeholder="owner/repo"
                    aria-label="Repository full name"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </label>

                <label className="flex w-44 flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-400">
                    Tab Label (optional)
                  </span>
                  <input
                    type="text"
                    value={newRepoLabel}
                    onChange={(e) => setNewRepoLabel(e.target.value)}
                    placeholder="My Project"
                    aria-label="Repository tab label"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </label>

                <button
                  type="submit"
                  disabled={repoBusy || !newRepoName.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </form>

              {repoError && (
                <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                  {repoError}
                </p>
              )}

              {/* Quick-pick from accessible repos */}
              <div className="space-y-2 border-t border-slate-800 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-400">
                    Quick-add from GitHub token
                  </span>
                  <input
                    type="search"
                    value={availableFilter}
                    onChange={(e) => setAvailableFilter(e.target.value)}
                    placeholder="Filter available repos..."
                    aria-label="Filter available repositories"
                    className="w-56 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </div>

                {availableLoading ? (
                  <p className="text-[11px] text-slate-500">Loading accessible repositories...</p>
                ) : filteredAvailable.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No additional repositories found.</p>
                ) : (
                  <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                    {filteredAvailable.map((cand) => (
                      <button
                        key={cand.full_name}
                        type="button"
                        disabled={repoBusy}
                        onClick={() => handleAddRepo(cand.full_name)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 font-mono text-[11px] text-slate-200 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 disabled:opacity-50"
                      >
                        <Plus className="h-3 w-3 text-indigo-400" />
                        <span>{cand.full_name}</span>
                        {cand.private && <Lock className="h-2.5 w-2.5 text-slate-400" />}
                        <span className="text-[10px] text-slate-500">
                          {cand.open_issues_count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Currently tracked repos */}
              {trackedRepos.length > 0 && (
                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <span className="text-[11px] font-medium text-slate-400">
                    Currently tracked ({trackedRepos.length})
                  </span>
                  <div className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
                    {trackedRepos.map((t) => (
                      <div
                        key={t.slug}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-100">{t.label}</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {t.full_name}
                          </span>
                          {t.is_private !== null && (
                            <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400">
                              {t.is_private ? "Private" : "Public"}
                            </span>
                          )}
                          {t.is_default && (
                            <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-200">
                              Default
                            </span>
                          )}
                        </div>

                        {confirmRemoveSlug === t.slug ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] text-amber-200">Remove tab?</span>
                            <button
                              type="button"
                              disabled={repoBusy}
                              onClick={() => handleRemoveRepo(t.slug)}
                              className="rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveSlug(null)}
                              className="rounded-md border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={trackedRepos.length <= 1 || repoBusy}
                            onClick={() => setConfirmRemoveSlug(t.slug)}
                            aria-label={`Remove ${t.full_name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-0.5 text-[11px] text-slate-400 transition hover:border-rose-500/50 hover:text-rose-200 disabled:opacity-40"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* GitHub-style list container */}
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-3">
          <div className="flex items-center gap-2">
            {(["open", "closed"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => onStateFilterChange(st)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition ${
                  stateFilter === st
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {st === "open" ? (
                  <CircleDot className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-purple-400" />
                )}
                {st}
              </button>
            ))}
          </div>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            <select
              aria-label="Filter by assignee"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value="all">All assignees</option>
              <option value="assigned">Assigned ({assignedCount})</option>
              <option value="unassigned">Unassigned ({unassignedCount})</option>
              {availableAssignees.map((entry) => (
                <option key={entry.login} value={entry.login}>
                  @{entry.login} ({entry.count})
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={issueQuery}
                onChange={(e) => onIssueQueryChange(e.target.value)}
                placeholder="Search issues..."
                aria-label="Search action items"
                className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        </div>

        {/* Label filters */}
        {labels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 bg-slate-950/40 px-4 py-2.5">
            {labels.map((lbl) => {
              const isSelected = selectedLabels.includes(lbl.name);
              return (
                <button
                  key={lbl.name}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    onLabelsFilterChange(
                      isSelected
                        ? selectedLabels.filter((name) => name !== lbl.name)
                        : [...selectedLabels, lbl.name],
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    isSelected
                      ? "border-indigo-400/70 bg-indigo-500/25 text-indigo-100"
                      : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: `#${lbl.color}` }}
                    aria-hidden="true"
                  />
                  {lbl.name}
                </button>
              );
            })}
            {selectedLabels.length > 0 && (
              <button
                type="button"
                aria-label="Clear label filters"
                onClick={() => onLabelsFilterChange([])}
                className="ml-1 inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
              >
                <X className="h-3 w-3" />
                Clear ({selectedLabels.length})
              </button>
            )}
          </div>
        )}

        {/* Issue rows */}
        {loading ? (
          <div className="divide-y divide-slate-800/70">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse bg-slate-900/40" />
            ))}
          </div>
        ) : displayedItems.length === 0 ? (
          <div className="space-y-2.5 px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-300">
              {error
                ? "Waiting for GitHub connection"
                : assigneeFilter !== "all"
                  ? `No ${stateFilter} action items match the selected assignee filter`
                  : selectedLabels.length > 0
                    ? `No ${stateFilter} action items match all selected labels`
                    : `No ${stateFilter} action items`}
            </p>
            {!error && assigneeFilter !== "all" && (
              <button
                type="button"
                onClick={() => setAssigneeFilter("all")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
                Clear assignee filter
              </button>
            )}
            {!error && assigneeFilter === "all" && selectedLabels.length > 0 && (
              <button
                type="button"
                onClick={() => onLabelsFilterChange([])}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
                Clear label filters
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-800/80">
            {displayedItems.map((item) => {
              const isClosed = item.state === "closed";
              const assignees = item.assignees ?? [];
              const visibleAssignees = assignees.slice(0, 2);
              const extraAssignees = assignees.length - visibleAssignees.length;
              return (
                <li
                  key={item.number}
                  className="group flex items-start justify-between gap-3 px-4 py-3.5 transition hover:bg-slate-800/40"
                >
                  <button
                    type="button"
                    onClick={() => onSelectIssue(item.number)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    {isClosed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-purple-400" />
                    ) : (
                      <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-100 group-hover:text-indigo-300">
                          {item.title}
                        </span>
                        {item.labels.map((lbl) => (
                          <span
                            key={lbl.name}
                            className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              borderColor: `#${lbl.color}55`,
                              backgroundColor: `#${lbl.color}22`,
                              color: "#e2e8f0",
                            }}
                          >
                            {lbl.name}
                          </span>
                        ))}
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-slate-500">
                        #{item.number} · updated {relativeTime(item.updated_at)}
                        {item.author ? ` · by ${item.author}` : ""}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2 pt-0.5">
                    {visibleAssignees.length > 0 && (
                      <div className="hidden items-center gap-1.5 sm:flex">
                        {visibleAssignees.map((assignee) => (
                          <span
                            key={assignee.login}
                            title={`Assigned to ${assignee.login}`}
                            className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200"
                          >
                            {assignee.avatar_url ? (
                              <img
                                src={assignee.avatar_url}
                                alt=""
                                className="h-3.5 w-3.5 rounded-full object-cover"
                              />
                            ) : (
                              <User className="h-3 w-3 text-slate-400" />
                            )}
                            <span className="max-w-[96px] truncate font-mono">
                              {assignee.login}
                            </span>
                          </span>
                        ))}
                        {extraAssignees > 0 && (
                          <span
                            title={assignees
                              .slice(2)
                              .map((a) => a.login)
                              .join(", ")}
                            className="rounded-full border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                          >
                            +{extraAssignees}
                          </span>
                        )}
                      </div>
                    )}
                    {item.comments > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400">
                        <MessageSquare className="h-3 w-3" />
                        {item.comments}
                      </span>
                    )}
                    <a
                      href={item.html_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open issue #${item.number} on GitHub`}
                      className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-800 hover:text-indigo-300"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
