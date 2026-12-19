import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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
    id: "aaaa111122223333",
    short_id: "aaaa11112222",
    name: "media",
    image: "media:latest",
    state: "running",
    status: "Up 2 days (healthy)",
    health: "healthy",
    needs_attention: false,
    stack: "media-stack",
    created_at: null,
    ports: [{ public_port: 8096, private_port: 8096, type: "tcp" }],
    portainer_url: "https://port.example.local/#!/2/docker/containers/aaaa111122223333",
  },
];

describe("PortainerContainersPage", () => {
  it("renders per-container Portainer links, filters containers, and opens logs", async () => {
    const user = userEvent.setup();

    render(
      <PortainerContainersPage
        containers={sampleContainers}
        summary={{ total: 2, running: 1, attention: 1, stopped: 0 }}
        webUrl="https://port.example.local"
        loading={false}
        configured={true}
        error={null}
        fetchedAt={null}
        refreshing={false}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Task/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open worker-dev in Portainer" })).toHaveAttribute(
      "href",
      "https://port.example.local/#!/2/docker/containers/bbbb111122223333",
    );

    await user.click(screen.getByRole("button", { name: /Attention \(1\)/i }));
    expect(screen.getByText("worker-dev")).toBeInTheDocument();
    expect(screen.queryByText("media")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "View logs for worker-dev" }));
    await waitFor(() => {
      expect(screen.getByText("Connection refused")).toBeInTheDocument();
    });
    expect(screen.getByText("Booting app")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Filter log lines"), "Connection");
    expect(screen.getByText("Connection refused")).toBeInTheDocument();
    expect(screen.queryByText("Booting app")).not.toBeInTheDocument();
  });
});
