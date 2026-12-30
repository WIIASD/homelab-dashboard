import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  GripVertical,
  Lock,
  Mail,
  MailOpen,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import {
  fetchPullRequestDetail,
  markAllPullRequestsRead,
  setPullRequestReadState,
} from "../api";
import type {
  PullRequestChecksSummary,
  PullRequestDetailResponse,
  PullRequestItem,
  PullRequestListResponse,
  TrackedIssueRepoStatus,
} from "../types";
import { MarkdownView } from "./MarkdownView";

interface PullRequestsPageProps {
  data: PullRequestListResponse | null;
  loading: boolean;
  error: string | null;
  stateFilter: "open" | "closed" | "all";
  prQuery: string;
  selectedRepoSlug: string | null;
  selectedPrRepoSlug: string | null;
  selectedPrNumber: number | null;
  highlightedCommentId?: number | null;
  trackedRepos?: TrackedIssueRepoStatus[];
  refreshing: boolean;
  onStateFilterChange: (state: "open" | "closed" | "all") => void;
  onPrQueryChange: (q: string) => void;
  onSelectRepo: (slug: string | null) => void;
  onSelectPr: (repoSlug: string | null, number: number | null) => void;
  onPrReadStateChange?: (
    repoSlug: string,
    prNumber: number,
    unread: boolean,
    lastReadAt: string | null,
  ) => void;
  onPrsMarkedAllRead?: (repoSlug: string | null, readAllBefore: string) => void;
  onToggleRepoNotifications?: (slug: string, enabled: boolean) => Promise<void> | void;
  onReorderRepos?: (slugs: string[]) => Promise<void> | void;
  githubNotifSyncEnabled?: boolean;
  onRefresh: () => void;
}

type DraftFilter = "all" | "ready" | "draft";
type PrSortKey = "updated_desc" | "repo_order" | "unread_first";
type DetailTab = "conversation" | "files";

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

function PrStatusIcon({ pr, className = "h-4 w-4 shrink-0" }: { pr: PullRequestItem; className?: string }) {
  if (pr.state === "merged") {
    return <GitMerge className={`${className} text-purple-400`} aria-label="Merged pull request" />;
  }
  if (pr.state === "closed") {
    return (
      <GitPullRequestClosed
        className={`${className} text-rose-400`}
        aria-label="Closed pull request"
      />
    );
  }
  if (pr.draft) {
    return (
      <GitPullRequestDraft
        className={`${className} text-slate-400`}
        aria-label="Draft pull request"
      />
    );
  }
  return (
    <GitPullRequest className={`${className} text-emerald-400`} aria-label="Open pull request" />
  );
}

function checksBadge(checks: PullRequestChecksSummary | null | undefined) {
  if (!checks || checks.total === 0 || checks.state === "unknown") {
    return null;
  }
  const hasActionRequired = checks.items.some((item) => item.conclusion === "action_required");
  if (checks.state === "success") {
    return {
      label: `Checks ${checks.passed}/${checks.total}`,
      className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
      icon: <CheckCircle2 className="h-3 w-3 shrink-0" />,
    };
  }
  if (checks.state === "failure") {
    return {
      label: hasActionRequired ? "Action required" : `${checks.failed} failing`,
      className: hasActionRequired
        ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
        : "border-rose-500/40 bg-rose-500/15 text-rose-200",
      icon: hasActionRequired ? (
        <AlertTriangle className="h-3 w-3 shrink-0" />
      ) : (
        <XCircle className="h-3 w-3 shrink-0" />
      ),
    };
  }
  if (checks.state === "pending") {
    return {
      label: "Pending",
      className: "border-amber-500/35 bg-amber-500/10 text-amber-200",
      icon: <Clock className="h-3 w-3 shrink-0" />,
    };
  }
  return {
    label: `${checks.total} check(s)`,
    className: "border-slate-700 bg-slate-800/80 text-slate-300",
    icon: <ShieldCheck className="h-3 w-3 shrink-0" />,
  };
}

function checkRunIcon(status: string, conclusion: string | null) {
  if (status !== "completed" || !conclusion) {
    return <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" />;
  }
  if (conclusion === "action_required") {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />;
  }
  if (["failure", "timed_out", "startup_failure", "stale", "cancelled"].includes(conclusion)) {
    return <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />;
  }
  return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />;
}

function reviewBadgeStyle(state: string): { label: string; className: string } {
  const upper = state.toUpperCase();
  if (upper === "APPROVED") {
    return {
      label: "Approved",
      className: "border-emerald-500/35 bg-emerald-500/15 text-emerald-200",
    };
  }
  if (upper === "CHANGES_REQUESTED") {
    return {
      label: "Changes requested",
      className: "border-rose-500/35 bg-rose-500/15 text-rose-200",
    };
  }
  if (upper === "DISMISSED") {
    return {
      label: "Dismissed",
      className: "border-slate-700 bg-slate-800 text-slate-400",
    };
  }
  return {
    label: "Commented",
    className: "border-slate-700 bg-slate-800 text-slate-300",
  };
}

function fileStatusBadge(status: string): string {
  switch (status.toLowerCase()) {
    case "added":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    case "removed":
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "renamed":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    default:
      return "border-amber-500/35 bg-amber-500/10 text-amber-200";
  }
}

export function PullRequestsPage({
  data,
  loading,
  error,
  stateFilter,
  prQuery,
  selectedRepoSlug,
  selectedPrRepoSlug,
  selectedPrNumber,
  highlightedCommentId = null,
  trackedRepos = [],
  refreshing,
  onStateFilterChange,
  onPrQueryChange,
  onSelectRepo,
  onSelectPr,
  onPrReadStateChange,
  onPrsMarkedAllRead,
  onToggleRepoNotifications,
  onReorderRepos,
  githubNotifSyncEnabled = false,
  onRefresh,
}: PullRequestsPageProps) {
  const [draftFilter, setDraftFilter] = useState<DraftFilter>("all");
  const [sortBy, setSortBy] = useState<PrSortKey>("updated_desc");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [notifPanelOpen, setNotifPanelOpen] = useState(false);
  const [notifBusySlugs, setNotifBusySlugs] = useState<Set<string>>(() => new Set());
  const [draggedSlug, setDraggedSlug] = useState<string | null>(null);
  const [reorderBusy, setReorderBusy] = useState(false);
  const [detail, setDetail] = useState<PullRequestDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("conversation");
  const [detailPreviousLastReadAt, setDetailPreviousLastReadAt] = useState<string | null>(null);
  const [detailWasUnread, setDetailWasUnread] = useState(false);
  const [readBusyKeys, setReadBusyKeys] = useState<Set<string>>(() => new Set());
  const [markAllBusy, setMarkAllBusy] = useState(false);

  const isDetailView = Boolean(selectedPrRepoSlug && selectedPrNumber !== null);

  useEffect(() => {
    setUnreadOnly(false);
  }, [selectedRepoSlug, stateFilter]);

  useEffect(() => {
    if (!selectedPrRepoSlug || selectedPrNumber === null) {
      setDetail(null);
      setDetailError(null);
      setDetailTab("conversation");
      setDetailPreviousLastReadAt(null);
      setDetailWasUnread(false);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    setDetailTab("conversation");
    setDetailPreviousLastReadAt(null);
    setDetailWasUnread(false);
    fetchPullRequestDetail(selectedPrRepoSlug, selectedPrNumber)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setDetailPreviousLastReadAt(res.item.last_read_at ?? null);
        setDetailWasUnread(Boolean(res.item.unread));
        if (res.item.unread === true) {
          setPullRequestReadState(res.item.repo_slug, res.item.number, {
            unread: false,
            seen_updated_at: res.item.updated_at,
          })
            .then((saved) => {
              if (cancelled) return;
              setDetail((prev) =>
                prev &&
                prev.item.repo_slug === res.item.repo_slug &&
                prev.item.number === res.item.number
                  ? {
                      ...prev,
                      item: { ...prev.item, unread: false, last_read_at: saved.last_read_at },
                    }
                  : prev,
              );
              onPrReadStateChange?.(
                res.item.repo_slug,
                res.item.number,
                false,
                saved.last_read_at ?? null,
              );
            })
            .catch(() => {
              // Ignore read-state persistence failures (e.g. read-only mode)
            });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : "Failed to load pull request details");
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // onPrReadStateChange intentionally omitted to avoid re-fetching detail on parent render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPrRepoSlug, selectedPrNumber]);

  const handleTogglePrRead = async (
    repoSlug: string,
    prNumber: number,
    nextUnread: boolean,
    seenUpdatedAt?: string | null,
  ) => {
    const busyKey = `${repoSlug}#${prNumber}`;
    setReadBusyKeys((prev) => {
      const next = new Set(prev);
      next.add(busyKey);
      return next;
    });
    try {
      const saved = await setPullRequestReadState(repoSlug, prNumber, {
        unread: nextUnread,
        seen_updated_at: seenUpdatedAt ?? null,
      });
      setDetail((prev) =>
        prev && prev.item.repo_slug === repoSlug && prev.item.number === prNumber
          ? {
              ...prev,
              item: {
                ...prev.item,
                unread: saved.unread,
                last_read_at: saved.last_read_at,
              },
            }
          : prev,
      );
      onPrReadStateChange?.(repoSlug, prNumber, saved.unread, saved.last_read_at ?? null);
    } catch {
      // Ignore read-state persistence failures (e.g. read-only mode)
    } finally {
      setReadBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(busyKey);
        return next;
      });
    }
  };

  const handleMarkAllRead = async () => {
    if (markAllBusy || !data) return;
    setMarkAllBusy(true);
    try {
      let latestUpdatedAt: string | null = null;
      let latestMs = -1;
      for (const pr of data.items) {
        const ms = Date.parse(pr.updated_at);
        if (!Number.isNaN(ms) && ms > latestMs) {
          latestMs = ms;
          latestUpdatedAt = pr.updated_at;
        }
      }
      const saved = await markAllPullRequestsRead({
        repo: selectedRepoSlug,
        up_to: latestUpdatedAt,
      });
      onPrsMarkedAllRead?.(selectedRepoSlug, saved.read_all_before);
    } catch {
      // Ignore read-state persistence failures (e.g. read-only mode)
    } finally {
      setMarkAllBusy(false);
    }
  };

  const newActivity = useMemo(() => {
    const newReviewIds = new Set<number>();
    const newCommentIds = new Set<number>();
    const newReviewCommentIds = new Set<number>();
    let dividerTarget: { kind: "review" | "comment" | "review_comment"; id: number } | null = null;
    if (!detailWasUnread || !detailPreviousLastReadAt || !detail) {
      return { newReviewIds, newCommentIds, newReviewCommentIds, dividerTarget };
    }
    const prevMs = Date.parse(detailPreviousLastReadAt);
    if (Number.isNaN(prevMs)) {
      return { newReviewIds, newCommentIds, newReviewCommentIds, dividerTarget };
    }
    for (const rv of detail.reviews) {
      const ms = Date.parse(rv.submitted_at);
      if (!Number.isNaN(ms) && ms > prevMs) newReviewIds.add(rv.id);
    }
    for (const c of detail.comments) {
      const ms = Date.parse(c.created_at);
      if (!Number.isNaN(ms) && ms > prevMs) newCommentIds.add(c.id);
    }
    for (const rc of detail.review_comments) {
      const ms = Date.parse(rc.created_at);
      if (!Number.isNaN(ms) && ms > prevMs) newReviewCommentIds.add(rc.id);
    }
    const firstComment = detail.comments.find((c) => newCommentIds.has(c.id));
    const firstReview = detail.reviews.find((rv) => newReviewIds.has(rv.id));
    const firstReviewComment = detail.review_comments.find((rc) => newReviewCommentIds.has(rc.id));
    if (firstComment) {
      dividerTarget = { kind: "comment", id: firstComment.id };
    } else if (firstReview) {
      dividerTarget = { kind: "review", id: firstReview.id };
    } else if (firstReviewComment) {
      dividerTarget = { kind: "review_comment", id: firstReviewComment.id };
    }
    return { newReviewIds, newCommentIds, newReviewCommentIds, dividerTarget };
  }, [detailWasUnread, detailPreviousLastReadAt, detail]);

  useEffect(() => {
    if (!detail || !highlightedCommentId) return;
    const el = document.getElementById(`comment-${highlightedCommentId}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [detail, highlightedCommentId]);

  const { repoCounts, repoUnreadCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    const unreads = new Map<string, number>();
    if (!data) return { repoCounts: counts, repoUnreadCounts: unreads };
    for (const r of data.repos) {
      counts.set(r.slug, r.pr_count);
      unreads.set(r.slug, r.unread_count ?? 0);
    }
    return { repoCounts: counts, repoUnreadCounts: unreads };
  }, [data]);

  const unreadInListCount = useMemo(
    () => (data ? data.items.filter((pr) => Boolean(pr.unread)).length : 0),
    [data],
  );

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

  const repoPills = useMemo(() => {
    if (trackedRepos.length > 0) {
      return trackedRepos.map((r) => ({
        slug: r.slug,
        label: r.label,
        isPrivate: r.is_private,
        count: repoCounts.get(r.slug),
        unreadCount: repoUnreadCounts.get(r.slug) ?? 0,
        notificationsEnabled: r.notifications_enabled !== false,
      }));
    }
    return (data?.repos ?? []).map((r) => ({
      slug: r.slug,
      label: r.label,
      isPrivate: null as boolean | null,
      count: r.pr_count,
      unreadCount: r.unread_count ?? 0,
      notificationsEnabled: r.notifications_enabled !== false,
    }));
  }, [trackedRepos, data, repoCounts, repoUnreadCounts]);

  const enabledNotifCount = useMemo(
    () => trackedRepos.filter((r) => r.notifications_enabled !== false).length,
    [trackedRepos],
  );

  const filteredItems = useMemo(() => {
    if (!data) return [];
    const needle = prQuery.trim().toLowerCase();
    const filtered = data.items.filter((pr) => {
      if (unreadOnly && !pr.unread) return false;
      if (draftFilter === "draft" && !pr.draft) return false;
      if (draftFilter === "ready" && pr.draft) return false;
      if (!needle) return true;
      const hay = [
        pr.title,
        `#${pr.number}`,
        pr.repo,
        pr.repo_label,
        pr.author ?? "",
        pr.head_ref,
        pr.base_ref,
        ...pr.labels.map((l) => l.name),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
    const repoOrderMap = new Map<string, number>();
    const orderSource = trackedRepos.length > 0 ? trackedRepos : data.repos;
    orderSource.forEach((r, idx) => repoOrderMap.set(r.slug, idx));
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      const aMs = Date.parse(a.updated_at);
      const bMs = Date.parse(b.updated_at);
      const updatedDiff = (Number.isNaN(bMs) ? 0 : bMs) - (Number.isNaN(aMs) ? 0 : aMs);
      const tieBreak = updatedDiff !== 0 ? updatedDiff : b.number - a.number;
      if (sortBy === "repo_order") {
        const orderDiff =
          (repoOrderMap.get(a.repo_slug) ?? 999) - (repoOrderMap.get(b.repo_slug) ?? 999);
        return orderDiff !== 0 ? orderDiff : tieBreak;
      }
      if (sortBy === "unread_first") {
        const unreadDiff = Number(Boolean(b.unread)) - Number(Boolean(a.unread));
        return unreadDiff !== 0 ? unreadDiff : tieBreak;
      }
      return tieBreak;
    });
    return sorted;
  }, [data, draftFilter, unreadOnly, prQuery, sortBy, trackedRepos]);

  if (isDetailView) {
    const pr = detail?.item;
    const checks = detail?.checks;
    const checkSummary = checksBadge(checks);
    const totalConversation =
      (detail?.comments.length ?? 0) +
      (detail?.reviews.length ?? 0) +
      (detail?.review_comments.length ?? 0);

    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectPr(null, null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Pull Requests
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {pr && (
              <button
                type="button"
                disabled={readBusyKeys.has(`${pr.repo_slug}#${pr.number}`)}
                onClick={() =>
                  handleTogglePrRead(pr.repo_slug, pr.number, !pr.unread, pr.updated_at)
                }
                aria-label={
                  pr.unread
                    ? `Mark PR #${pr.number} as read`
                    : `Mark PR #${pr.number} as unread`
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
              >
                {pr.unread ? (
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
            <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-400">
              Read-only
            </span>
            {pr && (
              <a
                href={pr.html_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-indigo-200"
              >
                Open on GitHub
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>

        {detailLoading && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            Loading pull request #{selectedPrNumber}...
          </div>
        )}

        {detailError && !detailLoading && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-5 text-sm text-rose-200"
          >
            Failed to load pull request: {detailError}
          </div>
        )}

        {pr && !detailLoading && (
          <>
            <header className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold leading-snug text-slate-100">
                      {pr.title}
                    </h2>
                    <span className="font-mono text-base text-slate-500">#{pr.number}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium capitalize ${
                        pr.state === "merged"
                          ? "border-purple-500/40 bg-purple-500/15 text-purple-200"
                          : pr.state === "closed"
                            ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                            : pr.draft
                              ? "border-slate-700 bg-slate-800 text-slate-300"
                              : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                      }`}
                    >
                      <PrStatusIcon pr={pr} className="h-3.5 w-3.5" />
                      {pr.state === "open" && pr.draft ? "Draft" : pr.state}
                    </span>

                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-medium text-slate-300">
                      {pr.is_private && <Lock className="h-3 w-3 text-slate-500" />}
                      {pr.repo_label}
                    </span>

                    {pr.head_ref && pr.base_ref && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-indigo-200">
                        <GitBranch className="h-3 w-3 text-slate-500" />
                        {pr.head_ref}
                        <ArrowRight className="h-3 w-3 text-slate-500" />
                        {pr.base_ref}
                      </span>
                    )}

                    {pr.author && (
                      <span>
                        by <span className="font-medium text-slate-200">{pr.author}</span>
                      </span>
                    )}
                    <span>· updated {relativeTime(pr.updated_at)}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                {(pr.additions !== null || pr.deletions !== null) && (
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <span className="text-emerald-400">+{pr.additions ?? 0}</span>
                    <span className="text-rose-400">-{pr.deletions ?? 0}</span>
                  </span>
                )}
                {pr.changed_files !== null && (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <FileCode2 className="h-3.5 w-3.5" />
                    {pr.changed_files} file(s)
                  </span>
                )}
                {pr.commits !== null && (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <GitCommitHorizontal className="h-3.5 w-3.5" />
                    {pr.commits} commit(s)
                  </span>
                )}
                {pr.state === "open" && pr.mergeable !== null && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                      !pr.mergeable
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                        : pr.mergeable_state === "blocked" || pr.mergeable_state === "unstable"
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                          : "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                    }`}
                  >
                    {!pr.mergeable
                      ? "Conflicts"
                      : pr.mergeable_state === "blocked" || pr.mergeable_state === "unstable"
                        ? "Checks blocking"
                        : "Mergeable"}
                  </span>
                )}
                {pr.labels.map((lbl) => (
                  <span
                    key={lbl.name}
                    className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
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
            </header>

            {/* CI Checks Panel */}
            {checks && checks.total > 0 && (
              <section
                aria-label="CI checks"
                className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-slate-400" />
                    <h3 className="text-sm font-semibold text-slate-100">CI Checks</h3>
                  </div>
                  {checkSummary && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${checkSummary.className}`}
                    >
                      {checkSummary.icon}
                      {checkSummary.label}
                    </span>
                  )}
                </div>
                <div className="mt-3 divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
                  {checks.items.map((chk, idx) => (
                    <div
                      key={`${chk.source}-${chk.name}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {checkRunIcon(chk.status, chk.conclusion)}
                        <span className="truncate font-medium text-slate-200">{chk.name}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          {chk.conclusion || chk.status}
                        </span>
                      </div>
                      {chk.html_url && (
                        <a
                          href={chk.html_url}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-slate-500 hover:text-indigo-300"
                          aria-label={`Open check ${chk.name} on GitHub`}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Sub-tabs */}
            <div className="flex gap-1 border-b border-slate-800">
              <button
                type="button"
                onClick={() => setDetailTab("conversation")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
                  detailTab === "conversation"
                    ? "border-indigo-500 text-indigo-200"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Conversation ({totalConversation})
              </button>
              <button
                type="button"
                onClick={() => setDetailTab("files")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
                  detailTab === "files"
                    ? "border-indigo-500 text-indigo-200"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                Files Changed ({detail?.files.length ?? 0})
              </button>
            </div>

            {detailTab === "conversation" && (
              <div className="space-y-4">
                {/* PR Body */}
                <article className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75">
                  <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-xs text-slate-400">
                    <span>
                      <span className="font-semibold text-slate-200">{pr.author ?? "Author"}</span>{" "}
                      <span className="ml-1 text-slate-500">
                        opened {formatDate(pr.created_at)}
                      </span>
                    </span>
                    <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400">
                      Description
                    </span>
                  </div>
                  <div className="p-5">
                    <MarkdownView content={pr.body} />
                  </div>
                </article>

                {/* Reviews */}
                {detail && detail.reviews.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      Reviews ({detail.reviews.length})
                    </h3>
                    {detail.reviews.map((rv) => {
                      const badge = reviewBadgeStyle(rv.state);
                      const isNew = newActivity.newReviewIds.has(rv.id);
                      const showDivider =
                        newActivity.dividerTarget?.kind === "review" &&
                        newActivity.dividerTarget.id === rv.id;
                      return (
                        <div key={rv.id} className="space-y-2">
                          {showDivider && (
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
                          <article className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/65">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-400">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-200">{rv.author}</span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                                {isNew && (
                                  <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                                    New
                                  </span>
                                )}
                                <span className="text-slate-500">
                                  {formatDate(rv.submitted_at)}
                                </span>
                              </div>
                              {rv.html_url && (
                                <a
                                  href={rv.html_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-slate-500 hover:text-indigo-300"
                                  aria-label="Open review on GitHub"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                            {rv.body.trim() && (
                              <div className="p-4">
                                <MarkdownView content={rv.body} />
                              </div>
                            )}
                          </article>
                        </div>
                      );
                    })}
                  </section>
                )}

                {/* Issue Comments */}
                {detail && detail.comments.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      Comments ({detail.comments.length})
                    </h3>
                    {detail.comments.map((comment) => {
                      const isHighlighted = highlightedCommentId === comment.id;
                      const isNew = newActivity.newCommentIds.has(comment.id);
                      const showDivider =
                        newActivity.dividerTarget?.kind === "comment" &&
                        newActivity.dividerTarget.id === comment.id;
                      return (
                        <div key={comment.id} className="space-y-2">
                          {showDivider && (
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
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-200">
                                  {comment.author}
                                </span>
                                {isNew && (
                                  <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                                    New
                                  </span>
                                )}
                                <a
                                  href={`#comment-${comment.id}`}
                                  className="text-slate-500 hover:text-indigo-300 hover:underline"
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
                    })}
                  </section>
                )}

                {/* Inline Review Comments */}
                {detail && detail.review_comments.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      Inline Review Comments ({detail.review_comments.length})
                    </h3>
                    {detail.review_comments.map((rc) => {
                      const isNew = newActivity.newReviewCommentIds.has(rc.id);
                      const showDivider =
                        newActivity.dividerTarget?.kind === "review_comment" &&
                        newActivity.dividerTarget.id === rc.id;
                      return (
                        <div key={rc.id} className="space-y-2">
                          {showDivider && (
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
                          <article className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/65">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-400">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-200">{rc.author}</span>
                                <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                                  {rc.path}
                                  {rc.line ? `:${rc.line}` : ""}
                                </span>
                                {isNew && (
                                  <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                                    New
                                  </span>
                                )}
                                <span className="text-slate-500">
                                  {formatDate(rc.created_at)}
                                </span>
                              </div>
                              {rc.html_url && (
                                <a
                                  href={rc.html_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-slate-500 hover:text-indigo-300"
                                  aria-label="Open inline comment on GitHub"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                            <div className="p-4">
                              <MarkdownView content={rc.body} />
                            </div>
                          </article>
                        </div>
                      );
                    })}
                  </section>
                )}
              </div>
            )}

            {detailTab === "files" && (
              <section
                aria-label="Changed files"
                className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-xs text-slate-400">
                  <span>{detail?.files.length ?? 0} file(s) changed</span>
                  <span className="font-mono">
                    <span className="text-emerald-400">+{pr.additions ?? 0}</span>{" "}
                    <span className="text-rose-400">-{pr.deletions ?? 0}</span>
                  </span>
                </div>
                {!detail || detail.files.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No changed file details returned.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/80">
                    {detail.files.map((file) => (
                      <div
                        key={file.filename}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-900/50"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium capitalize ${fileStatusBadge(
                              file.status,
                            )}`}
                          >
                            {file.status}
                          </span>
                          <span className="truncate font-mono text-[11px] text-slate-200">
                            {file.previous_filename
                              ? `${file.previous_filename} → ${file.filename}`
                              : file.filename}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 font-mono text-[11px]">
                          <span className="text-emerald-400">+{file.additions}</span>
                          <span className="text-rose-400">-{file.deletions}</span>
                          {file.blob_url && (
                            <a
                              href={file.blob_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-slate-500 hover:text-indigo-300"
                              aria-label={`View ${file.filename} on GitHub`}
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
            <GitPullRequest className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-100">
                Pull Requests
              </h2>
              <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-xs font-medium text-slate-300">
                {filteredItems.length}
              </span>
              <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                Read-only
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Unified view across all tracked GitHub repositories
            </p>
          </div>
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
          {trackedRepos.length > 0 && (onToggleRepoNotifications || onReorderRepos) && (
            <button
              type="button"
              aria-expanded={notifPanelOpen}
              title="Reorder repositories and toggle unread notifications"
              onClick={() => setNotifPanelOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                notifPanelOpen
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-600 hover:bg-slate-800"
              }`}
            >
              {enabledNotifCount < trackedRepos.length ? (
                <BellOff className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <Bell className="h-3.5 w-3.5 text-sky-400" />
              )}
              <span>Repos &amp; Notifications</span>
              {enabledNotifCount < trackedRepos.length && (
                <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {enabledNotifCount}/{trackedRepos.length}
                </span>
              )}
            </button>
          )}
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

      {notifPanelOpen &&
        trackedRepos.length > 0 &&
        (onToggleRepoNotifications || onReorderRepos) && (
          <section
            aria-label="Repository notification settings"
            className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
          >
            <p className="text-[11px] font-medium text-slate-400">
              Toggle unread notifications and reorder repositories (shared with Action Items)
            </p>
            <div className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
              {trackedRepos.map((repo, idx) => {
                const enabled = repo.notifications_enabled !== false;
                return (
                  <div
                    key={repo.slug}
                    draggable={Boolean(onReorderRepos) && trackedRepos.length > 1 && !reorderBusy}
                    onDragStart={() => setDraggedSlug(repo.slug)}
                    onDragOver={(e) => {
                      if (onReorderRepos && draggedSlug && draggedSlug !== repo.slug) {
                        e.preventDefault();
                      }
                    }}
                    onDrop={() => {
                      void handleDropRepo(repo.slug);
                    }}
                    onDragEnd={() => setDraggedSlug(null)}
                    className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 transition ${
                      draggedSlug === repo.slug ? "bg-indigo-500/10 opacity-70" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {onReorderRepos && trackedRepos.length > 1 && (
                        <GripVertical
                          className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-500"
                          aria-hidden="true"
                        />
                      )}
                      <span className="font-medium text-slate-100">{repo.label}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {repo.full_name}
                      </span>
                      {repo.is_private !== null && (
                        <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400">
                          {repo.is_private ? "Private" : "Public"}
                        </span>
                      )}
                      {idx === 0 && trackedRepos.length > 1 && (
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-200">
                          Opens first
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {onReorderRepos && trackedRepos.length > 1 && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0 || reorderBusy}
                            aria-label={`Move ${repo.full_name} up`}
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
                            aria-label={`Move ${repo.full_name} down`}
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
                          disabled={notifBusySlugs.has(repo.slug)}
                          aria-pressed={enabled}
                          aria-label={
                            enabled
                              ? `Mute notifications for ${repo.full_name}`
                              : `Enable notifications for ${repo.full_name}`
                          }
                          onClick={() => handleToggleNotif(repo.slug, !enabled)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition disabled:opacity-40 ${
                            enabled
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
                              : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                          }`}
                        >
                          {enabled ? (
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
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

      {/* Repo Pill Bar */}
      {repoPills.length > 0 && (
        <div role="tablist" aria-label="Filter pull requests by repository" className="flex flex-wrap gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={!selectedRepoSlug}
            onClick={() => onSelectRepo(null)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              !selectedRepoSlug
                ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
            }`}
          >
            All Repos
            {!selectedRepoSlug && data && (
              <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                {data.items.length}
              </span>
            )}
            {!selectedRepoSlug &&
              data &&
              (data.unread_count ?? unreadInListCount) > 0 && (
                <span
                  title={`${data.unread_count ?? unreadInListCount} unread`}
                  className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden="true" />
                  {data.unread_count ?? unreadInListCount}
                </span>
              )}
          </button>

          {repoPills.map((repo) => {
            const active = selectedRepoSlug === repo.slug;
            return (
              <button
                key={repo.slug}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectRepo(repo.slug)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                    : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                }`}
              >
                {repo.isPrivate && <Lock className="h-3 w-3 text-slate-500" />}
                {repo.label}
                {repo.count !== undefined && (
                  <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    {repo.count}
                  </span>
                )}
                {!repo.notificationsEnabled ? (
                  <span title="Notifications muted" className="inline-flex items-center">
                    <BellOff
                      className="h-3 w-3 text-slate-500"
                      aria-label="Notifications muted"
                    />
                  </span>
                ) : (
                  repo.unreadCount > 0 && (
                    <span
                      title={`${repo.unreadCount} unread`}
                      className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden="true" />
                      {repo.unreadCount}
                    </span>
                  )
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            {(
              [
                ["open", "Open"],
                ["closed", "Closed & Merged"],
                ["all", "All"],
              ] as const
            ).map(([st, label]) => (
              <button
                key={st}
                type="button"
                onClick={() => onStateFilterChange(st)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  stateFilter === st
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            {(
              [
                ["all", "All"],
                ["ready", "Ready"],
                ["draft", "Draft"],
              ] as const
            ).map(([df, label]) => (
              <button
                key={df}
                type="button"
                onClick={() => setDraftFilter(df)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  draftFilter === df
                    ? "bg-slate-700 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition ${
              unreadOnly
                ? "border-sky-500/50 bg-sky-500/20 text-sky-100"
                : "border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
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

        <div className="flex flex-wrap items-center gap-2">
          {unreadInListCount > 0 && (
            <button
              type="button"
              disabled={markAllBusy}
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5 text-sky-400" />
              Mark all read
            </button>
          )}
          <select
            aria-label="Sort pull requests"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as PrSortKey)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="updated_desc">Recently updated</option>
            <option value="repo_order">Repo order</option>
            <option value="unread_first">Unread first</option>
          </select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              aria-label="Search pull requests"
              value={prQuery}
              onChange={(e) => onPrQueryChange(e.target.value)}
              placeholder="Filter PRs, branch, repo..."
              className="w-60 rounded-xl border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Errors */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          Failed to load pull requests: {error}
        </div>
      )}

      {data && data.errors.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <div className="font-semibold">Some repositories reported errors:</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {data.errors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* List */}
      {loading && !data ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          Loading pull requests...
        </div>
      ) : data && !data.configured ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
          Configure GitHub integration (<code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200">GITHUB_TOKEN</code> and tracked repositories) to view pull requests here.
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="space-y-2.5 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
          <p>
            {unreadOnly
              ? `No unread ${stateFilter === "all" ? "" : `${stateFilter} `}pull requests.`
              : `No ${stateFilter === "all" ? "" : `${stateFilter} `}pull requests match the current filters.`}
          </p>
          {unreadOnly && (
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              Clear unread filter
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75 divide-y divide-slate-800/80">
          {filteredItems.map((pr) => {
            const checkBadge = checksBadge(pr.checks);
            const isUnread = Boolean(pr.unread);
            const isReadBusy = readBusyKeys.has(`${pr.repo_slug}#${pr.number}`);
            return (
              <div
                key={`${pr.repo_slug}-${pr.number}`}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-slate-800/45 ${
                  isUnread ? "bg-sky-500/[0.04]" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectPr(pr.repo_slug, pr.number)}
                  className="min-w-0 flex-1 space-y-1.5 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {isUnread && (
                      <span
                        aria-label="Unread pull request"
                        title="Unread"
                        className="h-2 w-2 shrink-0 rounded-full bg-sky-400"
                      />
                    )}
                    <PrStatusIcon pr={pr} />
                    <span
                      className={`text-sm hover:text-indigo-200 ${
                        isUnread
                          ? "font-semibold text-slate-50"
                          : "font-medium text-slate-300"
                      }`}
                    >
                      {pr.title}
                    </span>
                    <span className="font-mono text-xs text-slate-500">#{pr.number}</span>
                    {pr.state === "open" && pr.draft && (
                      <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                        Draft
                      </span>
                    )}
                    {checkBadge && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${checkBadge.className}`}
                      >
                        {checkBadge.icon}
                        {checkBadge.label}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-medium text-slate-300">
                      {pr.is_private && <Lock className="h-2.5 w-2.5 text-slate-500" />}
                      {pr.repo_label}
                    </span>

                    {pr.head_ref && pr.base_ref && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {pr.head_ref} → {pr.base_ref}
                      </span>
                    )}

                    {pr.labels.slice(0, 4).map((lbl) => (
                      <span
                        key={lbl.name}
                        className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                        style={{
                          borderColor: `#${lbl.color}66`,
                          backgroundColor: `#${lbl.color}24`,
                          color: "#f1f5f9",
                        }}
                      >
                        {lbl.name}
                      </span>
                    ))}

                    <span>
                      {pr.author ? `${pr.author} · ` : ""}updated {relativeTime(pr.updated_at)}
                    </span>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-3 text-xs text-slate-400">
                  {pr.comments + pr.review_comments > 0 && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                      <MessageSquare className="h-3.5 w-3.5" />
                      {pr.comments + pr.review_comments}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={isReadBusy}
                    onClick={() =>
                      handleTogglePrRead(pr.repo_slug, pr.number, !isUnread, pr.updated_at)
                    }
                    aria-label={
                      isUnread
                        ? `Mark PR #${pr.number} as read`
                        : `Mark PR #${pr.number} as unread`
                    }
                    title={isUnread ? "Mark as read" : "Mark as unread"}
                    className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-40"
                  >
                    {isUnread ? (
                      <MailOpen className="h-3.5 w-3.5 text-sky-400" />
                    ) : (
                      <Mail className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <a
                    href={pr.html_url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Open PR #${pr.number} on GitHub`}
                    className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-slate-600 hover:text-slate-100"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
