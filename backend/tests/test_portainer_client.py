import httpx
import pytest

from app.config import Settings
from app.services.portainer_client import PortainerClient, PortainerClientError, demux_docker_logs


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
                        "Labels": {"com.docker.compose.project": "media-stack"},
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
    assert containers[1].health == "healthy"
    assert containers[1].stack == "media-stack"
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
