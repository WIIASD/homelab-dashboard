import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OpenRouterPage } from "../components/OpenRouterPage";
import type { OpenRouterOverviewResponse } from "../types";

const STANDARD_DATA: OpenRouterOverviewResponse = {
  configured: true,
  management_configured: false,
  web_url: "https://openrouter.ai/activity",
  credits: {
    total_credits: 50,
    total_usage: 46.25,
    remaining_credits: 3.75,
    used_percent: 92.5,
  },
  key_info: {
    label: "sk-or-v1-abc...xyz",
    is_management_key: false,
    is_provisioning_key: false,
    is_free_tier: false,
    limit: 20,
    limit_reset: "monthly",
    limit_remaining: 15,
    usage: 46.25,
    usage_daily: 0.0042,
    usage_weekly: 1.25,
    usage_monthly: 5.0,
    byok_usage: 0,
    byok_usage_daily: 0,
    byok_usage_weekly: 0,
    byok_usage_monthly: 0,
    expires_at: null,
    allowed_data_regions: ["global"],
    effective_budget: null,
    budgets: [],
    free_model_daily_requests: { used: 10, limit: 1000, remaining: 990 },
    data_policy: {
      free_model_training_disabled: false,
      paid_model_training_disabled: true,
      zdr_required: { anthropic: true, openai: false },
    },
  },
  activity_summary: null,
  daily_activity: [],
  model_breakdown: [],
  managed_keys: [],
  snapshots: [
    {
      date_utc: "2026-12-20",
      total_credits: 50,
      total_usage: 46.25,
      remaining_credits: 3.75,
      usage_daily: 0.0042,
      usage_weekly: 1.25,
      usage_monthly: 5.0,
      key_usage_total: 46.25,
      recorded_at: "2026-12-20T12:00:00Z",
    },
  ],
  warnings: [],
  cached: false,
  fetched_at: "2026-12-20T12:00:00Z",
  error: null,
};

const MANAGEMENT_DATA: OpenRouterOverviewResponse = {
  ...STANDARD_DATA,
  management_configured: true,
  credits: {
    total_credits: 100,
    total_usage: 25,
    remaining_credits: 75,
    used_percent: 25,
  },
  activity_summary: {
    total_usage: 12.5,
    total_requests: 150,
    total_prompt_tokens: 120_000,
    total_completion_tokens: 30_000,
    total_reasoning_tokens: 5_000,
    total_tokens: 155_000,
    avg_cost_per_request: 0.0833,
    days_active: 2,
  },
  daily_activity: [
    {
      date: "2026-12-19",
      usage: 4.5,
      requests: 60,
      prompt_tokens: 45_000,
      completion_tokens: 10_000,
      reasoning_tokens: 0,
      total_tokens: 55_000,
    },
    {
      date: "2026-12-20",
      usage: 8.0,
      requests: 90,
      prompt_tokens: 75_000,
      completion_tokens: 20_000,
      reasoning_tokens: 5_000,
      total_tokens: 100_000,
    },
  ],
  model_breakdown: [
    {
      model: "openai/gpt-4o-mini",
      providers: ["OpenAI"],
      usage: 2.5,
      requests: 100,
      prompt_tokens: 80_000,
      completion_tokens: 20_000,
      reasoning_tokens: 0,
      total_tokens: 100_000,
      share_percent: 20,
    },
    {
      model: "anthropic/claude-sonnet",
      providers: ["Anthropic"],
      usage: 10.0,
      requests: 50,
      prompt_tokens: 40_000,
      completion_tokens: 10_000,
      reasoning_tokens: 5_000,
      total_tokens: 55_000,
      share_percent: 80,
    },
  ],
  managed_keys: [
    {
      name: "App Service",
      label: "sk-or-v1-app...111",
      disabled: false,
      limit: 50,
      limit_remaining: 42,
      limit_reset: "monthly",
      usage: 8.0,
      usage_daily: 0.5,
      usage_weekly: 2.0,
      usage_monthly: 8.0,
      expires_at: null,
    },
    {
      name: "Old Test",
      label: "sk-or-v1-old...222",
      disabled: true,
      limit: null,
      limit_remaining: null,
      limit_reset: null,
      usage: 1.0,
      usage_daily: 0,
      usage_weekly: 0,
      usage_monthly: 0,
      expires_at: null,
    },
  ],
};

describe("OpenRouterPage", () => {
  it("renders unconfigured setup hint when OpenRouter is not configured", () => {
    render(
      <OpenRouterPage
        data={{
          configured: false,
          management_configured: false,
          web_url: "https://openrouter.ai/activity",
          credits: null,
          key_info: null,
          activity_summary: null,
          daily_activity: [],
          model_breakdown: [],
          managed_keys: [],
          snapshots: [],
          warnings: [],
          cached: false,
          fetched_at: null,
          error: null,
        }}
        loading={false}
        error={null}
        refreshing={false}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText(/openrouter is not configured/i)).toBeInTheDocument();
    expect(screen.getByText("OPENROUTER_API_KEY")).toBeInTheDocument();
  });

  it("renders standard-key balance, low-balance badge, quota, policy, snapshots, and mgmt hint", () => {
    render(
      <OpenRouterPage
        data={STANDARD_DATA}
        loading={false}
        error={null}
        refreshing={false}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("Low balance")).toBeInTheDocument();
    expect(screen.getAllByText("$3.75").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("$0.0042").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("progressbar", { name: /credits used/i })).toHaveAttribute(
      "aria-valuenow",
      "93",
    );
    expect(screen.getByRole("progressbar", { name: /free-model daily quota/i })).toHaveAttribute(
      "aria-valuenow",
      "1",
    );
    expect(screen.getByText("Disabled (opted out)")).toBeInTheDocument();
    expect(screen.getByText("anthropic")).toBeInTheDocument();
    expect(screen.getByText(/first snapshot recorded today/i)).toBeInTheDocument();
    expect(screen.getByText(/unlock detailed activity/i)).toBeInTheDocument();
  });

  it("renders management-key activity chart, model filter/sort, and API keys table", async () => {
    const user = userEvent.setup();
    render(
      <OpenRouterPage
        data={MANAGEMENT_DATA}
        loading={false}
        error={null}
        refreshing={false}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.queryByText(/unlock detailed activity/i)).not.toBeInTheDocument();
    expect(screen.getByText("30-Day Activity")).toBeInTheDocument();

    // Switch metric to Requests and hover/click day bar
    await user.click(screen.getByRole("button", { name: "Requests" }));
    await user.click(screen.getByRole("button", { name: /2026-12-19: 60/i }));
    expect(screen.getByText("Req: 60")).toBeInTheDocument();

    // Sort models by requests -> openai/gpt-4o-mini (100) before anthropic (50)
    await user.selectOptions(screen.getByLabelText("Sort models"), "requests");
    const tables = screen.getAllByRole("table");
    const modelRows = within(tables[0]).getAllByRole("row").slice(1);
    expect(modelRows[0]).toHaveTextContent("openai/gpt-4o-mini");

    // Search models
    await user.type(screen.getByLabelText("Search models"), "anthropic");
    const filteredRows = within(tables[0]).getAllByRole("row").slice(1);
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0]).toHaveTextContent("anthropic/claude-sonnet");

    // API Keys table
    expect(screen.getByText("App Service")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();
  });

  it("shows error state and triggers onRefresh", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    render(
      <OpenRouterPage
        data={null}
        loading={false}
        error="OpenRouter unavailable"
        refreshing={false}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByText(/openrouter unavailable/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
