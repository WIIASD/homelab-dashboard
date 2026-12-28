from __future__ import annotations

import os
from pathlib import Path

from app.models import DiskUsage, MemoryBreakdown


def _pct(part: float, total: float) -> float:
    if total <= 0:
        return 0.0
    return round((part / total) * 100.0, 1)


def read_linux_meminfo(path: Path | None) -> MemoryBreakdown | None:
    """Parse Linux /proc/meminfo into real app usage vs. reclaimable page cache."""
    if path is None:
        return None
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None

    values_kib: dict[str, int] = {}
    for line in text.splitlines():
        if ":" not in line:
            continue
        key, rest = line.split(":", 1)
        parts = rest.strip().split()
        if not parts:
            continue
        try:
            values_kib[key.strip()] = int(parts[0])
        except ValueError:
            continue

    total_kib = values_kib.get("MemTotal", 0)
    if total_kib <= 0:
        return None

    free_kib = values_kib.get("MemFree", 0)
    buffers_kib = values_kib.get("Buffers", 0)
    cached_kib = values_kib.get("Cached", 0)
    reclaimable_kib = values_kib.get("SReclaimable", 0)
    available_kib = values_kib.get("MemAvailable", 0)

    total = total_kib * 1024
    free = free_kib * 1024
    cached = (buffers_kib + cached_kib + reclaimable_kib) * 1024
    used = max(0, total - free - cached)
    available = (available_kib * 1024) if available_kib > 0 else min(total, free + cached)

    swap_total_kib = values_kib.get("SwapTotal", 0)
    swap_free_kib = values_kib.get("SwapFree", 0)
    swap_total = swap_total_kib * 1024 if swap_total_kib > 0 else None
    swap_used = max(0, swap_total_kib - swap_free_kib) * 1024 if swap_total is not None else None

    return MemoryBreakdown(
        source="linux_proc",
        total=total,
        used=used,
        cached=cached,
        free=free,
        available=available,
        used_percent=_pct(used, total),
        cached_percent=_pct(cached, total),
        free_percent=_pct(free, total),
        used_label="Apps",
        cached_label="Page Cache",
        swap_used=swap_used,
        swap_total=swap_total,
    )


def read_linux_disk_usage(path: Path | None, mount_point: str = "/") -> DiskUsage | None:
    """Read Linux filesystem disk usage via statvfs using df-style percentage."""
    if path is None:
        return None
    try:
        st = os.statvfs(path)
    except OSError:
        return None

    block_size = st.f_frsize or st.f_bsize
    total = st.f_blocks * block_size
    if total <= 0:
        return None

    free = st.f_bfree * block_size
    available = st.f_bavail * block_size
    used = max(0, total - free)
    reserved = max(0, free - available)
    usable_total = used + available
    used_percent = _pct(used, usable_total if usable_total > 0 else total)

    return DiskUsage(
        source="linux_statvfs",
        mount_point=mount_point,
        total=total,
        used=used,
        available=available,
        reserved=reserved,
        used_percent=used_percent,
    )
