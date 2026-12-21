from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, load_settings
from app.db import MetadataStore
from app.main import create_app
from app.services.openrouter_client import OpenRouterClient, aggregate_activity


def test_load_settings_from_openrouter_env_file(tmp_path: Path) -> None:
    env_file = tmp_path / "openrouter.env"
    env_file.write_text(
        "\n".join(
            [
                "OPENROUTER_API_KEY=sk-or-test-standard",
                "OPENROUTER_MANAGEMENT_KEY=sk-or-test-mgmt",
                "OPENROUTER_API_URL=https://openrouter.example/api/v1/",
                "OPENROUTER_CACHE_TTL_SECONDS=90",
                "OPENROUTER_WEB_URL=https://openrouter.example/activity",
            ]
        ),
        encoding="utf-8",
    )
    settings = load_settings({"OPENROUTER_ENV_FILE": str(env_file)})
    assert settings.openrouter_configured is True
    assert settings.openrouter_management_configured is True
    assert settings.openrouter_api_key == "sk-or-test-standard"
    assert settings.openrouter_management_key == "sk-or-test-mgmt"
    assert settings.openrouter_api_url == "https://openrouter.example/api/v1"
    assert settings.openrouter_cache_ttl_seconds == 90
    assert settings.openrouter_web_url == "https://openrouter.example/activity"
    summary = settings.summary()["openrouter"]
    assert summary["configured"] is True
    assert summary["management_configured"] is True
    assert "sk-or-test" not in json.dumps(summary)


def test_db_openrouter_snapshots_upsert_and_ordering(tmp_path: Path) -> None:
    store = MetadataStore(tmp_path / "dashboard.db")
    store.record_openrouter_snapshot(
        date_utc="2026-12-02",
        total_credits=100.0,
        total_usage=20.0,
        remaining_credits=80.0,
        usage_daily=2.0,
        usage_weekly=10.0,
        usage_monthly=20.0,
        key_usage_total=20.0,
        recorded_at="2026-12-02T01:00:00Z",
    )
    store.record_openrouter_snapshot(
        date_utc="2026-12-01",
        total_credits=100.0,
        total_usage=18.0,
        remaining_credits=82.0,
        usage_daily=1.0,
        usage_weekly=8.0,
        usage_monthly=18.0,
        key_usage_total=18.0,
        recorded_at="2026-12-01T01:00:00Z",
    )
    # Upsert 2026-12-02 with fresher reading
    store.record_openrouter_snapshot(
        date_utc="2026-12-02",
        total_credits=100.0,
        total_usage=21.5,
        remaining_credits=78.5,
        usage_daily=3.5,
        usage_weekly=11.5,
        usage_monthly=21.5,
        key_usage_total=21.5,
        recorded_at="2026-12-02T12:00:00Z",
    )

    snaps = store.list_openrouter_snapshots(limit=10)
    assert [s.date_utc for s in snaps] == ["2026-12-01", "2026-12-02"]
    assert snaps[1].remaining_credits == 78.5
    assert snaps[1].usage_daily == 3.5

    only_latest = store.list_openrouter_snapshots(limit=1)
    assert [s.date_utc for s in only_latest] == ["2026-12-02"]


def test_aggregate_activity_groups_days_and_models() -> None:
    summary, daily, models = aggregate_activity(
        {
            "data": [
                {
                    "date": "2026-12-10 00:00:00",
                    "model": "openai/gpt-4o-mini",
                    "provider_name": "OpenAI",
                    "usage": 1.25,
                    "requests": 10,
                    "prompt_tokens": 1000,
                    "completion_tokens": 500,
                    "reasoning_tokens": 0,
                },
                {
                    "date": "2026-12-10",
                    "model": "anthropic/claude-sonnet",
                    "provider_name": "Anthropic",
                    "usage": 3.75,
                    "requests": 5,
                    "prompt_tokens": 2000,
                    "completion_tokens": 800,
                    "reasoning_tokens": 200,
                },
                {
                    "date": "2026-12-11",
                    "model": "openai/gpt-4o-mini",
                    "provider_name": "Azure",
                    "usage": 0.0,
                    "requests": 5,
                    "prompt_tokens": 500,
                    "completion_tokens": 250,
                    "reasoning_tokens": 0,
                },
            ]
        }
    )

    assert summary.days_active == 2
    assert summary.total_requests == 20
    assert summary.total_usage == pytest.approx(5.0)
    assert summary.total_prompt_tokens == 3500
    assert summary.total_completion_tokens == 1550
    assert summary.total_reasoning_tokens == 200
    assert summary.total_tokens == 5250
    assert summary.avg_cost_per_request == pytest.approx(0.25)

    assert [d.date for d in daily] == ["2026-12-10", "2026-12-11"]
    assert daily[0].usage == pytest.approx(5.0)
    assert daily[0].requests == 15

    assert [m.model for m in models] == ["anthropic/claude-sonnet", "openai/gpt-4o-mini"]
    assert models[0].share_percent == 75.0
    assert models[1].share_percent == 25.0
    assert models[1].providers == ["Azure", "OpenAI"]


def test_standard_key_skips_management_endpoints_and_caches(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path.endswith("/key"):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "label": "sk-or-v1-aaa...bbb",
                        "is_management_key": False,
                        "is_provisioning_key": False,
                        "is_free_tier": False,
                        "limit": 25.0,
                        "limit_remaining": 19.5,
                        "limit_reset": "monthly",
                        "usage": 50.0,
                        "usage_daily": 0.25,
                        "usage_weekly": 1.5,
                        "usage_monthly": 5.5,
                        "allowed_data_regions": ["global"],
                        "free_model_daily_requests": {"used": 12, "limit": 1000, "remaining": 988},
                        "data_policy": {
                            "free_model_training_disabled": False,
                            "paid_model_training_disabled": True,
                            "zdr_required": {"openai": False, "anthropic": True},
                        },
                    }
                },
            )
        if request.url.path.endswith("/credits"):
            return httpx.Response(200, json={"data": {"total_credits": 100.0, "total_usage": 50.0}})
        return httpx.Response(403, json={"error": "forbidden"})

    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        openrouter_api_key="sk-or-std-test",
        openrouter_cache_ttl_seconds=60,
    )
    or_client = OpenRouterClient(settings, transport=httpx.MockTransport(handler))
    app = create_app(settings=settings, openrouter_client=or_client)
    client = TestClient(app)

    # First call hits /key and /credits only — never /activity or /keys
    resp = client.get("/api/openrouter/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["configured"] is True
    assert data["management_configured"] is False
    assert data["cached"] is False
    assert data["error"] is None
    assert data["credits"]["remaining_credits"] == 50.0
    assert data["key_info"]["free_model_daily_requests"]["used"] == 12
    assert len(data["snapshots"]) == 1
    assert not any(p.endswith("/activity") or p.endswith("/keys") for p in calls)

    # Second call uses cache
    resp2 = client.get("/api/openrouter/overview")
    assert resp2.status_code == 200
    assert resp2.json()["cached"] is True
    assert len(calls) == 2

    # Refresh bypasses cache
    resp3 = client.get("/api/openrouter/overview?refresh=true")
    assert resp3.status_code == 200
    assert resp3.json()["cached"] is False
    assert len(calls) == 4


def test_management_key_loads_activity_keys_and_handles_partial_warning(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/key"):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "label": "sk-or-v1-mgr...zzz",
                        "is_management_key": True,
                        "usage": 12.0,
                        "usage_daily": 0.5,
                        "usage_weekly": 2.0,
                        "usage_monthly": 6.0,
                    }
                },
            )
        if request.url.path.endswith("/credits"):
            return httpx.Response(200, json={"data": {"total_credits": 40.0, "total_usage": 12.0}})
        if request.url.path.endswith("/activity"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "date": "2026-12-19",
                            "model": "openai/gpt-4o-mini",
                            "provider_name": "OpenAI",
                            "usage": 0.75,
                            "requests": 30,
                            "prompt_tokens": 4000,
                            "completion_tokens": 1200,
                            "reasoning_tokens": 0,
                        }
                    ]
                },
            )
        if request.url.path.endswith("/keys"):
            return httpx.Response(500, json={"error": "temporary"})
        return httpx.Response(404)

    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        openrouter_api_key="sk-or-std",
        openrouter_management_key="sk-or-mgmt",
    )
    or_client = OpenRouterClient(settings, transport=httpx.MockTransport(handler))
    app = create_app(settings=settings, openrouter_client=or_client)
    client = TestClient(app)

    resp = client.get("/api/openrouter/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["management_configured"] is True
    assert data["activity_summary"]["total_requests"] == 30
    assert data["model_breakdown"][0]["model"] == "openai/gpt-4o-mini"
    assert data["managed_keys"] == []
    assert len(data["warnings"]) == 1
    assert "API keys unavailable" in data["warnings"][0]
    assert "sk-or-mgmt" not in json.dumps(data)


def test_unconfigured_and_error_states_and_health(tmp_path: Path) -> None:
    unconf_settings = Settings(data_dir=tmp_path / "u", static_dir=tmp_path / "missing")
    unconf_app = create_app(settings=unconf_settings)
    unconf_client = TestClient(unconf_app)

    h = unconf_client.get("/api/health")
    assert h.status_code == 200
    assert h.json()["openrouter"]["configured"] is False

    o = unconf_client.get("/api/openrouter/overview")
    assert o.status_code == 200
    assert o.json()["configured"] is False
    assert o.json()["credits"] is None

    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": "bad key"})

    err_settings = Settings(
        data_dir=tmp_path / "e",
        static_dir=tmp_path / "missing",
        openrouter_api_key="sk-or-invalid",
    )
    err_app = create_app(
        settings=err_settings,
        openrouter_client=OpenRouterClient(
            err_settings, transport=httpx.MockTransport(fail_handler)
        ),
    )
    err_client = TestClient(err_app)
    eh = err_client.get("/api/health")
    assert eh.status_code == 200
    assert eh.json()["openrouter"]["configured"] is True

    eo = err_client.get("/api/openrouter/overview")
    assert eo.status_code == 200
    assert eo.json()["configured"] is True
    assert eo.json()["error"] is not None
    assert "sk-or-invalid" not in eo.text
