import { FormEvent, useState } from "react";
import { X } from "lucide-react";
import type { ProxyHost, ProxyMetadataUpdate } from "../types";

interface ProxyEditModalProps {
  proxy: ProxyHost;
  onClose: () => void;
  onSave: (proxyId: number, payload: ProxyMetadataUpdate) => Promise<void>;
}

export function ProxyEditModal({ proxy, onClose, onSave }: ProxyEditModalProps) {
  const [displayName, setDisplayName] = useState(proxy.display_name ?? "");
  const [category, setCategory] = useState(proxy.category ?? "");
  const [notes, setNotes] = useState(proxy.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(proxy.id, {
        display_name: displayName.trim() || null,
        category: category.trim() || null,
        notes: notes.trim() || null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save metadata");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Edit service details"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Edit Service Details</h2>
            <p className="mt-0.5 font-mono text-xs text-slate-400">
              {proxy.domain_names.join(", ")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="proxy-display-name"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Friendly Name
            </label>
            <input
              id="proxy-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g., Media Server"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="proxy-category"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Category
            </label>
            <input
              id="proxy-category"
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g., Media, Infra, Dev"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="proxy-notes"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Notes
            </label>
            <textarea
              id="proxy-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional local notes or reminders"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
