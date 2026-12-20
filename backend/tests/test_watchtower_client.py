import httpx
import pytest

from app.config import Settings
from app.models import ContainerLogLine
from app.services.watchtower_client import (
    WatchtowerClient,
    WatchtowerClientError,
    parse_watchtower_logs,
    parse_watchtower_metrics,
)

SAMPLE_METRICS = """
# HELP watchtower_containers_scanned Number of containers scanned in last run
# TYPE watchtower_containers_scanned gauge
watchtower_containers_scanned 7
watchtower_containers_updated 2
watchtower_containers_failed 0
watchtower_containers_skipped 1
watchtower_containers_restarted 1
watchtower_containers_restarted_total 3
watchtower_scans_total 5
watchtower_scans_failed_total 1
watchtower_scans_skipped_total 0
"""


def test_parse_watchtower_metrics() -> None:
    parsed = parse_watchtower_metrics(SAMPLE_METRICS)
    assert parsed.scanned == 7
    assert parsed.updated == 2
    assert parsed.failed == 0
    assert parsed.skipped == 1
    assert parsed.restarted == 1
    assert parsed.restarted_total == 3
    assert parsed.scans_total == 5
    assert parsed.scans_failed_total == 1
    assert parsed.scans_skipped_total == 0


def test_parse_watchtower_logs_sessions_and_errors() -> None:
    lines = [
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:18:19Z",
            message=(
                'time=2026-12-19T15:18:19-08:00 level=info '
                'msg="Watchtower 1.25.1 using Docker API v1.44"'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:18:19Z",
            message=(
                'time=2026-12-19T15:18:19-08:00 level=info '
                'msg="Next scheduled run: 2026-12-20 04:00:00 PST in 12 hours 41 minutes"'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:21:03Z",
            message=(
                'time=2026-12-19T15:21:03-08:00 level=info msg=Success '
                'method=GET path=/v1/metrics status=200'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:23:03Z",
            message=(
                'time=2026-12-19T15:23:03-08:00 level=info '
                'msg="Received HTTP API update request" method=POST path=/v1/update'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:23:08Z",
            message=(
                'time=2026-12-19T15:23:08-08:00 level=info '
                'msg="Found new image" container=hermes '
                'image=demo/hermes:latest new_id=84c3891318a8'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:24:42Z",
            message=(
                'time=2026-12-19T15:24:42-08:00 level=info '
                'msg="Started new container" container=hermes '
                'image=demo/hermes:latest new_id=8eb2efafeb9b'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:24:48Z",
            message=(
                'time=2026-12-19T15:24:48-08:00 level=info '
                'msg="Removing image" container_name=hermes '
                'image_id=63e4d27e9aee image_name=demo/hermes:latest'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-19T23:24:49Z",
            message=(
                'time=2026-12-19T15:24:49-08:00 level=info '
                'msg="Update session completed" failed=0 scanned=7 skipped=0 updated=1'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-20T04:00:05Z",
            message=(
                'time=2026-12-19T20:00:05-08:00 level=error '
                'msg="Failed to pull image" container=broken error="manifest unknown"'
            ),
        ),
        ContainerLogLine(
            stream="stderr",
            timestamp="2026-12-20T04:00:06Z",
            message=(
                'time=2026-12-19T20:00:06-08:00 level=info '
                'msg="Update session completed" failed=1 scanned=5 skipped=0 updated=0'
            ),
        ),
    ]
    version, next_run, sessions = parse_watchtower_logs(lines)
    assert version == "1.25.1"
    assert next_run == "2026-12-20 04:00:00 PST"
    assert len(sessions) == 2

    # Newest first
    latest = sessions[0]
    assert latest.trigger == "scheduled"
    assert latest.failed == 1
    assert latest.containers[0].name == "broken"
    assert latest.containers[0].result == "failed"
    assert latest.containers[0].error == "manifest unknown"

    prev = sessions[1]
    assert prev.trigger == "manual"
    assert prev.scanned == 7 and prev.updated == 1
    hermes = prev.containers[0]
    assert hermes.name == "hermes"
    assert hermes.old_image_id == "63e4d27e9aee"
    assert hermes.new_image_id == "84c3891318a8"
    assert hermes.new_container_id == "8eb2efafeb9b"
    assert hermes.result == "updated"


async def test_watchtower_client_metrics_and_update() -> None:
    calls: list[tuple[str, str]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        assert request.headers["Authorization"] == "Bearer wt-secret"
        if request.url.path == "/v1/metrics":
            return httpx.Response(200, text=SAMPLE_METRICS)
        if request.url.path == "/v1/update" and request.method == "POST":
            return httpx.Response(200, text="OK")
        return httpx.Response(404)

    settings = Settings(watchtower_url="http://wt.local:8088", watchtower_token="wt-secret")
    client = WatchtowerClient(settings, transport=httpx.MockTransport(handler))

    metrics = await client.get_metrics()
    assert metrics.scanned == 7
    assert metrics.scans_total == 5

    msg, post_metrics = await client.trigger_update()
    assert "completed" in msg.lower()
    assert post_metrics is not None and post_metrics.updated == 2
    assert ("POST", "/v1/update") in calls


async def test_watchtower_client_sanitizes_auth_and_http_errors() -> None:
    async def auth_fail(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="invalid token wt-secret")

    async def server_fail(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="boom")

    settings = Settings(watchtower_url="http://wt.local:8088", watchtower_token="wt-secret")
    client_auth = WatchtowerClient(settings, transport=httpx.MockTransport(auth_fail))
    with pytest.raises(WatchtowerClientError) as exc_auth:
        await client_auth.get_metrics()
    assert exc_auth.value.status_code == 502
    assert "wt-secret" not in str(exc_auth.value)

    client_err = WatchtowerClient(settings, transport=httpx.MockTransport(server_fail))
    with pytest.raises(WatchtowerClientError) as exc_err:
        await client_err.trigger_update()
    assert exc_err.value.status_code == 502
