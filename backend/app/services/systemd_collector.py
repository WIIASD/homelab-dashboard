#!/usr/bin/env python3
"""Collect host systemd user and custom system service/timer status into an atomic JSON snapshot.

Zero third-party dependencies (Python 3.10+ stdlib only). Automatically discovers:
- User units in ~/.config/systemd/user/ (and non-vendor active/loaded user timers)
- Custom system units in /etc/systemd/system/ (excluding distro symlinks under /lib or /usr/lib,
  masked /dev/null symlinks, and auto-generated snap.* units)

Designed to run from a 1-minute systemd --user timer and write into a directory mounted read-only
into the Homelab Dashboard container (mount the parent directory, not the single file, so atomic
os.replace swaps are immediately visible inside Docker).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_EXCLUDE_UNITS = frozenset(
    {
        "homelab-systemd-status.timer",
        "homelab-systemd-status.service",
    }
)

_VENDOR_PREFIXES = (
    "/lib/systemd/",
    "/usr/lib/systemd/",
    "/dev/null",
)

_BOILERPLATE_JOURNAL_PATTERNS = (
    re.compile(r"^Starting\s+"),
    re.compile(r"^Started\s+"),
    re.compile(r"^Finished\s+"),
    re.compile(r"^Stopping\s+"),
    re.compile(r"^Stopped\s+"),
    re.compile(r"^Failed to start\s+"),
    re.compile(r"^[^:\s]+\.(?:service|timer): Main process exited,"),
    re.compile(r"^[^:\s]+\.(?:service|timer): Failed with result "),
    re.compile(r"^Deactivated successfully\.?$"),
    re.compile(r"^Consumed\s+.+\s+CPU time\.?$"),
)

_SECRET_REDACT_RE = re.compile(
    r"(?i)(\b(?:bearer|token|password|secret|api[_-]?key)\b\s*[:= ]\s*)([^\s\"']+)"
)

_TIMER_PROPS = (
    "Id",
    "Description",
    "LoadState",
    "ActiveState",
    "SubState",
    "UnitFileState",
    "Result",
    "Triggers",
    "LastTriggerUSec",
    "NextElapseUSecRealtime",
    "NextElapseUSecMonotonic",
    "TimersCalendar",
    "TimersMonotonic",
    "FragmentPath",
)

_SERVICE_PROPS = (
    "Id",
    "Description",
    "Type",
    "LoadState",
    "ActiveState",
    "SubState",
    "UnitFileState",
    "Result",
    "ExecMainStatus",
    "ExecMainCode",
    "ExecMainStartTimestamp",
    "ExecMainExitTimestamp",
    "StateChangeTimestamp",
    "NRestarts",
    "FragmentPath",
)


def _utc_env() -> dict[str, str]:
    env = dict(os.environ)
    env["TZ"] = "UTC"
    env["LC_ALL"] = "C"
    return env


def _run_cmd(args: list[str], timeout: float = 5.0) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=_utc_env(),
            check=False,
        )
        return proc.returncode, proc.stdout
    except (OSError, subprocess.SubprocessError):
        return 1, ""


def _is_vendor_or_masked(path: Path) -> bool:
    if path.is_symlink():
        try:
            raw_target = os.readlink(path)
        except OSError:
            return True
        if raw_target == "/dev/null":
            return True
        try:
            resolved = str(path.resolve())
        except OSError:
            resolved = raw_target
        return resolved.startswith(_VENDOR_PREFIXES)
    try:
        resolved = str(path.resolve())
    except OSError:
        return True
    return resolved.startswith(_VENDOR_PREFIXES)


def discover_unit_files(
    unit_dir: Path,
    *,
    scope: str,
    exclude_units: frozenset[str] = DEFAULT_EXCLUDE_UNITS,
) -> tuple[set[str], set[str]]:
    """Return (timers, services) discovered from a custom systemd unit directory."""
    timers: set[str] = set()
    services: set[str] = set()
    if not unit_dir.is_dir():
        return timers, services

    try:
        entries = sorted(unit_dir.iterdir())
    except OSError:
        return timers, services

    for entry in entries:
        name = entry.name
        if not (name.endswith(".timer") or name.endswith(".service")):
            continue
        if name in exclude_units:
            continue
        if "@." in name:
            continue
        if scope == "system" and name.startswith("snap."):
            continue
        if not (entry.is_file() or entry.is_symlink()):
            continue
        if _is_vendor_or_masked(entry):
            continue
        if name.endswith(".timer"):
            timers.add(name)
        elif name.endswith(".service"):
            services.add(name)
    return timers, services


def parse_systemd_timestamp(raw: str | None) -> str | None:
    """Parse systemd UTC timestamp strings into ISO-8601 UTC."""
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned or cleaned.lower() in ("n/a", "0"):
        return None
    for fmt in ("%a %Y-%m-%d %H:%M:%S UTC", "%Y-%m-%d %H:%M:%S UTC"):
        try:
            dt = datetime.strptime(cleaned, fmt).replace(tzinfo=timezone.utc)
            return dt.isoformat()
        except ValueError:
            continue
    return None


def epoch_usec_to_iso(raw: Any) -> str | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return None
    if val <= 0:
        return None
    try:
        return datetime.fromtimestamp(val / 1_000_000.0, tz=timezone.utc).isoformat()
    except (OverflowError, OSError, ValueError):
        return None


def extract_schedule(props: dict[str, str]) -> str | None:
    cal = props.get("TimersCalendar", "")
    if cal:
        match = re.search(r"OnCalendar=([^;]+)", cal)
        if match:
            expr = match.group(1).strip()
            if expr.startswith("*-*-* "):
                expr = expr[len("*-*-* ") :]
            return expr
    mono = props.get("TimersMonotonic", "")
    if mono:
        for key in ("OnUnitActiveUSec", "OnUnitInactiveUSec", "OnActiveUSec", "OnBootUSec"):
            match = re.search(rf"{key}=([^;]+)", mono)
            if match:
                val = match.group(1).strip()
                if key in ("OnUnitActiveUSec", "OnUnitInactiveUSec"):
                    return f"every {val}"
                if key == "OnBootUSec":
                    return f"on boot +{val}"
                return val
    return None


def parse_show_output(stdout: str) -> dict[str, str]:
    props: dict[str, str] = {}
    for line in stdout.splitlines():
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if key in props and key in ("TimersCalendar", "TimersMonotonic"):
            props[key] = f"{props[key]}\n{val}"
        else:
            props[key] = val
    return props


def _systemctl_base(scope: str) -> list[str]:
    return ["systemctl", "--user"] if scope == "user" else ["systemctl"]


def _systemctl_show(scope: str, unit: str, props: tuple[str, ...]) -> dict[str, str]:
    cmd = [*_systemctl_base(scope), "show", unit, "--no-pager"]
    for prop in props:
        cmd.extend(["-p", prop])
    rc, out = _run_cmd(cmd)
    if rc != 0 and not out:
        return {}
    return parse_show_output(out)


def _list_timers_map(scope: str) -> dict[str, dict[str, Any]]:
    cmd = [*_systemctl_base(scope), "list-timers", "--all", "--output=json", "--no-pager"]
    rc, out = _run_cmd(cmd)
    if rc != 0 or not out.strip():
        return {}
    try:
        rows = json.loads(out)
    except ValueError:
        return {}
    if not isinstance(rows, list):
        return {}
    result: dict[str, dict[str, Any]] = {}
    for row in rows:
        if isinstance(row, dict) and row.get("unit"):
            result[str(row["unit"])] = row
    return result


def extract_journal_error(stdout: str) -> str | None:
    lines = [line.strip() for line in stdout.splitlines() if line.strip()]
    if not lines:
        return None
    chosen: str | None = None
    for line in reversed(lines):
        if any(pat.match(line) for pat in _BOILERPLATE_JOURNAL_PATTERNS):
            continue
        chosen = line
        break
    if chosen is None:
        chosen = lines[-1]
    sanitized = _SECRET_REDACT_RE.sub(r"\1[redacted]", chosen)
    if len(sanitized) > 240:
        return sanitized[:237] + "..."
    return sanitized


def _fetch_journal_error(scope: str, service_name: str) -> str | None:
    cmd = ["journalctl"]
    if scope == "user":
        cmd.append("--user")
    cmd.extend(["-u", service_name, "-n", "15", "--no-pager", "--output=cat"])
    rc, out = _run_cmd(cmd, timeout=3.0)
    if rc != 0 and not out:
        return None
    return extract_journal_error(out)


def _parse_optional_int(raw: str | None) -> int | None:
    if raw is None or raw.strip() == "":
        return None
    try:
        return int(raw.strip())
    except ValueError:
        return None


def classify_timer_unit(
    timer_name: str,
    timer_props: dict[str, str],
    service_name: str,
    service_props: dict[str, str],
    timer_row: dict[str, Any] | None,
    *,
    scope: str,
    last_error: str | None = None,
) -> dict[str, Any]:
    active_state = timer_props.get("ActiveState", "unknown")
    sub_state = timer_props.get("SubState", "")
    enabled_state = timer_props.get("UnitFileState", "")
    timer_result = timer_props.get("Result", "")

    svc_active = service_props.get("ActiveState", "")
    svc_sub = service_props.get("SubState", "")
    svc_result = service_props.get("Result", "")
    exit_code = _parse_optional_int(service_props.get("ExecMainStatus"))

    last_run_at = (
        epoch_usec_to_iso(timer_row.get("last") if timer_row else None)
        or parse_systemd_timestamp(timer_props.get("LastTriggerUSec"))
        or parse_systemd_timestamp(service_props.get("ExecMainStartTimestamp"))
    )
    next_run_at = epoch_usec_to_iso(
        timer_row.get("next") if timer_row else None
    ) or parse_systemd_timestamp(timer_props.get("NextElapseUSecRealtime"))

    timer_failed = active_state == "failed" or (timer_result not in ("", "success"))
    service_failed = svc_active == "failed" or (svc_result not in ("", "success"))

    if timer_failed or service_failed:
        status = "failed"
    elif enabled_state == "disabled" and active_state == "inactive":
        status = "inactive"
    elif active_state != "active" or (sub_state == "elapsed" and next_run_at is None):
        status = "warning"
    else:
        status = "healthy"

    effective_result = svc_result if service_failed else (svc_result or timer_result or None)
    description = timer_props.get("Description") or service_props.get("Description") or ""

    return {
        "name": timer_name,
        "service_name": service_name,
        "scope": scope,
        "kind": "timer",
        "description": description,
        "schedule": extract_schedule(timer_props),
        "enabled_state": enabled_state,
        "active_state": active_state,
        "sub_state": sub_state,
        "service_active_state": svc_active or None,
        "service_sub_state": svc_sub or None,
        "result": effective_result,
        "exit_code": exit_code,
        "n_restarts": _parse_optional_int(service_props.get("NRestarts")),
        "last_run_at": last_run_at,
        "next_run_at": next_run_at,
        "started_at": parse_systemd_timestamp(service_props.get("ExecMainStartTimestamp")),
        "status": status,
        "last_error": last_error if status == "failed" else None,
    }


def classify_service_unit(
    service_name: str,
    service_props: dict[str, str],
    *,
    scope: str,
    last_error: str | None = None,
) -> dict[str, Any]:
    active_state = service_props.get("ActiveState", "unknown")
    sub_state = service_props.get("SubState", "")
    enabled_state = service_props.get("UnitFileState", "")
    result = service_props.get("Result", "")
    exit_code = _parse_optional_int(service_props.get("ExecMainStatus"))
    n_restarts = _parse_optional_int(service_props.get("NRestarts"))

    failed = active_state == "failed" or (result not in ("", "success"))
    if failed:
        status = "failed"
    elif active_state == "active":
        status = "healthy"
    elif active_state in ("activating", "reloading", "deactivating"):
        status = "warning"
    elif enabled_state == "enabled":
        status = "warning"
    else:
        status = "inactive"

    started_at = parse_systemd_timestamp(
        service_props.get("ExecMainStartTimestamp")
    ) or parse_systemd_timestamp(service_props.get("StateChangeTimestamp"))

    return {
        "name": service_name,
        "service_name": service_name,
        "scope": scope,
        "kind": "service",
        "description": service_props.get("Description", ""),
        "schedule": None,
        "enabled_state": enabled_state,
        "active_state": active_state,
        "sub_state": sub_state,
        "service_active_state": active_state,
        "service_sub_state": sub_state,
        "result": result or None,
        "exit_code": exit_code,
        "n_restarts": n_restarts,
        "last_run_at": started_at,
        "next_run_at": None,
        "started_at": started_at,
        "status": status,
        "last_error": last_error if status == "failed" else None,
    }


def collect_scope(
    scope: str,
    unit_dir: Path,
    *,
    exclude_units: frozenset[str] = DEFAULT_EXCLUDE_UNITS,
) -> list[dict[str, Any]]:
    timers, services = discover_unit_files(unit_dir, scope=scope, exclude_units=exclude_units)
    timers_map = _list_timers_map(scope)

    for timer_name in timers_map:
        if timer_name in exclude_units or timer_name in timers:
            continue
        if scope == "system" and timer_name.startswith("snap."):
            continue
        probe = _systemctl_show(scope, timer_name, ("FragmentPath",))
        frag = probe.get("FragmentPath", "")
        if frag and not frag.startswith(_VENDOR_PREFIXES):
            timers.add(timer_name)

    units: list[dict[str, Any]] = []
    activated_services: set[str] = set()

    for timer_name in sorted(timers):
        timer_props = _systemctl_show(scope, timer_name, _TIMER_PROPS)
        if not timer_props or timer_props.get("LoadState") == "not-found":
            continue
        timer_row = timers_map.get(timer_name)
        service_name = (
            timer_props.get("Triggers")
            or (
                str(timer_row.get("activates"))
                if timer_row and timer_row.get("activates")
                else ""
            )
            or f"{timer_name.removesuffix('.timer')}.service"
        )
        activated_services.add(service_name)
        service_props = _systemctl_show(scope, service_name, _SERVICE_PROPS)

        prelim = classify_timer_unit(
            timer_name,
            timer_props,
            service_name,
            service_props,
            timer_row,
            scope=scope,
        )
        if prelim["status"] == "failed":
            prelim["last_error"] = _fetch_journal_error(scope, service_name)
        units.append(prelim)

    for service_name in sorted(services - activated_services):
        service_props = _systemctl_show(scope, service_name, _SERVICE_PROPS)
        if not service_props or service_props.get("LoadState") == "not-found":
            continue
        prelim = classify_service_unit(service_name, service_props, scope=scope)
        if prelim["status"] == "failed":
            prelim["last_error"] = _fetch_journal_error(scope, service_name)
        units.append(prelim)

    return units


def build_snapshot(
    *,
    user_unit_dir: Path,
    system_unit_dir: Path | None = Path("/etc/systemd/system"),
    include_system: bool = True,
    interval_seconds: int = 60,
    exclude_units: frozenset[str] = DEFAULT_EXCLUDE_UNITS,
) -> dict[str, Any]:
    units: list[dict[str, Any]] = []
    units.extend(collect_scope("user", user_unit_dir, exclude_units=exclude_units))
    if include_system and system_unit_dir is not None:
        units.extend(collect_scope("system", system_unit_dir, exclude_units=exclude_units))

    status_rank = {"failed": 0, "warning": 1, "healthy": 2, "inactive": 3}
    units.sort(key=lambda u: (status_rank.get(u["status"], 9), u["kind"], u["name"].lower()))

    return {
        "version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "hostname": socket.gethostname(),
        "collector_interval_seconds": interval_seconds,
        "units": units,
    }


def write_snapshot_atomic(output_path: Path, snapshot: dict[str, Any]) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(output_path.parent, 0o755)
    except OSError:
        pass

    payload = json.dumps(snapshot, indent=2, sort_keys=False) + "\n"
    fd, tmp_name = tempfile.mkstemp(
        dir=str(output_path.parent),
        prefix=".status-",
        suffix=".tmp",
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp_path, 0o644)
        os.replace(tmp_path, output_path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def main() -> int:
    xdg_config = Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config"))
    xdg_state = Path(os.environ.get("XDG_STATE_HOME") or (Path.home() / ".local" / "state"))

    parser = argparse.ArgumentParser(
        description="Collect host systemd user & custom system timer/service status."
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=xdg_state / "homelab-systemd" / "status.json",
        help="Path to write atomic JSON status snapshot.",
    )
    parser.add_argument(
        "--user-unit-dir",
        type=Path,
        default=xdg_config / "systemd" / "user",
        help="Directory to scan for user systemd units.",
    )
    parser.add_argument(
        "--system-unit-dir",
        type=Path,
        default=Path("/etc/systemd/system"),
        help="Directory to scan for custom system systemd units.",
    )
    parser.add_argument(
        "--no-system",
        action="store_true",
        help="Only collect user systemd units (skip /etc/systemd/system).",
    )
    parser.add_argument(
        "--interval-seconds",
        type=int,
        default=60,
        help="Expected collector polling interval in seconds.",
    )
    parser.add_argument(
        "--exclude",
        action="append",
        default=[],
        help="Additional unit names to exclude (can be passed multiple times).",
    )
    args = parser.parse_args()

    exclude = DEFAULT_EXCLUDE_UNITS | frozenset(args.exclude)
    snapshot = build_snapshot(
        user_unit_dir=args.user_unit_dir,
        system_unit_dir=None if args.no_system else args.system_unit_dir,
        include_system=not args.no_system,
        interval_seconds=max(10, args.interval_seconds),
        exclude_units=exclude,
    )
    write_snapshot_atomic(args.output, snapshot)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
