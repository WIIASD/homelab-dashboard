import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PullRequestsPage } from "../components/PullRequestsPage";
import type { PullRequestListResponse, TrackedIssueRepoStatus } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchPullRequestDetail: vi.fn().mockResolvedValue({
      item: {
        number: 12,
        title: "Add unified PR view",
        body: "### Summary\nShows all **open PRs** across repos.",
        state: "open",
        draft: false,
        html_url: "https://github.com/owner/app/pull/12",
        author: "devuser",
        labels: [{ name: "enhancement", color: "0e8a16" }],
        head_ref: "feat/prs",
        base_ref: "main",
        head_sha: "abc123",
        repo: "owner/app",
        repo_slug: "app",
        repo_label: "app",
        repo_url: "https://github.com/owner/app",
        is_private: false,
        comments: 1,
        review_comments: 1,
        commits: 3,
        additions: 120,
        deletions: 15,
        changed_files: 2,
        mergeable: true,
        mergeable_state: "clean",
        checks: {
          state: "success",
          total: 2,
          passed: 2,
          failed: 0,
          pending: 0,
          items: [
            {
              name: "backend",
              status: "completed",
              conclusion: "success",
              html_url: "https://github.com/owner/app/runs/1",
              source: "check_run",
            },
            {
              name: "frontend",
              status: "completed",
              conclusion: "success",
              html_url: "https://github.com/owner/app/runs/2",
              source: "check_run",
            },
          ],
        },
        created_at: "2026-12-20T00:00:00Z",
        updated_at: "2026-12-20T01:00:00Z",
        merged_at: null,
        closed_at: null,
      },
      checks: {
        state: "success",
        total: 2,
        passed: 2,
        failed: 0,
        pending: 0,
        items: [
          {
            name: "backend",
            status: "completed",
            conclusion: "success",
            html_url: "https://github.com/owner/app/runs/1",
            source: "check_run",
          },
          {
            name: "frontend",
            status: "completed",
            conclusion: "success",
            html_url: "https://github.com/owner/app/runs/2",
            source: "check_run",
          },
        ],
      },
      files: [
        {
          filename: "src/app.tsx",
          status: "modified",
          additions: 80,
          deletions: 10,
          changes: 90,
          previous_filename: null,
          blob_url: "https://github.com/owner/app/blob/abc123/src/app.tsx",
        },
        {
          filename: "src/prs.tsx",
          status: "added",
          additions: 40,
          deletions: 5,
          changes: 45,
          previous_filename: null,
          blob_url: "https://github.com/owner/app/blob/abc123/src/prs.tsx",
        },
      ],
      comments: [
        {
          id: 50,
          author: "reviewer",
          body: "Looks clean!",
          html_url: "https://github.com/owner/app/pull/12#issuecomment-50",
          created_at: "2026-12-20T02:00:00Z",
          updated_at: "2026-12-20T02:00:00Z",
        },
      ],
      reviews: [
        {
          id: 60,
          author: "maintainer",
          state: "APPROVED",
          body: "Ready to merge",
          html_url: "https://github.com/owner/app/pull/12#pullrequestreview-60",
          submitted_at: "2026-12-20T03:00:00Z",
        },
      ],
      review_comments: [
        {
          id: 70,
          author: "maintainer",
          body: "Nice naming here.",
          path: "src/prs.tsx",
          line: 14,
          html_url: "https://github.com/owner/app/pull/12#discussion_r70",
          created_at: "2026-12-20T03:00:00Z",
        },
      ],
    }),
  };
});

const REPOS: TrackedIssueRepoStatus[] = [
  {
    slug: "app",
    full_name: "owner/app",
    label: "app",
    is_default: true,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    repo_url: "https://github.com/owner/app",
    is_private: false,
    open_count: 2,
    error: null,
  },
  {
    slug: "service",
    full_name: "owner/service",
    label: "service",
    is_default: false,
    sort_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    repo_url: "https://github.com/owner/service",
    is_private: true,
    open_count: 1,
    error: null,
  },
];

const SAMPLE_LIST: PullRequestListResponse = {
  configured: true,
  open_total: 2,
  errors: [],
  cached: false,
  fetched_at: "2026-12-20T04:00:00Z",
  repos: [
    {
      slug: "app",
      full_name: "owner/app",
      label: "app",
      repo_url: "https://github.com/owner/app",
      open_count: 1,
      pr_count: 1,
      error: null,
    },
    {
      slug: "service",
      full_name: "owner/service",
      label: "service",
      repo_url: "https://github.com/owner/service",
      open_count: 1,
      pr_count: 1,
      error: null,
    },
  ],
  items: [
    {
      number: 12,
      title: "Add unified PR view",
      body: "",
      state: "open",
      draft: false,
      html_url: "https://github.com/owner/app/pull/12",
      author: "devuser",
      labels: [{ name: "enhancement", color: "0e8a16" }],
      head_ref: "feat/prs",
      base_ref: "main",
      head_sha: "abc123",
      repo: "owner/app",
      repo_slug: "app",
      repo_label: "app",
      repo_url: "https://github.com/owner/app",
      is_private: false,
      comments: 1,
      review_comments: 1,
      commits: null,
      additions: null,
      deletions: null,
      changed_files: null,
      mergeable: null,
      mergeable_state: null,
      checks: { state: "success", total: 2, passed: 2, failed: 0, pending: 0, items: [] },
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T01:00:00Z",
      merged_at: null,
      closed_at: null,
    },
    {
      number: 5,
      title: "WIP database index",
      body: "",
      state: "open",
      draft: true,
      html_url: "https://github.com/owner/service/pull/5",
      author: "devuser",
      labels: [],
      head_ref: "wip/index",
      base_ref: "main",
      head_sha: "def456",
      repo: "owner/service",
      repo_slug: "service",
      repo_label: "service",
      repo_url: "https://github.com/owner/service",
      is_private: true,
      comments: 0,
      review_comments: 0,
      commits: null,
      additions: null,
      deletions: null,
      changed_files: null,
      mergeable: null,
      mergeable_state: null,
      checks: {
        state: "failure",
        total: 1,
        passed: 0,
        failed: 1,
        pending: 0,
        items: [
          {
            name: "CI",
            status: "completed",
            conclusion: "action_required",
            html_url: null,
            source: "workflow_run",
          },
        ],
      },
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T02:00:00Z",
      merged_at: null,
      closed_at: null,
    },
  ],
};

describe("PullRequestsPage", () => {
  it("renders unified multi-repo list, draft/repo/state filters, and CI badges", async () => {
    const user = userEvent.setup();
    const onSelectRepo = vi.fn();
    const onSelectPr = vi.fn();
    const onStateFilterChange = vi.fn();

    render(
      <PullRequestsPage
        data={SAMPLE_LIST}
        loading={false}
        error={null}
        stateFilter="open"
        prQuery=""
        selectedRepoSlug={null}
        selectedPrRepoSlug={null}
        selectedPrNumber={null}
        trackedRepos={REPOS}
        refreshing={false}
        onStateFilterChange={onStateFilterChange}
        onPrQueryChange={vi.fn()}
        onSelectRepo={onSelectRepo}
        onSelectPr={onSelectPr}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("Add unified PR view")).toBeInTheDocument();
    expect(screen.getByText("WIP database index")).toBeInTheDocument();
    expect(screen.getByText("Checks 2/2")).toBeInTheDocument();
    expect(screen.getByText("Action required")).toBeInTheDocument();

    // Filter to Draft only
    await user.click(screen.getByRole("button", { name: "Draft" }));
    expect(screen.getByText("WIP database index")).toBeInTheDocument();
    expect(screen.queryByText("Add unified PR view")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ready" }));
    await user.click(screen.getByText("Add unified PR view"));
    expect(onSelectPr).toHaveBeenCalledWith("app", 12);

    await user.click(screen.getByRole("tab", { name: /service/i }));
    expect(onSelectRepo).toHaveBeenCalledWith("service");

    await user.click(screen.getByRole("button", { name: "Closed & Merged" }));
    expect(onStateFilterChange).toHaveBeenCalledWith("closed");
  });

  it("renders PR detail view with CI checks, conversation, reviews, and files changed", async () => {
    const user = userEvent.setup();
    const onSelectPr = vi.fn();

    render(
      <PullRequestsPage
        data={SAMPLE_LIST}
        loading={false}
        error={null}
        stateFilter="open"
        prQuery=""
        selectedRepoSlug="app"
        selectedPrRepoSlug="app"
        selectedPrNumber={12}
        trackedRepos={REPOS}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onPrQueryChange={vi.fn()}
        onSelectRepo={vi.fn()}
        onSelectPr={onSelectPr}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Add unified PR view")).toBeInTheDocument();
    });
    expect(screen.getByText("CI Checks")).toBeInTheDocument();
    expect(screen.getByText("open PRs")).toBeInTheDocument();
    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(screen.getByText("Looks clean!")).toBeInTheDocument();
    expect(screen.getByText("src/prs.tsx:14")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Files Changed \(2\)/i }));
    expect(screen.getByText("src/app.tsx")).toBeInTheDocument();
    expect(screen.getByText("src/prs.tsx")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Back to Pull Requests/i }));
    expect(onSelectPr).toHaveBeenCalledWith(null, null);
  });
});
