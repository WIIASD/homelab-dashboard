import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SecurityPage } from "../components/SecurityPage";
import type { SecurityOverviewResponse } from "../types";

const SAMPLE_DATA: SecurityOverviewResponse = {
  posture: {
    passed: 5,
    warn: 2,
    fail: 1,
    info: 1,
    scored_total: 8,
    percent: 62.5,
  },
  remediation: {
    total: 4,
    open: 2,
    closed: 2,
    percent: 50.0,
    checklist_done: 5,
    checklist_total: 8,
    checklist_percent: 62.5,
    tiers: [
      { tier: "P0", label: "P0 Critical", total: 2, open: 1, closed: 1, percent: 50.0 },
      { tier: "P1", label: "P1 High", total: 1, open: 1, closed: 0, percent: 0.0 },
      { tier: "P2", label: "P2 Medium", total: 1, open: 0, closed: 1, percent: 100.0 },
      { tier: "P3", label: "P3 Low", total: 0, open: 0, closed: 0, percent: 0.0 },
    ],
  },
  proxy_summary: {
    configured: true,
    total_enabled: 4,
    ssl_enabled: 4,
    ssl_forced: 3,
    hsts_enabled: 1,
    block_exploits: 3,
    with_access_list: 2,
    expiring_soon: 1,
  },
  checks: [
    {
      id: "proxy-ssl-forced",
      category: "proxies",
      title: "Force SSL Redirects",
      status: "warn",
      summary: "3/4 HTTPS proxies force HTTP → HTTPS.",
      detail: null,
      affected_items: ["git.example.local"],
      action_path: "/proxies",
      action_label: "Open Proxies",
    },
    {
      id: "proxy-cert-expiry",
      category: "proxies",
      title: "TLS Certificate Expiry",
      status: "fail",
      summary: "1 certificate(s) expire within 7 days.",
      detail: null,
      affected_items: ["app.example.local (5d)"],
      action_path: "/proxies",
      action_label: "Open Proxies",
    },
  ],
  issues: [
    {
      number: 15,
      title: "[P0] Harden edge proxy",
      state: "open",
      severity: "P0",
      repo: "owner/ops",
      repo_slug: "ops",
      repo_label: "ops",
      is_default_repo: true,
      dashboard_path: "/actions/15",
      html_url: "https://github.com/owner/ops/issues/15",
      labels: [{ name: "area:security", color: "d73a4a" }],
      comments: 3,
      checklist_done: 2,
      checklist_total: 4,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    },
    {
      number: 7,
      title: "[P1] Add API authentication",
      state: "open",
      severity: "P1",
      repo: "owner/app",
      repo_slug: "app",
      repo_label: "app",
      is_default_repo: false,
      dashboard_path: "/actions/app/7",
      html_url: "https://github.com/owner/app/issues/7",
      labels: [{ name: "area:security", color: "d73a4a" }],
      comments: 1,
      checklist_done: 1,
      checklist_total: 2,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    },
    {
      number: 10,
      title: "[P0] Rotate exposed key",
      state: "closed",
      severity: "P0",
      repo: "owner/ops",
      repo_slug: "ops",
      repo_label: "ops",
      is_default_repo: true,
      dashboard_path: "/actions/10",
      html_url: "https://github.com/owner/ops/issues/10",
      labels: [{ name: "area:security", color: "d73a4a" }],
      comments: 2,
      checklist_done: 2,
      checklist_total: 2,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    },
  ],
  github_configured: true,
  errors: [],
  fetched_at: "2026-12-20T21:00:00Z",
};

describe("SecurityPage", () => {
  it("renders remediation and posture progress bars and live checks", () => {
    render(
      <SecurityPage
        data={SAMPLE_DATA}
        loading={false}
        error={null}
        refreshing={false}
        onNavigate={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByRole("progressbar", { name: /issues resolved/i })).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
    expect(screen.getByRole("progressbar", { name: /checklist progress/i })).toHaveAttribute(
      "aria-valuenow",
      "63",
    );
    expect(screen.getByRole("progressbar", { name: /posture checks passing/i })).toHaveAttribute(
      "aria-valuenow",
      "63",
    );
    expect(screen.getByText(/Force SSL Redirects/)).toBeInTheDocument();
    expect(screen.getByText(/git\.example\.local/)).toBeInTheDocument();
    expect(screen.getByText(/\[P0\] Harden edge proxy/)).toBeInTheDocument();
    expect(screen.queryByText(/\[P0\] Rotate exposed key/)).not.toBeInTheDocument();
  });

  it("filters by tier card and state and navigates on issue click", async () => {
    const onNavigate = vi.fn();
    render(
      <SecurityPage
        data={SAMPLE_DATA}
        loading={false}
        error={null}
        refreshing={false}
        onNavigate={onNavigate}
        onRefresh={vi.fn()}
      />,
    );

    // Click P1 tier card to filter
    await userEvent.click(screen.getByRole("button", { name: /P1.*High/i }));
    expect(screen.getByText(/\[P1\] Add API authentication/)).toBeInTheDocument();
    expect(screen.queryByText(/\[P0\] Harden edge proxy/)).not.toBeInTheDocument();

    // Clicking issue navigates to dashboard path
    await userEvent.click(screen.getByText(/\[P1\] Add API authentication/));
    expect(onNavigate).toHaveBeenCalledWith("/actions/app/7");

    // Clear filter and switch to Closed tab
    await userEvent.click(screen.getByRole("button", { name: /P1.*High/i }));
    await userEvent.click(screen.getByRole("button", { name: /^closed$/i }));
    expect(screen.getByText(/\[P0\] Rotate exposed key/)).toBeInTheDocument();
  });

  it("shows empty notice when GitHub is not configured", () => {
    render(
      <SecurityPage
        data={{
          ...SAMPLE_DATA,
          github_configured: false,
          issues: [],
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
        }}
        loading={false}
        error={null}
        refreshing={false}
        onNavigate={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText(/configure github integration/i)).toBeInTheDocument();
  });
});
