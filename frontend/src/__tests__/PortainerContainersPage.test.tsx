import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { performContainerAction } from "../api";
import { PortainerContainersPage } from "../components/PortainerContainersPage";
import type { PortainerContainer, PortainerStackSummary } from "../types";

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
    fetchContainerInspect: vi.fn().mockResolvedValue({
      id: "bbbb111122223333",
      short_id: "bbbb11112222",
      name: "worker-dev",
      image: "worker:dev",
      state: "restarting",
      status: "restarting",
      stack: "worker-stack",
      restart_policy: "unless-stopped",
      network_mode: "worker_net",
      networks: ["worker_net"],
      command: ["python", "app.py"],
      entrypoint: [],
      compose_working_dir: "/data/compose/7",
      compose_config_files: "/data/compose/7/docker-compose.yml",
      mounts: [
        {
          type: "bind",
          source: "/srv/worker/data",
          destination: "/data",
          mode: "ro",
          rw: false,
        },
      ],
      ports: [],
      env: [
        { name: "TZ", value: "UTC", masked: false },
        { name: "API_SECRET", value: "••••••••", masked: true },
      ],
      portainer_url: "https://port.example.local/#!/2/docker/containers/bbbb111122223333",
    }),
    fetchPortainerStackDetail: vi.fn().mockResolvedValue({
      stack: {
        id: 7,
        name: "worker-stack",
        endpoint_id: 2,
        stack_type: 2,
        status: "active",
        entry_point: "docker-compose.yml",
        created_at: null,
        updated_at: null,
        created_by: null,
        updated_by: null,
        env_count: 1,
        container_count: 1,
        running_count: 0,
        container_names: ["worker-dev"],
        portainer_url:
          "https://port.example.local/#!/2/docker/stacks/worker-stack?id=7&type=2&regular=true",
      },
      compose_content: "services:\n  worker:\n    environment:\n      - API_SECRET=••••••••\n",
      masked_secret_count: 1,
      services: [
        {
          name: "worker",
          container_name: "worker-dev",
          image: "worker:dev",
          build: null,
          restart: "unless-stopped",
          network_mode: null,
          ports: ["8080:80"],
          volumes: [
            {
              type: "bind",
              source: "/srv/worker/data",
              destination: "/data",
              mode: "ro",
              rw: false,
            },
          ],
          env: [{ name: "API_SECRET", value: "••••••••", masked: true }],
        },
      ],
      env: [{ name: "API_SECRET", value: "••••••••", masked: true }],
      containers: [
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
      ],
      fetched_at: "2026-12-19T01:00:00Z",
    }),
    performContainerAction: vi.fn().mockResolvedValue({
      container_id: "bbbb111122223333",
      action: "restart",
      status: "ok",
      message: "Container restarted.",
    }),
  };
});

const sampleStacks: PortainerStackSummary[] = [
  {
    id: 7,
    name: "worker-stack",
    endpoint_id: 2,
    stack_type: 2,
    status: "active",
    entry_point: "docker-compose.yml",
    created_at: null,
    updated_at: null,
    created_by: null,
    updated_by: null,
    env_count: 1,
    container_count: 1,
    running_count: 0,
    container_names: ["worker-dev"],
    portainer_url:
      "https://port.example.local/#!/2/docker/stacks/worker-stack?id=7&type=2&regular=true",
  },
  {
    id: 9,
    name: "old-stack",
    endpoint_id: 2,
    stack_type: 2,
    status: "inactive",
    entry_point: "docker-compose.yml",
    created_at: null,
    updated_at: null,
    created_by: null,
    updated_by: null,
    env_count: 0,
    container_count: 0,
    running_count: 0,
    container_names: [],
    portainer_url:
      "https://port.example.local/#!/2/docker/stacks/old-stack?id=9&type=2&regular=true",
  },
];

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
  it("supports Portainer deep links, log viewer, config mounts, and stack badge link", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const onSelectStack = vi.fn();

    render(
      <PortainerContainersPage
        containers={sampleContainers}
        summary={{ total: 2, running: 0, attention: 1, stopped: 1 }}
        stacks={sampleStacks}
        stacksSummary={{ total: 2, active: 1, inactive: 1 }}
        stacksLoading={false}
        stacksError={null}
        activeSubTab="containers"
        selectedStackId={null}
        webUrl="https://port.example.local"
        loading={false}
        configured={true}
        error={null}
        fetchedAt={null}
        refreshing={false}
        onSelectSubTab={vi.fn()}
        onSelectStack={onSelectStack}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByRole("link", { name: "Open worker-dev in Portainer" })).toHaveAttribute(
      "href",
      "https://port.example.local/#!/2/docker/containers/bbbb111122223333",
    );

    // Clicking the stack badge links to the stack detail view
    await user.click(screen.getByRole("button", { name: "Open stack worker-stack" }));
    expect(onSelectStack).toHaveBeenCalledWith(7);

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

    // Config & Mounts tab displays mounts and masked env
    await user.click(screen.getByRole("button", { name: "Config & Mounts" }));
    await waitFor(() => {
      expect(screen.getByText("/srv/worker/data")).toBeInTheDocument();
    });
    expect(screen.getByText("API_SECRET")).toBeInTheDocument();
    expect(screen.getByText("••••••••")).toBeInTheDocument();
  });

  it("renders Stacks sub-tab list and read-only stack detail view", async () => {
    const user = userEvent.setup();
    const onSelectStack = vi.fn();
    const { rerender } = render(
      <PortainerContainersPage
        containers={sampleContainers}
        summary={{ total: 2, running: 0, attention: 1, stopped: 1 }}
        stacks={sampleStacks}
        stacksSummary={{ total: 2, active: 1, inactive: 1 }}
        stacksLoading={false}
        stacksError={null}
        activeSubTab="stacks"
        selectedStackId={null}
        webUrl="https://port.example.local"
        loading={false}
        configured={true}
        error={null}
        fetchedAt={null}
        refreshing={false}
        onSelectSubTab={vi.fn()}
        onSelectStack={onSelectStack}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("worker-stack")).toBeInTheDocument();
    expect(screen.getByText("old-stack")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open worker-stack stack in Portainer" })).toHaveAttribute(
      "href",
      "https://port.example.local/#!/2/docker/stacks/worker-stack?id=7&type=2&regular=true",
    );

    await user.click(screen.getByRole("button", { name: "Inactive (1)" }));
    expect(screen.queryByText("worker-stack")).not.toBeInTheDocument();
    expect(screen.getByText("old-stack")).toBeInTheDocument();

    rerender(
      <PortainerContainersPage
        containers={sampleContainers}
        summary={{ total: 2, running: 0, attention: 1, stopped: 1 }}
        stacks={sampleStacks}
        stacksSummary={{ total: 2, active: 1, inactive: 1 }}
        stacksLoading={false}
        stacksError={null}
        activeSubTab="stacks"
        selectedStackId={7}
        webUrl="https://port.example.local"
        loading={false}
        configured={true}
        error={null}
        fetchedAt={null}
        refreshing={false}
        onSelectSubTab={vi.fn()}
        onSelectStack={onSelectStack}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("/srv/worker/data")).toBeInTheDocument();
    });
    expect(screen.getByText(/1 sensitive env value\(s\) masked/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Stack in Portainer/i })).toHaveAttribute(
      "href",
      "https://port.example.local/#!/2/docker/stacks/worker-stack?id=7&type=2&regular=true",
    );
  });
});
