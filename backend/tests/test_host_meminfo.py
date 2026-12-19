from pathlib import Path

from app.services.host_meminfo import read_linux_meminfo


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
