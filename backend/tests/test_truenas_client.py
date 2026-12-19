import httpx
import pytest

from app.config import Settings
from app.services.truenas_client import TrueNasClient, TrueNasClientError


async def test_truenas_merges_pools_alerts_shares_and_zfs_arc_reporting() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Bearer tn-key"
        path = request.url.path
        if path == "/api/v2.0/system/info":
            return httpx.Response(
                200,
                json={
                    "version": "TrueNAS-13.0-U6.1",
                    "hostname": "nas.local",
                    "physmem": 8 * 1024**3,
                    "uptime": "10 days, 1:00:00",
                    "loadavg": [0.251, 0.192, 0.168],
                },
            )
        if path == "/api/v2.0/pool":
            return httpx.Response(
                200,
                json=[
                    {
                        "name": "tank",
                        "status": "ONLINE",
                        "healthy": True,
                        "size": None,
                        "allocated": None,
                        "free": None,
                        "scan": {
                            "function": "SCRUB",
                            "state": "FINISHED",
                            "errors": 0,
                            "end_time": {"$date": 1797203389000},
                        },
                    }
                ],
            )
        if path == "/api/v2.0/pool/dataset":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "tank",
                        "used": {"parsed": 6 * 1024**4},
                        "available": {"parsed": 2 * 1024**4},
                        "compression": {"value": "LZ4"},
                    }
                ],
            )
        if path == "/api/v2.0/alert/list":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "a1",
                        "level": "NOTICE",
                        "dismissed": False,
                        "formatted": "Space usage 75%",
                        "datetime": {"$date": 1797497854812},
                    },
                    {
                        "id": "a2",
                        "level": "CRITICAL",
                        "dismissed": False,
                        "formatted": "Cert expired",
                        "datetime": {"$date": 1743750017311},
                    },
                    {
                        "id": "a3",
                        "level": "INFO",
                        "dismissed": True,
                        "formatted": "Dismissed alert",
                    },
                ],
            )
        if path == "/api/v2.0/sharing/smb":
            return httpx.Response(
                200,
                json=[{"name": "tank", "path": "/mnt/tank", "enabled": True}],
            )
        if path == "/api/v2.0/sharing/nfs":
            return httpx.Response(
                200,
                json=[{"comment": "exports", "paths": ["/mnt/tank/media"], "enabled": True}],
            )
        if path == "/api/v2.0/reporting/get_data":
            return httpx.Response(
                200,
                json=[
                    {
                        "name": "memory",
                        "legend": [
                            "memory-active_value",
                            "memory-inactive_value",
                            "memory-wired_value",
                            "memory-laundry_value",
                            "memory-free_value",
                        ],
                        "data": [
                            [200_000_000, 700_000_000, 6_000_000_000, 500_000_000, 512 * 1024**2],
                            [0.0, 0.0, 0.0, 0.0, 0.0],  # incomplete current bucket
                        ],
                    },
                    {
                        "name": "arcsize",
                        "legend": ["cache_size-arc_value", "cache_size-L2_value"],
                        "data": [
                            [5 * 1024**3, 0.0],
                            [None, None],  # incomplete current bucket
                        ],
                    },
                ],
            )
        return httpx.Response(404)

    settings = Settings(
        truenas_url="https://nas.example.local",
        truenas_api_key="tn-key",
        truenas_web_url="https://nas-ui.example.local",
    )
    client = TrueNasClient(settings, transport=httpx.MockTransport(handler))
    summary = await client.get_summary()

    assert summary.version == "TrueNAS-13.0-U6.1"
    assert summary.web_url == "https://nas-ui.example.local"
    assert len(summary.pools) == 1
    assert summary.pools[0].used_percent == 75.0
    assert summary.pools[0].compression == "LZ4"
    assert summary.pools[0].scan_state == "FINISHED"
    assert summary.critical_alerts == 1
    assert summary.warning_alerts == 1
    assert [a.level for a in summary.alerts] == ["CRITICAL", "NOTICE"]
    assert len(summary.shares) == 2
    assert summary.memory is not None
    assert summary.memory.source == "truenas_zfs"
    assert summary.memory.used_label == "Services"
    assert summary.memory.cached_label == "ZFS ARC"
    assert summary.memory.cached == 5 * 1024**3
    assert summary.memory.free == 512 * 1024**2


async def test_truenas_sanitizes_auth_error() -> None:
    async def fail_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="bad key super-secret-tn")

    settings = Settings(truenas_url="https://nas.example.local", truenas_api_key="super-secret-tn")
    client = TrueNasClient(settings, transport=httpx.MockTransport(fail_handler))
    with pytest.raises(TrueNasClientError) as exc_info:
        await client.get_summary()
    assert "super-secret-tn" not in str(exc_info.value)
    assert "authentication failed" in str(exc_info.value).lower()
