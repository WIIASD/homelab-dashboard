import type { ProxmoxSelection } from "./components/ProxmoxStatusPage";

export type ActiveTab =
  | "server"
  | "proxies"
  | "actions"
  | "prs"
  | "containers"
  | "security"
  | "openrouter";
export type ContainersView = "containers" | "stacks";

export interface RouteState {
  tab: ActiveTab;
  issueRepoSlug: string | null;
  issueNumber: number | null;
  prRepoSlug: string | null;
  prNumber: number | null;
  commentId: number | null;
  proxmoxSelection: ProxmoxSelection;
  containersView: ContainersView;
  stackId: number | null;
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

  const base: Omit<RouteState, "tab"> = {
    issueRepoSlug: null,
    issueNumber: null,
    prRepoSlug: null,
    prNumber: null,
    commentId: null,
    proxmoxSelection: null,
    containersView: "containers",
    stackId: null,
  };

  if (path === "/security") {
    return { ...base, tab: "security" };
  }
  if (path === "/openrouter") {
    return { ...base, tab: "openrouter" };
  }
  const prDetailMatch = path.match(/^\/prs\/([A-Za-z0-9._-]+)\/(\d+)$/);
  if (prDetailMatch) {
    return {
      ...base,
      tab: "prs",
      prRepoSlug: prDetailMatch[1],
      prNumber: Number(prDetailMatch[2]),
      commentId,
    };
  }
  const prRepoMatch = path.match(/^\/prs\/([A-Za-z0-9._-]+)$/);
  if (prRepoMatch) {
    return {
      ...base,
      tab: "prs",
      prRepoSlug: prRepoMatch[1],
    };
  }
  if (path === "/prs") {
    return { ...base, tab: "prs" };
  }
  if (path === "/proxies") {
    return { ...base, tab: "proxies" };
  }
  const stackMatch = path.match(/^\/containers\/stacks\/(\d+)$/);
  if (stackMatch) {
    return {
      ...base,
      tab: "containers",
      containersView: "stacks",
      stackId: Number(stackMatch[1]),
    };
  }
  if (path === "/containers/stacks") {
    return { ...base, tab: "containers", containersView: "stacks" };
  }
  if (path === "/containers") {
    return { ...base, tab: "containers" };
  }
  const issueMatch = path.match(/^\/actions\/(\d+)$/);
  if (issueMatch) {
    return { ...base, tab: "actions", issueNumber: Number(issueMatch[1]), commentId };
  }
  const repoIssueMatch = path.match(/^\/actions\/([A-Za-z0-9._-]+)\/(\d+)$/);
  if (repoIssueMatch && !/^\d+$/.test(repoIssueMatch[1])) {
    return {
      ...base,
      tab: "actions",
      issueRepoSlug: repoIssueMatch[1],
      issueNumber: Number(repoIssueMatch[2]),
      commentId,
    };
  }
  const repoTabMatch = path.match(/^\/actions\/([A-Za-z0-9._-]+)$/);
  if (repoTabMatch && !/^\d+$/.test(repoTabMatch[1])) {
    return {
      ...base,
      tab: "actions",
      issueRepoSlug: repoTabMatch[1],
    };
  }
  if (path === "/actions") {
    return { ...base, tab: "actions" };
  }
  const nodeMatch = path.match(/^\/server\/node\/([^/]+)$/);
  if (nodeMatch) {
    return {
      ...base,
      tab: "server",
      proxmoxSelection: { kind: "node", node: decodeURIComponent(nodeMatch[1]) },
    };
  }
  const guestMatch = path.match(/^\/server\/(qemu|lxc)\/([^/]+)\/(\d+)$/);
  if (guestMatch) {
    return {
      ...base,
      tab: "server",
      proxmoxSelection: {
        kind: "guest",
        guestType: guestMatch[1] as "qemu" | "lxc",
        node: decodeURIComponent(guestMatch[2]),
        vmid: Number(guestMatch[3]),
      },
    };
  }
  return { ...base, tab: "server" };
}
