import httpx
import pytest

from app.config import Settings
from app.services.watchtower_client import (
    WatchtowerClient,
    WatchtowerClientError,
    parse_watchtower_metrics,
)

SAMPLE_METRICS = """
# HELP watchtower_containers_scanned Number of containers scanned in last run
# TYPE watchtower_containers_scanned gauge
watchtower_containers_scanned 7
watchtower_containers_updated 2
watchtower_containers_failed 0
watchtower_containers_skipped 1
watchtower_scans_total 5
watchtower_scans_skipped_total 0
"""


def test_parse_watchtower_metrics() -> None:
    parsed = parse_watchtower_metrics(SAMPLE_METRICS)
    assert parsed.scanned == 7
    assert parsed.updated == 2
    assert parsed.failed == 0
    assert parsed.skipped == 1
    assert parsed.scans_total == 5
    assert parsed.scans_skipped_total == 0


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
