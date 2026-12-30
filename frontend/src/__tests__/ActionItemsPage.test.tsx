import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  addTrackedIssueRepo,
  fetchIssueDetail,
  markAllIssuesRead,
  removeTrackedIssueRepo,
  setIssueReadState,
} from "../api";
import { ActionItemsPage } from "../components/ActionItemsPage";
import type { ActionItem, IssueLabel, TrackedIssueRepoStatus } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchAvailableGitHubRepos: vi.fn().mockResolvedValue([
      {
        full_name: "owner/web",
        name: "web",
        private: false,
        open_issues_count: 3,
        already_tracked: false,
      },
    ]),
    addTrackedIssueRepo: vi.fn().mockResolvedValue({
      slug: "web",
      full_name: "owner/web",
      label: "Web",
      is_default: false,
      sort_order: 2,
      created_at: "2026-01-01T00:00:00Z",
      repo_url: "https://github.com/owner/web",
      is_private: false,
      open_count: 3,
      error: null,
    }),
    removeTrackedIssueRepo: vi.fn().mockResolvedValue(undefined),
    setIssueReadState: vi.fn().mockImplementation(async (number: number, options?: { unread?: boolean }) => ({
      repo: "owner/ops",
      number,
      unread: Boolean(options?.unread),
      last_read_at: "2026-01-03T00:00:00+00:00",
    })),
    markAllIssuesRead: vi.fn().mockResolvedValue({
      repo: "owner/ops",
      read_all_before: "2026-01-03T00:00:00+00:00",
    }),
    fetchIssueDetail: vi.fn().mockResolvedValue({
      item: {
        number: 42,
        title: "Update reverse proxy timeout",
        body: "Check config:\n\n- [ ] Raise read timeout\n- [x] Verify TLS",
        state: "open",
        html_url: "https://github.com/owner/ops/issues/42",
        author: "octocat",
        assignees: [
          {
            login: "alice",
            avatar_url: "https://avatars.example/alice",
            html_url: "https://github.com/alice",
          },
        ],
        labels: [{ name: "area:docker", color: "0075ca", description: "Docker" }],
        comments: 1,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z",
      },
      comments: [
        {
          id: 1,
          author: "helper",
          body: "Confirmed on **staging**.",
          html_url: "https://github.com/owner/ops/issues/42#issuecomment-1",
          created_at: "2026-01-02T02:00:00Z",
          updated_at: "2026-01-02T02:00:00Z",
        },
      ],
      repo: "owner/ops",
      repo_url: "https://github.com/owner/ops",
    }),
  };
});

const sampleLabels: IssueLabel[] = [
  { name: "area:docker", color: "0075ca", description: "Docker" },
  { name: "priority:high", color: "d73a4a", description: "High" },
];

const sampleIssues: ActionItem[] = [
  {
    number: 42,
    title: "Update reverse proxy timeout",
    body: "Check config",
    state: "open",
    html_url: "https://github.com/owner/ops/issues/42",
    author: "octocat",
    labels: [sampleLabels[0]],
    comments: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
  },
];

describe("ActionItemsPage", () => {
  it("renders a read-only GitHub-style list and opens issue detail view", async () => {
    const user = userEvent.setup();
    const onSelectIssue = vi.fn();

    const { rerender } = render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={onSelectIssue}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("Update reverse proxy timeout")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New" })).not.toBeInTheDocument();

    await user.click(screen.getByText("Update reverse proxy timeout"));
    expect(onSelectIssue).toHaveBeenCalledWith(42);

    rerender(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={42}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={onSelectIssue}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Raise read timeout")).toBeInTheDocument();
    });
    expect(screen.getByText("Verify TLS")).toBeInTheDocument();
    expect(screen.getByText("staging")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(screen.getByText("Assigned to")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "@alice" })).toHaveAttribute(
      "href",
      "https://github.com/alice",
    );

    await user.click(screen.getByRole("button", { name: /Back to Action Items/i }));
    expect(onSelectIssue).toHaveBeenCalledWith(null);
  });

  it("highlights and scrolls to the targeted comment anchor", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={42}
        highlightedCommentId={1}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    const commentEl = document.getElementById("comment-1");
    expect(commentEl).not.toBeNull();
    expect(commentEl?.className).toContain("ring-indigo-500/40");
  });

  it("supports repo sub-tabs, adding a repo, and removing with confirm", async () => {
    const user = userEvent.setup();
    const onSelectRepo = vi.fn();
    const onReposChanged = vi.fn();
    const repos: TrackedIssueRepoStatus[] = [
      {
        slug: "ops",
        full_name: "owner/ops",
        label: "ops",
        is_default: true,
        sort_order: 0,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/ops",
        is_private: true,
        open_count: 1,
        error: null,
      },
      {
        slug: "app",
        full_name: "owner/app",
        label: "app",
        is_default: false,
        sort_order: 1,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/app",
        is_private: false,
        open_count: 2,
        error: null,
      },
    ];

    render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        trackedRepos={repos}
        activeRepoSlug={null}
        refreshing={false}
        onSelectRepo={onSelectRepo}
        onReposChanged={onReposChanged}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /app/i }));
    expect(onSelectRepo).toHaveBeenCalledWith("app");

    await user.click(screen.getByRole("button", { name: /Manage Repos/i }));
    await waitFor(() => {
      expect(screen.getByText("owner/web")).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText("Repository full name"), "owner/web");
    await user.type(screen.getByLabelText("Repository tab label"), "Web");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(addTrackedIssueRepo).toHaveBeenCalledWith({ full_name: "owner/web", label: "Web" });
    });
    expect(onReposChanged).toHaveBeenCalledWith("web");

    await user.click(screen.getByRole("button", { name: "Remove owner/app" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(removeTrackedIssueRepo).toHaveBeenCalledWith("app");
    });
  });

  it("supports toggling multiple labels and clearing label filters", async () => {
    const user = userEvent.setup();
    const onLabelsFilterChange = vi.fn();

    const { rerender } = render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={["area:docker"]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={onLabelsFilterChange}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    const dockerBtn = screen.getByRole("button", { name: "area:docker" });
    const highBtn = screen.getByRole("button", { name: "priority:high" });
    expect(dockerBtn).toHaveAttribute("aria-pressed", "true");
    expect(highBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(highBtn);
    expect(onLabelsFilterChange).toHaveBeenCalledWith(["area:docker", "priority:high"]);

    rerender(
      <ActionItemsPage
        items={[]}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={["area:docker", "priority:high"]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={onLabelsFilterChange}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(
      screen.getByText("No open action items match all selected labels"),
    ).toBeInTheDocument();
    const clearButtons = screen.getAllByRole("button", { name: "Clear label filters" });
    expect(clearButtons).toHaveLength(2);
    expect(clearButtons[0]).toHaveTextContent("Clear (2)");

    await user.click(screen.getByRole("button", { name: "area:docker" }));
    expect(onLabelsFilterChange).toHaveBeenLastCalledWith(["priority:high"]);

    await user.click(clearButtons[0]);
    expect(onLabelsFilterChange).toHaveBeenLastCalledWith([]);
  });

  it("displays assignee badges and filters by assignee", async () => {
    const user = userEvent.setup();
    const assignedIssues: ActionItem[] = [
      {
        ...sampleIssues[0],
        number: 1,
        title: "Assigned to Alice",
        assignees: [
          {
            login: "alice",
            avatar_url: "https://avatars.example/alice",
            html_url: "https://github.com/alice",
          },
        ],
      },
      {
        ...sampleIssues[0],
        number: 2,
        title: "Unassigned task",
        assignees: [],
      },
    ];

    render(
      <ActionItemsPage
        items={assignedIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByTitle("Assigned to alice")).toBeInTheDocument();
    expect(screen.getByText("Assigned to Alice")).toBeInTheDocument();
    expect(screen.getByText("Unassigned task")).toBeInTheDocument();

    const select = screen.getByLabelText("Filter by assignee");
    await user.selectOptions(select, "unassigned");
    expect(screen.queryByText("Assigned to Alice")).not.toBeInTheDocument();
    expect(screen.getByText("Unassigned task")).toBeInTheDocument();

    await user.selectOptions(select, "alice");
    expect(screen.getByText("Assigned to Alice")).toBeInTheDocument();
    expect(screen.queryByText("Unassigned task")).not.toBeInTheDocument();

    await user.selectOptions(select, "assigned");
    expect(screen.getByText("Assigned to Alice")).toBeInTheDocument();
    expect(screen.queryByText("Unassigned task")).not.toBeInTheDocument();

    await user.selectOptions(select, "all");
    expect(screen.getByText("Assigned to Alice")).toBeInTheDocument();
    expect(screen.getByText("Unassigned task")).toBeInTheDocument();
  });

  it("shows unread dots, filters unread items, toggles read state, and marks all read", async () => {
    const user = userEvent.setup();
    const onIssueReadStateChange = vi.fn();
    const onRepoMarkedAllRead = vi.fn();
    const mixedIssues: ActionItem[] = [
      {
        ...sampleIssues[0],
        number: 10,
        title: "Unread task",
        unread: true,
        updated_at: "2026-01-02T00:00:00Z",
      },
      {
        ...sampleIssues[0],
        number: 11,
        title: "Already read task",
        unread: false,
        updated_at: "2026-01-01T12:00:00Z",
      },
    ];

    const { rerender } = render(
      <ActionItemsPage
        items={mixedIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onIssueReadStateChange={onIssueReadStateChange}
        onRepoMarkedAllRead={onRepoMarkedAllRead}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getAllByLabelText("Unread issue")).toHaveLength(1);
    const unreadBtn = screen.getByRole("button", { name: "Unread (1)" });
    await user.click(unreadBtn);
    expect(unreadBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Unread task")).toBeInTheDocument();
    expect(screen.queryByText("Already read task")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mark issue #10 as read" }));
    await waitFor(() => {
      expect(setIssueReadState).toHaveBeenCalledWith(10, {
        repo: null,
        unread: false,
        seen_updated_at: "2026-01-02T00:00:00Z",
      });
    });
    expect(onIssueReadStateChange).toHaveBeenCalledWith(10, false, "2026-01-03T00:00:00+00:00");

    await user.click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => {
      expect(markAllIssuesRead).toHaveBeenCalledWith({
        repo: null,
        up_to: "2026-01-02T00:00:00Z",
      });
    });
    expect(onRepoMarkedAllRead).toHaveBeenCalledWith("2026-01-03T00:00:00+00:00");

    rerender(
      <ActionItemsPage
        items={[{ ...mixedIssues[1], unread: false }]}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("No unread open action items")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear unread filter" }));
    expect(screen.getByText("Already read task")).toBeInTheDocument();
  });

  it("auto-marks unread issue read on detail open and shows New since last visit divider", async () => {
    const user = userEvent.setup();
    const onIssueReadStateChange = vi.fn();
    vi.mocked(fetchIssueDetail).mockResolvedValueOnce({
      item: {
        ...sampleIssues[0],
        number: 77,
        title: "Unread detail issue",
        unread: true,
        last_read_at: "2026-01-02T01:00:00+00:00",
        updated_at: "2026-01-02T05:00:00Z",
      },
      comments: [
        {
          id: 101,
          author: "alice",
          body: "Old comment before visit.",
          html_url: "https://github.com/owner/ops/issues/77#issuecomment-101",
          created_at: "2026-01-02T00:30:00Z",
          updated_at: "2026-01-02T00:30:00Z",
        },
        {
          id: 102,
          author: "bob",
          body: "Fresh comment after visit.",
          html_url: "https://github.com/owner/ops/issues/77#issuecomment-102",
          created_at: "2026-01-02T02:00:00Z",
          updated_at: "2026-01-02T02:00:00Z",
        },
      ],
      repo: "owner/ops",
      repo_url: "https://github.com/owner/ops",
    });

    render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={77}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onIssueReadStateChange={onIssueReadStateChange}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Fresh comment after visit.")).toBeInTheDocument();
    });
    expect(screen.getByRole("separator", { name: "New since last visit" })).toBeInTheDocument();

    const oldEl = document.getElementById("comment-101");
    const newEl = document.getElementById("comment-102");
    const sepEl = screen.getByRole("separator", { name: "New since last visit" });
    expect(
      Boolean(oldEl && (oldEl.compareDocumentPosition(sepEl) & Node.DOCUMENT_POSITION_FOLLOWING)),
    ).toBe(true);
    expect(
      Boolean(newEl && (sepEl.compareDocumentPosition(newEl) & Node.DOCUMENT_POSITION_FOLLOWING)),
    ).toBe(true);

    await waitFor(() => {
      expect(setIssueReadState).toHaveBeenCalledWith(77, {
        repo: null,
        unread: false,
        seen_updated_at: "2026-01-02T05:00:00Z",
      });
    });
    expect(onIssueReadStateChange).toHaveBeenCalledWith(77, false, "2026-01-03T00:00:00+00:00");

    const markUnreadBtn = await screen.findByRole("button", { name: "Mark issue #77 as unread" });
    await user.click(markUnreadBtn);
    await waitFor(() => {
      expect(setIssueReadState).toHaveBeenLastCalledWith(77, {
        repo: null,
        unread: true,
        seen_updated_at: "2026-01-02T05:00:00Z",
      });
    });
    expect(onIssueReadStateChange).toHaveBeenLastCalledWith(77, true, "2026-01-03T00:00:00+00:00");
  });

  it("sorts issues across all sort dropdown options", async () => {
    const user = userEvent.setup();
    const sortableIssues: ActionItem[] = [
      {
        ...sampleIssues[0],
        number: 1,
        title: "Alpha issue",
        unread: false,
        comments: 1,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-05T00:00:00Z",
      },
      {
        ...sampleIssues[0],
        number: 2,
        title: "Beta issue",
        unread: true,
        comments: 10,
        created_at: "2026-01-03T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z",
      },
      {
        ...sampleIssues[0],
        number: 3,
        title: "Gamma issue",
        unread: false,
        comments: 4,
        created_at: "2026-01-02T00:00:00Z",
        updated_at: "2026-01-04T00:00:00Z",
      },
    ];

    render(
      <ActionItemsPage
        items={sortableIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    const getOrder = () =>
      screen
        .getAllByText(/^(Alpha|Beta|Gamma) issue$/)
        .map((el) => el.textContent);

    expect(getOrder()).toEqual(["Alpha issue", "Gamma issue", "Beta issue"]);

    const sortSelect = screen.getByLabelText("Sort issues");
    await user.selectOptions(sortSelect, "updated_asc");
    expect(getOrder()).toEqual(["Beta issue", "Gamma issue", "Alpha issue"]);

    await user.selectOptions(sortSelect, "created_desc");
    expect(getOrder()).toEqual(["Beta issue", "Gamma issue", "Alpha issue"]);

    await user.selectOptions(sortSelect, "created_asc");
    expect(getOrder()).toEqual(["Alpha issue", "Gamma issue", "Beta issue"]);

    await user.selectOptions(sortSelect, "comments_desc");
    expect(getOrder()).toEqual(["Beta issue", "Gamma issue", "Alpha issue"]);

    await user.selectOptions(sortSelect, "unread_first");
    expect(getOrder()).toEqual(["Beta issue", "Alpha issue", "Gamma issue"]);
  });

  it("supports per-repo notification toggles in header and manage panel", async () => {
    const user = userEvent.setup();
    const onToggleRepoNotifications = vi.fn().mockResolvedValue(undefined);
    const repos: TrackedIssueRepoStatus[] = [
      {
        slug: "ops",
        full_name: "owner/ops",
        label: "ops",
        is_default: true,
        sort_order: 0,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/ops",
        is_private: true,
        open_count: 1,
        unread_count: 1,
        notifications_enabled: true,
        error: null,
      },
      {
        slug: "secret-lab",
        full_name: "owner/secret-lab",
        label: "secret-lab",
        is_default: false,
        sort_order: 1,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/secret-lab",
        is_private: true,
        open_count: 2,
        unread_count: 2,
        notifications_enabled: false,
        error: null,
      },
    ];

    render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        trackedRepos={repos}
        activeRepoSlug={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onToggleRepoNotifications={onToggleRepoNotifications}
        onRefresh={vi.fn()}
      />,
    );

    // Muted repo tab renders Notifications muted icon instead of unread pill
    expect(screen.getByLabelText("Notifications muted")).toBeInTheDocument();

    // Header quick toggle mutes active repo (ops)
    await user.click(screen.getByRole("button", { name: "Mute notifications for owner/ops" }));
    expect(onToggleRepoNotifications).toHaveBeenCalledWith("ops", false);

    // Manage panel toggle re-enables muted repo (secret-lab)
    await user.click(screen.getByRole("button", { name: /Manage Repos/i }));
    await user.click(
      screen.getByRole("button", { name: "Enable notifications for owner/secret-lab" }),
    );
    expect(onToggleRepoNotifications).toHaveBeenLastCalledWith("secret-lab", true);
  });

  it("renders cached issue header and body immediately while comments load", async () => {
    let resolveDetail!: (value: Awaited<ReturnType<typeof fetchIssueDetail>>) => void;
    vi.mocked(fetchIssueDetail).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDetail = resolve;
        }),
    );

    const cachedList: ActionItem[] = [
      {
        ...sampleIssues[0],
        number: 42,
        title: "Cached instant issue",
        body: "Already loaded body markdown.",
        comments: 1,
      },
    ];

    render(
      <ActionItemsPage
        items={cachedList}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={42}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    // Header, body, and comments placeholder appear immediately before fetchIssueDetail resolves
    expect(screen.getByText("Cached instant issue")).toBeInTheDocument();
    expect(screen.getByText("Already loaded body markdown.")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading comments")).toBeInTheDocument();

    resolveDetail({
      item: {
        ...cachedList[0],
        unread: false,
      },
      comments: [
        {
          id: 500,
          author: "reviewer",
          body: "Freshly loaded comment body.",
          html_url: "https://github.com/owner/ops/issues/42#issuecomment-500",
          created_at: "2026-01-02T03:00:00Z",
          updated_at: "2026-01-02T03:00:00Z",
        },
      ],
      repo: "owner/ops",
      repo_url: "https://github.com/owner/ops",
    });

    await waitFor(() => {
      expect(screen.getByText("Freshly loaded comment body.")).toBeInTheDocument();
    });
    expect(screen.queryByLabelText("Loading comments")).not.toBeInTheDocument();
  });

  it("reorders repos, highlights index 0 as Opens first, and shows sync pill", async () => {
    const user = userEvent.setup();
    const onSelectRepo = vi.fn();
    const onReorderRepos = vi.fn().mockResolvedValue(undefined);
    const repos: TrackedIssueRepoStatus[] = [
      {
        slug: "primary-proj",
        full_name: "owner/primary-proj",
        label: "Primary",
        is_default: false,
        sort_order: 0,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/primary-proj",
        is_private: false,
        open_count: 5,
        error: null,
      },
      {
        slug: "ops",
        full_name: "owner/ops",
        label: "ops",
        is_default: true,
        sort_order: 1,
        created_at: "2026-01-01T00:00:00Z",
        repo_url: "https://github.com/owner/ops",
        is_private: true,
        open_count: 1,
        error: null,
      },
    ];

    render(
      <ActionItemsPage
        items={sampleIssues}
        labels={sampleLabels}
        loading={false}
        configured={true}
        repo="owner/primary-proj"
        repoUrl="https://github.com/owner/primary-proj"
        error={null}
        stateFilter="open"
        selectedLabels={[]}
        issueQuery=""
        selectedIssueNumber={null}
        trackedRepos={repos}
        activeRepoSlug={null}
        githubNotifSyncEnabled={true}
        refreshing={false}
        onSelectRepo={onSelectRepo}
        onReorderRepos={onReorderRepos}
        onStateFilterChange={vi.fn()}
        onLabelsFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onSelectIssue={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("GitHub read sync")).toBeInTheDocument();
    // Non-default repo at index 0 is active on /actions list view
    expect(screen.getByRole("tab", { name: /Primary/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /ops/i })).toHaveAttribute("aria-selected", "false");

    // Clicking non-index-0 is_default tab passes its explicit slug
    await user.click(screen.getByRole("tab", { name: /ops/i }));
    expect(onSelectRepo).toHaveBeenCalledWith("ops");

    // Manage panel shows Opens first on index 0 and Move up/down controls
    await user.click(screen.getByRole("button", { name: /Manage Repos/i }));
    expect(screen.getByText("Opens first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move owner/primary-proj up" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move owner/ops up" }));
    expect(onReorderRepos).toHaveBeenCalledWith(["ops", "primary-proj"]);
  });
});
