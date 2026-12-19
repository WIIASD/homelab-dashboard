from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.github_client import GitHubIssuesClient
from app.services.npm_client import NpmClient
from app.services.portainer_client import PortainerClient
from app.services.proxmox_client import ProxmoxClient
from app.services.truenas_client import TrueNasClient


def _build_test_client(tmp_path: Path, configured: bool = True) -> TestClient:
    if configured:
        meminfo = tmp_path / "meminfo"
        meminfo.write_text(
            "MemTotal: 16000000 kB\nMemFree: 1000000 kB\nMemAvailable: 9000000 kB\n"
            "Buffers: 500000 kB\nCached: 7000000 kB\nSReclaimable: 500000 kB\n",
            encoding="utf-8",
        )
        settings = Settings(
            npm_base_url="https://npm.example.local",
            npm_identity="admin@example.local",
            npm_secret="secret",
            github_token="gh-token",
            github_issues_repo="owner/ops",
            proxmox_url="https://pve.example.local:8006",
            proxmox_token_id="dash@pam!ro",
            proxmox_token_secret="pve-secret",
            proxmox_web_url="https://pve-ui.example.local",
            portainer_url="https://port.example.local",
            portainer_api_key="ptr-key",
            portainer_endpoint_id=2,
            portainer_web_url="https://port-ui.example.local",
            truenas_url="https://nas.example.local",
            truenas_api_key="tn-key",
            truenas_web_url="https://nas-ui.example.local",
            truenas_proxmox_vmid=101,
            host_proc_meminfo_path=meminfo,
            host_proxmox_vmid=100,
            data_dir=tmp_path / "data",
            static_dir=tmp_path / "missing-static",
        )
    else:
        settings = Settings(
            data_dir=tmp_path / "data",
            static_dir=tmp_path / "missing-static",
        )

    async def npm_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tokens":
            return httpx.Response(200, json={"token": "tok"})
        if request.method == "GET" and request.url.path == "/api/nginx/certificates":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 7,
                        "nice_name": "*.local.example.com",
                        "domain_names": ["*.local.example.com"],
                    }
                ],
            )
        if request.method == "GET" and request.url.path == "/api/nginx/access-lists":
            return httpx.Response(200, json=[{"id": 3, "name": "local"}])
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts":
            return httpx.Response(
                201,
                json={
                    "id": 2,
                    "domain_names": ["new.local.example.com"],
                    "forward_scheme": "http",
                    "forward_host": "10.0.0.2",
                    "forward_port": 8080,
                    "enabled": 1,
                    "certificate_id": 7,
                    "ssl_forced": 1,
                },
            )
        if request.method == "GET" and request.url.path == "/api/nginx/proxy-hosts/2":
            return httpx.Response(
                200,
                json={
                    "id": 2,
                    "domain_names": ["zeta.example.local"],
                    "forward_scheme": "http",
                    "forward_host": "10.0.0.2",
                    "forward_port": 8080,
                    "enabled": 1,
                    "certificate_id": 7,
                    "ssl_forced": 1,
                    "advanced_config": "proxy_buffering off;",
                    "locations": [],
                    "meta": {},
                },
            )
        if request.method == "PUT" and request.url.path == "/api/nginx/proxy-hosts/2":
            return httpx.Response(
                200,
                json={
                    "id": 2,
                    "domain_names": ["zeta.example.local"],
                    "forward_scheme": "http",
                    "forward_host": "10.0.0.9",
                    "forward_port": 8080,
                    "enabled": 1,
                    "certificate_id": 7,
                    "ssl_forced": 1,
                },
            )
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts/2/disable":
            return httpx.Response(200, json=True)
        if request.method == "POST" and request.url.path == "/api/nginx/proxy-hosts/2/enable":
            return httpx.Response(200, json=True)
        if request.method == "DELETE" and request.url.path == "/api/nginx/proxy-hosts/2":
            return httpx.Response(200, json=True)
        if request.url.path == "/api/nginx/proxy-hosts":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 2,
                        "domain_names": ["zeta.example.local"],
                        "forward_scheme": "http",
                        "forward_host": "10.0.0.2",
                        "forward_port": 8080,
                        "enabled": 1,
                        "certificate_id": 1,
                        "ssl_forced": 1,
                    },
                    {
                        "id": 1,
                        "domain_names": ["alpha.example.local"],
                        "forward_scheme": "http",
                        "forward_host": "10.0.0.1",
                        "forward_port": 9000,
                        "enabled": 1,
                        "certificate_id": 0,
                        "ssl_forced": 0,
                    },
                ],
            )
        return httpx.Response(404)

    async def gh_handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path.endswith("/issues/7"):
            return httpx.Response(
                200,
                json={
                    "number": 7,
                    "title": "Fix restarting container",
                    "body": "- [ ] Check logs",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/7",
                    "user": {"login": "owner"},
                    "labels": [{"name": "area:docker", "color": "0075ca"}],
                    "comments": 1,
                    "created_at": "2026-01-01T00:00:00Z",
                    "updated_at": "2026-01-01T00:00:00Z",
                },
            )
        if request.method == "GET" and request.url.path.endswith("/issues/7/comments"):
            return httpx.Response(
                200,
                json=[
                    {
                        "id": 1,
                        "user": {"login": "owner"},
                        "body": "Looking into it",
                        "html_url": "https://github.com/owner/ops/issues/7#issuecomment-1",
                        "created_at": "2026-01-01T02:00:00Z",
                        "updated_at": "2026-01-01T02:00:00Z",
                    }
                ],
            )
        if request.method == "GET" and request.url.path.endswith("/issues"):
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 7,
                        "title": "Fix restarting container",
                        "body": "Check logs",
                        "state": "open",
                        "html_url": "https://github.com/owner/ops/issues/7",
                        "labels": [{"name": "area:docker", "color": "0075ca"}],
                        "comments": 0,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-01T00:00:00Z",
                    }
                ],
            )
        if request.method == "POST" and request.url.path.endswith("/issues"):
            return httpx.Response(
                201,
                json={
                    "number": 8,
                    "title": "New task",
                    "body": "Notes",
                    "state": "open",
                    "html_url": "https://github.com/owner/ops/issues/8",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-02T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z",
                },
            )
        if request.method == "PATCH" and request.url.path.endswith("/issues/8"):
            return httpx.Response(
                200,
                json={
                    "number": 8,
                    "title": "New task",
                    "body": "Notes",
                    "state": "closed",
                    "html_url": "https://github.com/owner/ops/issues/8",
                    "labels": [],
                    "comments": 0,
                    "created_at": "2026-01-02T00:00:00Z",
                    "updated_at": "2026-01-03T00:00:00Z",
                },
            )
        return httpx.Response(200, json=[])

    async def pve_handler(request: httpx.Request) -> httpx.Response:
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
                            "maxcpu": 8,
                            "mem": 8 * 1024**3,
                            "maxmem": 16 * 1024**3,
                            "disk": 10 * 1024**3,
                            "maxdisk": 100 * 1024**3,
                            "uptime": 1000,
                        },
                        {
                            "type": "qemu",
                            "vmid": 100,
                            "name": "main-server",
                            "node": "pve1",
                            "status": "running",
                            "template": 0,
                            "cpu": 0.05,
                            "maxcpu": 4,
                            "mem": 4 * 1024**3,
                            "maxmem": 8 * 1024**3,
                            "disk": 0,
                            "maxdisk": 50 * 1024**3,
                            "uptime": 500,
                        },
                        {
                            "type": "qemu",
                            "vmid": 101,
                            "name": "truenas",
                            "node": "pve1",
                            "status": "running",
                            "template": 0,
                            "cpu": 0.02,
                            "maxcpu": 4,
                            "mem": 7 * 1024**3,
                            "maxmem": 8 * 1024**3,
                            "disk": 0,
                            "maxdisk": 40 * 1024**3,
                            "uptime": 900,
                        },
                    ]
                },
            )
        if request.url.path == "/api2/json/nodes/pve1/status":
            return httpx.Response(200, json={"data": {"pveversion": "pve-manager/8.1.4"}})
        if request.url.path == "/api2/json/nodes/pve1/storage":
            return httpx.Response(200, json={"data": []})
        if request.url.path == "/api2/json/nodes/pve1/network":
            return httpx.Response(200, json={"data": []})
        if request.url.path == "/api2/json/nodes/pve1/disks/list":
            return httpx.Response(200, json={"data": []})
        if request.url.path == "/api2/json/nodes/pve1/qemu/100/config":
            return httpx.Response(200, json={"data": {"bios": "ovmf", "cores": 4}})
        if request.url.path == "/api2/json/nodes/pve1/qemu/100/status/current":
            return httpx.Response(200, json={"data": {"pid": 42, "qmpstatus": "running"}})
        if request.url.path == "/api2/json/nodes/pve1/qemu/100/snapshot":
            return httpx.Response(200, json={"data": [{"name": "current"}]})
        if request.url.path == "/api2/json/nodes/pve1/qemu/101/config":
            return httpx.Response(200, json={"data": {"cores": 4}})
        if request.url.path == "/api2/json/nodes/pve1/qemu/101/status/current":
            return httpx.Response(200, json={"data": {"pid": 43, "qmpstatus": "running"}})
        if request.url.path == "/api2/json/nodes/pve1/qemu/101/snapshot":
            return httpx.Response(200, json={"data": [{"name": "current"}]})
        return httpx.Response(404)

    async def tn_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v2.0/system/info":
            return httpx.Response(
                200,
                json={"version": "TrueNAS-13.0", "hostname": "nas", "physmem": 8 * 1024**3},
            )
        if request.url.path == "/api/v2.0/pool":
            return httpx.Response(
                200,
                json=[{"name": "tank", "status": "ONLINE", "healthy": True}],
            )
        if request.url.path == "/api/v2.0/pool/dataset":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "tank",
                        "used": {"parsed": 75},
                        "available": {"parsed": 25},
                        "compression": {"value": "LZ4"},
                    }
                ],
            )
        if request.url.path == "/api/v2.0/reporting/get_data":
            return httpx.Response(
                200,
                json=[
                    {
                        "name": "memory",
                        "legend": ["memory-free_value"],
                        "data": [[512 * 1024**2]],
                    },
                    {
                        "name": "arcsize",
                        "legend": ["cache_size-arc_value"],
                        "data": [[5 * 1024**3]],
                    },
                ],
            )
        return httpx.Response(200, json=[])

    async def port_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/endpoints/2/docker/containers/json":
            return httpx.Response(
                200,
                json=[
                    {
                        "Id": "1111222233334444",
                        "Names": ["/app"],
                        "Image": "app:latest",
                        "State": "running",
                        "Status": "Up 1 hour (healthy)",
                        "Ports": [],
                    }
                ],
            )
        if request.url.path == "/api/endpoints/2/docker/containers/app/logs":
            msg = b"2026-12-19T01:00:00Z started ok\n"
            frame = bytes([1, 0, 0, 0]) + len(msg).to_bytes(4, "big") + msg
            return httpx.Response(200, content=frame)
        if request.method == "POST" and request.url.path.endswith("/restart"):
            return httpx.Response(204)
        return httpx.Response(404)

    app = create_app(
        settings=settings,
        npm_client=NpmClient(settings, transport=httpx.MockTransport(npm_handler)),
        github_client=GitHubIssuesClient(settings, transport=httpx.MockTransport(gh_handler)),
        proxmox_client=ProxmoxClient(settings, transport=httpx.MockTransport(pve_handler)),
        portainer_client=PortainerClient(settings, transport=httpx.MockTransport(port_handler)),
        truenas_client=TrueNasClient(settings, transport=httpx.MockTransport(tn_handler)),
    )
    return TestClient(app)


def test_health_and_proxy_metadata_persistence(tmp_path: Path) -> None:
    client = _build_test_client(tmp_path, configured=True)

    health = client.get("/api/health")
    assert health.status_code == 200
    body = health.json()
    assert body["npm"]["configured"] is True
    assert body["github"]["configured"] is True
    assert body["proxmox"]["configured"] is True
    assert body["proxmox"]["web_url"] == "https://pve-ui.example.local"
    assert body["portainer"]["configured"] is True
    assert body["portainer"]["web_url"] == "https://port-ui.example.local"
    assert body["truenas"]["configured"] is True
    assert body["truenas"]["web_url"] == "https://nas-ui.example.local"

    proxies = client.get("/api/proxies")
    assert proxies.status_code == 200
    items = proxies.json()["items"]
    assert [i["domain_names"][0] for i in items] == ["alpha.example.local", "zeta.example.local"]

    meta_resp = client.patch(
        "/api/proxies/2/meta",
        json={"pinned": True, "display_name": "Zeta Portal", "category": "Media"},
    )
    assert meta_resp.status_code == 200
    assert meta_resp.json()["pinned"] is True

    proxies_after = client.get("/api/proxies").json()["items"]
    assert proxies_after[0]["id"] == 2
    assert proxies_after[0]["pinned"] is True
    assert proxies_after[0]["display_name"] == "Zeta Portal"
    assert proxies_after[0]["category"] == "Media"

    client.patch("/api/proxies/2/meta", json={"notes": "Runs on NAS"})
    updated = client.get("/api/proxies").json()["items"][0]
    assert updated["display_name"] == "Zeta Portal"
    assert updated["notes"] == "Runs on NAS"

    # NPM options + write endpoints
    opts = client.get("/api/proxies/options")
    assert opts.status_code == 200
    assert opts.json()["certificates"][0]["id"] == 7
    assert opts.json()["access_lists"][0]["name"] == "local"

    created = client.post(
        "/api/proxies",
        json={
            "domain_names": ["new.local.example.com"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.2",
            "forward_port": 8080,
            "certificate_id": 7,
            "ssl_forced": True,
        },
    )
    assert created.status_code == 201
    assert created.json()["id"] == 2

    edited = client.put(
        "/api/proxies/2",
        json={
            "domain_names": ["zeta.example.local"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.9",
            "forward_port": 8080,
            "certificate_id": 7,
            "ssl_forced": True,
        },
    )
    assert edited.status_code == 200

    assert client.post("/api/proxies/2/disable").json()["enabled"] is False
    assert client.post("/api/proxies/2/enable").json()["enabled"] is True

    deleted = client.delete("/api/proxies/2")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True
    # Local metadata for deleted host is also cleaned up
    assert client.app.state.metadata_store.get_metadata(2) is None


def test_proxmox_and_portainer_endpoints(tmp_path: Path) -> None:
    client = _build_test_client(tmp_path, configured=True)

    pve = client.get("/api/proxmox/overview")
    assert pve.status_code == 200
    assert pve.json()["error"] is None
    assert pve.json()["web_url"] == "https://pve-ui.example.local"
    assert pve.json()["nodes"][0]["node"] == "pve1"
    assert pve.json()["guests"][0]["name"] == "main-server"

    ctr = client.get("/api/portainer/containers")
    assert ctr.status_code == 200
    assert ctr.json()["error"] is None
    assert ctr.json()["summary"]["running"] == 1
    assert ctr.json()["web_url"] == "https://port-ui.example.local"

    logs = client.get("/api/portainer/containers/app/logs?tail=100")
    assert logs.status_code == 200
    assert logs.json()["lines"][0]["message"] == "started ok"

    bad = client.get("/api/portainer/containers/bad$id/logs")
    assert bad.status_code == 400

    pve_node = client.get("/api/proxmox/nodes/pve1")
    assert pve_node.status_code == 200
    assert pve_node.json()["node"]["node"] == "pve1"

    pve_vm = client.get("/api/proxmox/nodes/pve1/qemu/100")
    assert pve_vm.status_code == 200
    assert pve_vm.json()["bios"] == "ovmf"
    assert pve_vm.json()["snapshots"] == []
    assert pve_vm.json()["memory_breakdown"]["source"] == "linux_proc"

    pve_tn = client.get("/api/proxmox/nodes/pve1/qemu/101")
    assert pve_tn.status_code == 200
    assert pve_tn.json()["truenas"]["pools"][0]["name"] == "tank"
    assert pve_tn.json()["memory_breakdown"]["source"] == "truenas_zfs"

    tn_overview = client.get("/api/truenas/overview")
    assert tn_overview.status_code == 200
    assert tn_overview.json()["summary"]["pools"][0]["used_percent"] == 75.0

    restart_res = client.post("/api/portainer/containers/app/restart")
    assert restart_res.status_code == 200
    assert restart_res.json()["status"] == "ok"

    issue_detail = client.get("/api/issues/7")
    assert issue_detail.status_code == 200
    assert issue_detail.json()["item"]["author"] == "owner"
    assert len(issue_detail.json()["comments"]) == 1


def test_issues_crud_and_degraded_mode(tmp_path: Path) -> None:
    client = _build_test_client(tmp_path, configured=True)

    res = client.get("/api/issues")
    assert res.status_code == 200
    assert len(res.json()["items"]) == 1

    created = client.post("/api/issues", json={"title": "New task", "body": "Notes"})
    assert created.status_code == 201
    assert created.json()["number"] == 8

    closed = client.patch("/api/issues/8", json={"state": "closed"})
    assert closed.status_code == 200
    assert closed.json()["state"] == "closed"

    unconf = _build_test_client(tmp_path / "unconf", configured=False)
    for endpoint in (
        "/api/proxies",
        "/api/issues",
        "/api/proxmox/overview",
        "/api/portainer/containers",
        "/api/truenas/overview",
    ):
        r = unconf.get(endpoint)
        assert r.status_code == 200
        assert r.json()["configured"] is False
        assert r.json()["error"] is not None

    assert unconf.post("/api/issues", json={"title": "Should fail"}).status_code == 503
    assert unconf.get("/api/portainer/containers/app/logs").status_code == 503
