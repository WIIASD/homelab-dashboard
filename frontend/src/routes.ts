import type { ProxmoxSelection } from "./components/ProxmoxStatusPage";

export type ActiveTab = "server" | "proxies" | "actions" | "containers";

export interface RouteState {
  tab: ActiveTab;
  issueNumber: number | null;
  commentId: number | null;
  proxmoxSelection: ProxmoxSelection;
}

export function normalizeLegacyHash(hash: string): string | null {
  if (!hash.startsWith("#/")) {
    return null;
  }
  return hash.slice(1);
}

export function parseRoute(pathname: string, hash: string): RouteState {
  const legacy = normalizeLegacyHash(hash);
  let rawPath = pathname || "/";
  let effectiveHash = hash || "";

  if (legacy !== null) {
    const hashIdx = legacy.indexOf("#");
    if (hashIdx >= 0) {
      rawPath = legacy.slice(0, hashIdx) || "/";
      effectiveHash = legacy.slice(hashIdx);
    } else {
      rawPath = legacy || "/";
      effectiveHash = "";
    }
  }

  const path = rawPath.replace(/\/+$/, "") || "/";
  const commentMatch = effectiveHash.match(/^#comment-(\d+)$/);
  const commentId = commentMatch ? Number(commentMatch[1]) : null;

  if (path === "/proxies") {
    return { tab: "proxies", issueNumber: null, commentId: null, proxmoxSelection: null };
  }
  if (path === "/containers") {
    return { tab: "containers", issueNumber: null, commentId: null, proxmoxSelection: null };
  }
  const issueMatch = path.match(/^\/actions\/(\d+)$/);
  if (issueMatch) {
    return {
      tab: "actions",
      issueNumber: Number(issueMatch[1]),
      commentId,
      proxmoxSelection: null,
    };
  }
  if (path === "/actions") {
    return { tab: "actions", issueNumber: null, commentId: null, proxmoxSelection: null };
  }
  const nodeMatch = path.match(/^\/server\/node\/([^/]+)$/);
  if (nodeMatch) {
    return {
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: { kind: "node", node: decodeURIComponent(nodeMatch[1]) },
    };
  }
  const guestMatch = path.match(/^\/server\/(qemu|lxc)\/([^/]+)\/(\d+)$/);
  if (guestMatch) {
    return {
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: {
        kind: "guest",
        guestType: guestMatch[1] as "qemu" | "lxc",
        node: decodeURIComponent(guestMatch[2]),
        vmid: Number(guestMatch[3]),
      },
    };
  }
  return { tab: "server", issueNumber: null, commentId: null, proxmoxSelection: null };
}
