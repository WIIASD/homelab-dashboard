import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProxyDirectory } from "../components/ProxyDirectory";
import type { ProxyHost } from "../types";

const sampleProxies: ProxyHost[] = [
  {
    id: 1,
    domain_names: ["media.example.local"],
    primary_url: "https://media.example.local",
    forward_scheme: "http",
    forward_host: "10.0.0.10",
    forward_port: 8096,
    enabled: true,
    ssl_enabled: true,
    ssl_forced: true,
    cert_name: "Wildcard",
    cert_expires_on: null,
    cert_days_remaining: 42,
    access_list_name: null,
    websocket_support: true,
    online: true,
    nginx_error: null,
    pinned: true,
    display_name: "Media Server",
    category: "Media",
    notes: "Primary streaming box",
  },
  {
    id: 2,
    domain_names: ["git.example.local"],
    primary_url: "http://git.example.local",
    forward_scheme: "http",
    forward_host: "10.0.0.20",
    forward_port: 3000,
    enabled: false,
    ssl_enabled: false,
    ssl_forced: false,
    cert_name: null,
    cert_expires_on: null,
    cert_days_remaining: null,
    access_list_name: null,
    websocket_support: false,
    online: null,
    nginx_error: null,
    pinned: false,
    display_name: null,
    category: "Dev",
    notes: null,
  },
];

describe("ProxyDirectory", () => {
  it("renders proxy hosts and filters by search query", () => {
    const onUpdateMeta = vi.fn().mockResolvedValue(undefined);
    const onQuickTask = vi.fn();

    const { rerender } = render(
      <ProxyDirectory
        proxies={sampleProxies}
        loading={false}
        configured={true}
        error={null}
        searchQuery=""
        cached={false}
        fetchedAt={null}
        onUpdateMeta={onUpdateMeta}
        onQuickTask={onQuickTask}
      />,
    );

    expect(screen.getByText("Media Server")).toBeInTheDocument();
    expect(screen.getByText("git.example.local")).toBeInTheDocument();

    // Filter by forward IP
    rerender(
      <ProxyDirectory
        proxies={sampleProxies}
        loading={false}
        configured={true}
        error={null}
        searchQuery="10.0.0.20"
        cached={false}
        fetchedAt={null}
        onUpdateMeta={onUpdateMeta}
        onQuickTask={onQuickTask}
      />,
    );

    expect(screen.queryByText("Media Server")).not.toBeInTheDocument();
    expect(screen.getByText("git.example.local")).toBeInTheDocument();
  });

  it("toggles pin metadata and switches to table view", async () => {
    const user = userEvent.setup();
    const onUpdateMeta = vi.fn().mockResolvedValue(undefined);
    const onQuickTask = vi.fn();

    render(
      <ProxyDirectory
        proxies={sampleProxies}
        loading={false}
        configured={true}
        error={null}
        searchQuery=""
        cached={false}
        fetchedAt={null}
        onUpdateMeta={onUpdateMeta}
        onQuickTask={onQuickTask}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Pin git.example.local" }));
    expect(onUpdateMeta).toHaveBeenCalledWith(2, { pinned: true });

    await user.click(screen.getByRole("button", { name: "Table view" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("renders degraded warning banner when NPM returns an error", () => {
    render(
      <ProxyDirectory
        proxies={[]}
        loading={false}
        configured={true}
        error="Unable to reach Nginx Proxy Manager"
        searchQuery=""
        cached={false}
        fetchedAt={null}
        onUpdateMeta={vi.fn()}
        onQuickTask={vi.fn()}
      />,
    );

    expect(screen.getByText("Nginx Proxy Manager unreachable")).toBeInTheDocument();
    expect(screen.getByText("Unable to reach Nginx Proxy Manager")).toBeInTheDocument();
  });
});
