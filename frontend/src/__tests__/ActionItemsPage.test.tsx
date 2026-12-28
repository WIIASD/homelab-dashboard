import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  addTrackedIssueRepo,
  removeTrackedIssueRepo,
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

    await user.click(screen.getByRole("button", { name: /Add Repo/i }));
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
});
