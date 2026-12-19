import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActionItemsPanel } from "../components/ActionItemsPanel";
import type { ActionItem, IssueLabel } from "../types";

const sampleLabels: IssueLabel[] = [
  { name: "area:docker", color: "0075ca", description: "Docker" },
  { name: "priority:high", color: "d73a4a", description: "High" },
];

const sampleIssues: ActionItem[] = [
  {
    number: 42,
    title: "Update reverse proxy timeout",
    body: "Increase read timeout",
    state: "open",
    html_url: "https://github.com/owner/ops/issues/42",
    labels: [sampleLabels[0]],
    comments: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
  },
];

describe("ActionItemsPanel", () => {
  it("renders open issues, submits a new issue, and toggles issue state", async () => {
    const user = userEvent.setup();
    const onCreateIssue = vi.fn().mockResolvedValue(undefined);
    const onToggleState = vi.fn().mockResolvedValue(undefined);
    const onLabelFilterChange = vi.fn();

    render(
      <ActionItemsPanel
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
        draft={null}
        onStateFilterChange={vi.fn()}
        onLabelFilterChange={onLabelFilterChange}
        onIssueQueryChange={vi.fn()}
        onClearDraft={vi.fn()}
        onCreateIssue={onCreateIssue}
        onToggleState={onToggleState}
      />,
    );

    expect(screen.getByText("Update reverse proxy timeout")).toBeInTheDocument();

    // Filter by label
    await user.click(screen.getByRole("button", { name: "priority:high" }));
    expect(onLabelFilterChange).toHaveBeenCalledWith("priority:high");

    // Close issue
    await user.click(screen.getByRole("button", { name: "Close issue #42" }));
    expect(onToggleState).toHaveBeenCalledWith(sampleIssues[0]);

    // Open New Issue form and submit
    await user.click(screen.getByRole("button", { name: "New" }));
    await user.type(screen.getByLabelText("Action item title"), "Check backup schedule");
    await user.type(screen.getByLabelText("Action item notes"), "Verify nightly snapshot");
    await user.click(screen.getByRole("button", { name: "Create Issue" }));

    expect(onCreateIssue).toHaveBeenCalledWith({
      title: "Check backup schedule",
      body: "Verify nightly snapshot",
      labels: [],
    });
  });

  it("renders a graceful info banner when GitHub repo is unavailable", () => {
    render(
      <ActionItemsPanel
        items={[]}
        labels={[]}
        loading={false}
        configured={true}
        repo="owner/ops"
        repoUrl="https://github.com/owner/ops"
        error="Repository 'owner/ops' not found or token lacks access"
        stateFilter="open"
        selectedLabel={null}
        issueQuery=""
        draft={null}
        onStateFilterChange={vi.fn()}
        onLabelFilterChange={vi.fn()}
        onIssueQueryChange={vi.fn()}
        onClearDraft={vi.fn()}
        onCreateIssue={vi.fn()}
        onToggleState={vi.fn()}
      />,
    );

    expect(screen.getByText("Action items temporarily unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("Repository 'owner/ops' not found or token lacks access"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New" })).toBeDisabled();
  });
});
