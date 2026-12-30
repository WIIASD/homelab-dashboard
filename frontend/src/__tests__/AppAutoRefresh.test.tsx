import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchIssueDetail,
  fetchIssueLabels,
  fetchIssues,
  fetchOpenRouterOverview,
  fetchPortainerContainers,
  fetchPortainerStacks,
  fetchProxmoxOverview,
  fetchProxies,
  fetchPullRequests,
  fetchSecurityOverview,
  fetchTrackedIssueRepos,
  fetchWatchtowerStatus,
} from "../api";
import { App } from "../App";

vi.mock("../api", () => ({
  fetchAuthStatus: vi.fn().mockResolvedValue({
    auth_enabled: false,
    authenticated: true,
    username: null,
    auth_method: null,
    password_login_enabled: false,
    read_only: false,
  }),
  fetchHealth: vi.fn().mockResolvedValue({
    status: "ok",
    npm: { configured: false },
    github: { configured: true },
    proxmox: { configured: false },
    portainer: { configured: true },
    truenas: { configured: false },
    watchtower: { configured: true },
    openrouter: { configured: true },
  }),
  fetchProxies: vi.fn().mockResolvedValue({
    items: [],
    cached: false,
    fetched_at: null,
    configured: false,
    error: null,
  }),
  fetchTrackedIssueRepos: vi.fn().mockResolvedValue({
    configured: true,
    error: null,
    items: [
      {
        slug: "ops",
        full_name: "owner/ops",
        label: "ops",
        is_default: true,
        sort_order: 0,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/ops",
        is_private: true,
        open_count: 3,
        unread_count: 2,
        error: null,
      },
    ],
  }),
  fetchIssues: vi.fn().mockResolvedValue({
    items: [],
    configured: true,
    repo: "owner/ops",
    repo_slug: "ops",
    repo_url: "https://github.com/owner/ops",
    unread_count: 2,
    error: null,
  }),
  fetchIssueLabels: vi.fn().mockResolvedValue([]),
  fetchIssueDetail: vi.fn().mockResolvedValue({
    item: {
      number: 42,
      title: "Direct detail issue",
      body: "Loaded directly",
      state: "open",
      html_url: "https://github.com/owner/ops/issues/42",
      author: "octocat",
      labels: [],
      comments: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
      unread: false,
      last_read_at: null,
    },
    comments: [],
    repo: "owner/ops",
    repo_slug: "ops",
    repo_url: "https://github.com/owner/ops",
  }),
  fetchProxmoxOverview: vi.fn().mockResolvedValue({
    nodes: [],
    guests: [],
    web_url: null,
    cached: false,
    fetched_at: null,
    configured: false,
    error: null,
  }),
  fetchPortainerContainers: vi.fn().mockResolvedValue({
    items: [],
    summary: { total: 0, running: 0, attention: 0, stopped: 0 },
    endpoint_id: 2,
    web_url: null,
    fetched_at: null,
    configured: true,
    error: null,
  }),
  fetchContainerStatsAll: vi.fn().mockResolvedValue({
    items: {},
    total_cpu_percent: 0,
    total_memory_used_bytes: 0,
    cached: false,
    fetched_at: null,
    configured: false,
    error: null,
  }),
  fetchPortainerStacks: vi.fn().mockResolvedValue({
    items: [],
    summary: { total: 0, active: 0, inactive: 0 },
    endpoint_id: 2,
    web_url: null,
    fetched_at: null,
    configured: true,
    error: null,
  }),
  fetchWatchtowerStatus: vi.fn().mockResolvedValue({
    configured: true,
    reachable: true,
    schedule: null,
    metrics: null,
    fetched_at: null,
    error: null,
  }),
  fetchSecurityOverview: vi.fn().mockResolvedValue({
    posture: { passed: 0, warn: 0, fail: 0, info: 0, scored_total: 0, percent: 0 },
    remediation: {
      total: 0,
      open: 0,
      closed: 0,
      percent: 0,
      checklist_done: 0,
      checklist_total: 0,
      checklist_percent: 0,
      tiers: [],
    },
    proxy_summary: {
      configured: false,
      total_enabled: 0,
      ssl_enabled: 0,
      ssl_forced: 0,
      hsts_enabled: 0,
      block_exploits: 0,
      with_access_list: 0,
      expiring_soon: 0,
    },
    checks: [],
    issues: [],
    github_configured: true,
    errors: [],
    fetched_at: "2026-01-01T00:00:00Z",
  }),
  fetchOpenRouterOverview: vi.fn().mockResolvedValue({
    configured: true,
    management_configured: false,
    web_url: "https://openrouter.ai/activity",
    credits: { total_credits: 10, total_usage: 2, remaining_credits: 8, used_percent: 20 },
    key_info: null,
    activity_summary: null,
    daily_activity: [],
    model_breakdown: [],
    managed_keys: [],
    snapshots: [],
    warnings: [],
    cached: false,
    fetched_at: null,
    error: null,
  }),
  fetchPullRequests: vi.fn().mockResolvedValue({
    items: [],
    repos: [],
    open_total: 1,
    unread_count: 1,
    configured: true,
    errors: [],
    cached: false,
    fetched_at: null,
  }),
  setUnauthorizedHandler: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
  updateProxyMetadata: vi.fn().mockResolvedValue(undefined),
}));

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

describe("App auto-refresh loop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    document.title = "Homelab Dashboard";
    setVisibility("visible");
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    document.title = "Homelab Dashboard";
    setVisibility("visible");
  });

  it("polls feeds every 60s when visible and updates browser tab title with unread total", async () => {
    render(<App />);
    await flushEffects();

    const toggle = screen.getByRole("button", { name: "Toggle 1-minute auto-refresh" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveTextContent("Auto 1m");
    expect(document.title).toBe("(3) Homelab Dashboard");

    const reposInitial = vi.mocked(fetchTrackedIssueRepos).mock.calls.length;
    const prsInitial = vi.mocked(fetchPullRequests).mock.calls.length;
    const containersInitial = vi.mocked(fetchPortainerContainers).mock.calls.length;
    const wtInitial = vi.mocked(fetchWatchtowerStatus).mock.calls.length;
    const orInitial = vi.mocked(fetchOpenRouterOverview).mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushEffects();

    expect(vi.mocked(fetchTrackedIssueRepos).mock.calls.length).toBe(reposInitial + 1);
    expect(vi.mocked(fetchTrackedIssueRepos)).toHaveBeenLastCalledWith(false);
    expect(vi.mocked(fetchPullRequests).mock.calls.length).toBe(prsInitial + 1);
    expect(vi.mocked(fetchPortainerContainers).mock.calls.length).toBe(containersInitial + 1);
    expect(vi.mocked(fetchWatchtowerStatus).mock.calls.length).toBe(wtInitial + 1);
    expect(vi.mocked(fetchOpenRouterOverview).mock.calls.length).toBe(orInitial + 1);
  });

  it("persists Auto off toggle and stops background polling", async () => {
    render(<App />);
    await flushEffects();

    const toggle = screen.getByRole("button", { name: "Toggle 1-minute auto-refresh" });
    fireEvent.click(toggle);
    await flushEffects();

    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveTextContent("Auto off");
    expect(window.localStorage.getItem("homelab_live_poll")).toBe("false");

    const reposInitial = vi.mocked(fetchTrackedIssueRepos).mock.calls.length;
    const prsInitial = vi.mocked(fetchPullRequests).mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    await flushEffects();

    expect(vi.mocked(fetchTrackedIssueRepos).mock.calls.length).toBe(reposInitial);
    expect(vi.mocked(fetchPullRequests).mock.calls.length).toBe(prsInitial);
  });

  it("skips polling while hidden and runs catch-up poll when tab becomes visible", async () => {
    render(<App />);
    await flushEffects();

    const reposInitial = vi.mocked(fetchTrackedIssueRepos).mock.calls.length;
    setVisibility("hidden");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushEffects();

    expect(vi.mocked(fetchTrackedIssueRepos).mock.calls.length).toBe(reposInitial);

    setVisibility("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    await flushEffects();

    expect(vi.mocked(fetchTrackedIssueRepos).mock.calls.length).toBe(reposInitial + 1);
  });

  it("prioritizes direct issue detail route and defers background badges without loading inactive tabs", async () => {
    window.history.replaceState(null, "", "/actions/ops/42");
    render(<App />);
    await flushEffects();

    // Detail endpoint loads right away; list/labels/inactive tabs and badges wait
    expect(vi.mocked(fetchIssueDetail)).toHaveBeenCalledWith(42, "ops");
    expect(vi.mocked(fetchIssues)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchIssueLabels)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchProxmoxOverview)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchProxies)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchPortainerStacks)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchSecurityOverview)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchTrackedIssueRepos)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchPullRequests)).not.toHaveBeenCalled();

    // After 350ms, lightweight nav badges load while heavy/inactive tabs stay uncalled
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    await flushEffects();

    expect(vi.mocked(fetchTrackedIssueRepos)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchPullRequests)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchIssues)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchIssueLabels)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchProxmoxOverview)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchProxies)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchPortainerStacks)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchSecurityOverview)).not.toHaveBeenCalled();
  });
});
