import { describe, expect, it } from "vitest";
import { normalizeLegacyHash, parseRoute } from "../routes";

describe("routes", () => {
  it("parses clean paths with Server Status as default at /", () => {
    expect(parseRoute("/", "")).toEqual({
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/server", "")).toEqual({
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/proxies", "")).toEqual({
      tab: "proxies",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/containers", "")).toEqual({
      tab: "containers",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/containers/stacks", "")).toEqual({
      tab: "containers",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "stacks",
      stackId: null,
    });
    expect(parseRoute("/containers/stacks/39", "")).toEqual({
      tab: "containers",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "stacks",
      stackId: 39,
    });
    expect(parseRoute("/containers/stacks/39/", "")).toEqual({
      tab: "containers",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "stacks",
      stackId: 39,
    });
    expect(parseRoute("/actions", "")).toEqual({
      tab: "actions",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/actions/6", "")).toEqual({
      tab: "actions",
      issueNumber: 6,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/actions/6/", "")).toEqual({
      tab: "actions",
      issueNumber: 6,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/actions/6", "#comment-98765")).toEqual({
      tab: "actions",
      issueNumber: 6,
      commentId: 98765,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/server/node/pve1", "")).toEqual({
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: { kind: "node", node: "pve1" },
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/server/qemu/pve1/100", "")).toEqual({
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: { kind: "guest", guestType: "qemu", node: "pve1", vmid: 100 },
      containersView: "containers",
      stackId: null,
    });
  });

  it("parses legacy hash routes", () => {
    expect(parseRoute("", "#/actions/6")).toEqual({
      tab: "actions",
      issueNumber: 6,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/", "#/actions/6#comment-55")).toEqual({
      tab: "actions",
      issueNumber: 6,
      commentId: 55,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/", "#/proxies")).toEqual({
      tab: "proxies",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/", "#/server")).toEqual({
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/", "#/containers")).toEqual({
      tab: "containers",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
    expect(parseRoute("/", "#/containers/stacks/39")).toEqual({
      tab: "containers",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "stacks",
      stackId: 39,
    });
    expect(parseRoute("/", "#/")).toEqual({
      tab: "server",
      issueNumber: null,
      commentId: null,
      proxmoxSelection: null,
      containersView: "containers",
      stackId: null,
    });
  });

  it("normalizes only legacy #/ hashes and preserves comment anchors", () => {
    expect(normalizeLegacyHash("#/actions/6")).toBe("/actions/6");
    expect(normalizeLegacyHash("#/actions/6#comment-55")).toBe("/actions/6#comment-55");
    expect(normalizeLegacyHash("#/")).toBe("/");
    expect(normalizeLegacyHash("")).toBeNull();
    expect(normalizeLegacyHash("#comment-123")).toBeNull();
  });
});
