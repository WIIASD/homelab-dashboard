import { FormEvent, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Lock, X } from "lucide-react";
import type {
  NpmAccessListOption,
  NpmCertificateOption,
  ProxyHost,
  ProxyHostWritePayload,
} from "../types";

interface ProxyHostModalProps {
  mode: "create" | "edit";
  proxy?: ProxyHost;
  certificates: NpmCertificateOption[];
  accessLists: NpmAccessListOption[];
  onClose: () => void;
  onSubmit: (payload: ProxyHostWritePayload, proxyId?: number) => Promise<void>;
}

function matchWildcardCert(
  domainInput: string,
  certificates: NpmCertificateOption[],
): NpmCertificateOption | null {
  const first = domainInput
    .split(/[,\n\s]+/)
    .map((d) => d.trim().toLowerCase())
    .find(Boolean);
  if (!first) return null;

  // Prefer exact match first, then wildcard match
  for (const cert of certificates) {
    if (cert.domain_names.some((pat) => pat.toLowerCase() === first)) {
      return cert;
    }
  }
  const parts = first.split(".");
  if (parts.length >= 2) {
    const wildcard = `*.${parts.slice(1).join(".")}`;
    for (const cert of certificates) {
      if (cert.domain_names.some((pat) => pat.toLowerCase() === wildcard)) {
        return cert;
      }
    }
  }
  return null;
}

export function ProxyHostModal({
  mode,
  proxy,
  certificates,
  accessLists,
  onClose,
  onSubmit,
}: ProxyHostModalProps) {
  const [domainsText, setDomainsText] = useState(
    mode === "edit" && proxy ? proxy.domain_names.join(", ") : "",
  );
  const [forwardScheme, setForwardScheme] = useState<"http" | "https">(
    mode === "edit" && proxy?.forward_scheme === "https" ? "https" : "http",
  );
  const [forwardHost, setForwardHost] = useState(mode === "edit" && proxy ? proxy.forward_host : "");
  const [forwardPort, setForwardPort] = useState(
    mode === "edit" && proxy ? String(proxy.forward_port) : "",
  );
  const [certificateId, setCertificateId] = useState<number>(
    mode === "edit" && proxy ? (proxy.certificate_id ?? 0) : 0,
  );
  const [certManuallySet, setCertManuallySet] = useState(mode === "edit");
  const [accessListId, setAccessListId] = useState<number>(
    mode === "edit" && proxy ? (proxy.access_list_id ?? 0) : 0,
  );
  const [sslForced, setSslForced] = useState(mode === "edit" && proxy ? proxy.ssl_forced : true);
  const [http2Support, setHttp2Support] = useState(
    mode === "edit" && proxy ? Boolean(proxy.http2_support) : true,
  );
  const [hstsEnabled, setHstsEnabled] = useState(
    mode === "edit" && proxy ? Boolean(proxy.hsts_enabled) : false,
  );
  const [hstsSubdomains, setHstsSubdomains] = useState(
    mode === "edit" && proxy ? Boolean(proxy.hsts_subdomains) : false,
  );
  const [websocketSupport, setWebsocketSupport] = useState(
    mode === "edit" && proxy ? proxy.websocket_support : true,
  );
  const [blockExploits, setBlockExploits] = useState(
    mode === "edit" && proxy ? Boolean(proxy.block_exploits) : true,
  );
  const [cachingEnabled, setCachingEnabled] = useState(
    mode === "edit" && proxy ? Boolean(proxy.caching_enabled) : false,
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedEdited, setAdvancedEdited] = useState(false);
  const [advancedConfig, setAdvancedConfig] = useState(
    mode === "edit" && proxy ? (proxy.advanced_config ?? "") : "",
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasCert = certificateId > 0;
  const matchedCertHint = useMemo(
    () => (mode === "create" ? matchWildcardCert(domainsText, certificates) : null),
    [mode, domainsText, certificates],
  );

  const handleDomainsChange = (val: string) => {
    setDomainsText(val);
    if (mode === "create" && !certManuallySet) {
      const matched = matchWildcardCert(val, certificates);
      if (matched) {
        setCertificateId(matched.id);
        setSslForced(true);
        setHttp2Support(true);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const domainNames = domainsText
      .split(/[,\n\s]+/)
      .map((d) => d.trim())
      .filter(Boolean);
    if (domainNames.length === 0) {
      setError("Enter at least one domain name.");
      return;
    }

    const host = forwardHost.trim();
    if (!host) {
      setError("Enter a forward host or IP address.");
      return;
    }

    const port = Number(forwardPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError("Port must be a number between 1 and 65535.");
      return;
    }

    const payload: ProxyHostWritePayload = {
      domain_names: domainNames,
      forward_scheme: forwardScheme,
      forward_host: host,
      forward_port: port,
      certificate_id: certificateId,
      access_list_id: accessListId,
      ssl_forced: hasCert && sslForced,
      http2_support: hasCert && http2Support,
      hsts_enabled: hasCert && hstsEnabled,
      hsts_subdomains: hasCert && hstsEnabled && hstsSubdomains,
      block_exploits: blockExploits,
      caching_enabled: cachingEnabled,
      allow_websocket_upgrade: websocketSupport,
      advanced_config: mode === "edit" && !advancedEdited ? null : advancedConfig,
    };

    setSaving(true);
    try {
      await onSubmit(payload, proxy?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save proxy host");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "create" ? "Add proxy host" : "Edit proxy host"}
    >
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {mode === "create" ? "Add Proxy Host" : "Edit Proxy Host"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Changes apply directly to Nginx Proxy Manager.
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Domains */}
          <div>
            <label
              htmlFor="npm-domains"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Domain Name(s)
            </label>
            <input
              id="npm-domains"
              type="text"
              value={domainsText}
              onChange={(e) => handleDomainsChange(e.target.value)}
              placeholder="dash.local.example.com"
              required
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
            />
            {mode === "create" && matchedCertHint && certificateId === matchedCertHint.id && (
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-300">
                <Lock className="h-3 w-3" />
                Auto-selected SSL cert: {matchedCertHint.nice_name}
              </p>
            )}
          </div>

          {/* Forward target */}
          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-3">
              <label
                htmlFor="npm-scheme"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Scheme
              </label>
              <select
                id="npm-scheme"
                value={forwardScheme}
                onChange={(e) => setForwardScheme(e.target.value as "http" | "https")}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-sm text-slate-100 outline-none focus:border-indigo-500"
              >
                <option value="http">http</option>
                <option value="https">https</option>
              </select>
            </div>

            <div className="col-span-6">
              <label
                htmlFor="npm-forward-host"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Forward Host / IP
              </label>
              <input
                id="npm-forward-host"
                type="text"
                value={forwardHost}
                onChange={(e) => setForwardHost(e.target.value)}
                placeholder="10.0.0.10"
                required
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
              />
            </div>

            <div className="col-span-3">
              <label
                htmlFor="npm-forward-port"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Port
              </label>
              <input
                id="npm-forward-port"
                type="number"
                min={1}
                max={65535}
                value={forwardPort}
                onChange={(e) => setForwardPort(e.target.value)}
                placeholder="7576"
                required
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Cert & ACL */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="npm-certificate"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                SSL Certificate
              </label>
              <select
                id="npm-certificate"
                value={certificateId}
                onChange={(e) => {
                  setCertManuallySet(true);
                  setCertificateId(Number(e.target.value));
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
              >
                <option value={0}>None (HTTP only)</option>
                {certificates.map((cert) => (
                  <option key={cert.id} value={cert.id}>
                    {cert.nice_name}
                    {cert.days_remaining !== null ? ` (${cert.days_remaining}d left)` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="npm-access-list"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Access List
              </label>
              <select
                id="npm-access-list"
                value={accessListId}
                onChange={(e) => setAccessListId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
              >
                <option value={0}>Publicly Accessible</option>
                {accessLists.map((acl) => (
                  <option key={acl.id} value={acl.id}>
                    {acl.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Toggles */}
          <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs sm:grid-cols-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={websocketSupport}
                onChange={(e) => setWebsocketSupport(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              WebSockets
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={blockExploits}
                onChange={(e) => setBlockExploits(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              Block Exploits
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={cachingEnabled}
                onChange={(e) => setCachingEnabled(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              Cache Assets
            </label>
            <label
              className={`inline-flex items-center gap-2 ${
                hasCert ? "cursor-pointer text-slate-200" : "cursor-not-allowed text-slate-600"
              }`}
            >
              <input
                type="checkbox"
                disabled={!hasCert}
                checked={hasCert && sslForced}
                onChange={(e) => setSslForced(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              Force SSL
            </label>
            <label
              className={`inline-flex items-center gap-2 ${
                hasCert ? "cursor-pointer text-slate-200" : "cursor-not-allowed text-slate-600"
              }`}
            >
              <input
                type="checkbox"
                disabled={!hasCert}
                checked={hasCert && http2Support}
                onChange={(e) => setHttp2Support(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              HTTP/2
            </label>
            <label
              className={`inline-flex items-center gap-2 ${
                hasCert ? "cursor-pointer text-slate-200" : "cursor-not-allowed text-slate-600"
              }`}
            >
              <input
                type="checkbox"
                disabled={!hasCert}
                checked={hasCert && hstsEnabled}
                onChange={(e) => setHstsEnabled(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              HSTS
            </label>
          </div>

          {hasCert && hstsEnabled && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={hstsSubdomains}
                onChange={(e) => setHstsSubdomains(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900"
              />
              Include HSTS subdomains
            </label>
          )}

          {/* Collapsible Advanced Nginx Config */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/40">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-slate-300 hover:text-slate-100"
            >
              <span className="inline-flex items-center gap-1.5">
                {showAdvanced ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Advanced Nginx Config
              </span>
              {proxy?.advanced_config && (
                <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-300">
                  Custom config preserved
                </span>
              )}
            </button>
            {showAdvanced && (
              <div className="border-t border-slate-800 p-3">
                <textarea
                  rows={4}
                  value={advancedConfig}
                  onChange={(e) => {
                    setAdvancedEdited(true);
                    setAdvancedConfig(e.target.value);
                  }}
                  placeholder="# Optional custom Nginx directives"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-200 outline-none focus:border-indigo-500"
                />
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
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
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving
                ? "Saving..."
                : mode === "create"
                  ? "Create Proxy"
                  : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
