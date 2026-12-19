import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProxmoxStatusPage } from "../components/ProxmoxStatusPage";
import type { ProxmoxGuest, ProxmoxNode } from "../types";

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
  },
];

describe("ProxmoxStatusPage", () => {
  it("renders host and VM metrics and Proxmox Web UI link", async () => {
    const user = userEvent.setup();
    const onQuickTask = vi.fn();

    render(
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
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
        onQuickTask={onQuickTask}
      />,
    );

    expect(screen.getByText("main-server")).toBeInTheDocument();
    expect(screen.getByText("12.4%")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Proxmox Web UI/i })).toHaveAttribute(
      "href",
      "https://pve.example.local",
    );

    await user.click(screen.getByRole("button", { name: "Task" }));
    expect(onQuickTask).toHaveBeenCalledWith(sampleGuests[0]);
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
        onToggleAutoRefresh={vi.fn()}
        onRefresh={vi.fn()}
        onQuickTask={vi.fn()}
      />,
    );

    expect(screen.getByText("Proxmox API unreachable")).toBeInTheDocument();
    expect(screen.getByText("Unable to reach Proxmox")).toBeInTheDocument();
  });
});
