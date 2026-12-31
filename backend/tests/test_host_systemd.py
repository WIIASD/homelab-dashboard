from __future__ import annotations

import json
import os
import stat
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings, load_settings
from app.main import create_app
from app.services.host_systemd import read_host_systemd_status
from app.services.systemd_collector import (
    classify_service_unit,
    classify_timer_unit,
    discover_unit_files,
    epoch_usec_to_iso,
    extract_journal_error,
    extract_schedule,
    parse_systemd_timestamp,
    write_snapshot_atomic,
)


def test_discover_unit_files_filters_vendor_masked_snap_templates_and_self(
    tmp_path: Path,
) -> None:
    user_dir = tmp_path / "user"
    user_dir.mkdir()
    (user_dir / "app-sync.timer").write_text("[Timer]\nOnCalendar=*:0/5\n", encoding="utf-8")
    (user_dir / "app-sync.service").write_text("[Service]\nExecStart=/bin/true\n", encoding="utf-8")
    (user_dir / "daemon.service").write_text(
        "[Service]\nExecStart=/bin/sleep 9\n", encoding="utf-8"
    )
    (user_dir / "worker@.service").write_text("[Service]\nExecStart=/bin/true\n", encoding="utf-8")
    (user_dir / "homelab-systemd-status.timer").write_text("", encoding="utf-8")
    (user_dir / "homelab-systemd-status.service").write_text("", encoding="utf-8")

    timers, services = discover_unit_files(user_dir, scope="user")
    assert timers == {"app-sync.timer"}
    assert services == {"app-sync.service", "daemon.service"}

    sys_dir = tmp_path / "system"
    sys_dir.mkdir()
    (sys_dir / "custom-job.timer").write_text("[Timer]\nOnCalendar=daily\n", encoding="utf-8")
    (sys_dir / "snap.lxd.daemon.service").write_text("[Service]\n", encoding="utf-8")
    os.symlink("/dev/null", sys_dir / "masked.service")
    os.symlink("/lib/systemd/system/cron.service", sys_dir / "vendor.service")

    sys_timers, sys_services = discover_unit_files(sys_dir, scope="system")
    assert sys_timers == {"custom-job.timer"}
    assert sys_services == set()


def test_collector_helpers_schedule_timestamps_and_redaction() -> None:
    assert extract_schedule({"TimersCalendar": "OnCalendar=*-*-* *:00/5:00 ; next_elapse=x"}) == (
        "*:00/5:00"
    )
    assert extract_schedule({"TimersMonotonic": "OnUnitActiveUSec=2min ; next_elapse=1s"}) == (
        "every 2min"
    )
    assert extract_schedule({"TimersMonotonic": "OnBootUSec=1min ; next_elapse=1m"}) == (
        "on boot +1min"
    )

    assert parse_systemd_timestamp("Thu 2026-12-31 15:35:13 UTC") == "2026-12-31T15:35:13+00:00"
    assert parse_systemd_timestamp("n/a") is None
    assert epoch_usec_to_iso(1798731313000000) == "2026-12-31T15:35:13+00:00"
    assert epoch_usec_to_iso(0) is None

    journal = "\n".join(
        [
            "Starting Example job...",
            "Failed with Bearer super-secret-token-123 at endpoint",
            "example.service: Main process exited, code=exited, status=1/FAILURE",
            "example.service: Failed with result 'exit-code'.",
            "Failed to start Example job.",
            "Finished Example job.",
            "Stopped Example job.",
        ]
    )
    extracted = extract_journal_error(journal)
    assert extracted is not None
    assert "super-secret-token-123" not in extracted
    assert "Bearer [redacted]" in extracted


def test_collector_classification_and_atomic_write(tmp_path: Path) -> None:
    healthy_timer = classify_timer_unit(
        "sync.timer",
        {
            "ActiveState": "active",
            "SubState": "waiting",
            "UnitFileState": "enabled",
            "Result": "success",
            "TimersCalendar": "OnCalendar=*-*-* *:00/5:00 ; next_elapse=x",
        },
        "sync.service",
        {"ActiveState": "inactive", "SubState": "dead", "Result": "success", "ExecMainStatus": "0"},
        {"last": 1798731313000000, "next": 1798731605000000},
        scope="user",
    )
    assert healthy_timer["status"] == "healthy"
    assert healthy_timer["schedule"] == "*:00/5:00"
    assert healthy_timer["last_error"] is None

    failed_timer = classify_timer_unit(
        "sync.timer",
        {
            "ActiveState": "active",
            "SubState": "waiting",
            "UnitFileState": "enabled",
            "Result": "success",
        },
        "sync.service",
        {
            "ActiveState": "failed",
            "SubState": "failed",
            "Result": "exit-code",
            "ExecMainStatus": "1",
        },
        None,
        scope="user",
        last_error="boom error",
    )
    assert failed_timer["status"] == "failed"
    assert failed_timer["exit_code"] == 1
    assert failed_timer["last_error"] == "boom error"

    inactive_timer = classify_timer_unit(
        "old.timer",
        {
            "ActiveState": "inactive",
            "SubState": "dead",
            "UnitFileState": "disabled",
            "Result": "success",
        },
        "old.service",
        {"ActiveState": "inactive", "Result": "success"},
        None,
        scope="user",
    )
    assert inactive_timer["status"] == "inactive"

    healthy_svc = classify_service_unit(
        "daemon.service",
        {
            "ActiveState": "active",
            "SubState": "running",
            "UnitFileState": "enabled",
            "Result": "success",
        },
        scope="user",
    )
    assert healthy_svc["status"] == "healthy"

    warn_svc = classify_service_unit(
        "daemon.service",
        {
            "ActiveState": "inactive",
            "SubState": "dead",
            "UnitFileState": "enabled",
            "Result": "success",
        },
        scope="user",
    )
    assert warn_svc["status"] == "warning"

    out_path = tmp_path / "state" / "status.json"
    write_snapshot_atomic(out_path, {"version": 1, "units": [healthy_timer]})
    assert out_path.is_file()
    mode = stat.S_IMODE(out_path.stat().st_mode)
    assert mode == 0o644
    loaded = json.loads(out_path.read_text(encoding="utf-8"))
    assert loaded["units"][0]["name"] == "sync.timer"


def test_reader_and_api_endpoints(tmp_path: Path) -> None:
    now = datetime(2026, 12, 31, 16, 0, 0, tzinfo=timezone.utc)

    # Unconfigured
    unconf = read_host_systemd_status(None, now=now)
    assert unconf.configured is False
    assert unconf.units == []

    # Missing file
    missing = read_host_systemd_status(
        tmp_path / "missing.json", stale_threshold_seconds=300, now=now
    )
    assert missing.configured is True
    assert missing.stale is True
    assert missing.error is not None

    # Malformed JSON
    bad_file = tmp_path / "bad.json"
    bad_file.write_text("{not-json", encoding="utf-8")
    malformed = read_host_systemd_status(bad_file, stale_threshold_seconds=300, now=now)
    assert malformed.configured is True
    assert malformed.stale is True
    assert malformed.error is not None

    # Fresh snapshot with failed + healthy units sorted failed-first
    fresh_file = tmp_path / "status.json"
    fresh_file.write_text(
        json.dumps(
            {
                "version": 1,
                "generated_at": (now - timedelta(seconds=45)).isoformat(),
                "hostname": "server1",
                "collector_interval_seconds": 60,
                "units": [
                    {
                        "name": "daemon.service",
                        "service_name": "daemon.service",
                        "scope": "user",
                        "kind": "service",
                        "active_state": "active",
                        "sub_state": "running",
                        "status": "healthy",
                    },
                    {
                        "name": "broken.timer",
                        "service_name": "broken.service",
                        "scope": "user",
                        "kind": "timer",
                        "active_state": "active",
                        "service_active_state": "failed",
                        "result": "exit-code",
                        "exit_code": 1,
                        "status": "failed",
                        "last_error": "simulated failure",
                    },
                ],
            }
        ),
        encoding="utf-8",
    )
    fresh = read_host_systemd_status(fresh_file, stale_threshold_seconds=300, now=now)
    assert fresh.configured is True
    assert fresh.stale is False
    assert fresh.age_seconds == 45
    assert fresh.summary.total == 2
    assert fresh.summary.failed == 1
    assert fresh.summary.healthy == 1
    assert fresh.units[0].name == "broken.timer"
    assert fresh.units[0].last_error == "simulated failure"

    # Stale snapshot (> 300s)
    stale_check = read_host_systemd_status(
        fresh_file, stale_threshold_seconds=300, now=now + timedelta(minutes=10)
    )
    assert stale_check.stale is True
    assert stale_check.age_seconds is not None and stale_check.age_seconds >= 600

    # Settings & FastAPI routes
    loaded_settings = load_settings(
        {"HOST_SYSTEMD_STATUS_PATH": str(fresh_file), "HOST_SYSTEMD_STALE_SECONDS": "180"}
    )
    assert loaded_settings.host_systemd_configured is True
    assert loaded_settings.host_systemd_stale_seconds == 180

    app = create_app(
        settings=Settings(
            host_systemd_status_path=fresh_file,
            host_systemd_stale_seconds=300,
            data_dir=tmp_path / "data",
            static_dir=tmp_path / "missing-static",
        )
    )
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["host_systemd"]["configured"] is True

        resp = client.get("/api/host/systemd")
        assert resp.status_code == 200
        body = resp.json()
        assert body["configured"] is True
        assert body["summary"]["total"] == 2
        assert body["summary"]["failed"] == 1
