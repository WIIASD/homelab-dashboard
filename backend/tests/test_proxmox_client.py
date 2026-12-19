import httpx
import pytest

from app.config import Settings
from app.services.proxmox_client import ProxmoxClient, ProxmoxClientError


async def test_proxmox_overview_normalizes_filters_templates_and_caches() -> None:
    calls = {"resources": 0, "status": 0}

    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "PVEAPIToken=dash@pam!ro=pve-secret"
        if request.url.path == "/api2/json/cluster/resources":
            calls["resources"] += 1
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "type": "node",
                            "node": "pve1",
                            "status": "online",
                            "cpu": 0.124,
                            "maxcpu": 16,
                            "mem": 24 * 1024**3,
                            "maxmem": 32 * 1024**3,
                            "disk": 10 * 1024**3,
                            "maxdisk": 100 * 1024**3,
                            "uptime": 86400,
                        },
                        {
                            "type": "qemu",
                            "vmid": 101,
                            "name": "nas",
                            "node": "pve1",
                            "status": "running",
                            "template": 0,
                            "cpu": 0.05,
                            "maxcpu": 4,
                            "mem": 6 * 1024**3,
                            "maxmem": 8 * 1024**3,
                            "disk": 0,
                            "maxdisk": 40 * 1024**3,
                            "uptime": 7200,
                            "netin": 100,
                            "netout": 200,
                            "diskread": 300,
                            "diskwrite": 400,
                        },
                        {
                            "type": "qemu",
                            "vmid": 100,
                            "name": "main-server",
                            "node": "pve1",
                            "status": "running",
                            "template": 0,
                            "cpu": 0.25,
                            "maxcpu": 8,
                            "mem": 12 * 1024**3,
                            "maxmem": 16 * 1024**3,
                            "disk": 0,
                            "maxdisk": 200 * 1024**3,
                            "uptime": 3600,
                        },
                        {
                            "type": "qemu",
                            "vmid": 900,
                            "name": "ubuntu-template",
                            "node": "pve1",
                            "status": "stopped",
                            "template": 1,
                        },
                    ]
                },
            )
        if request.url.path == "/api2/json/nodes/pve1/status":
            calls["status"] += 1
            return httpx.Response(
                200,
                json={
                    "data": {
                        "cpu": 0,
                        "cpuinfo": {"model": "Test Ryzen", "cores": 8, "cpus": 16},
                        "swap": {"used": 0, "total": 8 * 1024**3},
                        "loadavg": ["0.40", "0.29", "0.23"],
                        "pveversion": "pve-manager/8.1.4",
                    }
                },
            )
        return httpx.Response(404)

    settings = Settings(
        proxmox_url="https://pve.example.local:8006",
        proxmox_token_id="dash@pam!ro",
        proxmox_token_secret="pve-secret",
        proxmox_cache_ttl_seconds=60,
    )
    client = ProxmoxClient(settings, transport=httpx.MockTransport(handler))

    nodes, guests, cached, _ = await client.get_overview()
    assert cached is False
    assert calls["resources"] == 1
    assert calls["status"] == 1
    assert len(nodes) == 1
    assert nodes[0].cpu_percent == 12.4
    assert nodes[0].mem_percent == 75.0
    assert nodes[0].disk_percent == 10.0
    assert nodes[0].cpu_model == "Test Ryzen"
    assert nodes[0].cpu_cores == 8
    assert nodes[0].pve_version == "pve-manager/8.1.4"
    assert [g.vmid for g in guests] == [100, 101]

    # Cache hit
    _, _, cached2, _ = await client.get_overview()
    assert cached2 is True
    assert calls["resources"] == 1

    # Bypass cache
    _, _, cached3, _ = await client.get_overview(refresh=True)
    assert cached3 is False
    assert calls["resources"] == 2


async def test_proxmox_tolerates_node_status_error_and_sanitizes_auth_error() -> None:
    async def partial_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api2/json/cluster/resources":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "type": "node",
                            "node": "pve1",
                            "status": "online",
                            "cpu": 0.1,
                            "maxcpu": 4,
                            "mem": 2,
                            "maxmem": 4,
                            "disk": 1,
                            "maxdisk": 4,
                        }
                    ]
                },
            )
        return httpx.Response(500)

    settings = Settings(
        proxmox_url="https://pve.example.local:8006",
        proxmox_token_id="dash@pam!ro",
        proxmox_token_secret="top-secret",
    )
    client = ProxmoxClient(settings, transport=httpx.MockTransport(partial_handler))
    nodes, guests, _, _ = await client.get_overview()
    assert len(nodes) == 1
    assert nodes[0].cpu_model is None
    assert guests == []

    async def auth_fail(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="bad token top-secret")

    client_fail = ProxmoxClient(settings, transport=httpx.MockTransport(auth_fail))
    with pytest.raises(ProxmoxClientError) as exc_info:
        await client_fail.get_overview()
    assert "top-secret" not in str(exc_info.value)
    assert "authentication failed" in str(exc_info.value).lower()
