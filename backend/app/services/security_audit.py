from __future__ import annotations

import re

from app.config import Settings
from app.models import (
    ActionItem,
    ContainerSummary,
    ProxyHost,
    ProxySecuritySummary,
    SecurityActionItem,
    SecurityCheck,
    SecurityPostureSummary,
    SecurityRemediationSummary,
    SecuritySeverity,
    SecurityTierProgress,
    TrueNasSummary,
)

_TITLE_SEVERITY_RE = re.compile(r"\[(P[0-3])\]", re.IGNORECASE)
_TITLE_PREFIX_RE = re.compile(r"^\[P[0-3]\]", re.IGNORECASE)
_CHECKLIST_ITEM_RE = re.compile(r"^\s*[-*]\s+\[([ xX])\]\s+")

_TIER_LABELS: dict[SecuritySeverity, str] = {
    "P0": "P0 Critical",
    "P1": "P1 High",
    "P2": "P2 Medium",
    "P3": "P3 Low",
    "other": "Other",
}

SEVERITY_ORDER: dict[SecuritySeverity, int] = {
    "P0": 0,
    "P1": 1,
    "P2": 2,
    "P3": 3,
    "other": 4,
}


def is_security_issue(item: ActionItem) -> bool:
    """Return True if an issue carries a security label or starts with [P0]-[P3]."""
    if _TITLE_PREFIX_RE.match(item.title.strip()):
        return True
    return any("security" in lbl.name.lower() for lbl in item.labels)


def classify_severity(item: ActionItem) -> SecuritySeverity:
    """Classify an issue's security severity from title tag first, then labels."""
    match = _TITLE_SEVERITY_RE.search(item.title)
    if match:
        tier = match.group(1).upper()
        if tier in ("P0", "P1", "P2", "P3"):
            return tier  # type: ignore[return-value]

    label_names = {lbl.name.strip().lower() for lbl in item.labels}
    if label_names & {"priority:critical", "severity:critical"}:
        return "P0"
    if label_names & {"priority:high", "severity:high"}:
        return "P1"
    if label_names & {"priority:medium", "severity:medium"}:
        return "P2"
    if label_names & {"priority:low", "severity:low"}:
        return "P3"
    return "other"


def parse_checklist(body: str) -> tuple[int, int]:
    """Count completed and total markdown checklist items in an issue body."""
    done = 0
    total = 0
    for line in (body or "").splitlines():
        match = _CHECKLIST_ITEM_RE.match(line)
        if not match:
            continue
        total += 1
        if match.group(1).lower() == "x":
            done += 1
    return done, total


def build_remediation_summary(items: list[SecurityActionItem]) -> SecurityRemediationSummary:
    """Aggregate issue closure and checklist completion across severity tiers."""
    total = len(items)
    closed = sum(1 for item in items if item.state == "closed")
    open_count = total - closed
    percent = round((closed / total) * 100.0, 1) if total > 0 else 0.0

    checklist_total = 0
    checklist_done = 0
    for item in items:
        if item.checklist_total <= 0:
            continue
        checklist_total += item.checklist_total
        if item.state == "closed":
            checklist_done += item.checklist_total
        else:
            checklist_done += item.checklist_done
    checklist_percent = (
        round((checklist_done / checklist_total) * 100.0, 1) if checklist_total > 0 else 0.0
    )

    tier_keys: list[SecuritySeverity] = ["P0", "P1", "P2", "P3"]
    if any(item.severity == "other" for item in items):
        tier_keys.append("other")

    tiers: list[SecurityTierProgress] = []
    for key in tier_keys:
        bucket = [item for item in items if item.severity == key]
        b_total = len(bucket)
        b_closed = sum(1 for item in bucket if item.state == "closed")
        b_open = b_total - b_closed
        b_percent = round((b_closed / b_total) * 100.0, 1) if b_total > 0 else 0.0
        tiers.append(
            SecurityTierProgress(
                tier=key,
                label=_TIER_LABELS[key],
                total=b_total,
                open=b_open,
                closed=b_closed,
                percent=b_percent,
            )
        )

    return SecurityRemediationSummary(
        total=total,
        open=open_count,
        closed=closed,
        percent=percent,
        checklist_done=checklist_done,
        checklist_total=checklist_total,
        checklist_percent=checklist_percent,
        tiers=tiers,
    )


def evaluate_dashboard_checks(settings: Settings) -> list[SecurityCheck]:
    """Evaluate security controls on the dashboard itself."""
    checks: list[SecurityCheck] = [
        SecurityCheck(
            id="dashboard-csrf",
            category="dashboard",
            title="CSRF Origin Protection",
            status="pass",
            summary="Always-on Origin, Referer, and Sec-Fetch-Site validation active.",
            detail="State-mutating API requests also require X-CSRF-Token for session auth.",
        ),
    ]
    if settings.auth_enabled:
        checks.append(
            SecurityCheck(
                id="dashboard-auth",
                category="dashboard",
                title="Dashboard Authentication",
                status="pass",
                summary="Authentication is enabled for dashboard API access.",
                detail="Read-only mode active." if settings.read_only else None,
            )
        )
    else:
        checks.append(
            SecurityCheck(
                id="dashboard-auth",
                category="dashboard",
                title="Dashboard Authentication",
                status="warn",
                summary="Authentication is disabled (LAN/VPN trust mode).",
                detail=(
                    "Configure DASHBOARD_AUTH_ENV_FILE or DASHBOARD_AUTH_* variables "
                    "to require sign-in."
                ),
            )
        )
    return checks


def _primary_domain(host: ProxyHost) -> str:
    if host.domain_names:
        return host.domain_names[0]
    return host.display_name or f"proxy-{host.id}"


def evaluate_proxy_checks(
    hosts: list[ProxyHost],
    configured: bool,
) -> tuple[ProxySecuritySummary, list[SecurityCheck]]:
    """Evaluate TLS, SSL redirect, exploit blocking, expiry, and ACL posture across proxies."""
    if not configured:
        return ProxySecuritySummary(configured=False), []

    enabled = [h for h in hosts if h.enabled]
    total = len(enabled)
    ssl_hosts = [h for h in enabled if h.ssl_enabled]
    no_ssl_domains = [_primary_domain(h) for h in enabled if not h.ssl_enabled]
    no_force_domains = [_primary_domain(h) for h in ssl_hosts if not h.ssl_forced]
    no_exploit_domains = [_primary_domain(h) for h in enabled if not h.block_exploits]
    hsts_count = sum(1 for h in enabled if h.hsts_enabled)
    acl_count = sum(1 for h in enabled if h.access_list_id and h.access_list_id > 0)

    expiring_critical: list[str] = []
    expiring_warn: list[str] = []
    for h in ssl_hosts:
        days = h.cert_days_remaining
        if days is None:
            continue
        label = f"{_primary_domain(h)} ({days}d)"
        if days <= 7:
            expiring_critical.append(label)
        elif days <= 21:
            expiring_warn.append(label)

    summary = ProxySecuritySummary(
        configured=True,
        total_enabled=total,
        ssl_enabled=len(ssl_hosts),
        ssl_forced=sum(1 for h in ssl_hosts if h.ssl_forced),
        hsts_enabled=hsts_count,
        block_exploits=sum(1 for h in enabled if h.block_exploits),
        with_access_list=acl_count,
        expiring_soon=len(expiring_critical) + len(expiring_warn),
    )

    checks: list[SecurityCheck] = [
        SecurityCheck(
            id="proxy-https",
            category="proxies",
            title="HTTPS Coverage",
            status="pass" if not no_ssl_domains else "warn",
            summary=f"{len(ssl_hosts)}/{total} enabled proxies use TLS certificates.",
            affected_items=no_ssl_domains,
            action_path="/proxies",
            action_label="Open Proxies",
        ),
        SecurityCheck(
            id="proxy-ssl-forced",
            category="proxies",
            title="Force SSL Redirects",
            status="pass" if not no_force_domains else "warn",
            summary=(
                f"{summary.ssl_forced}/{len(ssl_hosts)} HTTPS proxies force HTTP → HTTPS."
                if ssl_hosts
                else "No HTTPS proxies configured."
            ),
            affected_items=no_force_domains,
            action_path="/proxies",
            action_label="Open Proxies",
        ),
        SecurityCheck(
            id="proxy-block-exploits",
            category="proxies",
            title="Exploit Blocking",
            status="pass" if not no_exploit_domains else "warn",
            summary=f"{summary.block_exploits}/{total} enabled proxies block common exploits.",
            affected_items=no_exploit_domains,
            action_path="/proxies",
            action_label="Open Proxies",
        ),
    ]

    if expiring_critical:
        cert_status = "fail"
        cert_summary = (
            f"{len(expiring_critical)} certificate(s) expire within 7 days "
            f"({len(expiring_warn)} more within 21 days)."
        )
    elif expiring_warn:
        cert_status = "warn"
        cert_summary = f"{len(expiring_warn)} certificate(s) expire within 21 days."
    else:
        cert_status = "pass"
        cert_summary = "All TLS certificates have more than 21 days remaining."

    checks.append(
        SecurityCheck(
            id="proxy-cert-expiry",
            category="proxies",
            title="TLS Certificate Expiry",
            status=cert_status,
            summary=cert_summary,
            affected_items=expiring_critical + expiring_warn,
            action_path="/proxies",
            action_label="Open Proxies",
        )
    )

    checks.append(
        SecurityCheck(
            id="proxy-access-lists",
            category="proxies",
            title="Access List Coverage",
            status="info",
            summary=f"{acl_count}/{total} enabled proxies restrict access with an access list.",
            detail="Internal services typically use LAN/VPN allowlists.",
            action_path="/proxies",
            action_label="Open Proxies",
        )
    )

    return summary, checks


def evaluate_truenas_checks(summary: TrueNasSummary) -> list[SecurityCheck]:
    """Evaluate TrueNAS alerts and storage pool health."""
    alert_items = [a.message for a in summary.alerts[:3] if a.message]
    if summary.critical_alerts > 0:
        alert_status = "fail"
        alert_summary = (
            f"{summary.critical_alerts} critical alert(s) and "
            f"{summary.warning_alerts} warning alert(s) active."
        )
    elif summary.warning_alerts > 0:
        alert_status = "warn"
        alert_summary = f"{summary.warning_alerts} warning alert(s) active on storage host."
    else:
        alert_status = "pass"
        alert_summary = "No active warning or critical storage alerts."

    unhealthy_pools = [f"{p.name} ({p.status})" for p in summary.pools if not p.healthy]
    pool_status = "fail" if unhealthy_pools else "pass"
    pool_summary = (
        f"{len(unhealthy_pools)}/{len(summary.pools)} storage pool(s) degraded or unhealthy."
        if unhealthy_pools
        else f"All {len(summary.pools)} storage pool(s) healthy."
    )

    return [
        SecurityCheck(
            id="truenas-alerts",
            category="storage",
            title="Storage Alerts",
            status=alert_status,
            summary=alert_summary,
            affected_items=alert_items,
            action_path="/",
            action_label="Server Status",
        ),
        SecurityCheck(
            id="truenas-pools",
            category="storage",
            title="Storage Pool Health",
            status=pool_status,
            summary=pool_summary,
            affected_items=unhealthy_pools,
            action_path="/",
            action_label="Server Status",
        ),
    ]


def evaluate_container_checks(
    summary: ContainerSummary,
    *,
    watchtower_configured: bool,
    watchtower_reachable: bool,
) -> list[SecurityCheck]:
    """Evaluate container health and automated image patching status."""
    checks: list[SecurityCheck] = [
        SecurityCheck(
            id="containers-health",
            category="containers",
            title="Container Health",
            status="warn" if summary.attention > 0 else "pass",
            summary=(
                f"{summary.attention} container(s) need attention ({summary.running} running)."
                if summary.attention > 0
                else f"All {summary.running} running containers are healthy."
            ),
            action_path="/containers",
            action_label="Open Containers",
        )
    ]

    if not watchtower_configured:
        checks.append(
            SecurityCheck(
                id="containers-watchtower",
                category="containers",
                title="Automated Image Patching",
                status="info",
                summary="Watchtower HTTP API is not configured.",
                action_path="/containers",
                action_label="Open Containers",
            )
        )
    elif watchtower_reachable:
        checks.append(
            SecurityCheck(
                id="containers-watchtower",
                category="containers",
                title="Automated Image Patching",
                status="pass",
                summary="Watchtower is reachable for automated container updates.",
                action_path="/containers",
                action_label="Open Containers",
            )
        )
    else:
        checks.append(
            SecurityCheck(
                id="containers-watchtower",
                category="containers",
                title="Automated Image Patching",
                status="warn",
                summary="Watchtower is configured but currently unreachable.",
                action_path="/containers",
                action_label="Open Containers",
            )
        )

    return checks


def build_posture_summary(checks: list[SecurityCheck]) -> SecurityPostureSummary:
    """Compute overall live posture counts and passing percentage."""
    passed = sum(1 for c in checks if c.status == "pass")
    warn = sum(1 for c in checks if c.status == "warn")
    fail = sum(1 for c in checks if c.status == "fail")
    info = sum(1 for c in checks if c.status == "info")
    scored_total = passed + warn + fail
    percent = round((passed / scored_total) * 100.0, 1) if scored_total > 0 else 0.0
    return SecurityPostureSummary(
        passed=passed,
        warn=warn,
        fail=fail,
        info=info,
        scored_total=scored_total,
        percent=percent,
    )
