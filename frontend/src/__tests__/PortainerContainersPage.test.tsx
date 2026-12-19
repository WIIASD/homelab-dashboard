import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { performContainerAction } from "../api";
import { PortainerContainersPage } from "../components/PortainerContainersPage";
import type { PortainerContainer } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchContainerLogs: vi.fn().mockResolvedValue({
      container_id: "bbbb111122223333",
      tail: 250,
      error: null,
      lines: [
        { stream: "stdout", timestamp: "2026-12-19T01:00:00Z", message: "Booting app" },
        { stream: "stderr", timestamp: "2026-12-19T01:00:01Z", message: "Connection refused" },
      ],
    }),
    performContainerAction: vi.fn().mockResolvedValue({
      container_id: "bbbb111122223333",
      action: "restart",
      status: "ok",
      message: "Container restarted.",
    }),
  };
});

const sampleContainers: PortainerContainer[] = [
  {
    id: "bbbb111122223333",
    short_id: "bbbb11112222",
    name: "worker-dev",
    image: "worker:dev",
    state: "restarting",
    status: "Restarting (1) 5 seconds ago",
    health: null,
    needs_attention: true,
    stack: "worker-stack",
    created_at: null,
    ports: [],
    portainer_url: "https://port.example.local/#!/2/docker/containers/bbbb111122223333",
  },
  {
    id: "cccc111122223333",
    short_id: "cccc11112222",
    name: "stopped-app",
    image: "stopped:1",
    state: "exited",
    status: "Exited (0) 1 day ago",
    health: null,
    needs_attention: false,
    stack: null,
    created_at: null,
    ports: [],
    portainer_url: "https://port.example.local/#!/2/docker/containers/cccc111122223333",
  },
];

describe("PortainerContainersPage", () => {
  it("supports Portainer deep links, log viewer, and start/stop/restart with confirm", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();

    render(
      <PortainerContainersPage
        containers={sampleContainers}
        summary={{ total: 2, running: 0, attention: 1, stopped: 1 }}
        webUrl="https://port.example.local"
        loading={false}
        configured={true}
        error={null}
        fetchedAt={null}
        refreshing={false}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByRole("link", { name: "Open worker-dev in Portainer" })).toHaveAttribute(
      "href",
      "https://port.example.local/#!/2/docker/containers/bbbb111122223333",
    );

    // Stopped container exposes Start directly
    expect(screen.getByRole("button", { name: "Start stopped-app" })).toBeInTheDocument();

    // Restart requires inline confirmation
    await user.click(screen.getByRole("button", { name: "Restart worker-dev" }));
    expect(screen.getByText(/Restart worker-dev\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(performContainerAction).toHaveBeenCalledWith("bbbb111122223333", "restart");
    });
    expect(screen.getByText(/worker-dev: Container restarted\./i)).toBeInTheDocument();
    expect(onRefresh).toHaveBeenCalled();

    // Log viewer still works
    await user.click(screen.getByRole("button", { name: "View logs for worker-dev" }));
    await waitFor(() => {
      expect(screen.getByText("Connection refused")).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText("Filter log lines"), "Connection");
    expect(screen.queryByText("Booting app")).not.toBeInTheDocument();
  });
});
