import { describe, expect, it } from "vitest";
import { normalizeLegacyHash, parseRoute } from "../routes";

const base = {
  issueRepoSlug: null,
  issueNumber: null,
  prRepoSlug: null,
  prNumber: null,
  commentId: null,
  proxmoxSelection: null,
  containersView: "containers" as const,
  stackId: null,
};

describe("routes", () => {
  it("parses clean paths with Server Status as default at /", () => {
    expect(parseRoute("/", "")).toEqual({ ...base, tab: "server" });
    expect(parseRoute("/server", "")).toEqual({ ...base, tab: "server" });
    expect(parseRoute("/proxies", "")).toEqual({ ...base, tab: "proxies" });
    expect(parseRoute("/containers", "")).toEqual({ ...base, tab: "containers" });
    expect(parseRoute("/security", "")).toEqual({ ...base, tab: "security" });
    expect(parseRoute("/security/", "")).toEqual({ ...base, tab: "security" });
    expect(parseRoute("/openrouter", "")).toEqual({ ...base, tab: "openrouter" });
    expect(parseRoute("/openrouter/", "")).toEqual({ ...base, tab: "openrouter" });
    expect(parseRoute("/prs", "")).toEqual({ ...base, tab: "prs" });
    expect(parseRoute("/prs/", "")).toEqual({ ...base, tab: "prs" });
    expect(parseRoute("/prs/my-app", "")).toEqual({
      ...base,
      tab: "prs",
      prRepoSlug: "my-app",
    });
    expect(parseRoute("/prs/my-app/42", "")).toEqual({
      ...base,
      tab: "prs",
      prRepoSlug: "my-app",
      prNumber: 42,
    });
    expect(parseRoute("/prs/my-app/42", "#comment-99")).toEqual({
      ...base,
      tab: "prs",
      prRepoSlug: "my-app",
      prNumber: 42,
      commentId: 99,
    });
    expect(parseRoute("/containers/stacks", "")).toEqual({
      ...base,
      tab: "containers",
      containersView: "stacks",
    });
    expect(parseRoute("/containers/stacks/39", "")).toEqual({
      ...base,
      tab: "containers",
      containersView: "stacks",
      stackId: 39,
    });
    expect(parseRoute("/containers/stacks/39/", "")).toEqual({
      ...base,
      tab: "containers",
      containersView: "stacks",
      stackId: 39,
    });
    expect(parseRoute("/actions", "")).toEqual({ ...base, tab: "actions" });
    expect(parseRoute("/actions/6", "")).toEqual({ ...base, tab: "actions", issueNumber: 6 });
    expect(parseRoute("/actions/6/", "")).toEqual({ ...base, tab: "actions", issueNumber: 6 });
    expect(parseRoute("/actions/6", "#comment-98765")).toEqual({
      ...base,
      tab: "actions",
      issueNumber: 6,
      commentId: 98765,
    });
    expect(parseRoute("/actions/my-app", "")).toEqual({
      ...base,
      tab: "actions",
      issueRepoSlug: "my-app",
    });
    expect(parseRoute("/actions/my-app/3", "")).toEqual({
      ...base,
      tab: "actions",
      issueRepoSlug: "my-app",
      issueNumber: 3,
    });
    expect(parseRoute("/actions/my-app/3", "#comment-55")).toEqual({
      ...base,
      tab: "actions",
      issueRepoSlug: "my-app",
      issueNumber: 3,
      commentId: 55,
    });
    expect(parseRoute("/server/node/pve1", "")).toEqual({
      ...base,
      tab: "server",
      proxmoxSelection: { kind: "node", node: "pve1" },
    });
    expect(parseRoute("/server/qemu/pve1/100", "")).toEqual({
      ...base,
      tab: "server",
      proxmoxSelection: { kind: "guest", guestType: "qemu", node: "pve1", vmid: 100 },
    });
  });

  it("parses legacy hash routes", () => {
    expect(parseRoute("", "#/actions/6")).toEqual({ ...base, tab: "actions", issueNumber: 6 });
    expect(parseRoute("/", "#/actions/6#comment-55")).toEqual({
      ...base,
      tab: "actions",
      issueNumber: 6,
      commentId: 55,
    });
    expect(parseRoute("/", "#/actions/my-app/3")).toEqual({
      ...base,
      tab: "actions",
      issueRepoSlug: "my-app",
      issueNumber: 3,
    });
    expect(parseRoute("/", "#/proxies")).toEqual({ ...base, tab: "proxies" });
    expect(parseRoute("/", "#/server")).toEqual({ ...base, tab: "server" });
    expect(parseRoute("/", "#/containers")).toEqual({ ...base, tab: "containers" });
    expect(parseRoute("/", "#/security")).toEqual({ ...base, tab: "security" });
    expect(parseRoute("/", "#/openrouter")).toEqual({ ...base, tab: "openrouter" });
    expect(parseRoute("/", "#/prs")).toEqual({ ...base, tab: "prs" });
    expect(parseRoute("/", "#/prs/my-app/42")).toEqual({
      ...base,
      tab: "prs",
      prRepoSlug: "my-app",
      prNumber: 42,
    });
    expect(parseRoute("/", "#/containers/stacks/39")).toEqual({
      ...base,
      tab: "containers",
      containersView: "stacks",
      stackId: 39,
    });
    expect(parseRoute("/", "#/")).toEqual({ ...base, tab: "server" });
  });

  it("normalizes only legacy #/ hashes and preserves comment anchors", () => {
    expect(normalizeLegacyHash("#/actions/6")).toBe("/actions/6");
    expect(normalizeLegacyHash("#/actions/6#comment-55")).toBe("/actions/6#comment-55");
    expect(normalizeLegacyHash("#/")).toBe("/");
    expect(normalizeLegacyHash("")).toBeNull();
    expect(normalizeLegacyHash("#comment-123")).toBeNull();
  });
});
