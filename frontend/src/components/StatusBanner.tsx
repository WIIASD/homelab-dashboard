import { AlertTriangle, Info } from "lucide-react";

interface StatusBannerProps {
  tone?: "warning" | "info";
  title: string;
  message: string;
}

export function StatusBanner({ tone = "warning", title, message }: StatusBannerProps) {
  const isWarning = tone === "warning";
  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
        isWarning
          ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
          : "border-indigo-500/30 bg-indigo-500/10 text-indigo-200"
      }`}
    >
      {isWarning ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
      ) : (
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
      )}
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 text-xs opacity-90">{message}</p>
      </div>
    </div>
  );
}
