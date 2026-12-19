import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActionItemsPage } from "../components/ActionItemsPage";
import type { ActionItem, IssueLabel } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchIssueDetail: vi.fn().mockResolvedValue({
      item: {
        number: 42,
        title: "Update reverse proxy timeout",
        body: "Check config:\n\n- [ ] Raise read timeout\n- [x] Verify TLS",
        state: "open",
        html_url: "https://github.com/owner/ops/issues/42",
        author: "octocat",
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
        selectedLabel={null}
        issueQuery=""
        selectedIssueNumber={null}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelFilterChange={vi.fn()}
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
        selectedLabel={null}
        issueQuery=""
        selectedIssueNumber={42}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelFilterChange={vi.fn()}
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
        selectedLabel={null}
        issueQuery=""
        selectedIssueNumber={42}
        highlightedCommentId={1}
        refreshing={false}
        onStateFilterChange={vi.fn()}
        onLabelFilterChange={vi.fn()}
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
});
