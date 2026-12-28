#!/usr/bin/env python3
"""End-to-end integration test against the built frontend + FastAPI server or container.

Starts lightweight mock HTTP servers for Nginx Proxy Manager, GitHub Issues, Proxmox,
and Portainer on localhost, then verifies all core V1/V2 API routes and SPA serving.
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
from urllib.parse import parse_qs, urlparse


def _docker_frame(stream_type: int, text: str) -> bytes:
    payload = text.encode("utf-8")
    return bytes([stream_type, 0, 0, 0]) + len(payload).to_bytes(4, "big") + payload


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
                "labels": [
                    {"name": "area:networking", "color": "1d76db"},
                    {"name": "priority:high", "color": "d73a4a"},
                ],
                "assignees": [
                    {
                        "login": "maintainer",
                        "avatar_url": "https://avatars.example/u/1",
                        "html_url": "https://github.com/maintainer",
                    }
                ],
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
    allowed_keys = {
        "domain_names",
        "forward_scheme",
        "forward_host",
        "forward_port",
        "access_list_id",
        "certificate_id",
        "ssl_forced",
        "caching_enabled",
        "block_exploits",
        "allow_websocket_upgrade",
        "http2_support",
        "hsts_enabled",
        "hsts_subdomains",
        "advanced_config",
        "locations",
        "meta",
    }
    hosts: dict[int, dict[str, Any]] = {
        1: {
            "id": 1,
            "domain_names": ["app.example.local"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.10",
            "forward_port": 8080,
            "enabled": 1,
            "certificate_id": 1,
            "access_list_id": 0,
            "ssl_forced": 1,
            "http2_support": 1,
            "block_exploits": 1,
            "allow_websocket_upgrade": 1,
            "caching_enabled": 0,
            "hsts_enabled": 0,
            "hsts_subdomains": 0,
            "advanced_config": "proxy_read_timeout 120;",
            "locations": [],
            "certificate": {
                "nice_name": "Wildcard",
                "expires_on": (
                    (datetime.now(timezone.utc) + timedelta(days=45))
                    .isoformat()
                    .replace("+00:00", "Z")
                ),
            },
            "meta": {"nginx_online": True, "letsencrypt_agree": True, "dns_challenge": True},
        }
    }
    next_id = [2]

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

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw.decode("utf-8"))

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
            if self.path == "/api/nginx/proxy-hosts":
                body = self._read_json()
                assert set(body.keys()) == allowed_keys, f"Unexpected keys: {set(body.keys())}"
                hid = next_id[0]
                next_id[0] += 1
                hosts[hid] = {"id": hid, **body, "enabled": 1}
                self._send_json(201, hosts[hid])
                return
            if self.path.startswith("/api/nginx/proxy-hosts/") and self.path.endswith("/disable"):
                hid = int(self.path.split("/")[4])
                if hid in hosts:
                    hosts[hid]["enabled"] = 0
                    self._send_json(200, True)
                    return
            if self.path.startswith("/api/nginx/proxy-hosts/") and self.path.endswith("/enable"):
                hid = int(self.path.split("/")[4])
                if hid in hosts:
                    hosts[hid]["enabled"] = 1
                    self._send_json(200, True)
                    return
            self._send_json(404, {"error": "not found"})

        def do_PUT(self) -> None:
            if self.path.startswith("/api/nginx/proxy-hosts/"):
                hid = int(self.path.split("/")[4].split("?")[0])
                body = self._read_json()
                assert set(body.keys()) == allowed_keys, f"Unexpected keys: {set(body.keys())}"
                if hid in hosts:
                    hosts[hid] = {**hosts[hid], **body}
                    self._send_json(200, hosts[hid])
                    return
            self._send_json(404, {"error": "not found"})

        def do_DELETE(self) -> None:
            if self.path.startswith("/api/nginx/proxy-hosts/"):
                hid = int(self.path.split("/")[4].split("?")[0])
                if hosts.pop(hid, None) is not None:
                    self._send_json(200, True)
                    return
            self._send_json(404, {"error": "not found"})

        def do_GET(self) -> None:
            if self.path.startswith("/api/nginx/certificates"):
                self._send_json(
                    200,
                    [
                        {
                            "id": 1,
                            "nice_name": "Wildcard",
                            "domain_names": ["example.local", "*.example.local"],
                            "provider": "letsencrypt",
                        }
                    ],
                )
                return
            if self.path.startswith("/api/nginx/access-lists"):
                self._send_json(200, [{"id": 3, "name": "local"}])
                return
            if self.path.startswith("/api/nginx/proxy-hosts/"):
                hid = int(self.path.split("/")[4].split("?")[0])
                if hid in hosts:
                    self._send_json(200, hosts[hid])
                    return
                self._send_json(404, {"error": "not found"})
                return
            if self.path.startswith("/api/nginx/proxy-hosts"):
                state.npm_host_calls += 1
                if state.npm_host_calls == 2 and not state.expired_once:
                    state.expired_once = True
                    self._send_json(401, {"error": "token expired"})
                    return
                self._send_json(200, list(hosts.values()))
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
            if self.path == "/repos/test/ops":
                self._send_json(
                    200, {"full_name": "test/ops", "private": True, "open_issues_count": 1}
                )
                return
            if self.path == "/repos/test/app":
                self._send_json(
                    200, {"full_name": "test/app", "private": False, "open_issues_count": 1}
                )
                return
            if self.path.startswith("/repos/test/app/issues"):
                self._send_json(
                    200,
                    [
                        {
                            "number": 1,
                            "title": "Mock app feature",
                            "body": "",
                            "state": "open",
                            "html_url": "https://github.com/test/app/issues/1",
                            "labels": [],
                            "comments": 0,
                            "created_at": "2026-01-01T00:00:00Z",
                            "updated_at": "2026-01-02T00:00:00Z",
                        }
                    ],
                )
                return
            if self.path.startswith("/user/repos"):
                self._send_json(
                    200,
                    [
                        {
                            "full_name": "test/ops",
                            "name": "ops",
                            "private": True,
                            "open_issues_count": 1,
                        },
                        {
                            "full_name": "test/app",
                            "name": "app",
                            "private": False,
                            "open_issues_count": 1,
                        },
                    ],
                )
                return
            if self.path == "/repos/test/ops/issues/1":
                self._send_json(
                    200,
                    {
                        **state.issues[0],
                        "user": {"login": "tester"},
                    },
                )
                return
            if self.path.startswith("/repos/test/ops/issues/1/comments"):
                self._send_json(
                    200,
                    [
                        {
                            "id": 10,
                            "user": {"login": "reviewer"},
                            "body": "Looks good!",
                            "html_url": "https://github.com/test/ops/issues/1#issuecomment-10",
                            "created_at": "2026-01-01T01:00:00Z",
                            "updated_at": "2026-01-01T01:00:00Z",
                        }
                    ],
                )
                return
            if self.path.startswith("/repos/test/ops/pulls/10/files"):
                self._send_json(
                    200,
                    [
                        {
                            "filename": "README.md",
                            "status": "modified",
                            "additions": 4,
                            "deletions": 1,
                            "changes": 5,
                            "blob_url": "https://github.com/test/ops/blob/sha10/README.md",
                        }
                    ],
                )
                return
            if self.path.startswith("/repos/test/ops/pulls/10/reviews"):
                self._send_json(
                    200,
                    [
                        {
                            "id": 500,
                            "user": {"login": "reviewer"},
                            "state": "APPROVED",
                            "body": "Ship it",
                            "html_url": "https://github.com/test/ops/pull/10#pullrequestreview-500",
                            "submitted_at": "2026-01-02T01:00:00Z",
                        }
                    ],
                )
                return
            if self.path.startswith("/repos/test/ops/pulls/10/comments"):
                self._send_json(200, [])
                return
            if self.path.startswith("/repos/test/ops/issues/10/comments"):
                self._send_json(200, [])
                return
            if self.path == "/repos/test/ops/pulls/10":
                self._send_json(
                    200,
                    {
                        "number": 10,
                        "title": "Mock pull request",
                        "body": "Adds docs",
                        "state": "open",
                        "draft": False,
                        "html_url": "https://github.com/test/ops/pull/10",
                        "user": {"login": "author"},
                        "labels": [],
                        "head": {
                            "ref": "docs/update",
                            "sha": "sha10",
                            "repo": {"private": True},
                        },
                        "base": {"ref": "main", "repo": {"private": True}},
                        "comments": 0,
                        "review_comments": 0,
                        "commits": 1,
                        "additions": 4,
                        "deletions": 1,
                        "changed_files": 1,
                        "mergeable": True,
                        "mergeable_state": "clean",
                        "created_at": "2026-01-02T00:00:00Z",
                        "updated_at": "2026-01-02T00:30:00Z",
                    },
                )
                return
            if self.path.startswith("/repos/test/ops/pulls"):
                self._send_json(
                    200,
                    [
                        {
                            "number": 10,
                            "title": "Mock pull request",
                            "body": "Adds docs",
                            "state": "open",
                            "draft": False,
                            "html_url": "https://github.com/test/ops/pull/10",
                            "user": {"login": "author"},
                            "labels": [],
                            "head": {
                                "ref": "docs/update",
                                "sha": "sha10",
                                "repo": {"private": True},
                            },
                            "base": {"ref": "main", "repo": {"private": True}},
                            "comments": 0,
                            "review_comments": 0,
                            "created_at": "2026-01-02T00:00:00Z",
                            "updated_at": "2026-01-02T00:30:00Z",
                        }
                    ],
                )
                return
            if self.path.startswith("/repos/test/app/pulls"):
                self._send_json(200, [])
                return
            if "/commits/" in self.path and "/check-runs" in self.path:
                self._send_json(
                    200,
                    {
                        "check_runs": [
                            {"name": "ci", "status": "completed", "conclusion": "success"}
                        ]
                    },
                )
                return
            if "/actions/runs" in self.path:
                self._send_json(200, {"workflow_runs": []})
                return
            if self.path.startswith("/repos/test/ops/issues"):
                qs = parse_qs(urlparse(self.path).query)
                if "state=closed" in self.path:
                    filtered = [i for i in state.issues if i["state"] == "closed"]
                else:
                    filtered = [i for i in state.issues if i["state"] == "open"]
                raw_labels = qs.get("labels", [""])[0]
                req_labels = {lbl.strip().lower() for lbl in raw_labels.split(",") if lbl.strip()}
                if req_labels:
                    filtered = [
                        i
                        for i in filtered
                        if req_labels.issubset(
                            {str(lbl.get("name", "")).lower() for lbl in i.get("labels", [])}
                        )
                    ]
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


def make_proxmox_handler():
    class ProxmoxHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            if self.path == "/api2/json/cluster/resources":
                self._send_json(
                    200,
                    {
                        "data": [
                            {
                                "type": "node",
                                "node": "pve1",
                                "status": "online",
                                "cpu": 0.08,
                                "maxcpu": 16,
                                "mem": 16 * 1024**3,
                                "maxmem": 32 * 1024**3,
                                "disk": 10 * 1024**3,
                                "maxdisk": 80 * 1024**3,
                                "uptime": 100000,
                            },
                            {
                                "type": "qemu",
                                "vmid": 100,
                                "name": "main-server",
                                "node": "pve1",
                                "status": "running",
                                "template": 0,
                                "cpu": 0.05,
                                "maxcpu": 8,
                                "mem": 8 * 1024**3,
                                "maxmem": 16 * 1024**3,
                                "disk": 0,
                                "maxdisk": 200 * 1024**3,
                                "uptime": 50000,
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
                                "uptime": 90000,
                            },
                        ]
                    },
                )
                return
            if self.path == "/api2/json/nodes/pve1/status":
                self._send_json(
                    200,
                    {
                        "data": {
                            "kversion": "Linux 6.5.11-8-pve",
                            "cpuinfo": {"model": "Mock Ryzen", "cores": 8, "cpus": 16},
                            "swap": {"used": 0, "total": 8 * 1024**3},
                            "loadavg": ["0.25", "0.20", "0.15"],
                            "pveversion": "pve-manager/8.1.4",
                        }
                    },
                )
                return
            if self.path == "/api2/json/nodes/pve1/storage":
                self._send_json(
                    200,
                    {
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
                return
            if self.path == "/api2/json/nodes/pve1/network":
                self._send_json(
                    200,
                    {
                        "data": [
                            {
                                "iface": "vmbr0",
                                "type": "bridge",
                                "active": 1,
                                "autostart": 1,
                                "cidr": "10.0.0.2/24",
                            }
                        ]
                    },
                )
                return
            if self.path.startswith("/api2/json/nodes/pve1/disks/smart"):
                self._send_json(
                    200,
                    {
                        "data": {
                            "type": "text",
                            "text": "Temperature:                        27 Celsius\n",
                        }
                    },
                )
                return
            if self.path == "/api2/json/nodes/pve1/disks/list":
                self._send_json(
                    200,
                    {
                        "data": [
                            {
                                "devpath": "/dev/nvme0n1",
                                "model": "Mock NVMe",
                                "type": "nvme",
                                "size": 250,
                                "health": "PASSED",
                            }
                        ]
                    },
                )
                return
            if self.path == "/api2/json/nodes/pve1/qemu/100/status/current":
                self._send_json(
                    200,
                    {"data": {"pid": 1010, "qmpstatus": "running", "running-qemu": "8.1.5"}},
                )
                return
            if self.path == "/api2/json/nodes/pve1/qemu/100/config":
                self._send_json(
                    200,
                    {
                        "data": {
                            "bios": "ovmf",
                            "cores": 8,
                            "memory": "16384",
                            "scsi0": "local-lvm:vm-100-disk-0,size=200G",
                            "net0": "virtio=AA:BB:CC:DD:EE:FF,bridge=vmbr0",
                        }
                    },
                )
                return
            if self.path == "/api2/json/nodes/pve1/qemu/100/snapshot":
                self._send_json(
                    200,
                    {"data": [{"name": "current", "description": "You are here!"}]},
                )
                return
            if self.path == "/api2/json/nodes/pve1/qemu/101/status/current":
                self._send_json(200, {"data": {"pid": 1011, "qmpstatus": "running"}})
                return
            if self.path == "/api2/json/nodes/pve1/qemu/101/config":
                self._send_json(200, {"data": {"cores": 4, "memory": "8192"}})
                return
            if self.path == "/api2/json/nodes/pve1/qemu/101/snapshot":
                self._send_json(200, {"data": [{"name": "current"}]})
                return
            self._send_json(404, {"data": None})

    return ProxmoxHandler


def make_portainer_handler():
    class PortainerHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            if self.path == "/api/endpoints":
                self._send_json(200, [{"Id": 2, "Name": "local"}])
                return
            if self.path.startswith("/api/endpoints/2/docker/containers/json"):
                self._send_json(
                    200,
                    [
                        {
                            "Id": "abc123def4567890",
                            "Names": ["/demo-app"],
                            "Image": "demo:latest",
                            "State": "running",
                            "Status": "Up 5 hours (healthy)",
                            "Labels": {
                                "com.docker.compose.project": "demo",
                                "com.centurylinklabs.watchtower.enable": "true",
                            },
                            "Ports": [
                                {
                                    "IP": "0.0.0.0",
                                    "PublicPort": 8080,
                                    "PrivatePort": 80,
                                    "Type": "tcp",
                                }
                            ],
                        },
                        {
                            "Id": "watchtower-id",
                            "Names": ["/watchtower"],
                            "Image": "nickfedor/watchtower:latest",
                            "State": "running",
                            "Status": "Up 5 hours (healthy)",
                            "Labels": {"com.docker.compose.project": "watchtower"},
                            "Ports": [],
                        },
                    ],
                )
                return
            if self.path.startswith("/api/endpoints/2/docker/containers/watchtower-id/logs"):
                wt_logs = (
                    _docker_frame(
                        2,
                        '2026-12-19T23:18:19Z time=2026-12-19T15:18:19-08:00 '
                        'level=info msg="Watchtower 1.25.1 using Docker API v1.44"\n',
                    )
                    + _docker_frame(
                        2,
                        '2026-12-19T23:18:19Z time=2026-12-19T15:18:19-08:00 '
                        'level=info msg="Next scheduled run: 2026-12-20 04:00:00 PST in 12h"\n',
                    )
                    + _docker_frame(
                        2,
                        '2026-12-19T23:23:03Z time=2026-12-19T15:23:03-08:00 '
                        'level=info msg="Received HTTP API update request" path=/v1/update\n',
                    )
                    + _docker_frame(
                        2,
                        '2026-12-19T23:23:10Z time=2026-12-19T15:23:10-08:00 '
                        'level=info msg="Found new image" container=demo-app '
                        'image=demo:latest new_id=2222bbbb\n',
                    )
                    + _docker_frame(
                        2,
                        '2026-12-19T23:24:40Z time=2026-12-19T15:24:40-08:00 '
                        'level=info msg="Started new container" container=demo-app '
                        'image=demo:latest new_id=abc123def456\n',
                    )
                    + _docker_frame(
                        2,
                        '2026-12-19T23:24:45Z time=2026-12-19T15:24:45-08:00 '
                        'level=info msg="Removing image" container_name=demo-app '
                        'image_id=1111aaaa image_name=demo:latest\n',
                    )
                    + _docker_frame(
                        2,
                        '2026-12-19T23:24:49Z time=2026-12-19T15:24:49-08:00 '
                        'level=info msg="Update session completed" '
                        'failed=0 scanned=1 skipped=0 updated=1\n',
                    )
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.docker.multiplexed-stream")
                self.send_header("Content-Length", str(len(wt_logs)))
                self.end_headers()
                self.wfile.write(wt_logs)
                return
            if self.path == "/api/stacks":
                self._send_json(
                    200,
                    [
                        {
                            "Id": 1,
                            "Name": "demo",
                            "EndpointId": 2,
                            "Type": 2,
                            "Status": 1,
                            "EntryPoint": "docker-compose.yml",
                            "Env": [{"name": "API_TOKEN", "value": "stack-env-secret"}],
                        },
                        {
                            "Id": 2,
                            "Name": "inactive-demo",
                            "EndpointId": 2,
                            "Type": 2,
                            "Status": 2,
                            "EntryPoint": "docker-compose.yml",
                            "Env": [],
                        },
                    ],
                )
                return
            if self.path == "/api/stacks/1":
                self._send_json(
                    200,
                    {
                        "Id": 1,
                        "Name": "demo",
                        "EndpointId": 2,
                        "Type": 2,
                        "Status": 1,
                        "EntryPoint": "docker-compose.yml",
                        "Env": [{"name": "API_TOKEN", "value": "stack-env-secret"}],
                    },
                )
                return
            if self.path == "/api/stacks/1/file":
                compose = (
                    "services:\n"
                    "  app:\n"
                    "    image: demo:latest\n"
                    "    ports:\n"
                    "      - '8080:80'\n"
                    "    volumes:\n"
                    "      - /srv/demo:/data:ro\n"
                    "    environment:\n"
                    "      - DB_PASSWORD=supersecret\n"
                )
                self._send_json(200, {"StackFileContent": compose})
                return
            if self.path == "/api/endpoints/2/docker/containers/abc123def4567890/json":
                self._send_json(
                    200,
                    {
                        "Id": "abc123def4567890",
                        "Name": "/demo-app",
                        "State": {"Status": "running", "Health": {"Status": "healthy"}},
                        "Config": {
                            "Image": "demo:latest",
                            "Env": ["TZ=UTC", "DB_PASSWORD=supersecret"],
                            "Labels": {
                                "com.docker.compose.project": "demo",
                                "com.centurylinklabs.watchtower.enable": "true",
                            },
                        },
                        "HostConfig": {
                            "RestartPolicy": {"Name": "unless-stopped"},
                            "NetworkMode": "demo_default",
                        },
                        "NetworkSettings": {
                            "Networks": {"demo_default": {}},
                            "Ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]},
                        },
                        "Mounts": [
                            {
                                "Type": "bind",
                                "Source": "/srv/demo",
                                "Destination": "/data",
                                "Mode": "ro",
                                "RW": False,
                            }
                        ],
                    },
                )
                return
            if self.path.startswith("/api/endpoints/2/docker/containers/abc123def4567890/stats"):
                self._send_json(
                    200,
                    {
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
                        "networks": {"eth0": {"rx_bytes": 2048, "tx_bytes": 1024}},
                        "blkio_stats": {
                            "io_service_bytes_recursive": [
                                {"op": "read", "value": 4096},
                                {"op": "write", "value": 2048},
                            ]
                        },
                        "pids_stats": {"current": 9},
                    },
                )
                return
            if self.path.startswith("/api/endpoints/2/docker/containers/watchtower-id/stats"):
                self._send_json(
                    200,
                    {
                        "name": "/watchtower",
                        "cpu_stats": {
                            "cpu_usage": {"total_usage": 120_000_000},
                            "system_cpu_usage": 10_000_000_000,
                            "online_cpus": 4,
                        },
                        "precpu_stats": {
                            "cpu_usage": {"total_usage": 100_000_000},
                            "system_cpu_usage": 6_000_000_000,
                        },
                        "memory_stats": {
                            "usage": 40_000_000,
                            "limit": 1_000_000_000,
                            "stats": {"inactive_file": 5_000_000},
                        },
                        "pids_stats": {"current": 5},
                    },
                )
                return
            if self.path.startswith("/api/endpoints/2/docker/containers/abc123def4567890/logs"):
                raw = _docker_frame(1, "2026-12-19T01:00:00Z Server ready\n") + _docker_frame(
                    2, "2026-12-19T01:00:01Z Sample warning\n"
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.docker.multiplexed-stream")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return
            self._send_json(404, {"message": "not found"})

        def do_POST(self) -> None:
            if self.path.endswith(("/start", "/stop", "/restart")):
                self.send_response(204)
                self.end_headers()
                return
            self._send_json(404, {"message": "not found"})

        def do_PUT(self) -> None:
            if self.path.startswith("/api/stacks/1"):
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                assert body.get("pullImage") is True
                env_names = [e.get("name") for e in body.get("env", [])]
                assert "API_TOKEN" in env_names
                self._send_json(200, {"Id": 1, "Name": "demo"})
                return
            self._send_json(404, {"message": "not found"})

    return PortainerHandler


def make_watchtower_handler():
    class WatchtowerHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _authorized(self) -> bool:
            return self.headers.get("Authorization") == "Bearer mock-wt-token"

        def do_GET(self) -> None:
            if not self._authorized():
                self.send_response(401)
                self.end_headers()
                return
            if self.path == "/v1/metrics":
                payload = (
                    "watchtower_containers_scanned 1\n"
                    "watchtower_containers_updated 0\n"
                    "watchtower_containers_failed 0\n"
                    "watchtower_containers_skipped 0\n"
                    "watchtower_scans_total 2\n"
                    "watchtower_scans_skipped_total 0\n"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            if not self._authorized():
                self.send_response(401)
                self.end_headers()
                return
            if self.path == "/v1/update":
                self.send_response(200)
                self.end_headers()
                return
            self.send_response(404)
            self.end_headers()

    return WatchtowerHandler


def make_truenas_handler():
    class TrueNasHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            if self.path == "/api/v2.0/system/info":
                self._send_json(
                    200,
                    {
                        "version": "TrueNAS-13.0-U6.1",
                        "hostname": "nas.local",
                        "physmem": 8 * 1024**3,
                        "uptime": "100 days",
                        "loadavg": [0.2, 0.1, 0.1],
                    },
                )
                return
            if self.path == "/api/v2.0/pool":
                self._send_json(
                    200,
                    [
                        {
                            "name": "tank",
                            "status": "ONLINE",
                            "healthy": True,
                            "scan": {"function": "SCRUB", "state": "FINISHED", "errors": 0},
                        }
                    ],
                )
                return
            if self.path == "/api/v2.0/pool/dataset":
                self._send_json(
                    200,
                    [
                        {
                            "id": "tank",
                            "used": {"parsed": 750},
                            "available": {"parsed": 250},
                            "compression": {"value": "LZ4"},
                        }
                    ],
                )
                return
            if self.path == "/api/v2.0/alert/list":
                self._send_json(
                    200,
                    [
                        {
                            "id": "a1",
                            "level": "CRITICAL",
                            "dismissed": False,
                            "formatted": "Mock cert expired",
                        }
                    ],
                )
                return
            if self.path == "/api/v2.0/sharing/smb":
                self._send_json(
                    200, [{"name": "tank", "path": "/mnt/tank", "enabled": True}]
                )
                return
            self._send_json(200, [])

        def do_POST(self) -> None:
            if self.path == "/api/v2.0/reporting/get_data":
                self._send_json(
                    200,
                    [
                        {
                            "name": "memory",
                            "legend": ["memory-free_value", "memory-wired_value"],
                            "data": [[512 * 1024**2, 6 * 1024**3], [0.0, 0.0]],
                        },
                        {
                            "name": "arcsize",
                            "legend": ["cache_size-arc_value"],
                            "data": [[5 * 1024**3], [None]],
                        },
                    ],
                )
                return
            self._send_json(404, {"message": "not found"})

    return TrueNasHandler


def make_openrouter_handler():
    class OpenRouterHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if self.path == "/api/v1/key":
                self._send_json(
                    200,
                    {
                        "data": {
                            "label": "sk-or-v1-mock...001",
                            "is_management_key": False,
                            "is_provisioning_key": False,
                            "is_free_tier": False,
                            "usage": 15.0,
                            "usage_daily": 0.25,
                            "usage_weekly": 1.0,
                            "usage_monthly": 3.5,
                            "allowed_data_regions": ["global"],
                            "free_model_daily_requests": {
                                "used": 2,
                                "limit": 1000,
                                "remaining": 998,
                            },
                            "data_policy": {
                                "free_model_training_disabled": False,
                                "paid_model_training_disabled": True,
                                "zdr_required": {"openai": False},
                            },
                        }
                    },
                )
                return
            if self.path == "/api/v1/credits":
                self._send_json(200, {"data": {"total_credits": 50.0, "total_usage": 15.0}})
                return
            if self.path == "/api/v1/activity":
                self._send_json(
                    200,
                    {
                        "data": [
                            {
                                "date": "2026-12-20",
                                "model": "openai/gpt-4o-mini",
                                "provider_name": "OpenAI",
                                "usage": 0.5,
                                "requests": 10,
                                "prompt_tokens": 1200,
                                "completion_tokens": 400,
                                "reasoning_tokens": 0,
                            }
                        ]
                    },
                )
                return
            if self.path == "/api/v1/keys":
                self._send_json(
                    200,
                    {
                        "data": [
                            {
                                "name": "Mock Key",
                                "label": "sk-or-v1-mock...001",
                                "disabled": False,
                                "usage": 15.0,
                                "usage_daily": 0.25,
                                "usage_weekly": 1.0,
                                "usage_monthly": 3.5,
                                "limit": None,
                            }
                        ]
                    },
                )
                return
            self._send_json(404, {"error": "not found"})

    return OpenRouterHandler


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

    for spa_path in ("/actions/1", "/actions/app/1", "/proxies", "/containers/stacks/1", "/openrouter", "/prs"):
        with urllib.request.urlopen(f"{base_url}{spa_path}", timeout=5) as resp:
            ctype = resp.headers.get("Content-Type", "")
            body = resp.read().decode("utf-8")
            assert resp.status == 200
            assert "text/html" in ctype
            assert '<div id="root"></div>' in body

    code, health = http_json(f"{base_url}/api/health")
    assert code == 200
    for key in ("npm", "github", "proxmox", "portainer", "truenas", "openrouter"):
        assert health[key]["configured"] is True

    code, proxies = http_json(f"{base_url}/api/proxies")
    assert code == 200
    assert proxies["error"] is None
    assert len(proxies["items"]) == 1
    assert proxies["items"][0]["primary_url"] == "https://app.example.local"

    code, refreshed = http_json(f"{base_url}/api/proxies?refresh=true")
    assert code == 200
    assert refreshed["cached"] is False
    assert state.npm_token_calls == 2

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

    # NPM options + Create / Edit (preserving advanced_config) / Toggle / Delete
    code, opts = http_json(f"{base_url}/api/proxies/options")
    assert code == 200
    assert opts["certificates"][0]["id"] == 1
    assert opts["access_lists"][0]["name"] == "local"

    code, new_proxy = http_json(
        f"{base_url}/api/proxies",
        method="POST",
        payload={
            "domain_names": ["new.example.local"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.50",
            "forward_port": 9000,
            "certificate_id": 1,
            "access_list_id": 3,
            "ssl_forced": True,
            "http2_support": True,
        },
    )
    assert code == 201
    new_pid = new_proxy["id"]

    code, edited_host = http_json(
        f"{base_url}/api/proxies/1",
        method="PUT",
        payload={
            "domain_names": ["app.example.local"],
            "forward_scheme": "http",
            "forward_host": "10.0.0.10",
            "forward_port": 8081,
            "certificate_id": 1,
            "access_list_id": 0,
            "ssl_forced": True,
            "http2_support": True,
            "advanced_config": None,
        },
    )
    assert code == 200
    assert edited_host["advanced_config"] == "proxy_read_timeout 120;"

    code, dis = http_json(f"{base_url}/api/proxies/{new_pid}/disable", method="POST")
    assert code == 200 and dis["enabled"] is False
    code, ena = http_json(f"{base_url}/api/proxies/{new_pid}/enable", method="POST")
    assert code == 200 and ena["enabled"] is True
    code, deleted = http_json(f"{base_url}/api/proxies/{new_pid}", method="DELETE")
    assert code == 200 and deleted["deleted"] is True

    code, issues = http_json(f"{base_url}/api/issues?state=open")
    assert code == 200
    assert issues["error"] is None
    assert len(issues["items"]) == 1
    assert issues["items"][0]["number"] == 1

    # Multi-label AND filtering (repeated label= and comma-separated labels=)
    code, multi_hit = http_json(
        f"{base_url}/api/issues?state=open&label=area:networking&label=priority:high"
    )
    assert code == 200 and len(multi_hit["items"]) == 1 and multi_hit["items"][0]["number"] == 1

    code, multi_csv = http_json(
        f"{base_url}/api/issues?state=open&labels=area:networking,priority:high"
    )
    assert code == 200 and len(multi_csv["items"]) == 1 and multi_csv["items"][0]["number"] == 1
    assert multi_csv["items"][0]["assignees"][0]["login"] == "maintainer"

    code, multi_miss = http_json(
        f"{base_url}/api/issues?state=open&label=area:networking&label=nonexistent"
    )
    assert code == 200 and len(multi_miss["items"]) == 0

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

    # Issue detail & comments
    code, detail = http_json(f"{base_url}/api/issues/1")
    assert code == 200
    assert detail["item"]["author"] == "tester"
    assert detail["item"]["assignees"][0]["login"] == "maintainer"
    assert len(detail["comments"]) == 1
    assert detail["comments"][0]["author"] == "reviewer"

    # Multi-repo tracked Action Items
    code, trepos = http_json(f"{base_url}/api/issues/repos")
    assert code == 200
    assert len(trepos["items"]) == 1 and trepos["items"][0]["full_name"] == "test/ops"

    code, added_repo = http_json(
        f"{base_url}/api/issues/repos", method="POST", payload={"full_name": "test/app"}
    )
    assert code == 201 and added_repo["slug"] == "app"

    code, app_issues = http_json(f"{base_url}/api/issues?repo=app")
    assert code == 200 and app_issues["items"][0]["title"] == "Mock app feature"

    code, del_repo = http_json(f"{base_url}/api/issues/repos/app", method="DELETE")
    assert code == 200 and del_repo["deleted"] is True

    # Proxmox overview & details
    code, pve = http_json(f"{base_url}/api/proxmox/overview")
    assert code == 200
    assert pve["error"] is None
    assert pve["nodes"][0]["node"] == "pve1"
    assert pve["nodes"][0]["cpu_percent"] == 8.0
    assert pve["nodes"][0]["disk_temperatures"][0]["temperature_c"] == 27
    assert pve["guests"][0]["name"] == "main-server"
    assert pve["guests"][0]["memory_breakdown"]["source"] == "linux_proc"
    assert pve["guests"][0]["disk_usage"]["source"] == "linux_statvfs"
    assert 0.0 <= pve["guests"][0]["disk_usage"]["used_percent"] <= 100.0
    assert pve["guests"][1]["name"] == "truenas"
    assert pve["guests"][1]["memory_breakdown"]["source"] == "truenas_zfs"
    assert pve["guests"][1]["truenas_summary"]["pools"][0]["name"] == "tank"

    code, node_detail = http_json(f"{base_url}/api/proxmox/nodes/pve1")
    assert code == 200
    assert node_detail["storage"][0]["storage"] == "local-lvm"
    assert node_detail["networks"][0]["iface"] == "vmbr0"
    assert node_detail["disks"][0]["health"] == "PASSED"
    assert node_detail["disks"][0]["temperature_c"] == 27

    code, vm_detail = http_json(f"{base_url}/api/proxmox/nodes/pve1/qemu/100")
    assert code == 200
    assert vm_detail["bios"] == "ovmf"
    assert vm_detail["disk_usage"]["source"] == "linux_statvfs"
    assert vm_detail["disks"][0]["key"] == "scsi0"
    assert vm_detail["snapshots"] == []

    code, tn_detail = http_json(f"{base_url}/api/proxmox/nodes/pve1/qemu/101")
    assert code == 200
    assert tn_detail["truenas"]["pools"][0]["used_percent"] == 75.0
    assert tn_detail["truenas"]["critical_alerts"] == 1
    assert tn_detail["memory_breakdown"]["cached_label"] == "ZFS ARC"

    # Portainer containers, per-container URL, logs & lifecycle action
    code, ctrs = http_json(f"{base_url}/api/portainer/containers")
    assert code == 200
    assert ctrs["error"] is None
    assert ctrs["summary"]["running"] == 2
    cid = ctrs["items"][0]["id"]
    assert f"/#!/2/docker/containers/{cid}" in (ctrs["items"][0]["portainer_url"] or "")

    code, restart = http_json(f"{base_url}/api/portainer/containers/{cid}/restart", method="POST")
    assert code == 200
    assert restart["status"] == "ok"

    code, logs = http_json(f"{base_url}/api/portainer/containers/{cid}/logs?tail=50")
    assert code == 200
    assert len(logs["lines"]) == 2
    assert logs["lines"][0]["stream"] == "stdout"
    assert logs["lines"][0]["message"] == "Server ready"
    assert logs["lines"][1]["stream"] == "stderr"
    assert logs["lines"][1]["message"] == "Sample warning"

    # Portainer stacks + stack detail secret redaction + container inspect
    code, stacks = http_json(f"{base_url}/api/portainer/stacks")
    assert code == 200
    assert stacks["summary"]["total"] == 2
    assert stacks["summary"]["active"] == 1
    assert stacks["summary"]["inactive"] == 1
    assert "/#!/2/docker/stacks/demo?id=1&type=2&regular=true" in (
        stacks["items"][0]["portainer_url"] or ""
    )

    code, sdetail = http_json(f"{base_url}/api/portainer/stacks/1")
    assert code == 200
    assert "supersecret" not in sdetail["compose_content"]
    assert "stack-env-secret" not in json.dumps(sdetail["env"])
    assert sdetail["masked_secret_count"] >= 2
    assert sdetail["services"][0]["volumes"][0]["destination"] == "/data"

    code, cinsp = http_json(f"{base_url}/api/portainer/containers/{cid}/inspect")
    assert code == 200
    assert cinsp["mounts"][0]["source"] == "/srv/demo"
    assert "supersecret" not in json.dumps(cinsp["env"])

    # Per-container CPU & RAM stats (bulk + cache + refresh + single)
    code, stats_all = http_json(f"{base_url}/api/portainer/containers/stats")
    assert code == 200
    assert stats_all["configured"] is True and stats_all["error"] is None
    assert stats_all["cached"] is False
    assert stats_all["items"][cid]["cpu_percent"] == 10.0
    assert stats_all["items"][cid]["memory_used_bytes"] == 80_000_000
    assert stats_all["items"][cid]["memory_cache_bytes"] == 20_000_000
    assert stats_all["total_cpu_percent"] == 12.0
    assert stats_all["total_memory_used_bytes"] == 115_000_000

    code, stats_cached = http_json(f"{base_url}/api/portainer/containers/stats")
    assert code == 200 and stats_cached["cached"] is True

    code, stats_fresh = http_json(f"{base_url}/api/portainer/containers/stats?refresh=true")
    assert code == 200 and stats_fresh["cached"] is False

    code, stats_one = http_json(f"{base_url}/api/portainer/containers/{cid}/stats")
    assert code == 200
    assert stats_one["pids"] == 9
    assert stats_one["network_rx_bytes"] == 2048
    assert stats_one["block_write_bytes"] == 2048

    assert ctrs["items"][0]["auto_update"] is True

    code, redeploy = http_json(
        f"{base_url}/api/portainer/stacks/1/redeploy?pull_image=true", method="POST"
    )
    assert code == 200
    assert redeploy["status"] == "ok"

    code, wt_status = http_json(f"{base_url}/api/portainer/watchtower/status")
    assert code == 200
    assert wt_status["configured"] is True
    assert wt_status["reachable"] is True
    assert wt_status["version"] == "1.25.1"
    assert wt_status["next_run"] == "2026-12-20 04:00:00 PST"
    assert wt_status["metrics"]["scans_total"] == 2
    assert len(wt_status["recent_sessions"]) == 1
    assert wt_status["recent_sessions"][0]["containers"][0]["name"] == "demo-app"
    assert wt_status["recent_sessions"][0]["containers"][0]["live_state"] == "running"
    assert len(wt_status["monitored_containers"]) >= 1

    code, wt_upd = http_json(f"{base_url}/api/portainer/watchtower/update", method="POST")
    assert code == 200
    assert wt_upd["status"] == "ok"

    code, sec = http_json(f"{base_url}/api/security/overview")
    assert code == 200
    assert "posture" in sec and sec["posture"]["scored_total"] >= 1
    assert "remediation" in sec
    assert "checks" in sec and len(sec["checks"]) >= 1
    assert sec["proxy_summary"]["configured"] is True
    assert sec["proxy_summary"]["total_enabled"] >= 1

    code, or_data = http_json(f"{base_url}/api/openrouter/overview")
    assert code == 200
    assert or_data["configured"] is True
    assert or_data["management_configured"] is True
    assert or_data["error"] is None
    assert or_data["credits"]["remaining_credits"] == 35.0
    assert or_data["activity_summary"]["total_requests"] == 10
    assert len(or_data["managed_keys"]) == 1
    assert len(or_data["snapshots"]) >= 1

    code, prs = http_json(f"{base_url}/api/prs?state=open")
    assert code == 200
    assert prs["configured"] is True
    assert prs["open_total"] >= 1
    assert prs["items"][0]["checks"]["state"] == "success"
    pr_slug = prs["items"][0]["repo_slug"]
    pr_num = prs["items"][0]["number"]

    code, pr_detail = http_json(f"{base_url}/api/prs/{pr_slug}/{pr_num}")
    assert code == 200
    assert pr_detail["item"]["number"] == pr_num
    assert pr_detail["checks"]["state"] == "success"
    assert len(pr_detail["files"]) >= 1


def main() -> None:
    state = MockState()
    npm_port = int(os.environ.get("MOCK_NPM_PORT", "18101"))
    gh_port = int(os.environ.get("MOCK_GH_PORT", "18102"))
    pve_port = int(os.environ.get("MOCK_PVE_PORT", "18103"))
    port_port = int(os.environ.get("MOCK_PORTAINER_PORT", "18104"))
    tn_port = int(os.environ.get("MOCK_TRUENAS_PORT", "18105"))
    wt_port = int(os.environ.get("MOCK_WATCHTOWER_PORT", "18106"))
    or_port = int(os.environ.get("MOCK_OPENROUTER_PORT", "18107"))

    servers = [
        ThreadingHTTPServer(("127.0.0.1", npm_port), make_npm_handler(state)),
        ThreadingHTTPServer(("127.0.0.1", gh_port), make_github_handler(state)),
        ThreadingHTTPServer(("127.0.0.1", pve_port), make_proxmox_handler()),
        ThreadingHTTPServer(("127.0.0.1", port_port), make_portainer_handler()),
        ThreadingHTTPServer(("127.0.0.1", tn_port), make_truenas_handler()),
        ThreadingHTTPServer(("127.0.0.1", wt_port), make_watchtower_handler()),
        ThreadingHTTPServer(("127.0.0.1", or_port), make_openrouter_handler()),
    ]
    for srv in servers:
        threading.Thread(target=srv.serve_forever, daemon=True).start()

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
            meminfo_file = Path(tmp_ctx.name) / "meminfo"
            meminfo_file.write_text(
                "MemTotal: 16000000 kB\nMemFree: 1000000 kB\nMemAvailable: 9000000 kB\n"
                "Buffers: 500000 kB\nCached: 7000000 kB\nSReclaimable: 500000 kB\n",
                encoding="utf-8",
            )
            env = {
                **os.environ,
                "NPM_BASE_URL": f"http://127.0.0.1:{npm_port}",
                "NPM_IDENTITY": "test@example.local",
                "NPM_SECRET": "test-secret",
                "NPM_CACHE_TTL_SECONDS": "60",
                "GITHUB_API_URL": f"http://127.0.0.1:{gh_port}",
                "GITHUB_ISSUES_REPO": "test/ops",
                "GITHUB_TOKEN": "mock-token",
                "PROXMOX_HOST": f"http://127.0.0.1:{pve_port}",
                "PROXMOX_TOKEN_ID": "test@pam!ro",
                "PROXMOX_TOKEN_SECRET": "mock-pve-secret",
                "PORTAINER_URL": f"http://127.0.0.1:{port_port}",
                "PORTAINER_API_KEY": "mock-port-key",
                "TRUENAS_URL": f"http://127.0.0.1:{tn_port}",
                "TRUENAS_API_KEY": "mock-tn-key",
                "TRUENAS_PROXMOX_VMID": "101",
                "WATCHTOWER_URL": f"http://127.0.0.1:{wt_port}",
                "WATCHTOWER_HTTP_API_TOKEN": "mock-wt-token",
                "WATCHTOWER_SCHEDULE_LABEL": "Daily 4:00 AM PT",
                "OPENROUTER_API_URL": f"http://127.0.0.1:{or_port}/api/v1",
                "OPENROUTER_API_KEY": "mock-or-key",
                "OPENROUTER_MANAGEMENT_KEY": "mock-or-mgmt",
                "HOST_PROC_MEMINFO_PATH": str(meminfo_file),
                "HOST_DISK_PATH": tmp_ctx.name,
                "HOST_PROXMOX_VMID": "100",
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
        for srv in servers:
            srv.shutdown()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Integration tests FAILED: {exc}", file=sys.stderr)
        raise
