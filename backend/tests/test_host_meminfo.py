from pathlib import Path
from types import SimpleNamespace

from app.config import load_settings
from app.services.host_meminfo import read_linux_disk_usage, read_linux_meminfo


def test_read_linux_meminfo_parses_apps_vs_page_cache_and_swap(tmp_path: Path) -> None:
    meminfo = tmp_path / "meminfo"
    meminfo.write_text(
        "\n".join(
            [
                "MemTotal:       16384000 kB",
                "MemFree:          819200 kB",
                "MemAvailable:    9011200 kB",
                "Buffers:          512000 kB",
                "Cached:          7000000 kB",
                "SReclaimable:     800000 kB",
                "SwapTotal:       4194304 kB",
                "SwapFree:        1300000 kB",
            ]
        ),
        encoding="utf-8",
    )

    breakdown = read_linux_meminfo(meminfo)
    assert breakdown is not None
    assert breakdown.source == "linux_proc"
    assert breakdown.used_label == "Apps"
    assert breakdown.cached_label == "Page Cache"
    assert breakdown.total == 16384000 * 1024
    assert breakdown.cached == (512000 + 7000000 + 800000) * 1024
    assert breakdown.free == 819200 * 1024
    assert breakdown.used == (16384000 - 819200 - 8312000) * 1024
    assert breakdown.available == 9011200 * 1024
    assert breakdown.swap_total == 4194304 * 1024
    assert breakdown.swap_used == (4194304 - 1300000) * 1024

    assert read_linux_meminfo(tmp_path / "missing") is None
    assert read_linux_meminfo(None) is None


def test_read_linux_disk_usage_uses_df_formula_and_handles_missing(
    tmp_path: Path, monkeypatch
) -> None:
    real = read_linux_disk_usage(tmp_path)
    assert real is not None
    assert real.source == "linux_statvfs"
    assert real.total > 0
    assert 0.0 <= real.used_percent <= 100.0

    # Simulate ext4 root filesystem with reserved blocks matching df calculation
    fake_stat = SimpleNamespace(
        f_frsize=4096,
        f_bsize=4096,
        f_blocks=1000,  # 1000 blocks total
        f_bfree=400,  # 600 used
        f_bavail=350,  # 350 avail, 50 reserved -> df: 600 / (600 + 350) = 63.2%
    )
    monkeypatch.setattr("app.services.host_meminfo.os.statvfs", lambda _p: fake_stat)
    disk = read_linux_disk_usage(tmp_path, mount_point="/")
    assert disk is not None
    assert disk.total == 1000 * 4096
    assert disk.used == 600 * 4096
    assert disk.available == 350 * 4096
    assert disk.reserved == 50 * 4096
    assert disk.used_percent == 63.2

    monkeypatch.undo()
    assert read_linux_disk_usage(tmp_path / "missing") is None
    assert read_linux_disk_usage(None) is None


def test_load_settings_reads_host_disk_path(tmp_path: Path) -> None:
    settings = load_settings({"HOST_DISK_PATH": str(tmp_path), "HOST_PROXMOX_VMID": "100"})
    assert settings.host_disk_path == tmp_path
    assert settings.host_proxmox_vmid == 100
