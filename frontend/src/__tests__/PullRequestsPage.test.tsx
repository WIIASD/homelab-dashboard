import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  fetchPullRequestDetail,
  markAllPullRequestsRead,
  setPullRequestReadState,
} from "../api";
import { PullRequestsPage } from "../components/PullRequestsPage";
import type { PullRequestListResponse, TrackedIssueRepoStatus } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    setPullRequestReadState: vi
      .fn()
      .mockImplementation(
        async (repoSlug: string, number: number, options?: { unread?: boolean }) => ({
          repo: `owner/${repoSlug}`,
          repo_slug: repoSlug,
          number,
          unread: Boolean(options?.unread),
          last_read_at: "2026-12-20T05:00:00+00:00",
        }),
      ),
    markAllPullRequestsRead: vi.fn().mockResolvedValue({
      repos: ["owner/app", "owner/service"],
      read_all_before: "2026-12-20T05:00:00+00:00",
    }),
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

  it("shows unread dots, filters unread PRs, toggles read state, and marks all read", async () => {
    const user = userEvent.setup();
    const onPrReadStateChange = vi.fn();
    const onPrsMarkedAllRead = vi.fn();

    const unreadList: PullRequestListResponse = {
      ...SAMPLE_LIST,
      unread_count: 1,
      repos: [
        { ...SAMPLE_LIST.repos[0], unread_count: 1 },
        { ...SAMPLE_LIST.repos[1], unread_count: 0 },
      ],
      items: [
        { ...SAMPLE_LIST.items[0], unread: true },
        { ...SAMPLE_LIST.items[1], unread: false },
      ],
    };

    const { rerender } = render(
      <PullRequestsPage
        data={unreadList}
        loading={false}
        error={null}
        stateFilter="open"
        prQuery=""
        selectedRepoSlug={null}
        selectedPrRepoSlug={null}
        selectedPrNumber={null}
        trackedRepos={REPOS}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onPrQueryChange={vi.fn()}
        onSelectRepo={vi.fn()}
        onSelectPr={vi.fn()}
        onPrReadStateChange={onPrReadStateChange}
        onPrsMarkedAllRead={onPrsMarkedAllRead}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getAllByLabelText("Unread pull request")).toHaveLength(1);
    const unreadBtn = screen.getByRole("button", { name: "Unread (1)" });
    await user.click(unreadBtn);
    expect(unreadBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Add unified PR view")).toBeInTheDocument();
    expect(screen.queryByText("WIP database index")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mark PR #12 as read" }));
    await waitFor(() => {
      expect(setPullRequestReadState).toHaveBeenCalledWith("app", 12, {
        unread: false,
        seen_updated_at: "2026-12-20T01:00:00Z",
      });
    });
    expect(onPrReadStateChange).toHaveBeenCalledWith(
      "app",
      12,
      false,
      "2026-12-20T05:00:00+00:00",
    );

    await user.click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => {
      expect(markAllPullRequestsRead).toHaveBeenCalledWith({
        repo: null,
        up_to: "2026-12-20T01:00:00Z",
      });
    });
    expect(onPrsMarkedAllRead).toHaveBeenCalledWith(null, "2026-12-20T05:00:00+00:00");

    rerender(
      <PullRequestsPage
        data={{
          ...SAMPLE_LIST,
          unread_count: 0,
          items: [{ ...SAMPLE_LIST.items[1], unread: false }],
        }}
        loading={false}
        error={null}
        stateFilter="open"
        prQuery=""
        selectedRepoSlug={null}
        selectedPrRepoSlug={null}
        selectedPrNumber={null}
        trackedRepos={REPOS}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onPrQueryChange={vi.fn()}
        onSelectRepo={vi.fn()}
        onSelectPr={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("No unread open pull requests.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear unread filter" }));
    expect(screen.getByText("WIP database index")).toBeInTheDocument();
  });

  it("auto-marks unread PR read on detail open and highlights new activity", async () => {
    const user = userEvent.setup();
    const onPrReadStateChange = vi.fn();

    vi.mocked(fetchPullRequestDetail).mockResolvedValueOnce({
      item: {
        ...SAMPLE_LIST.items[0],
        number: 12,
        unread: true,
        last_read_at: "2026-12-20T02:00:00+00:00",
        updated_at: "2026-12-20T04:00:00Z",
      },
      checks: { state: "success", total: 0, passed: 0, failed: 0, pending: 0, items: [] },
      files: [],
      comments: [
        {
          id: 50,
          author: "alice",
          body: "Old PR comment.",
          html_url: "https://github.com/owner/app/pull/12#issuecomment-50",
          created_at: "2026-12-20T01:30:00Z",
          updated_at: "2026-12-20T01:30:00Z",
        },
        {
          id: 51,
          author: "bob",
          body: "Fresh PR comment.",
          html_url: "https://github.com/owner/app/pull/12#issuecomment-51",
          created_at: "2026-12-20T03:00:00Z",
          updated_at: "2026-12-20T03:00:00Z",
        },
      ],
      reviews: [
        {
          id: 60,
          author: "maintainer",
          state: "APPROVED",
          body: "Approved after update",
          html_url: "https://github.com/owner/app/pull/12#pullrequestreview-60",
          submitted_at: "2026-12-20T03:30:00Z",
        },
      ],
      review_comments: [],
    });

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
        onSelectPr={vi.fn()}
        onPrReadStateChange={onPrReadStateChange}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Fresh PR comment.")).toBeInTheDocument();
    });
    expect(screen.getByRole("separator", { name: "New since last visit" })).toBeInTheDocument();
    expect(screen.getAllByText("New")).toHaveLength(2);

    const oldEl = document.getElementById("comment-50");
    const newEl = document.getElementById("comment-51");
    const sepEl = screen.getByRole("separator", { name: "New since last visit" });
    expect(
      Boolean(oldEl && (oldEl.compareDocumentPosition(sepEl) & Node.DOCUMENT_POSITION_FOLLOWING)),
    ).toBe(true);
    expect(
      Boolean(newEl && (sepEl.compareDocumentPosition(newEl) & Node.DOCUMENT_POSITION_FOLLOWING)),
    ).toBe(true);

    await waitFor(() => {
      expect(setPullRequestReadState).toHaveBeenCalledWith("app", 12, {
        unread: false,
        seen_updated_at: "2026-12-20T04:00:00Z",
      });
    });
    expect(onPrReadStateChange).toHaveBeenCalledWith(
      "app",
      12,
      false,
      "2026-12-20T05:00:00+00:00",
    );

    const markUnreadBtn = await screen.findByRole("button", { name: "Mark PR #12 as unread" });
    await user.click(markUnreadBtn);
    await waitFor(() => {
      expect(setPullRequestReadState).toHaveBeenLastCalledWith("app", 12, {
        unread: true,
        seen_updated_at: "2026-12-20T04:00:00Z",
      });
    });
    expect(onPrReadStateChange).toHaveBeenLastCalledWith(
      "app",
      12,
      true,
      "2026-12-20T05:00:00+00:00",
    );
  });

  it("supports per-repo notification toggles and muted repo pill badge", async () => {
    const user = userEvent.setup();
    const onToggleRepoNotifications = vi.fn().mockResolvedValue(undefined);
    const reposWithMuted: TrackedIssueRepoStatus[] = [
      { ...REPOS[0], notifications_enabled: true },
      { ...REPOS[1], notifications_enabled: false },
    ];

    render(
      <PullRequestsPage
        data={{
          ...SAMPLE_LIST,
          unread_count: 1,
          repos: [
            { ...SAMPLE_LIST.repos[0], unread_count: 1, notifications_enabled: true },
            { ...SAMPLE_LIST.repos[1], unread_count: 0, notifications_enabled: false },
          ],
          items: [
            { ...SAMPLE_LIST.items[0], unread: true },
            { ...SAMPLE_LIST.items[1], unread: false },
          ],
        }}
        loading={false}
        error={null}
        stateFilter="open"
        prQuery=""
        selectedRepoSlug={null}
        selectedPrRepoSlug={null}
        selectedPrNumber={null}
        trackedRepos={reposWithMuted}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onPrQueryChange={vi.fn()}
        onSelectRepo={vi.fn()}
        onSelectPr={vi.fn()}
        onToggleRepoNotifications={onToggleRepoNotifications}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Notifications muted")).toBeInTheDocument();
    const notifBtn = screen.getByRole("button", { name: /Repos & Notifications/i });
    expect(notifBtn).toHaveTextContent("1/2");
    await user.click(notifBtn);

    await user.click(screen.getByRole("button", { name: "Mute notifications for owner/app" }));
    expect(onToggleRepoNotifications).toHaveBeenCalledWith("app", false);

    await user.click(
      screen.getByRole("button", { name: "Enable notifications for owner/service" }),
    );
    expect(onToggleRepoNotifications).toHaveBeenLastCalledWith("service", true);
  });

  it("supports reordering repos in Notifications panel, sorting PRs, and sync pill", async () => {
    const user = userEvent.setup();
    const onReorderRepos = vi.fn().mockResolvedValue(undefined);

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
        trackedRepos={[REPOS[1], REPOS[0]]}
        githubNotifSyncEnabled={true}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onPrQueryChange={vi.fn()}
        onSelectRepo={vi.fn()}
        onSelectPr={vi.fn()}
        onReorderRepos={onReorderRepos}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("GitHub read sync")).toBeInTheDocument();

    const getOrder = () =>
      screen
        .getAllByText(/^(Add unified PR view|WIP database index)$/)
        .map((el) => el.textContent);

    // Default updated_desc: #12 (2026-12-20) before #5 (2026-12-19)
    expect(getOrder()).toEqual(["Add unified PR view", "WIP database index"]);

    // Repo order puts service (#5) first
    const sortSelect = screen.getByLabelText("Sort pull requests");
    await user.selectOptions(sortSelect, "repo_order");
    expect(getOrder()).toEqual(["WIP database index", "Add unified PR view"]);

    // Reorder inside Notifications panel
    await user.click(screen.getByRole("button", { name: /Repos & Notifications/i }));
    expect(screen.getByText("Opens first")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move owner/app up" }));
    expect(onReorderRepos).toHaveBeenCalledWith(["app", "service"]);
  });
});
