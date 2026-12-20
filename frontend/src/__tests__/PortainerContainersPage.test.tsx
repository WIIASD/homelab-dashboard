import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  performContainerAction,
  redeployPortainerStack,
  triggerWatchtowerUpdate,
} from "../api";
import { PortainerContainersPage } from "../components/PortainerContainersPage";
import type { PortainerContainer, PortainerStackSummary } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchContainerStats: vi.fn().mockResolvedValue({
      id: "run-heavy",
      name: "heavy-app",
      cpu_percent: 42.5,
      online_cpus: 8,
      memory_used_bytes: 512 * 1024 * 1024,
      memory_cache_bytes: 64 * 1024 * 1024,
      memory_total_bytes: 576 * 1024 * 1024,
      memory_limit_bytes: 1024 * 1024 * 1024,
      memory_percent: 50.0,
      network_rx_bytes: 4 * 1024 * 1024,
      network_tx_bytes: 2 * 1024 * 1024,
      block_read_bytes: 10 * 1024 * 1024,
      block_write_bytes: 1024 * 1024,
      pids: 18,
      read_at: "2026-12-20T11:00:00Z",
    }),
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
    redeployPortainerStack: vi.fn().mockResolvedValue({
      stack_id: 7,
      name: "worker-stack",
      pull_image: true,
      status: "ok",
      message: "Stack 'worker-stack' pulled and redeployed.",
    }),
    triggerWatchtowerUpdate: vi.fn().mockResolvedValue({
      status: "ok",
      message: "Watchtower update check completed.",
      metrics: {
        scanned: 7,
        updated: 1,
        failed: 0,
        skipped: 0,
        scans_total: 3,
        scans_skipped_total: 0,
      },
      triggered_at: "2026-12-19T04:00:00Z",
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
    auto_update: true,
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
        watchtower={{
          configured: true,
          reachable: true,
          schedule: "Daily 4:00 AM PT",
          version: "1.25.1",
          next_run: "2026-12-20 04:00:00 PST",
          last_run_at: "2026-12-19T23:24:49Z",
          post_update_attention: 1,
          metrics: {
            scanned: 7,
            updated: 6,
            failed: 0,
            skipped: 0,
            scans_total: 2,
            scans_failed_total: 0,
            scans_skipped_total: 0,
          },
          recent_sessions: [
            {
              completed_at: "2026-12-19T23:24:49Z",
              trigger: "manual",
              scanned: 7,
              updated: 6,
              failed: 0,
              skipped: 0,
              containers: [
                {
                  name: "worker-dev",
                  image: "worker:dev",
                  old_image_id: "1111aaaa",
                  new_image_id: "2222bbbb",
                  new_container_id: "bbbb11112222",
                  result: "updated",
                  error: null,
                  live_state: "restarting",
                  live_status: "Restarting (1) 5 seconds ago",
                  live_health: null,
                  needs_attention: true,
                  currently_opted_in: true,
                },
              ],
            },
          ],
          monitored_containers: [
            {
              id: "bbbb111122223333",
              name: "worker-dev",
              image: "worker:dev",
              stack: "worker-stack",
              state: "restarting",
              status: "Restarting (1) 5 seconds ago",
              health: null,
              needs_attention: true,
              updated_in_last_scan: true,
            },
          ],
          fetched_at: "2026-12-19T01:00:00Z",
          error: null,
        }}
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

    // Watchtower status bar + expandable details + Auto-update badge + Check for Updates Now
    expect(screen.getByText("Auto-update")).toBeInTheDocument();
    expect(screen.getByText("Daily 4:00 AM PT")).toBeInTheDocument();
    expect(screen.getByText("7 scanned")).toBeInTheDocument();
    expect(screen.getByText("6 updated")).toBeInTheDocument();
    expect(screen.getByText("1 post-update issue")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Toggle Watchtower details" }));
    expect(screen.getByText("Last Update Run")).toBeInTheDocument();
    expect(screen.getByText("Currently Monitored (1)")).toBeInTheDocument();
    expect(screen.getByText("1111aaaa → 2222bbbb")).toBeInTheDocument();
    expect(screen.getAllByText("Restarting (1) 5 seconds ago").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Check for Updates Now" }));
    expect(screen.getByText(/Run Watchtower update check now\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(triggerWatchtowerUpdate).toHaveBeenCalled();
    });
    expect(screen.getByText(/Watchtower update check completed\./i)).toBeInTheDocument();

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

    await user.click(screen.getByRole("button", { name: "Pull & Redeploy" }));
    expect(screen.getByText(/Pull latest images and redeploy/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(redeployPortainerStack).toHaveBeenCalledWith(7, true);
    });
    expect(screen.getByText(/Stack 'worker-stack' pulled and redeployed\./i)).toBeInTheDocument();
  });

  it("renders inline CPU/RAM badges, supports sorting by CPU/RAM, and shows resource usage in Config", async () => {
    const user = userEvent.setup();
    const runningContainers: PortainerContainer[] = [
      {
        id: "run-light",
        short_id: "run-light",
        name: "light-app",
        image: "light:1",
        state: "running",
        status: "Up 2 hours",
        health: "healthy",
        needs_attention: false,
        stack: null,
        created_at: null,
        ports: [],
      },
      {
        id: "run-heavy",
        short_id: "run-heavy",
        name: "heavy-app",
        image: "heavy:1",
        state: "running",
        status: "Up 3 hours",
        health: "healthy",
        needs_attention: false,
        stack: null,
        created_at: null,
        ports: [],
      },
    ];

    render(
      <PortainerContainersPage
        containers={runningContainers}
        summary={{ total: 2, running: 2, attention: 0, stopped: 0 }}
        stacks={[]}
        stacksSummary={{ total: 0, active: 0, inactive: 0 }}
        stacksLoading={false}
        stacksError={null}
        activeSubTab="containers"
        selectedStackId={null}
        containerStats={{
          "run-light": {
            id: "run-light",
            name: "light-app",
            cpu_percent: 1.2,
            online_cpus: 8,
            memory_used_bytes: 64 * 1024 * 1024,
            memory_cache_bytes: 8 * 1024 * 1024,
            memory_total_bytes: 72 * 1024 * 1024,
            memory_limit_bytes: 1024 * 1024 * 1024,
            memory_percent: 6.25,
            network_rx_bytes: 1024,
            network_tx_bytes: 512,
            block_read_bytes: 0,
            block_write_bytes: 0,
            pids: 4,
            read_at: "2026-12-20T11:00:00Z",
          },
          "run-heavy": {
            id: "run-heavy",
            name: "heavy-app",
            cpu_percent: 42.5,
            online_cpus: 8,
            memory_used_bytes: 512 * 1024 * 1024,
            memory_cache_bytes: 64 * 1024 * 1024,
            memory_total_bytes: 576 * 1024 * 1024,
            memory_limit_bytes: 1024 * 1024 * 1024,
            memory_percent: 50.0,
            network_rx_bytes: 4 * 1024 * 1024,
            network_tx_bytes: 2 * 1024 * 1024,
            block_read_bytes: 10 * 1024 * 1024,
            block_write_bytes: 1024 * 1024,
            pids: 18,
            read_at: "2026-12-20T11:00:00Z",
          },
        }}
        containerStatsTotals={{ cpuPercent: 43.7, memoryUsedBytes: 576 * 1024 * 1024 }}
        webUrl="https://port.example.local"
        loading={false}
        configured={true}
        error={null}
        fetchedAt={null}
        refreshing={false}
        onSelectSubTab={vi.fn()}
        onSelectStack={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText(/CPU 43\.7% · RAM 576 MiB/)).toBeInTheDocument();
    expect(screen.getByText("CPU 1.2%")).toBeInTheDocument();
    expect(screen.getByText("CPU 42.5%")).toBeInTheDocument();
    expect(screen.getByText("RAM 512 MiB (50.0%)")).toBeInTheDocument();

    // Initial order matches input (light-app before heavy-app)
    const beforeSort = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(beforeSort.slice(0, 2)).toEqual(["light-app", "heavy-app"]);

    // Sort by CPU descending moves heavy-app first
    await user.selectOptions(screen.getByLabelText("Sort containers"), "cpu");
    const afterCpuSort = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(afterCpuSort.slice(0, 2)).toEqual(["heavy-app", "light-app"]);

    // Sort by RAM descending keeps heavy-app first
    await user.selectOptions(screen.getByLabelText("Sort containers"), "memory");
    const afterRamSort = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(afterRamSort.slice(0, 2)).toEqual(["heavy-app", "light-app"]);

    // Opening Config shows detailed Resource Usage panel
    await user.click(screen.getByRole("button", { name: "View config for heavy-app" }));
    await waitFor(() => {
      expect(screen.getByText("Resource Usage")).toBeInTheDocument();
    });
    expect(screen.getByText(/Working Set: 512 MiB/)).toBeInTheDocument();
    expect(screen.getByText(/Reclaimable Cache: 64\.0 MiB/)).toBeInTheDocument();
    expect(screen.getByText(/RX 4\.00 MiB · TX 2\.00 MiB/)).toBeInTheDocument();
    expect(screen.getByText(/Read 10\.0 MiB · Write 1\.00 MiB/)).toBeInTheDocument();
    expect(screen.getByText("18")).toBeInTheDocument();
  });
});
