import httpx
import pytest

from app.config import Settings
from app.services.portainer_client import (
    PortainerClient,
    PortainerClientError,
    demux_docker_logs,
    parse_compose_services,
    parse_docker_stats,
    redact_compose_yaml,
)


def _frame(stream_type: int, text: str) -> bytes:
    payload = text.encode("utf-8")
    return bytes([stream_type, 0, 0, 0]) + len(payload).to_bytes(4, "big") + payload


def test_demux_docker_logs_handles_multiplexed_and_tty() -> None:
    raw = (
        _frame(1, "2026-12-19T01:00:00.123456Z \x1b[32mINFO\x1b[0m server started\n")
        + _frame(2, "2026-12-19T01:00:01.000000Z ERROR failed to connect\n")
    )
    lines = demux_docker_logs(raw, has_timestamps=True)
    assert len(lines) == 2
    assert lines[0].stream == "stdout"
    assert lines[0].timestamp == "2026-12-19T01:00:00.123456Z"
    assert lines[0].message == "INFO server started"
    assert lines[1].stream == "stderr"
    assert lines[1].message == "ERROR failed to connect"

    tty_raw = b"2026-12-19T02:00:00Z plain tty output\nsecond line\n"
    tty_lines = demux_docker_logs(tty_raw, has_timestamps=True)
    assert len(tty_lines) == 2
    assert tty_lines[0].stream == "stdout"
    assert tty_lines[0].timestamp == "2026-12-19T02:00:00Z"
    assert tty_lines[1].message == "second line"

    assert demux_docker_logs(b"") == []


async def test_portainer_client_lists_sorts_dedups_ports_and_fetches_logs() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["X-API-Key"] == "ptr-key"
        if request.url.path == "/api/endpoints":
            return httpx.Response(200, json=[{"Id": 2, "Name": "local"}])
        if request.url.path == "/api/endpoints/2/docker/containers/json":
            return httpx.Response(
                200,
                json=[
                    {
                        "Id": "aaaa111122223333",
                        "Names": ["/media"],
                        "Image": "media:latest",
                        "State": "running",
                        "Status": "Up 2 days (healthy)",
                        "Created": 1700000000,
                        "Labels": {
                            "com.docker.compose.project": "media-stack",
                            "com.centurylinklabs.watchtower.enable": "true",
                        },
                        "Ports": [
                            {
                                "IP": "0.0.0.0",
                                "PublicPort": 8096,
                                "PrivatePort": 8096,
                                "Type": "tcp",
                            },
                            {"IP": "::", "PublicPort": 8096, "PrivatePort": 8096, "Type": "tcp"},
                        ],
                    },
                    {
                        "Id": "bbbb111122223333",
                        "Names": ["/worker-dev"],
                        "Image": "worker:dev",
                        "State": "restarting",
                        "Status": "Restarting (1) 5 seconds ago",
                        "Ports": [],
                    },
                    {
                        "Id": "cccc111122223333",
                        "Names": ["/old-app"],
                        "Image": "old:1",
                        "State": "exited",
                        "Status": "Exited (0) 3 days ago",
                        "Ports": [],
                    },
                ],
            )
        if request.url.path == "/api/endpoints/2/docker/containers/worker-dev/logs":
            assert request.url.params["tail"] == "50"
            return httpx.Response(
                200,
                content=_frame(2, "2026-12-19T03:00:00Z crash loop detected\n"),
            )
        return httpx.Response(404)

    settings = Settings(
        portainer_url="https://port.example.local",
        portainer_api_key="ptr-key",
        portainer_web_url="https://port-ui.example.local",
    )
    client = PortainerClient(settings, transport=httpx.MockTransport(handler))

    containers, summary, endpoint_id, _ = await client.list_containers()
    assert endpoint_id == 2
    assert summary.total == 3
    assert summary.running == 1
    assert summary.attention == 1
    assert summary.stopped == 1
    # Attention first, then running, then stopped
    assert [c.name for c in containers] == ["worker-dev", "media", "old-app"]
    assert containers[0].needs_attention is True
    assert containers[0].auto_update is False
    assert containers[1].health == "healthy"
    assert containers[1].stack == "media-stack"
    assert containers[1].auto_update is True
    assert len(containers[1].ports) == 1  # IPv4 + IPv6 deduplicated
    assert (
        containers[1].portainer_url
        == "https://port-ui.example.local/#!/2/docker/containers/aaaa111122223333"
    )

    lines, tail = await client.get_container_logs("worker-dev", tail=50, timestamps=True)
    assert tail == 50
    assert len(lines) == 1
    assert lines[0].stream == "stderr"
    assert "crash loop" in lines[0].message

    with pytest.raises(PortainerClientError) as exc_info:
        await client.get_container_logs("../etc/passwd")
    assert exc_info.value.status_code == 400


async def test_portainer_client_container_actions() -> None:
    seen: list[tuple[str, str]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path))
        if request.url.path.endswith("/start"):
            return httpx.Response(304)
        if request.url.path.endswith("/restart"):
            return httpx.Response(204)
        if request.url.path.endswith("/stop"):
            return httpx.Response(404)
        return httpx.Response(404)

    settings = Settings(
        portainer_url="https://port.example.local",
        portainer_api_key="ptr-key",
        portainer_endpoint_id=2,
    )
    client = PortainerClient(settings, transport=httpx.MockTransport(handler))

    msg_restart = await client.perform_container_action("media", "restart")
    assert "restarted" in msg_restart.lower()

    msg_start = await client.perform_container_action("media", "start")
    assert "already" in msg_start.lower()

    with pytest.raises(PortainerClientError) as exc_not_found:
        await client.perform_container_action("missing", "stop")
    assert exc_not_found.value.status_code == 404

    with pytest.raises(PortainerClientError) as exc_invalid:
        await client.perform_container_action("bad$id", "restart")
    assert exc_invalid.value.status_code == 400


def test_redact_and_parse_compose_yaml() -> None:
    compose = (
        "services:\n"
        "  app:\n"
        "    image: demo/app:latest\n"
        "    container_name: demo-app\n"
        "    restart: unless-stopped\n"
        "    ports:\n"
        "      - '8080:80'\n"
        "      - target: 9090\n"
        "        published: 9091\n"
        "        protocol: tcp\n"
        "    volumes:\n"
        "      - /srv/data:/data:ro\n"
        "      - type: volume\n"
        "        source: cache_vol\n"
        "        target: /cache\n"
        "        read_only: false\n"
        "    environment:\n"
        "      - TZ=UTC\n"
        "      - DB_PASSWORD=inline-super-secret\n"
        "      - API_TOKEN_FILE=/run/secrets/api.env\n"
        "      - EXT_SECRET=${EXTERNAL_VAR}\n"
        "  db:\n"
        "    image: postgres:16\n"
        "    environment:\n"
        "      POSTGRES_PASSWORD: 'quoted-secret-value'\n"
        "      POSTGRES_USER: postgres\n"
    )
    redacted, masked_count = redact_compose_yaml(compose)
    assert masked_count == 2
    assert "inline-super-secret" not in redacted
    assert "quoted-secret-value" not in redacted
    assert "DB_PASSWORD=••••••••" in redacted
    assert "POSTGRES_PASSWORD: '••••••••'" in redacted
    assert "API_TOKEN_FILE=/run/secrets/api.env" in redacted
    assert "EXT_SECRET=${EXTERNAL_VAR}" in redacted
    assert "POSTGRES_USER: postgres" in redacted

    services = parse_compose_services(compose)
    assert len(services) == 2
    app_svc = services[0]
    assert app_svc.image == "demo/app:latest"
    assert app_svc.ports == ["8080:80", "9091:9090/tcp"]
    assert len(app_svc.volumes) == 2
    assert app_svc.volumes[0].source == "/srv/data"
    assert app_svc.volumes[0].destination == "/data"
    assert app_svc.volumes[0].rw is False
    assert app_svc.volumes[1].type == "volume"
    assert app_svc.volumes[1].rw is True
    env_map = {e.name: e for e in app_svc.env}
    assert env_map["DB_PASSWORD"].masked is True
    assert env_map["DB_PASSWORD"].value == "••••••••"
    assert env_map["API_TOKEN_FILE"].masked is False
    assert env_map["EXT_SECRET"].masked is False


async def test_portainer_client_stacks_and_inspect() -> None:
    compose_file = (
        "services:\n"
        "  web:\n"
        "    image: nginx:latest\n"
        "    ports:\n"
        "      - '8080:80'\n"
        "    volumes:\n"
        "      - /srv/web:/usr/share/nginx/html:ro\n"
        "    environment:\n"
        "      - APP_SECRET=yaml-secret\n"
    )

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/stacks":
            return httpx.Response(
                200,
                json=[
                    {
                        "Id": 7,
                        "Name": "web-stack",
                        "EndpointId": 2,
                        "Type": 2,
                        "Status": 1,
                        "EntryPoint": "docker-compose.yml",
                        "CreationDate": 1700000000,
                        "UpdateDate": 1700001000,
                        "Env": [
                            {"name": "PUBLIC_URL", "value": "https://demo.local"},
                            {"name": "ADMIN_PASSWORD", "value": "env-secret"},
                        ],
                    },
                    {
                        "Id": 8,
                        "Name": "archived-stack",
                        "EndpointId": 2,
                        "Type": 2,
                        "Status": 2,
                        "EntryPoint": "docker-compose.yml",
                        "Env": [],
                    },
                ],
            )
        if request.url.path == "/api/stacks/7":
            return httpx.Response(
                200,
                json={
                    "Id": 7,
                    "Name": "web-stack",
                    "EndpointId": 2,
                    "Type": 2,
                    "Status": 1,
                    "EntryPoint": "docker-compose.yml",
                    "Env": [
                        {"name": "PUBLIC_URL", "value": "https://demo.local"},
                        {"name": "ADMIN_PASSWORD", "value": "env-secret"},
                    ],
                },
            )
        if request.url.path == "/api/stacks/7/file":
            return httpx.Response(200, json={"StackFileContent": compose_file})
        if request.url.path == "/api/stacks/999":
            return httpx.Response(404)
        if request.url.path == "/api/endpoints/2/docker/containers/json":
            return httpx.Response(
                200,
                json=[
                    {
                        "Id": "aaaa111122223333",
                        "Names": ["/web-1"],
                        "Image": "nginx:latest",
                        "State": "running",
                        "Status": "Up 1 day",
                        "Labels": {"com.docker.compose.project": "web-stack"},
                        "Ports": [],
                    }
                ],
            )
        if request.url.path == "/api/endpoints/2/docker/containers/aaaa111122223333/json":
            return httpx.Response(
                200,
                json={
                    "Id": "aaaa111122223333",
                    "Name": "/web-1",
                    "State": {"Status": "running", "Health": {"Status": "healthy"}},
                    "Config": {
                        "Image": "nginx:latest",
                        "Cmd": ["nginx", "-g", "daemon off;"],
                        "Entrypoint": ["/docker-entrypoint.sh"],
                        "Env": [
                            "TZ=UTC",
                            "AUTH_TOKEN=inspect-secret",
                            "TOKEN_FILE=/run/secrets/token",
                        ],
                        "Labels": {
                            "com.docker.compose.project": "web-stack",
                            "com.docker.compose.project.working_dir": "/data/compose/7",
                            "com.docker.compose.project.config_files": (
                                "/data/compose/7/docker-compose.yml"
                            ),
                        },
                    },
                    "HostConfig": {
                        "RestartPolicy": {"Name": "unless-stopped"},
                        "NetworkMode": "web-stack_default",
                    },
                    "NetworkSettings": {
                        "Networks": {"web-stack_default": {}},
                        "Ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]},
                    },
                    "Mounts": [
                        {
                            "Type": "bind",
                            "Source": "/srv/web",
                            "Destination": "/usr/share/nginx/html",
                            "Mode": "ro",
                            "RW": False,
                        }
                    ],
                },
            )
        if request.url.path == "/api/endpoints/2/docker/containers/missing/json":
            return httpx.Response(404)
        return httpx.Response(404)

    settings = Settings(
        portainer_url="https://port.example.local",
        portainer_api_key="ptr-key",
        portainer_web_url="https://port-ui.example.local",
        portainer_endpoint_id=2,
    )
    client = PortainerClient(settings, transport=httpx.MockTransport(handler))

    stacks, counts, endpoint_id, _ = await client.list_stacks()
    assert endpoint_id == 2
    assert counts.total == 2 and counts.active == 1 and counts.inactive == 1
    assert stacks[0].name == "web-stack"
    assert stacks[0].running_count == 1 and stacks[0].container_count == 1
    assert (
        stacks[0].portainer_url
        == "https://port-ui.example.local/#!/2/docker/stacks/web-stack?id=7&type=2&regular=true"
    )
    assert stacks[1].name == "archived-stack" and stacks[1].status == "inactive"

    detail = await client.get_stack_detail(7)
    assert "yaml-secret" not in detail.compose_content
    assert detail.masked_secret_count == 2
    assert detail.services[0].volumes[0].destination == "/usr/share/nginx/html"
    detail_env = {e.name: e for e in detail.env}
    assert detail_env["ADMIN_PASSWORD"].masked is True
    assert detail_env["PUBLIC_URL"].value == "https://demo.local"
    assert len(detail.containers) == 1

    with pytest.raises(PortainerClientError) as exc_stack:
        await client.get_stack_detail(999)
    assert exc_stack.value.status_code == 404

    insp = await client.inspect_container("aaaa111122223333")
    assert insp.name == "web-1"
    assert insp.restart_policy == "unless-stopped"
    assert insp.networks == ["web-stack_default"]
    assert insp.mounts[0].destination == "/usr/share/nginx/html"
    assert insp.mounts[0].rw is False
    insp_env = {e.name: e for e in insp.env}
    assert insp_env["AUTH_TOKEN"].masked is True
    assert insp_env["TOKEN_FILE"].masked is False
    assert insp.ports[0].public_port == 8080

    with pytest.raises(PortainerClientError) as exc_bad:
        await client.inspect_container("bad$id")
    assert exc_bad.value.status_code == 400

    with pytest.raises(PortainerClientError) as exc_missing:
        await client.inspect_container("missing")
    assert exc_missing.value.status_code == 404


async def test_portainer_client_redeploy_stack_preserves_env() -> None:
    import json as _json

    captured_put: dict = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path == "/api/stacks/7":
            return httpx.Response(
                200,
                json={
                    "Id": 7,
                    "Name": "web-stack",
                    "EndpointId": 2,
                    "Env": [{"name": "API_TOKEN", "value": "kept-secret"}],
                },
            )
        if request.method == "GET" and request.url.path == "/api/stacks/7/file":
            return httpx.Response(
                200,
                json={"StackFileContent": "services:\n  web:\n    image: nginx\n"},
            )
        if request.method == "PUT" and request.url.path == "/api/stacks/7":
            assert request.url.params["endpointId"] == "2"
            captured_put.update(_json.loads(request.content.decode("utf-8")))
            return httpx.Response(200, json={"Id": 7, "Name": "web-stack"})
        if request.url.path == "/api/stacks/404":
            return httpx.Response(404)
        return httpx.Response(404)

    settings = Settings(
        portainer_url="https://port.example.local",
        portainer_api_key="ptr-key",
        portainer_endpoint_id=2,
    )
    client = PortainerClient(settings, transport=httpx.MockTransport(handler))

    res = await client.redeploy_stack(7, pull_image=True)
    assert res.status == "ok"
    assert res.pull_image is True
    assert "pulled and redeployed" in res.message
    assert captured_put["pullImage"] is True
    assert captured_put["prune"] is False
    assert captured_put["env"] == [{"name": "API_TOKEN", "value": "kept-secret"}]

    with pytest.raises(PortainerClientError) as exc_nf:
        await client.redeploy_stack(404)
    assert exc_nf.value.status_code == 404


def test_parse_docker_stats_cgroup_v2_v1_and_edge_cases() -> None:
    raw_v2 = {
        "name": "/demo-app",
        "read": "2026-12-20T11:00:00Z",
        "cpu_stats": {
            "cpu_usage": {"total_usage": 200_000_000},
            "system_cpu_usage": 10_000_000_000,
            "online_cpus": 4,
        },
        "precpu_stats": {
            "cpu_usage": {"total_usage": 100_000_000},
            "system_cpu_usage": 6_000_000_000,
        },
        "memory_stats": {
            "usage": 100_000_000,
            "limit": 1_000_000_000,
            "stats": {"inactive_file": 20_000_000},
        },
        "networks": {
            "eth0": {"rx_bytes": 1000, "tx_bytes": 500},
            "eth1": {"rx_bytes": 250, "tx_bytes": 750},
        },
        "blkio_stats": {
            "io_service_bytes_recursive": [
                {"op": "read", "value": 4096},
                {"op": "write", "value": 2048},
            ]
        },
        "pids_stats": {"current": 12},
    }
    stats_v2 = parse_docker_stats("cid-1", raw_v2)
    assert stats_v2.name == "demo-app"
    # (100M / 4B) * 4 * 100 = 10.0%
    assert stats_v2.cpu_percent == 10.0
    assert stats_v2.online_cpus == 4
    assert stats_v2.memory_used_bytes == 80_000_000
    assert stats_v2.memory_cache_bytes == 20_000_000
    assert stats_v2.memory_percent == 8.0
    assert stats_v2.network_rx_bytes == 1250
    assert stats_v2.network_tx_bytes == 1250
    assert stats_v2.block_read_bytes == 4096
    assert stats_v2.block_write_bytes == 2048
    assert stats_v2.pids == 12

    # cgroup v1 (total_inactive_file + capitalized Read/Write + percpu_usage fallback)
    raw_v1 = {
        "cpu_stats": {
            "cpu_usage": {"total_usage": 300, "percpu_usage": [100, 200]},
            "system_cpu_usage": 2000,
        },
        "precpu_stats": {
            "cpu_usage": {"total_usage": 100},
            "system_cpu_usage": 1000,
        },
        "memory_stats": {
            "usage": 500,
            "limit": 1000,
            "stats": {"total_inactive_file": 100, "inactive_file": 50},
        },
        "blkio_stats": {
            "io_service_bytes_recursive": [
                {"op": "Read", "value": 10},
                {"op": "Write", "value": 20},
            ]
        },
    }
    stats_v1 = parse_docker_stats("cid-2", raw_v1, name="legacy")
    assert stats_v1.name == "legacy"
    assert stats_v1.online_cpus == 2
    assert stats_v1.cpu_percent == 40.0
    assert stats_v1.memory_used_bytes == 400
    assert stats_v1.memory_cache_bytes == 100
    assert stats_v1.block_read_bytes == 10
    assert stats_v1.block_write_bytes == 20
    assert stats_v1.pids is None

    # Zero-delta & missing fields
    empty_stats = parse_docker_stats("cid-3", {"networks": None, "blkio_stats": None})
    assert empty_stats.cpu_percent == 0.0
    assert empty_stats.memory_used_bytes == 0
    assert empty_stats.network_rx_bytes == 0
    assert empty_stats.block_read_bytes == 0


async def test_portainer_client_container_stats_cache_and_errors() -> None:
    stats_calls: list[str] = []

    sample_stats = {
        "cpu_stats": {
            "cpu_usage": {"total_usage": 200_000_000},
            "system_cpu_usage": 10_000_000_000,
            "online_cpus": 8,
        },
        "precpu_stats": {
            "cpu_usage": {"total_usage": 100_000_000},
            "system_cpu_usage": 6_000_000_000,
        },
        "memory_stats": {
            "usage": 70_000_000,
            "limit": 1_000_000_000,
            "stats": {"inactive_file": 10_000_000},
        },
        "pids_stats": {"current": 6},
    }

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/endpoints/2/docker/containers/json":
            return httpx.Response(
                200,
                json=[
                    {"Id": "run-1", "Names": ["/app"], "Image": "app:1", "State": "running"},
                    {"Id": "run-gone", "Names": ["/gone"], "Image": "g:1", "State": "running"},
                    {"Id": "stop-1", "Names": ["/stop"], "Image": "s:1", "State": "exited"},
                ],
            )
        if request.url.path == "/api/endpoints/2/docker/containers/run-1/stats":
            assert request.url.params["stream"] == "false"
            stats_calls.append("run-1")
            return httpx.Response(200, json=sample_stats)
        if request.url.path == "/api/endpoints/2/docker/containers/run-gone/stats":
            stats_calls.append("run-gone")
            return httpx.Response(404)
        if request.url.path == "/api/endpoints/2/docker/containers/stop-1/stats":
            stats_calls.append("stop-1")
            return httpx.Response(200, json=sample_stats)
        if request.url.path == "/api/endpoints/2/docker/containers/run-1/restart":
            return httpx.Response(204)
        if request.url.path == "/api/endpoints/2/docker/containers/missing/stats":
            return httpx.Response(404)
        return httpx.Response(404)

    settings = Settings(
        portainer_url="https://port.example.local",
        portainer_api_key="ptr-key",
        portainer_endpoint_id=2,
        portainer_stats_cache_ttl_seconds=60,
    )
    client = PortainerClient(settings, transport=httpx.MockTransport(handler))

    items, cached, _ = await client.get_all_container_stats()
    assert cached is False
    assert list(items.keys()) == ["run-1"]
    assert "stop-1" not in stats_calls
    assert items["run-1"].cpu_percent == 20.0
    assert items["run-1"].memory_used_bytes == 60_000_000

    # Second call uses TTL cache
    items2, cached2, _ = await client.get_all_container_stats()
    assert cached2 is True
    assert items2["run-1"].memory_used_bytes == 60_000_000
    assert stats_calls.count("run-1") == 1

    # force_refresh bypasses cache
    _, cached3, _ = await client.get_all_container_stats(force_refresh=True)
    assert cached3 is False
    assert stats_calls.count("run-1") == 2

    # Action invalidates cache
    await client.perform_container_action("run-1", "restart")
    _, cached4, _ = await client.get_all_container_stats()
    assert cached4 is False
    assert stats_calls.count("run-1") == 3

    # Single-container stats
    single = await client.get_container_stats("run-1")
    assert single.cpu_percent == 20.0

    with pytest.raises(PortainerClientError) as exc_bad:
        await client.get_container_stats("bad$id")
    assert exc_bad.value.status_code == 400

    with pytest.raises(PortainerClientError) as exc_nf:
        await client.get_container_stats("missing")
    assert exc_nf.value.status_code == 404
