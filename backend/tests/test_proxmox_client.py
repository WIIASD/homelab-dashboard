import httpx
import pytest

from app.config import Settings
from app.services.proxmox_client import (
    ProxmoxClient,
    ProxmoxClientError,
    parse_smart_temperature_c,
)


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


async def test_proxmox_node_and_guest_detail_endpoints() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api2/json/cluster/resources":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "type": "node",
                            "node": "pve1",
                            "status": "online",
                            "cpu": 0.05,
                            "maxcpu": 16,
                            "mem": 8 * 1024**3,
                            "maxmem": 32 * 1024**3,
                            "disk": 10 * 1024**3,
                            "maxdisk": 80 * 1024**3,
                            "uptime": 10000,
                        },
                        {
                            "type": "qemu",
                            "vmid": 100,
                            "name": "main-server",
                            "node": "pve1",
                            "status": "running",
                            "template": 0,
                            "cpu": 0.1,
                            "maxcpu": 8,
                            "mem": 4 * 1024**3,
                            "maxmem": 16 * 1024**3,
                            "disk": 0,
                            "maxdisk": 500 * 1024**3,
                            "uptime": 5000,
                        },
                    ]
                },
            )
        if path == "/api2/json/nodes/pve1/status":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "kversion": "Linux 6.5.11-8-pve",
                        "pveversion": "pve-manager/8.1.4",
                        "cpuinfo": {
                            "model": "Ryzen 7",
                            "cores": 8,
                            "cpus": 16,
                            "sockets": 1,
                            "mhz": "3600",
                        },
                    }
                },
            )
        if path == "/api2/json/nodes/pve1/storage":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "storage": "local-lvm",
                            "type": "lvmthin",
                            "content": "images,rootdir",
                            "active": 1,
                            "enabled": 1,
                            "used": 10,
                            "avail": 90,
                            "total": 100,
                        }
                    ]
                },
            )
        if path == "/api2/json/nodes/pve1/network":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "iface": "vmbr0",
                            "type": "bridge",
                            "active": 1,
                            "autostart": 1,
                            "cidr": "10.0.0.2/24",
                            "bridge_ports": "eno1",
                        }
                    ]
                },
            )
        if path == "/api2/json/nodes/pve1/disks/list":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "devpath": "/dev/nvme0n1",
                            "model": "NVMe SSD",
                            "type": "nvme",
                            "size": 1000,
                            "health": "PASSED",
                        }
                    ]
                },
            )
        if path == "/api2/json/nodes/pve1/qemu/100/status/current":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "pid": 1234,
                        "qmpstatus": "running",
                        "running-qemu": "8.1.5",
                        "running-machine": "pc-q35-8.1",
                        "freemem": 1024,
                    }
                },
            )
        if path == "/api2/json/nodes/pve1/qemu/100/config":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "bios": "ovmf",
                        "machine": "q35",
                        "cpu": "host",
                        "sockets": 1,
                        "cores": 8,
                        "memory": "16384",
                        "boot": "order=scsi0",
                        "onboot": 1,
                        "ostype": "l26",
                        "scsi0": "local-lvm:vm-100-disk-0,size=500G",
                        "net0": "virtio=AA:BB:CC:DD:EE:FF,bridge=vmbr0",
                        "hostpci0": "0000:05:00.0",
                        "tags": "infra;prod",
                    }
                },
            )
        if path == "/api2/json/nodes/pve1/qemu/100/snapshot":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"name": "current", "description": "You are here!"},
                        {"name": "pre-upgrade", "description": "Before OS patch", "snaptime": 100},
                    ]
                },
            )
        return httpx.Response(404)

    settings = Settings(
        proxmox_url="https://pve.example.local:8006",
        proxmox_web_url="https://pve-ui.example.local",
        proxmox_token_id="dash@pam!ro",
        proxmox_token_secret="pve-secret",
    )
    client = ProxmoxClient(settings, transport=httpx.MockTransport(handler))

    node_detail = await client.get_node_detail("pve1")
    assert node_detail.kernel_version == "Linux 6.5.11-8-pve"
    assert node_detail.web_url == "https://pve-ui.example.local/#v1:0:=node/pve1"
    assert node_detail.storage[0].storage == "local-lvm"
    assert node_detail.networks[0].iface == "vmbr0"
    assert node_detail.disks[0].health == "PASSED"

    guest_detail = await client.get_guest_detail("pve1", "qemu", 100)
    assert guest_detail.pid == 1234
    assert guest_detail.bios == "ovmf"
    assert guest_detail.memory_mb == 16384
    assert guest_detail.onboot is True
    assert guest_detail.tags == ["infra", "prod"]
    assert guest_detail.disks[0].key == "scsi0"
    assert guest_detail.networks[0].key == "net0"
    assert guest_detail.passthrough[0].key == "hostpci0"
    assert [s.name for s in guest_detail.snapshots] == ["pre-upgrade"]

    with pytest.raises(ProxmoxClientError) as exc_info:
        await client.get_node_detail("bad/node")
    assert exc_info.value.status_code == 400


def test_parse_smart_temperature_nvme_sata_and_invalid() -> None:
    nvme = {"type": "text", "text": "Temperature:                        27 Celsius\n"}
    assert parse_smart_temperature_c(nvme) == 27

    nvme_s1 = {"type": "text", "text": "Temperature Sensor 1:               33 Celsius\n"}
    assert parse_smart_temperature_c(nvme_s1) == 33

    sata_194 = {
        "type": "ata",
        "attributes": [{"id": 194, "name": "Temperature_Celsius", "raw": "24"}],
    }
    assert parse_smart_temperature_c(sata_194) == 24

    sata_minmax = {
        "type": "ata",
        "attributes": [{"id": 194, "name": "Temperature_Celsius", "raw": "38 (Min/Max 21/45)"}],
    }
    assert parse_smart_temperature_c(sata_minmax) == 38

    sata_190 = {
        "type": "ata",
        "attributes": [{"id": 190, "name": "Airflow_Temperature_Cel", "raw": "31"}],
    }
    assert parse_smart_temperature_c(sata_190) == 31

    assert parse_smart_temperature_c({"type": "text", "text": "no temp here"}) is None
    assert parse_smart_temperature_c({"type": "text", "text": "Temperature: 999 Celsius"}) is None
    assert parse_smart_temperature_c(None) is None


async def test_proxmox_disk_temperatures_cached_across_overview_refresh() -> None:
    smart_calls = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal smart_calls
        path = request.url.path
        if path == "/api2/json/cluster/resources":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "type": "node",
                            "node": "pve1",
                            "status": "online",
                            "cpu": 0.1,
                            "maxcpu": 8,
                            "mem": 4,
                            "maxmem": 8,
                            "disk": 1,
                            "maxdisk": 10,
                        }
                    ]
                },
            )
        if path == "/api2/json/nodes/pve1/disks/list":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "devpath": "/dev/nvme0n1",
                            "model": "NVMe SSD",
                            "type": "nvme",
                            "size": 1000,
                            "health": "PASSED",
                        },
                        {
                            "devpath": "/dev/sda",
                            "model": "WD Red",
                            "type": "hdd",
                            "size": 8000,
                            "health": "PASSED",
                        },
                    ]
                },
            )
        if path == "/api2/json/nodes/pve1/disks/smart":
            smart_calls += 1
            disk = request.url.params.get("disk")
            if disk == "/dev/nvme0n1":
                return httpx.Response(
                    200,
                    json={"data": {"type": "text", "text": "Temperature: 27 Celsius\n"}},
                )
            if disk == "/dev/sda":
                return httpx.Response(
                    200,
                    json={
                        "data": {
                            "type": "ata",
                            "attributes": [
                                {"id": 194, "name": "Temperature_Celsius", "raw": "24"}
                            ],
                        }
                    },
                )
        return httpx.Response(200, json={"data": {}})

    settings = Settings(
        proxmox_url="https://pve.example.local:8006",
        proxmox_token_id="dash@pam!ro",
        proxmox_token_secret="pve-secret",
        proxmox_cache_ttl_seconds=0,
    )
    client = ProxmoxClient(settings, transport=httpx.MockTransport(handler))

    nodes, _, _, _ = await client.get_overview(refresh=True)
    assert [(d.devpath, d.temperature_c) for d in nodes[0].disk_temperatures] == [
        ("/dev/nvme0n1", 27),
        ("/dev/sda", 24),
    ]
    assert smart_calls == 2

    # Second refresh=True bypasses overview cache but honors 120s SMART cache
    nodes2, _, _, _ = await client.get_overview(refresh=True)
    assert len(nodes2[0].disk_temperatures) == 2
    assert smart_calls == 2

    detail = await client.get_node_detail("pve1")
    assert [(d.devpath, d.temperature_c) for d in detail.disks] == [
        ("/dev/nvme0n1", 27),
        ("/dev/sda", 24),
    ]
    assert smart_calls == 2
