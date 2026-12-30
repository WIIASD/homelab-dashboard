import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  CircleDot,
  ExternalLink,
  GripVertical,
  Lock,
  Mail,
  MailOpen,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  addTrackedIssueRepo,
  fetchAvailableGitHubRepos,
  fetchIssueDetail,
  markAllIssuesRead,
  removeTrackedIssueRepo,
  setIssueReadState,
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

type IssueSortKey =
  | "updated_desc"
  | "updated_asc"
  | "created_desc"
  | "created_asc"
  | "comments_desc"
  | "unread_first";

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
  onIssueReadStateChange?: (
    issueNumber: number,
    unread: boolean,
    lastReadAt: string | null,
  ) => void;
  onRepoMarkedAllRead?: (readAllBefore: string) => void;
  onToggleRepoNotifications?: (slug: string, enabled: boolean) => Promise<void> | void;
  onReorderRepos?: (slugs: string[]) => Promise<void> | void;
  githubNotifSyncEnabled?: boolean;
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

function parseTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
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
  onIssueReadStateChange,
  onRepoMarkedAllRead,
  onToggleRepoNotifications,
  onReorderRepos,
  githubNotifSyncEnabled = false,
  onRefresh,
}: ActionItemsPageProps) {
  const [detail, setDetail] = useState<ActionItemDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailPreviousLastReadAt, setDetailPreviousLastReadAt] = useState<string | null>(null);
  const [detailWasUnread, setDetailWasUnread] = useState(false);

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
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [sortBy, setSortBy] = useState<IssueSortKey>("updated_desc");
  const [readBusyNumbers, setReadBusyNumbers] = useState<Set<number>>(() => new Set());
  const [notifBusySlugs, setNotifBusySlugs] = useState<Set<string>>(() => new Set());
  const [markAllBusy, setMarkAllBusy] = useState(false);
  const [draggedSlug, setDraggedSlug] = useState<string | null>(null);
  const [reorderBusy, setReorderBusy] = useState(false);

  const defaultTabSlug =
    selectedIssueNumber !== null
      ? (trackedRepos.find((t) => t.is_default)?.slug ?? trackedRepos[0]?.slug ?? null)
      : (trackedRepos[0]?.slug ?? null);

  const activeRepoEntry = useMemo(
    () =>
      trackedRepos.find((t) =>
        activeRepoSlug === null ? t.slug === defaultTabSlug : t.slug === activeRepoSlug,
      ) ?? null,
    [trackedRepos, activeRepoSlug, defaultTabSlug],
  );

  const handleMoveRepo = async (index: number, delta: -1 | 1) => {
    if (!onReorderRepos || reorderBusy) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= trackedRepos.length) return;
    const nextSlugs = trackedRepos.map((r) => r.slug);
    const [moved] = nextSlugs.splice(index, 1);
    nextSlugs.splice(targetIdx, 0, moved);
    setReorderBusy(true);
    try {
      await onReorderRepos(nextSlugs);
    } finally {
      setReorderBusy(false);
    }
  };

  const handleDropRepo = async (targetSlug: string) => {
    if (!onReorderRepos || reorderBusy || !draggedSlug || draggedSlug === targetSlug) {
      setDraggedSlug(null);
      return;
    }
    const nextSlugs = trackedRepos.map((r) => r.slug);
    const fromIdx = nextSlugs.indexOf(draggedSlug);
    const toIdx = nextSlugs.indexOf(targetSlug);
    setDraggedSlug(null);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = nextSlugs.splice(fromIdx, 1);
    nextSlugs.splice(toIdx, 0, moved);
    setReorderBusy(true);
    try {
      await onReorderRepos(nextSlugs);
    } finally {
      setReorderBusy(false);
    }
  };

  const handleToggleNotif = async (slug: string, enabled: boolean) => {
    if (!onToggleRepoNotifications) return;
    setNotifBusySlugs((prev) => {
      const next = new Set(prev);
      next.add(slug);
      return next;
    });
    try {
      await onToggleRepoNotifications(slug, enabled);
    } finally {
      setNotifBusySlugs((prev) => {
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
    }
  };

  useEffect(() => {
    setAssigneeFilter("all");
    setUnreadOnly(false);
  }, [activeRepoSlug, stateFilter]);

  const unreadInListCount = useMemo(
    () => items.filter((item) => Boolean(item.unread)).length,
    [items],
  );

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
    let filtered = items;
    if (assigneeFilter === "assigned") {
      filtered = filtered.filter((item) => (item.assignees ?? []).length > 0);
    } else if (assigneeFilter === "unassigned") {
      filtered = filtered.filter((item) => (item.assignees ?? []).length === 0);
    } else if (assigneeFilter !== "all") {
      filtered = filtered.filter((item) =>
        (item.assignees ?? []).some((a) => a.login.toLowerCase() === assigneeFilter.toLowerCase()),
      );
    }
    if (unreadOnly) {
      filtered = filtered.filter((item) => Boolean(item.unread));
    }

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      const updatedDiff = parseTimestampMs(b.updated_at) - parseTimestampMs(a.updated_at);
      const tieBreak = updatedDiff !== 0 ? updatedDiff : b.number - a.number;
      switch (sortBy) {
        case "updated_asc": {
          const diff = parseTimestampMs(a.updated_at) - parseTimestampMs(b.updated_at);
          return diff !== 0 ? diff : b.number - a.number;
        }
        case "created_desc": {
          const diff = parseTimestampMs(b.created_at) - parseTimestampMs(a.created_at);
          return diff !== 0 ? diff : tieBreak;
        }
        case "created_asc": {
          const diff = parseTimestampMs(a.created_at) - parseTimestampMs(b.created_at);
          return diff !== 0 ? diff : tieBreak;
        }
        case "comments_desc": {
          const diff = b.comments - a.comments;
          return diff !== 0 ? diff : tieBreak;
        }
        case "unread_first": {
          const unreadDiff = Number(Boolean(b.unread)) - Number(Boolean(a.unread));
          return unreadDiff !== 0 ? unreadDiff : tieBreak;
        }
        case "updated_desc":
        default:
          return tieBreak;
      }
    });
    return sorted;
  }, [items, assigneeFilter, unreadOnly, sortBy]);

  useEffect(() => {
    if (selectedIssueNumber === null) {
      setDetail(null);
      setDetailError(null);
      setDetailPreviousLastReadAt(null);
      setDetailWasUnread(false);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    setDetailPreviousLastReadAt(null);
    setDetailWasUnread(false);
    fetchIssueDetail(selectedIssueNumber, activeRepoSlug)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setDetailPreviousLastReadAt(data.item.last_read_at ?? null);
        setDetailWasUnread(Boolean(data.item.unread));
        if (data.item.unread === true) {
          setIssueReadState(data.item.number, {
            repo: activeRepoSlug,
            unread: false,
            seen_updated_at: data.item.updated_at,
          })
            .then((res) => {
              if (cancelled) return;
              setDetail((prev) =>
                prev && prev.item.number === data.item.number
                  ? {
                      ...prev,
                      item: { ...prev.item, unread: false, last_read_at: res.last_read_at },
                    }
                  : prev,
              );
              onIssueReadStateChange?.(data.item.number, false, res.last_read_at ?? null);
            })
            .catch(() => {
              // Ignore read-state persistence failures (e.g. read-only mode)
            });
        }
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
    // onIssueReadStateChange intentionally omitted to avoid re-fetching detail on parent render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIssueNumber, activeRepoSlug]);

  const handleToggleIssueRead = async (
    issueNumber: number,
    nextUnread: boolean,
    seenUpdatedAt?: string | null,
  ) => {
    setReadBusyNumbers((prev) => {
      const next = new Set(prev);
      next.add(issueNumber);
      return next;
    });
    try {
      const res = await setIssueReadState(issueNumber, {
        repo: activeRepoSlug,
        unread: nextUnread,
        seen_updated_at: seenUpdatedAt ?? null,
      });
      setDetail((prev) =>
        prev && prev.item.number === issueNumber
          ? {
              ...prev,
              item: { ...prev.item, unread: res.unread, last_read_at: res.last_read_at },
            }
          : prev,
      );
      onIssueReadStateChange?.(issueNumber, res.unread, res.last_read_at ?? null);
    } catch {
      // Ignore read-state errors (e.g. read-only mode)
    } finally {
      setReadBusyNumbers((prev) => {
        const next = new Set(prev);
        next.delete(issueNumber);
        return next;
      });
    }
  };

  const handleMarkAllRead = async () => {
    if (markAllBusy) return;
    setMarkAllBusy(true);
    try {
      let latestUpdatedAt: string | null = null;
      let latestMs = -1;
      for (const item of items) {
        const ms = parseTimestampMs(item.updated_at);
        if (ms > latestMs) {
          latestMs = ms;
          latestUpdatedAt = item.updated_at;
        }
      }
      const res = await markAllIssuesRead({ repo: activeRepoSlug, up_to: latestUpdatedAt });
      onRepoMarkedAllRead?.(res.read_all_before);
    } catch {
      // Ignore read-state errors (e.g. read-only mode)
    } finally {
      setMarkAllBusy(false);
    }
  };

  const firstUnreadCommentId = useMemo(() => {
    if (!detailWasUnread || !detailPreviousLastReadAt || !detail?.comments.length) {
      return null;
    }
    const prevMs = Date.parse(detailPreviousLastReadAt);
    if (Number.isNaN(prevMs)) return null;
    const match = detail.comments.find((c) => {
      const createdMs = Date.parse(c.created_at);
      return !Number.isNaN(createdMs) && createdMs > prevMs;
    });
    return match ? match.id : null;
  }, [detailWasUnread, detailPreviousLastReadAt, detail]);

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

  const cachedItem = useMemo(
    () =>
      selectedIssueNumber === null
        ? null
        : (items.find((i) => i.number === selectedIssueNumber) ?? null),
    [items, selectedIssueNumber],
  );

  if (selectedIssueNumber !== null) {
    const issue = detail?.item ?? cachedItem;
    const isClosed = issue?.state === "closed";
    const commentCount = detail ? detail.comments.length : (issue?.comments ?? 0);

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

          <div className="flex flex-wrap items-center gap-2">
            {issue && (
              <button
                type="button"
                disabled={readBusyNumbers.has(issue.number)}
                onClick={() =>
                  handleToggleIssueRead(issue.number, !issue.unread, issue.updated_at)
                }
                aria-label={
                  issue.unread
                    ? `Mark issue #${issue.number} as read`
                    : `Mark issue #${issue.number} as unread`
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
              >
                {issue.unread ? (
                  <>
                    <MailOpen className="h-3.5 w-3.5 text-sky-300" />
                    Mark read
                  </>
                ) : (
                  <>
                    <Mail className="h-3.5 w-3.5 text-slate-400" />
                    Mark unread
                  </>
                )}
              </button>
            )}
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
        </div>

        {detailLoading && !issue ? (
          <div className="space-y-4">
            <div className="h-24 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
            <div className="h-52 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        ) : detailError && !issue ? (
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
                  {commentCount} comment
                  {commentCount === 1 ? "" : "s"}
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
                Comments ({commentCount})
              </h3>

              {detailLoading && !detail ? (
                <div aria-label="Loading comments" className="space-y-3">
                  <div className="h-24 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/45" />
                  <div className="h-20 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/35" />
                </div>
              ) : detailError && !detail ? (
                <StatusBanner
                  tone="warning"
                  title="Could not load comments"
                  message={detailError}
                />
              ) : detail && detail.comments.length > 0 ? (
                detail.comments.map((comment) => {
                  const isHighlighted = highlightedCommentId === comment.id;
                  const showNewDivider = firstUnreadCommentId === comment.id;
                  return (
                    <div key={comment.id} className="space-y-3">
                      {showNewDivider && (
                        <div
                          role="separator"
                          aria-label="New since last visit"
                          className="flex items-center gap-3 py-1"
                        >
                          <span className="h-px flex-1 bg-sky-500/40" />
                          <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-medium text-sky-200">
                            New since last visit
                          </span>
                          <span className="h-px flex-1 bg-sky-500/40" />
                        </div>
                      )}
                      <article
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
                    </div>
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

        <div className="flex flex-wrap items-center gap-2">
          {githubNotifSyncEnabled && (
            <span
              title="Two-way GitHub notifications read sync active"
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              GitHub read sync
            </span>
          )}
          {activeRepoEntry && onToggleRepoNotifications && (
            <button
              type="button"
              disabled={notifBusySlugs.has(activeRepoEntry.slug)}
              aria-pressed={activeRepoEntry.notifications_enabled !== false}
              aria-label={
                activeRepoEntry.notifications_enabled !== false
                  ? `Mute notifications for ${activeRepoEntry.full_name}`
                  : `Enable notifications for ${activeRepoEntry.full_name}`
              }
              onClick={() =>
                handleToggleNotif(
                  activeRepoEntry.slug,
                  activeRepoEntry.notifications_enabled === false,
                )
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                activeRepoEntry.notifications_enabled !== false
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
                  : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}
            >
              {activeRepoEntry.notifications_enabled !== false ? (
                <>
                  <Bell className="h-3.5 w-3.5" />
                  Notifications on
                </>
              ) : (
                <>
                  <BellOff className="h-3.5 w-3.5" />
                  Muted
                </>
              )}
            </button>
          )}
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
                  activeRepoSlug === null ? t.slug === defaultTabSlug : activeRepoSlug === t.slug;
                return (
                  <button
                    key={t.slug}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onSelectRepo?.(t.slug === trackedRepos[0]?.slug ? null : t.slug)}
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
                    {t.notifications_enabled === false ? (
                      <span title="Notifications muted" className="inline-flex items-center">
                        <BellOff
                          className="h-3 w-3 text-slate-500"
                          aria-label="Notifications muted"
                        />
                      </span>
                    ) : (
                      (t.unread_count ?? 0) > 0 && (
                        <span
                          title={`${t.unread_count} unread`}
                          className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-sky-400"
                            aria-hidden="true"
                          />
                          {t.unread_count}
                        </span>
                      )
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
              title="Add, reorder, or mute tracked repositories"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
            >
              {manageOpen ? (
                <>
                  <X className="h-3.5 w-3.5" />
                  Close
                </>
              ) : (
                <>
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Manage Repos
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
                    {trackedRepos.map((t, idx) => (
                      <div
                        key={t.slug}
                        draggable={Boolean(onReorderRepos) && trackedRepos.length > 1 && !reorderBusy}
                        onDragStart={() => setDraggedSlug(t.slug)}
                        onDragOver={(e) => {
                          if (onReorderRepos && draggedSlug && draggedSlug !== t.slug) {
                            e.preventDefault();
                          }
                        }}
                        onDrop={() => {
                          void handleDropRepo(t.slug);
                        }}
                        onDragEnd={() => setDraggedSlug(null)}
                        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 transition ${
                          draggedSlug === t.slug ? "bg-indigo-500/10 opacity-70" : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {onReorderRepos && trackedRepos.length > 1 && (
                            <GripVertical
                              className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-500"
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-medium text-slate-100">{t.label}</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {t.full_name}
                          </span>
                          {t.is_private !== null && (
                            <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400">
                              {t.is_private ? "Private" : "Public"}
                            </span>
                          )}
                          {idx === 0 && trackedRepos.length > 1 && (
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-200">
                              Opens first
                            </span>
                          )}
                          {t.is_default && (
                            <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-200">
                              Default
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {onReorderRepos && trackedRepos.length > 1 && (
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0 || reorderBusy}
                                aria-label={`Move ${t.full_name} up`}
                                title="Move up"
                                onClick={() => {
                                  void handleMoveRepo(idx, -1);
                                }}
                                className="rounded-md border border-slate-700 p-1 text-slate-400 transition hover:border-indigo-500/50 hover:text-indigo-200 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === trackedRepos.length - 1 || reorderBusy}
                                aria-label={`Move ${t.full_name} down`}
                                title="Move down"
                                onClick={() => {
                                  void handleMoveRepo(idx, 1);
                                }}
                                className="rounded-md border border-slate-700 p-1 text-slate-400 transition hover:border-indigo-500/50 hover:text-indigo-200 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                          {onToggleRepoNotifications && (
                            <button
                              type="button"
                              disabled={notifBusySlugs.has(t.slug)}
                              aria-pressed={t.notifications_enabled !== false}
                              aria-label={
                                t.notifications_enabled !== false
                                  ? `Mute notifications for ${t.full_name}`
                                  : `Enable notifications for ${t.full_name}`
                              }
                              onClick={() =>
                                handleToggleNotif(t.slug, t.notifications_enabled === false)
                              }
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition disabled:opacity-40 ${
                                t.notifications_enabled !== false
                                  ? "border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
                                  : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                              }`}
                            >
                              {t.notifications_enabled !== false ? (
                                <>
                                  <Bell className="h-3 w-3" />
                                  Notifications on
                                </>
                              ) : (
                                <>
                                  <BellOff className="h-3 w-3" />
                                  Muted
                                </>
                              )}
                            </button>
                          )}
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

            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                unreadOnly
                  ? "border-sky-500/50 bg-sky-500/20 text-sky-100"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  unreadOnly || unreadInListCount > 0 ? "bg-sky-400" : "bg-slate-600"
                }`}
                aria-hidden="true"
              />
              {unreadInListCount > 0 ? `Unread (${unreadInListCount})` : "Unread"}
            </button>
          </div>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {unreadInListCount > 0 && (
              <button
                type="button"
                disabled={markAllBusy}
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 disabled:opacity-50"
              >
                <CheckCheck className="h-3.5 w-3.5 text-sky-400" />
                Mark all read
              </button>
            )}

            <select
              aria-label="Sort issues"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as IssueSortKey)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value="updated_desc">Recently updated</option>
              <option value="updated_asc">Least recently updated</option>
              <option value="created_desc">Newest</option>
              <option value="created_asc">Oldest</option>
              <option value="comments_desc">Most commented</option>
              <option value="unread_first">Unread first</option>
            </select>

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
                  : unreadOnly
                    ? `No unread ${stateFilter} action items`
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
            {!error && assigneeFilter === "all" && unreadOnly && (
              <button
                type="button"
                onClick={() => setUnreadOnly(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
                Clear unread filter
              </button>
            )}
            {!error && assigneeFilter === "all" && !unreadOnly && selectedLabels.length > 0 && (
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
              const isUnread = Boolean(item.unread);
              const isReadBusy = readBusyNumbers.has(item.number);
              const assignees = item.assignees ?? [];
              const visibleAssignees = assignees.slice(0, 2);
              const extraAssignees = assignees.length - visibleAssignees.length;
              return (
                <li
                  key={item.number}
                  className={`group flex items-start justify-between gap-3 px-4 py-3.5 transition hover:bg-slate-800/40 ${
                    isUnread ? "bg-sky-500/[0.04]" : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectIssue(item.number)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <span className="mt-0.5 flex shrink-0 items-center gap-1.5">
                      {isUnread && (
                        <span
                          aria-label="Unread issue"
                          title="Unread"
                          className="h-2 w-2 rounded-full bg-sky-400"
                        />
                      )}
                      {isClosed ? (
                        <CheckCircle2 className="h-4 w-4 text-purple-400" />
                      ) : (
                        <CircleDot className="h-4 w-4 text-emerald-400" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm group-hover:text-indigo-300 ${
                            isUnread
                              ? "font-semibold text-slate-50"
                              : "font-medium text-slate-300"
                          }`}
                        >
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
                    <button
                      type="button"
                      disabled={isReadBusy}
                      onClick={() =>
                        handleToggleIssueRead(item.number, !isUnread, item.updated_at)
                      }
                      aria-label={
                        isUnread
                          ? `Mark issue #${item.number} as read`
                          : `Mark issue #${item.number} as unread`
                      }
                      title={isUnread ? "Mark as read" : "Mark as unread"}
                      className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-800 hover:text-sky-300 disabled:opacity-40"
                    >
                      {isUnread ? (
                        <MailOpen className="h-3.5 w-3.5 text-sky-400" />
                      ) : (
                        <Mail className="h-3.5 w-3.5" />
                      )}
                    </button>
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
