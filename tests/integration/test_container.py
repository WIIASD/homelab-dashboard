#!/usr/bin/env python3
"""End-to-end integration test against the built frontend + FastAPI server or container.

Starts lightweight mock Nginx Proxy Manager and GitHub Issues HTTP servers on localhost,
then verifies:
  - SPA HTML and static asset serving
  - /api/health status
  - /api/proxies auth, 401 refresh retry, and response normalization
  - PATCH /api/proxies/{id}/meta persistence in SQLite
  - /api/issues list (filtering out PRs), POST create, and PATCH close
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


class MockState:
    def __init__(self) -> None:
        self.npm_token_calls = 0
        self.npm_host_calls = 0
        self.expired_once = False
        self.issues: list[dict[str, Any]] = [
            {
                "number": 1,
                "title": "Existing homelab task",
                "body": "Initial mock issue",
                "state": "open",
                "html_url": "https://github.com/test/ops/issues/1",
                "labels": [{"name": "area:networking", "color": "1d76db"}],
                "comments": 0,
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:00:00Z",
            },
            {
                "number": 2,
                "title": "Mock pull request (must be filtered)",
                "body": "",
                "state": "open",
                "html_url": "https://github.com/test/ops/pull/2",
                "pull_request": {"url": "https://api.github.com/repos/test/ops/pulls/2"},
                "labels": [],
                "comments": 0,
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:00:00Z",
            },
        ]
        self.next_issue = 3


def make_npm_handler(state: MockState):
    class NpmHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:
            if self.path == "/api/tokens":
                state.npm_token_calls += 1
                expires = (
                    (datetime.now(timezone.utc) + timedelta(hours=1))
                    .isoformat()
                    .replace("+00:00", "Z")
                )
                self._send_json(
                    200, {"token": f"mock-jwt-{state.npm_token_calls}", "expires": expires}
                )
                return
            self._send_json(404, {"error": "not found"})

        def do_GET(self) -> None:
            if self.path.startswith("/api/nginx/proxy-hosts"):
                state.npm_host_calls += 1
                if state.npm_host_calls == 2 and not state.expired_once:
                    state.expired_once = True
                    self._send_json(401, {"error": "token expired"})
                    return
                self._send_json(
                    200,
                    [
                        {
                            "id": 1,
                            "domain_names": ["app.example.local"],
                            "forward_scheme": "http",
                            "forward_host": "10.0.0.10",
                            "forward_port": 8080,
                            "enabled": 1,
                            "certificate_id": 1,
                            "ssl_forced": 1,
                            "certificate": {
                                "nice_name": "Wildcard",
                                "expires_on": (
                                    (datetime.now(timezone.utc) + timedelta(days=45))
                                    .isoformat()
                                    .replace("+00:00", "Z")
                                ),
                            },
                            "meta": {"nginx_online": True},
                        }
                    ],
                )
                return
            self._send_json(404, {"error": "not found"})

    return NpmHandler


def make_github_handler(state: MockState):
    class GitHubHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw.decode("utf-8"))

        def do_GET(self) -> None:
            if self.path.startswith("/repos/test/ops/issues"):
                if "state=closed" in self.path:
                    filtered = [i for i in state.issues if i["state"] == "closed"]
                else:
                    filtered = [i for i in state.issues if i["state"] == "open"]
                self._send_json(200, filtered)
                return
            if self.path.startswith("/repos/test/ops/labels"):
                self._send_json(
                    200, [{"name": "area:networking", "color": "1d76db", "description": "Net"}]
                )
                return
            self._send_json(404, {"message": "not found"})

        def do_POST(self) -> None:
            if self.path == "/repos/test/ops/issues":
                data = self._read_json()
                now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
                issue = {
                    "number": state.next_issue,
                    "title": data["title"],
                    "body": data.get("body", ""),
                    "state": "open",
                    "html_url": f"https://github.com/test/ops/issues/{state.next_issue}",
                    "labels": [{"name": lbl, "color": "0075ca"} for lbl in data.get("labels", [])],
                    "comments": 0,
                    "created_at": now,
                    "updated_at": now,
                }
                state.next_issue += 1
                state.issues.append(issue)
                self._send_json(201, issue)
                return
            self._send_json(404, {"message": "not found"})

        def do_PATCH(self) -> None:
            if self.path.startswith("/repos/test/ops/issues/"):
                num = int(self.path.rsplit("/", 1)[1])
                data = self._read_json()
                for issue in state.issues:
                    if issue["number"] == num:
                        if "state" in data:
                            issue["state"] = data["state"]
                        self._send_json(200, issue)
                        return
            self._send_json(404, {"message": "not found"})

    return GitHubHandler


def http_json(url: str, method: str = "GET", payload: dict | None = None) -> tuple[int, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def wait_for_health(base_url: str, timeout: float = 20.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            code, body = http_json(f"{base_url}/api/health")
            if code == 200 and body.get("status") == "ok":
                return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Service at {base_url} did not become healthy within {timeout}s")


def run_assertions(base_url: str, state: MockState) -> None:
    with urllib.request.urlopen(f"{base_url}/", timeout=5) as resp:
        html = resp.read().decode("utf-8")
        assert resp.status == 200
        assert '<div id="root"></div>' in html

    code, health = http_json(f"{base_url}/api/health")
    assert code == 200
    assert health["npm"]["configured"] is True
    assert health["github"]["configured"] is True

    code, proxies = http_json(f"{base_url}/api/proxies")
    assert code == 200
    assert proxies["error"] is None
    assert len(proxies["items"]) == 1
    assert proxies["items"][0]["primary_url"] == "https://app.example.local"

    # Refresh triggers simulated 401 and verifies automatic re-auth retry
    code, refreshed = http_json(f"{base_url}/api/proxies?refresh=true")
    assert code == 200
    assert refreshed["cached"] is False
    assert state.npm_token_calls == 2

    # Metadata persistence
    code, meta = http_json(
        f"{base_url}/api/proxies/1/meta",
        method="PATCH",
        payload={"pinned": True, "display_name": "Main App", "category": "Infra"},
    )
    assert code == 200
    assert meta["pinned"] is True

    _, after = http_json(f"{base_url}/api/proxies")
    assert after["items"][0]["pinned"] is True
    assert after["items"][0]["display_name"] == "Main App"

    # Issues list excludes pull requests
    code, issues = http_json(f"{base_url}/api/issues?state=open")
    assert code == 200
    assert issues["error"] is None
    assert len(issues["items"]) == 1
    assert issues["items"][0]["number"] == 1

    # Create & close issue
    code, created = http_json(
        f"{base_url}/api/issues",
        method="POST",
        payload={"title": "Integration test issue", "body": "Created by test", "labels": []},
    )
    assert code == 201
    new_num = created["number"]

    code, closed = http_json(
        f"{base_url}/api/issues/{new_num}",
        method="PATCH",
        payload={"state": "closed"},
    )
    assert code == 200
    assert closed["state"] == "closed"

    _, closed_list = http_json(f"{base_url}/api/issues?state=closed")
    assert any(i["number"] == new_num for i in closed_list["items"])


def main() -> None:
    state = MockState()
    npm_port = int(os.environ.get("MOCK_NPM_PORT", "18101"))
    gh_port = int(os.environ.get("MOCK_GH_PORT", "18102"))

    npm_server = ThreadingHTTPServer(("127.0.0.1", npm_port), make_npm_handler(state))
    gh_server = ThreadingHTTPServer(("127.0.0.1", gh_port), make_github_handler(state))
    threading.Thread(target=npm_server.serve_forever, daemon=True).start()
    threading.Thread(target=gh_server.serve_forever, daemon=True).start()

    target_base_url = os.environ.get("BASE_URL")
    proc: subprocess.Popen | None = None
    tmp_ctx: tempfile.TemporaryDirectory | None = None

    try:
        if not target_base_url:
            repo_root = Path(__file__).resolve().parents[2]
            static_dir = repo_root / "frontend" / "dist"
            uvicorn_bin = os.environ.get(
                "UVICORN_BIN", str(repo_root / "backend" / ".venv" / "bin" / "uvicorn")
            )
            tmp_ctx = tempfile.TemporaryDirectory()
            env = {
                **os.environ,
                "NPM_BASE_URL": f"http://127.0.0.1:{npm_port}",
                "NPM_IDENTITY": "test@example.local",
                "NPM_SECRET": "test-secret",
                "NPM_CACHE_TTL_SECONDS": "60",
                "GITHUB_API_URL": f"http://127.0.0.1:{gh_port}",
                "GITHUB_ISSUES_REPO": "test/ops",
                "GITHUB_TOKEN": "mock-token",
                "DATA_DIR": tmp_ctx.name,
                "STATIC_DIR": str(static_dir),
            }
            app_port = 18000
            target_base_url = f"http://127.0.0.1:{app_port}"
            proc = subprocess.Popen(
                [uvicorn_bin, "app.main:app", "--host", "127.0.0.1", "--port", str(app_port)],
                cwd=str(repo_root / "backend"),
                env=env,
            )

        wait_for_health(target_base_url)
        run_assertions(target_base_url, state)
        print("Integration tests PASSED")
    finally:
        if proc is not None:
            proc.terminate()
            proc.wait(timeout=5)
        if tmp_ctx is not None:
            tmp_ctx.cleanup()
        npm_server.shutdown()
        gh_server.shutdown()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Integration tests FAILED: {exc}", file=sys.stderr)
        raise
