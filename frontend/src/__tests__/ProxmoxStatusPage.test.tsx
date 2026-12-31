import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProxmoxStatusPage } from "../components/ProxmoxStatusPage";
import type { ProxmoxGuest, ProxmoxNode } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchProxmoxNodeDetail: vi.fn().mockResolvedValue({
      node: {
        node: "pve1",
        status: "online",
        cpu_percent: 12.4,
        cpu_cores: 8,
        cpu_threads: 16,
        cpu_model: "AMD Ryzen 7",
        mem_used: 24 * 1024 ** 3,
        mem_total: 32 * 1024 ** 3,
        mem_percent: 75.0,
        swap_used: 0,
        swap_total: 8 * 1024 ** 3,
        disk_used: 10 * 1024 ** 3,
        disk_total: 100 * 1024 ** 3,
        disk_percent: 10.0,
        uptime: 90000,
        loadavg: ["0.40", "0.29", "0.23"],
        pve_version: "pve-manager/8.1.4",
        web_url: "https://pve.example.local/#v1:0:=node/pve1",
      },
      kernel_version: "Linux 6.5.11-8-pve",
      cpu_sockets: 1,
      cpu_mhz: "3600",
      storage: [
        {
          storage: "local-lvm",
          type: "lvmthin",
          content: ["images", "rootdir"],
          active: true,
          enabled: true,
          used: 10 * 1024 ** 3,
          avail: 90 * 1024 ** 3,
          total: 100 * 1024 ** 3,
          used_percent: 10,
        },
      ],
      networks: [
        {
          iface: "vmbr0",
          type: "bridge",
          active: true,
          autostart: true,
          cidr: "10.0.0.2/24",
          address: null,
          gateway: null,
          bridge_ports: "eno1",
          comments: null,
        },
      ],
      disks: [
        {
          devpath: "/dev/nvme0n1",
          model: "NVMe SSD",
          type: "nvme",
          size: 250 * 1024 ** 3,
          health: "PASSED",
          serial: null,
          wearout: null,
          used: null,
          temperature_c: 27,
        },
      ],
      web_url: "https://pve.example.local/#v1:0:=node/pve1",
      fetched_at: "2026-12-19T00:00:00Z",
    }),
    fetchProxmoxGuestDetail: vi.fn().mockResolvedValue({
      guest: {
        id: "qemu/100",
        vmid: 100,
        name: "main-server",
        type: "qemu",
        node: "pve1",
        status: "running",
        cpu_percent: 4.5,
        maxcpu: 8,
        mem_used: 12 * 1024 ** 3,
        mem_total: 16 * 1024 ** 3,
        mem_percent: 75.0,
        disk_used: 0,
        disk_total: 200 * 1024 ** 3,
        uptime: 36000,
        netin: 1024,
        netout: 2048,
        diskread: 0,
        diskwrite: 0,
        web_url: "https://pve.example.local/#v1:0:=qemu/100",
      },
      pid: 1234,
      qmpstatus: "running",
      running_machine: "pc-q35-8.1",
      running_qemu: "8.1.5",
      freemem: 1024,
      balloon: null,
      bios: "ovmf",
      machine: "q35",
      cpu_type: "host",
      sockets: 1,
      cores: 8,
      memory_mb: 16384,
      ostype: "l26",
      boot_order: "order=scsi0",
      onboot: true,
      startup: "order=100",
      scsihw: "virtio-scsi-single",
      numa: false,
      agent: null,
      description: null,
      tags: ["infra"],
      disks: [{ key: "scsi0", value: "local-lvm:vm-100-disk-0,size=500G" }],
      networks: [{ key: "net0", value: "virtio=AA:BB:CC:DD:EE:FF,bridge=vmbr0" }],
      passthrough: [],
      snapshots: [{ name: "pre-patch", description: "Before update", snaptime: 1700000000, vmstate: false }],
      web_url: "https://pve.example.local/#v1:0:=qemu/100",
      fetched_at: "2026-12-19T00:00:00Z",
      memory_breakdown: {
        source: "truenas_zfs",
        total: 8 * 1024 ** 3,
        used: 2 * 1024 ** 3,
        cached: 5 * 1024 ** 3,
        free: 1 * 1024 ** 3,
        available: 6 * 1024 ** 3,
        used_percent: 25.0,
        cached_percent: 62.5,
        free_percent: 12.5,
        used_label: "Services",
        cached_label: "ZFS ARC",
        swap_used: null,
        swap_total: null,
      },
      disk_usage: {
        source: "linux_statvfs",
        mount_point: "/",
        total: 490 * 1024 ** 3,
        used: 295 * 1024 ** 3,
        available: 175 * 1024 ** 3,
        reserved: 20 * 1024 ** 3,
        used_percent: 62.7,
      },
      truenas: {
        version: "TrueNAS-13.0-U6.1",
        hostname: "nas.local",
        uptime: "100 days",
        loadavg: [0.2, 0.15, 0.1],
        pools: [
          {
            name: "tank",
            status: "ONLINE",
            healthy: true,
            used: 6 * 1024 ** 4,
            available: 2 * 1024 ** 4,
            total: 8 * 1024 ** 4,
            used_percent: 75.0,
            compression: "LZ4",
            scan_function: "SCRUB",
            scan_state: "FINISHED",
            scan_errors: 0,
            scan_end_time: "2026-12-15T00:00:00Z",
          },
        ],
        alerts: [
          {
            id: "a1",
            level: "CRITICAL",
            message: "Cert expired",
            timestamp: "2026-12-01T00:00:00Z",
          },
        ],
        critical_alerts: 1,
        warning_alerts: 0,
        shares: [{ protocol: "smb", name: "tank", path: "/mnt/tank", enabled: true }],
        memory: null,
        web_url: "https://nas.example.local",
        fetched_at: "2026-12-19T00:00:00Z",
        error: null,
      },
    }),
  };
});

const sampleNodes: ProxmoxNode[] = [
  {
    node: "pve1",
    status: "online",
    cpu_percent: 12.4,
    cpu_cores: 8,
    cpu_threads: 16,
    cpu_model: "AMD Ryzen 7",
    mem_used: 24 * 1024 ** 3,
    mem_total: 32 * 1024 ** 3,
    mem_percent: 75.0,
    swap_used: 0,
    swap_total: 8 * 1024 ** 3,
    disk_used: 10 * 1024 ** 3,
    disk_total: 100 * 1024 ** 3,
    disk_percent: 10.0,
    uptime: 90000,
    loadavg: ["0.40", "0.29", "0.23"],
    pve_version: "pve-manager/8.1.4",
    disk_temperatures: [
      { devpath: "/dev/nvme0n1", model: "NVMe SSD", type: "nvme", temperature_c: 27 },
    ],
  },
];

const sampleGuests: ProxmoxGuest[] = [
  {
    id: "qemu/100",
    vmid: 100,
    name: "main-server",
    type: "qemu",
    node: "pve1",
    status: "running",
    cpu_percent: 4.5,
    maxcpu: 8,
    mem_used: 12 * 1024 ** 3,
    mem_total: 16 * 1024 ** 3,
    mem_percent: 75.0,
    disk_used: 0,
    disk_total: 200 * 1024 ** 3,
    uptime: 36000,
    netin: 1024 * 1024,
    netout: 2048 * 1024,
    diskread: 0,
    diskwrite: 0,
    memory_breakdown: {
      source: "linux_proc",
      total: 16 * 1024 ** 3,
      used: 6 * 1024 ** 3,
      cached: 8 * 1024 ** 3,
      free: 2 * 1024 ** 3,
      available: 10 * 1024 ** 3,
      used_percent: 37.5,
      cached_percent: 50.0,
      free_percent: 12.5,
      used_label: "Apps",
      cached_label: "Page Cache",
      swap_used: 1 * 1024 ** 3,
      swap_total: 4 * 1024 ** 3,
    },
    disk_usage: {
      source: "linux_statvfs",
      mount_point: "/",
      total: 490 * 1024 ** 3,
      used: 295 * 1024 ** 3,
      available: 175 * 1024 ** 3,
      reserved: 20 * 1024 ** 3,
      used_percent: 62.7,
    },
  },
];

describe("ProxmoxStatusPage", () => {
  it("opens host and VM detail views without Task buttons", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    const { rerender } = render(
      <ProxmoxStatusPage
        nodes={sampleNodes}
        guests={sampleGuests}
        webUrl="https://pve.example.local"
        loading={false}
        configured={true}
        error={null}
        cached={false}
        fetchedAt={null}
        autoRefresh={true}
        refreshing={false}
        selection={null}
        onSelect={onSelect}
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Task/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Apps 6\.00 GiB/i)).toBeInTheDocument();
    expect(screen.getByText(/Page Cache 8\.00 GiB/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Proxmox Web UI/i })).toHaveAttribute(
      "href",
      "https://pve.example.local",
    );
    expect(screen.getByText("nvme0n1")).toBeInTheDocument();
    expect(screen.getByText("27°C")).toBeInTheDocument();
    expect(screen.getByText(/62\.7%/)).toBeInTheDocument();
    expect(screen.getByText(/Disk: 175\.0 GiB avail/i)).toBeInTheDocument();

    await user.click(screen.getByRole("heading", { name: "pve1" }));
    expect(onSelect).toHaveBeenCalledWith({ kind: "node", node: "pve1" });

    rerender(
      <ProxmoxStatusPage
        nodes={sampleNodes}
        guests={sampleGuests}
        webUrl="https://pve.example.local"
        loading={false}
        configured={true}
        error={null}
        cached={false}
        fetchedAt={null}
        autoRefresh={true}
        refreshing={false}
        selection={{ kind: "node", node: "pve1" }}
        onSelect={onSelect}
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("local-lvm")).toBeInTheDocument();
    });
    expect(screen.getByText("/dev/nvme0n1")).toBeInTheDocument();
    expect(screen.getByText("27 °C")).toBeInTheDocument();
    expect(screen.getByText("vmbr0")).toBeInTheDocument();

    rerender(
      <ProxmoxStatusPage
        nodes={sampleNodes}
        guests={sampleGuests}
        webUrl="https://pve.example.local"
        loading={false}
        configured={true}
        error={null}
        cached={false}
        fetchedAt={null}
        autoRefresh={true}
        refreshing={false}
        selection={{ kind: "guest", node: "pve1", guestType: "qemu", vmid: 100 }}
        onSelect={onSelect}
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("ovmf")).toBeInTheDocument();
    });
    expect(screen.getByText("scsi0")).toBeInTheDocument();
    expect(screen.getByText("pre-patch")).toBeInTheDocument();
    expect(screen.getByText(/ZFS ARC 5\.00 GiB/i)).toBeInTheDocument();
    expect(screen.getByText("Root Disk Usage")).toBeInTheDocument();
    expect(screen.getByText("Root Disk Avail")).toBeInTheDocument();
    expect(screen.getByText("175.0 GiB")).toBeInTheDocument();
    expect(screen.getByText("TrueNAS Live Status")).toBeInTheDocument();
    expect(screen.getByText("Cert expired")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open TrueNAS Web UI/i })).toHaveAttribute(
      "href",
      "https://nas.example.local",
    );
  });

  it("renders degraded banner when Proxmox API fails", () => {
    render(
      <ProxmoxStatusPage
        nodes={[]}
        guests={[]}
        webUrl={null}
        loading={false}
        configured={true}
        error="Unable to reach Proxmox"
        cached={false}
        fetchedAt={null}
        autoRefresh={false}
        refreshing={false}
        selection={null}
        onSelect={vi.fn()}
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("Proxmox API unreachable")).toBeInTheDocument();
    expect(screen.getByText("Unable to reach Proxmox")).toBeInTheDocument();
  });

  it("renders Host Services & Timers section with failed unit, filters, and stale warning", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ProxmoxStatusPage
        nodes={sampleNodes}
        guests={sampleGuests}
        hostSystemd={{
          configured: true,
          hostname: "server1",
          generated_at: "2026-12-31T15:35:00Z",
          age_seconds: 20,
          stale: false,
          stale_threshold_seconds: 300,
          collector_interval_seconds: 60,
          summary: {
            total: 2,
            healthy: 1,
            warning: 0,
            failed: 1,
            inactive: 0,
            timers: 1,
            services: 1,
          },
          units: [
            {
              name: "sync-job.timer",
              service_name: "sync-job.service",
              scope: "user",
              kind: "timer",
              description: "Periodic sync job",
              schedule: "*:0/5:00",
              enabled_state: "enabled",
              active_state: "active",
              sub_state: "waiting",
              service_active_state: "failed",
              service_sub_state: "failed",
              result: "exit-code",
              exit_code: 1,
              n_restarts: 0,
              last_run_at: "2026-12-31T15:35:00Z",
              next_run_at: "2026-12-31T15:40:00Z",
              started_at: "2026-12-31T15:35:00Z",
              status: "failed",
              last_error: "simulated job crash",
            },
            {
              name: "remote-daemon.service",
              service_name: "remote-daemon.service",
              scope: "user",
              kind: "service",
              description: "Background daemon",
              schedule: null,
              enabled_state: "enabled",
              active_state: "active",
              sub_state: "running",
              service_active_state: "active",
              service_sub_state: "running",
              result: "success",
              exit_code: 0,
              n_restarts: 0,
              last_run_at: "2026-12-30T10:00:00Z",
              next_run_at: null,
              started_at: "2026-12-30T10:00:00Z",
              status: "healthy",
              last_error: null,
            },
          ],
          error: null,
        }}
        webUrl="https://pve.example.local"
        loading={false}
        configured={true}
        error={null}
        cached={false}
        fetchedAt={null}
        autoRefresh={false}
        refreshing={false}
        selection={null}
        onSelect={vi.fn()}
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("Host Services & Timers")).toBeInTheDocument();
    expect(screen.getByText("sync-job.timer")).toBeInTheDocument();
    expect(screen.getByText("remote-daemon.service")).toBeInTheDocument();
    expect(screen.getByText("*:0/5:00")).toBeInTheDocument();
    expect(screen.getByText("simulated job crash")).toBeInTheDocument();
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.getByText("Updated 20s ago")).toBeInTheDocument();

    // Filter to Issues only
    await user.click(screen.getByRole("button", { name: "Issues (1)" }));
    expect(screen.getByText("sync-job.timer")).toBeInTheDocument();
    expect(screen.queryByText("remote-daemon.service")).not.toBeInTheDocument();

    // Filter to Services only
    await user.click(screen.getByRole("button", { name: "Services (1)" }));
    expect(screen.getByText("remote-daemon.service")).toBeInTheDocument();
    expect(screen.queryByText("sync-job.timer")).not.toBeInTheDocument();

    // Stale warning banner
    rerender(
      <ProxmoxStatusPage
        nodes={sampleNodes}
        guests={sampleGuests}
        hostSystemd={{
          configured: true,
          hostname: "server1",
          generated_at: "2026-12-31T15:00:00Z",
          age_seconds: 600,
          stale: true,
          stale_threshold_seconds: 300,
          collector_interval_seconds: 60,
          summary: {
            total: 0,
            healthy: 0,
            warning: 0,
            failed: 0,
            inactive: 0,
            timers: 0,
            services: 0,
          },
          units: [],
          error: null,
        }}
        webUrl="https://pve.example.local"
        loading={false}
        configured={true}
        error={null}
        cached={false}
        fetchedAt={null}
        autoRefresh={false}
        refreshing={false}
        selection={null}
        onSelect={vi.fn()}
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("Host systemd snapshot is stale")).toBeInTheDocument();
    expect(screen.getByText("Stale (10m ago)")).toBeInTheDocument();
  });
});
