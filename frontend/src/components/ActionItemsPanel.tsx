import { FormEvent, useEffect, useState } from "react";
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  MessageSquare,
  Plus,
  X,
} from "lucide-react";
import type { ActionItem, CreateActionItemPayload, IssueLabel } from "../types";
import { StatusBanner } from "./StatusBanner";

interface DraftIssue {
  title: string;
  body: string;
  labels: string[];
}

interface ActionItemsPanelProps {
  items: ActionItem[];
  labels: IssueLabel[];
  loading: boolean;
  configured: boolean;
  repo: string | null;
  repoUrl: string | null;
  error: string | null;
  stateFilter: "open" | "closed";
  selectedLabel: string | null;
  issueQuery: string;
  draft: DraftIssue | null;
  onStateFilterChange: (state: "open" | "closed") => void;
  onLabelFilterChange: (label: string | null) => void;
  onIssueQueryChange: (q: string) => void;
  onClearDraft: () => void;
  onCreateIssue: (payload: CreateActionItemPayload) => Promise<void>;
  onToggleState: (item: ActionItem) => Promise<void>;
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

export function ActionItemsPanel({
  items,
  labels,
  loading,
  configured,
  repo,
  repoUrl,
  error,
  stateFilter,
  selectedLabel,
  issueQuery,
  draft,
  onStateFilterChange,
  onLabelFilterChange,
  onIssueQueryChange,
  onClearDraft,
  onCreateIssue,
  onToggleState,
}: ActionItemsPanelProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [selectedFormLabels, setSelectedFormLabels] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  useEffect(() => {
    if (draft) {
      setTitle(draft.title);
      setBody(draft.body);
      setSelectedFormLabels(draft.labels);
      setFormOpen(true);
      setSubmitError(null);
    }
  }, [draft]);

  const toggleFormLabel = (name: string) => {
    setSelectedFormLabels((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onCreateIssue({
        title: title.trim(),
        body: body.trim(),
        labels: selectedFormLabels,
      });
      setTitle("");
      setBody("");
      setSelectedFormLabels([]);
      setFormOpen(false);
      onClearDraft();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to create action item");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (item: ActionItem) => {
    setTogglingId(item.number);
    try {
      await onToggleState(item);
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <aside className="flex flex-col gap-4 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">Action Items</h2>
          {repo && repoUrl ? (
            <a
              href={`${repoUrl}/issues`}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs text-slate-400 hover:text-indigo-300"
            >
              {repo}
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <p className="text-xs text-slate-500">GitHub Issues</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setFormOpen((open) => !open);
            setSubmitError(null);
            if (formOpen) onClearDraft();
          }}
          disabled={!configured || Boolean(error)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {formOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {formOpen ? "Close" : "New"}
        </button>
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

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="space-y-2.5 rounded-xl border border-slate-700/80 bg-slate-950/70 p-3"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Action item title"
            aria-label="Action item title"
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
          />
          <textarea
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Notes (markdown supported)"
            aria-label="Action item notes"
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
          />
          {labels.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {labels.map((lbl) => {
                const active = selectedFormLabels.includes(lbl.name);
                return (
                  <button
                    key={lbl.name}
                    type="button"
                    onClick={() => toggleFormLabel(lbl.name)}
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                      active
                        ? "border-indigo-400 bg-indigo-500/25 text-indigo-100"
                        : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {lbl.name}
                  </button>
                );
              })}
            </div>
          )}
          {submitError && <p className="text-xs text-rose-400">{submitError}</p>}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {submitting ? "Creating..." : "Create Issue"}
            </button>
          </div>
        </form>
      )}

      {/* Tabs + inline filter */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950/70 p-0.5 text-xs">
          {(["open", "closed"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onStateFilterChange(st)}
              className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
                stateFilter === st
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={issueQuery}
          onChange={(e) => onIssueQueryChange(e.target.value)}
          placeholder="Filter issues..."
          aria-label="Filter action items"
          className="w-36 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-indigo-500"
        />
      </div>

      {labels.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {labels.map((lbl) => (
            <button
              key={lbl.name}
              type="button"
              onClick={() => onLabelFilterChange(selectedLabel === lbl.name ? null : lbl.name)}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                selectedLabel === lbl.name
                  ? "border-indigo-400/70 bg-indigo-500/20 text-indigo-200"
                  : "border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200"
              }`}
            >
              {lbl.name}
            </button>
          ))}
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-800/50" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center">
          <p className="text-xs font-medium text-slate-400">
            {error ? "Waiting for GitHub connection" : `No ${stateFilter} action items`}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const isClosed = item.state === "closed";
            return (
              <li
                key={item.number}
                className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3 transition hover:border-slate-700"
              >
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    disabled={togglingId === item.number}
                    onClick={() => handleToggle(item)}
                    aria-label={
                      isClosed ? `Reopen issue #${item.number}` : `Close issue #${item.number}`
                    }
                    className="mt-0.5 shrink-0 text-slate-400 transition hover:text-emerald-400 disabled:opacity-40"
                  >
                    {isClosed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <a
                      href={item.html_url}
                      target="_blank"
                      rel="noreferrer"
                      className={`text-sm font-medium leading-snug hover:text-indigo-300 ${
                        isClosed ? "text-slate-400 line-through" : "text-slate-100"
                      }`}
                    >
                      {item.title}
                    </a>

                    {item.labels.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {item.labels.map((lbl) => (
                          <span
                            key={lbl.name}
                            className="rounded-full border px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              borderColor: `#${lbl.color}55`,
                              backgroundColor: `#${lbl.color}22`,
                              color: `#e2e8f0`,
                            }}
                          >
                            {lbl.name}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-1.5 flex items-center gap-3 font-mono text-[10px] text-slate-500">
                      <span>#{item.number}</span>
                      <span>{relativeTime(item.updated_at)}</span>
                      {item.comments > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="h-2.5 w-2.5" />
                          {item.comments}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
