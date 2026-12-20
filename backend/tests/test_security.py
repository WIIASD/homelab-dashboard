from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import (
    ActionItem,
    ContainerSummary,
    IssueLabel,
    ProxyHost,
    SecurityActionItem,
    TrueNasAlert,
    TrueNasPool,
    TrueNasSummary,
)
from app.services.github_client import GitHubClientError
from app.services.npm_client import NpmClientError
from app.services.portainer_client import PortainerClientError
from app.services.security_audit import (
    build_posture_summary,
    build_remediation_summary,
    classify_severity,
    evaluate_container_checks,
    evaluate_dashboard_checks,
    evaluate_proxy_checks,
    evaluate_truenas_checks,
    is_security_issue,
    parse_checklist,
)
from app.services.truenas_client import TrueNasClientError
from app.services.watchtower_client import WatchtowerClientError


def _make_issue(
    number: int,
    title: str,
    *,
    state: str = "open",
    body: str = "",
    labels: list[str] | None = None,
    updated_at: str = "2026-01-02T00:00:00Z",
) -> ActionItem:
    return ActionItem(
        number=number,
        title=title,
        body=body,
        state=state,  # type: ignore[arg-type]
        html_url=f"https://github.com/owner/ops/issues/{number}",
        labels=[IssueLabel(name=name, color="d73a4a") for name in (labels or [])],
        comments=1,
        created_at="2026-01-01T00:00:00Z",
        updated_at=updated_at,
    )


def _make_proxy(
    pid: int,
    domain: str,
    *,
    enabled: bool = True,
    ssl_enabled: bool = True,
    ssl_forced: bool = True,
    block_exploits: bool = True,
    hsts_enabled: bool = False,
    access_list_id: int = 0,
    cert_days_remaining: int | None = 60,
) -> ProxyHost:
    return ProxyHost(
        id=pid,
        domain_names=[domain],
        primary_url=f"https://{domain}",
        forward_scheme="http",
        forward_host="10.0.0.10",
        forward_port=8080,
        enabled=enabled,
        ssl_enabled=ssl_enabled,
        ssl_forced=ssl_forced,
        block_exploits=block_exploits,
        hsts_enabled=hsts_enabled,
        access_list_id=access_list_id,
        cert_days_remaining=cert_days_remaining,
    )


def test_is_security_issue_and_classify_severity() -> None:
    p0 = _make_issue(1, "[P0] Patch edge proxy")
    sec_high = _make_issue(2, "Add auth", labels=["area:security", "priority:high"])
    sec_med = _make_issue(3, "Tighten headers", labels=["security", "priority:medium"])
    sec_low = _make_issue(4, "Cleanup", labels=["security", "priority:low"])
    sec_other = _make_issue(5, "Audit note", labels=["area:security"])
    non_sec = _make_issue(6, "Add dark mode", labels=["enhancement"])

    assert is_security_issue(p0) is True
    assert is_security_issue(sec_high) is True
    assert is_security_issue(non_sec) is False

    assert classify_severity(p0) == "P0"
    assert classify_severity(sec_high) == "P1"
    assert classify_severity(sec_med) == "P2"
    assert classify_severity(sec_low) == "P3"
    assert classify_severity(sec_other) == "other"


def test_parse_checklist_and_build_remediation_summary() -> None:
    body = "Intro\n- [x] Done 1\n- [X] Done 2\n* [ ] Todo 1\n- [ ] Todo 2\n"
    assert parse_checklist(body) == (2, 4)

    items = [
        SecurityActionItem(
            number=1,
            title="[P0] Open critical",
            state="open",
            severity="P0",
            repo="owner/ops",
            repo_slug="ops",
            repo_label="ops",
            is_default_repo=True,
            dashboard_path="/actions/1",
            html_url="https://github.com/owner/ops/issues/1",
            checklist_done=2,
            checklist_total=4,
            created_at="2026-01-01T00:00:00Z",
            updated_at="2026-01-02T00:00:00Z",
        ),
        SecurityActionItem(
            number=2,
            title="[P0] Closed critical",
            state="closed",
            severity="P0",
            repo="owner/ops",
            repo_slug="ops",
            repo_label="ops",
            is_default_repo=True,
            dashboard_path="/actions/2",
            html_url="https://github.com/owner/ops/issues/2",
            checklist_done=1,
            checklist_total=2,
            created_at="2026-01-01T00:00:00Z",
            updated_at="2026-01-02T00:00:00Z",
        ),
        SecurityActionItem(
            number=3,
            title="[P1] Open high",
            state="open",
            severity="P1",
            repo="owner/app",
            repo_slug="app",
            repo_label="app",
            is_default_repo=False,
            dashboard_path="/actions/app/3",
            html_url="https://github.com/owner/app/issues/3",
            checklist_done=0,
            checklist_total=0,
            created_at="2026-01-01T00:00:00Z",
            updated_at="2026-01-02T00:00:00Z",
        ),
    ]
    rem = build_remediation_summary(items)
    assert rem.total == 3
    assert rem.closed == 1
    assert rem.open == 2
    assert rem.percent == 33.3
    # Closed item counts all 2 checklist tasks done + 2 done on open item = 4/6
    assert rem.checklist_done == 4
    assert rem.checklist_total == 6
    assert rem.checklist_percent == 66.7
    tier_map = {t.tier: t for t in rem.tiers}
    assert tier_map["P0"].closed == 1 and tier_map["P0"].open == 1
    assert tier_map["P1"].open == 1
    assert "other" not in tier_map


def test_evaluate_dashboard_proxy_truenas_and_container_checks(tmp_path: Path) -> None:
    s_no_auth = Settings(data_dir=tmp_path, static_dir=tmp_path / "missing")
    checks_no_auth = evaluate_dashboard_checks(s_no_auth)
    assert {c.id: c.status for c in checks_no_auth} == {
        "dashboard-csrf": "pass",
        "dashboard-auth": "warn",
    }

    s_auth = Settings(
        data_dir=tmp_path,
        static_dir=tmp_path / "missing",
        auth_api_token="tok",
    )
    assert {c.id: c.status for c in evaluate_dashboard_checks(s_auth)} == {
        "dashboard-csrf": "pass",
        "dashboard-auth": "pass",
    }

    hosts = [
        _make_proxy(1, "ok.example.local", access_list_id=2, cert_days_remaining=55),
        _make_proxy(
            2,
            "warn.example.local",
            ssl_forced=False,
            block_exploits=False,
            cert_days_remaining=14,
        ),
        _make_proxy(3, "crit.example.local", cert_days_remaining=5),
        _make_proxy(4, "plain.example.local", ssl_enabled=False, cert_days_remaining=None),
        _make_proxy(5, "off.example.local", enabled=False, ssl_enabled=False),
    ]
    p_sum, p_checks = evaluate_proxy_checks(hosts, configured=True)
    assert p_sum.total_enabled == 4
    assert p_sum.ssl_enabled == 3
    assert p_sum.ssl_forced == 2
    assert p_sum.block_exploits == 3
    assert p_sum.with_access_list == 1
    assert p_sum.expiring_soon == 2
    p_map = {c.id: c for c in p_checks}
    assert p_map["proxy-https"].status == "warn"
    assert p_map["proxy-ssl-forced"].status == "warn"
    assert p_map["proxy-block-exploits"].status == "warn"
    assert p_map["proxy-cert-expiry"].status == "fail"
    assert p_map["proxy-access-lists"].status == "info"

    tn_sum = TrueNasSummary(
        critical_alerts=1,
        warning_alerts=1,
        alerts=[TrueNasAlert(id="1", level="CRITICAL", message="Pool degraded")],
        pools=[
            TrueNasPool(
                name="tank",
                status="DEGRADED",
                healthy=False,
                used=1,
                available=1,
                total=2,
                used_percent=50.0,
            )
        ],
    )
    tn_map = {c.id: c.status for c in evaluate_truenas_checks(tn_sum)}
    assert tn_map == {"truenas-alerts": "fail", "truenas-pools": "fail"}

    c_checks = evaluate_container_checks(
        ContainerSummary(total=5, running=4, attention=1, stopped=1),
        watchtower_configured=True,
        watchtower_reachable=True,
    )
    assert {c.id: c.status for c in c_checks} == {
        "containers-health": "warn",
        "containers-watchtower": "pass",
    }

    posture = build_posture_summary(p_checks + c_checks)
    assert posture.info == 1
    assert posture.scored_total == 6


class _StubGitHub:
    def __init__(self, by_repo: dict[str, list[ActionItem]], fail_repo: str | None = None):
        self.by_repo = by_repo
        self.fail_repo = fail_repo

    async def list_issues(self, state="all", repo=None, **_kwargs):
        if repo == self.fail_repo:
            raise GitHubClientError("API down")
        return list(self.by_repo.get(repo or "", []))


class _StubNpm:
    def __init__(self, hosts=None, error=False):
        self.hosts = hosts or []
        self.error = error

    async def list_proxy_hosts(self, refresh=False):
        if self.error:
            raise NpmClientError("NPM unreachable")
        return self.hosts, False, "2026-12-20T21:00:00Z"


class _StubTrueNas:
    def __init__(self, summary=None, error=False):
        self.summary = summary
        self.error = error

    async def get_summary(self, refresh=False):
        if self.error:
            raise TrueNasClientError("TrueNAS unreachable")
        return self.summary


class _StubPortainer:
    def __init__(self, summary=None, error=False):
        self.summary = summary or ContainerSummary()
        self.error = error

    async def list_containers(self):
        if self.error:
            raise PortainerClientError("Portainer unreachable")
        return [], self.summary, 2, "2026-12-20T21:00:00Z"


class _StubWatchtower:
    def __init__(self, error=False):
        self.error = error

    async def get_metrics(self):
        if self.error:
            raise WatchtowerClientError("Watchtower unreachable")
        return None


def test_security_overview_endpoint_multi_repo_and_partial_errors(tmp_path: Path) -> None:
    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "missing",
        github_token="tok",
        github_issues_repos=("owner/ops", "owner/app"),
        npm_base_url="https://npm.example.local",
        npm_identity="admin@example.local",
        npm_secret="secret",
        truenas_url="https://nas.example.local",
        truenas_api_key="tn-key",
        portainer_url="https://port.example.local",
        portainer_api_key="port-key",
        watchtower_url="http://wt.example.local:8080",
        watchtower_token="wt-key",
    )
    app = create_app(
        settings=settings,
        github_client=_StubGitHub(
            {
                "owner/ops": [
                    _make_issue(1, "[P0] Fix edge", body="- [x] done\n- [ ] todo"),
                    _make_issue(2, "Regular task", labels=["enhancement"]),
                ],
                "owner/app": [
                    _make_issue(7, "Add auth", state="closed", labels=["area:security"]),
                ],
            }
        ),
        npm_client=_StubNpm(hosts=[_make_proxy(1, "app.example.local")]),
        truenas_client=_StubTrueNas(
            summary=TrueNasSummary(
                pools=[
                    TrueNasPool(
                        name="tank",
                        status="ONLINE",
                        healthy=True,
                        used=10,
                        available=90,
                        total=100,
                        used_percent=10.0,
                    )
                ]
            )
        ),
        portainer_client=_StubPortainer(
            summary=ContainerSummary(total=4, running=4, attention=0, stopped=0)
        ),
        watchtower_client=_StubWatchtower(),
    )
    client = TestClient(app)
    resp = client.get("/api/security/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["github_configured"] is True
    assert data["errors"] == []
    assert data["remediation"]["total"] == 2
    assert data["remediation"]["open"] == 1
    assert data["remediation"]["closed"] == 1
    assert data["remediation"]["percent"] == 50.0
    assert data["issues"][0]["dashboard_path"] == "/actions/1"
    assert data["issues"][1]["dashboard_path"] == "/actions/app/7"
    assert data["proxy_summary"]["total_enabled"] == 1

    # Degraded integrations report errors cleanly without 500
    degraded_app = create_app(
        settings=settings,
        github_client=_StubGitHub({}, fail_repo="owner/ops"),
        npm_client=_StubNpm(error=True),
        truenas_client=_StubTrueNas(error=True),
        portainer_client=_StubPortainer(error=True),
        watchtower_client=_StubWatchtower(error=True),
    )
    d_resp = TestClient(degraded_app).get("/api/security/overview")
    assert d_resp.status_code == 200
    d_data = d_resp.json()
    assert len(d_data["errors"]) >= 4


def test_security_overview_unconfigured(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path / "data", static_dir=tmp_path / "missing")
    app = create_app(settings=settings)
    resp = TestClient(app).get("/api/security/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["github_configured"] is False
    assert data["proxy_summary"]["configured"] is False
    assert data["remediation"]["total"] == 0
    assert len(data["checks"]) == 2
