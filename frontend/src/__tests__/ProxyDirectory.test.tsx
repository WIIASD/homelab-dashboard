import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  createProxyHost,
  deleteProxyHost,
  toggleProxyHost,
  updateProxyHost,
} from "../api";
import { ProxyDirectory } from "../components/ProxyDirectory";
import type { ProxyHost } from "../types";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    fetchProxyOptions: vi.fn().mockResolvedValue({
      certificates: [
        {
          id: 7,
          nice_name: "local.example.com, *.local.example.com",
          domain_names: ["local.example.com", "*.local.example.com"],
          expires_on: null,
          days_remaining: 45,
          provider: "letsencrypt",
        },
      ],
      access_lists: [{ id: 3, name: "local" }],
      configured: true,
      error: null,
    }),
    createProxyHost: vi.fn().mockResolvedValue({}),
    updateProxyHost: vi.fn().mockResolvedValue({}),
    toggleProxyHost: vi.fn().mockResolvedValue(undefined),
    deleteProxyHost: vi.fn().mockResolvedValue(undefined),
  };
});

const sampleProxies: ProxyHost[] = [
  {
    id: 1,
    domain_names: ["media.local.example.com"],
    primary_url: "https://media.local.example.com",
    forward_scheme: "http",
    forward_host: "10.0.0.10",
    forward_port: 8096,
    enabled: true,
    ssl_enabled: true,
    ssl_forced: true,
    certificate_id: 7,
    access_list_id: 3,
    http2_support: true,
    block_exploits: true,
    cert_name: "Wildcard",
    cert_expires_on: null,
    cert_days_remaining: 42,
    access_list_name: "local",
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
        onReloadProxies={vi.fn()}
      />,
    );

    expect(screen.getByText("Media Server")).toBeInTheDocument();
    expect(screen.getByText("git.example.local")).toBeInTheDocument();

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
        onReloadProxies={vi.fn()}
      />,
    );

    expect(screen.queryByText("Media Server")).not.toBeInTheDocument();
    expect(screen.getByText("git.example.local")).toBeInTheDocument();
  });

  it("supports Add Proxy with wildcard cert auto-match, Edit, Disable, and Delete", async () => {
    const user = userEvent.setup();
    const onReloadProxies = vi.fn().mockResolvedValue(undefined);

    render(
      <ProxyDirectory
        proxies={sampleProxies}
        loading={false}
        configured={true}
        error={null}
        searchQuery=""
        cached={false}
        fetchedAt={null}
        npmBaseUrl="https://nginx.local.example.com"
        onUpdateMeta={vi.fn()}
        onReloadProxies={onReloadProxies}
      />,
    );

    // Create flow with wildcard auto-selection
    await user.click(screen.getByRole("button", { name: /Add Proxy/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Domain Name(s)")).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText("Domain Name(s)"), "dash.local.example.com");
    await waitFor(() => {
      expect(screen.getByText(/Auto-selected SSL cert/i)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText("Forward Host / IP"), "10.0.0.5");
    await user.type(screen.getByLabelText("Port"), "7576");
    await user.click(screen.getByRole("button", { name: "Create Proxy" }));

    await waitFor(() => {
      expect(createProxyHost).toHaveBeenCalledWith(
        expect.objectContaining({
          domain_names: ["dash.local.example.com"],
          forward_host: "10.0.0.5",
          forward_port: 7576,
          certificate_id: 7,
          ssl_forced: true,
        }),
      );
    });

    // Edit flow
    await user.click(screen.getByRole("button", { name: "Edit proxy Media Server" }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(updateProxyHost).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ domain_names: ["media.local.example.com"] }),
      );
    });

    // Disable inline confirm flow
    await user.click(screen.getByRole("button", { name: "Disable Media Server" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(toggleProxyHost).toHaveBeenCalledWith(1, false);
    });

    // Delete inline confirm flow
    await user.click(screen.getByRole("button", { name: "Delete git.example.local" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(deleteProxyHost).toHaveBeenCalledWith(2);
    });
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
        onReloadProxies={vi.fn()}
      />,
    );

    expect(screen.getByText("Nginx Proxy Manager unreachable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add Proxy/i })).toBeDisabled();
  });
});
