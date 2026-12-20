from __future__ import annotations

import asyncio
from datetime import datetime, timezone

from fastapi import APIRouter, Query, Request

from app.models import (
    ProxySecuritySummary,
    SecurityActionItem,
    SecurityCheck,
    SecurityOverviewResponse,
)
from app.services.github_client import GitHubClientError
from app.services.npm_client import NpmClientError
from app.services.portainer_client import PortainerClientError
from app.services.security_audit import (
    SEVERITY_ORDER,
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

router = APIRouter(prefix="/security", tags=["security"])


async def _fetch_repo_security_issues(
    github_client,
    *,
    repo_full_name: str,
    repo_slug: str,
    repo_label: str,
    is_default: bool,
) -> tuple[list[SecurityActionItem], str | None]:
    try:
        items = await github_client.list_issues(state="all", repo=repo_full_name)
    except GitHubClientError as exc:
        return [], f"GitHub ({repo_label}): {exc}"

    result: list[SecurityActionItem] = []
    for item in items:
        if not is_security_issue(item):
            continue
        severity = classify_severity(item)
        done, total = parse_checklist(item.body)
        dashboard_path = (
            f"/actions/{item.number}" if is_default else f"/actions/{repo_slug}/{item.number}"
        )
        result.append(
            SecurityActionItem(
                number=item.number,
                title=item.title,
                state=item.state,
                severity=severity,
                repo=repo_full_name,
                repo_slug=repo_slug,
                repo_label=repo_label,
                is_default_repo=is_default,
                dashboard_path=dashboard_path,
                html_url=item.html_url,
                labels=item.labels,
                comments=item.comments,
                checklist_done=done,
                checklist_total=total,
                created_at=item.created_at,
                updated_at=item.updated_at,
            )
        )
    return result, None


@router.get("/overview", response_model=SecurityOverviewResponse)
async def get_security_overview(
    request: Request,
    refresh: bool = Query(default=False, description="Bypass integration caches"),
) -> SecurityOverviewResponse:
    settings = request.app.state.settings
    store = request.app.state.metadata_store
    github_client = request.app.state.github_client
    npm_client = request.app.state.npm_client
    truenas_client = request.app.state.truenas_client
    portainer_client = request.app.state.portainer_client
    watchtower_client = request.app.state.watchtower_client

    checks: list[SecurityCheck] = evaluate_dashboard_checks(settings)
    errors: list[str] = []
    proxy_summary = ProxySecuritySummary(configured=False)
    security_issues: list[SecurityActionItem] = []

    github_configured = bool(settings.github_token)

    async def _load_github() -> list[SecurityActionItem]:
        if not github_configured:
            return []
        entries = store.list_tracked_repos()
        if not entries and settings.github_issues_repo:
            repo_name = settings.github_issues_repo
            repo_items, err = await _fetch_repo_security_issues(
                github_client,
                repo_full_name=repo_name,
                repo_slug="default",
                repo_label=repo_name.rsplit("/", 1)[-1],
                is_default=True,
            )
            if err:
                errors.append(err)
            return repo_items

        results = await asyncio.gather(
            *[
                _fetch_repo_security_issues(
                    github_client,
                    repo_full_name=entry.full_name,
                    repo_slug=entry.slug,
                    repo_label=entry.label,
                    is_default=entry.is_default,
                )
                for entry in entries
            ]
        )
        merged: list[SecurityActionItem] = []
        for repo_items, err in results:
            merged.extend(repo_items)
            if err:
                errors.append(err)
        return merged

    async def _load_proxies() -> tuple[ProxySecuritySummary, list[SecurityCheck]]:
        if not settings.npm_configured:
            return ProxySecuritySummary(configured=False), []
        try:
            hosts, _, _ = await npm_client.list_proxy_hosts(refresh=refresh)
            return evaluate_proxy_checks(hosts, configured=True)
        except NpmClientError as exc:
            errors.append(f"NPM: {exc}")
            return ProxySecuritySummary(configured=True), []

    async def _load_truenas() -> list[SecurityCheck]:
        if not settings.truenas_configured:
            return []
        try:
            summary = await truenas_client.get_summary(refresh=refresh)
            return evaluate_truenas_checks(summary)
        except TrueNasClientError as exc:
            errors.append(f"TrueNAS: {exc}")
            return []

    async def _load_containers() -> list[SecurityCheck]:
        if not settings.portainer_configured:
            return []
        try:
            _, container_summary, _, _ = await portainer_client.list_containers()
        except PortainerClientError as exc:
            errors.append(f"Portainer: {exc}")
            return []

        wt_reachable = False
        if settings.watchtower_configured:
            try:
                await watchtower_client.get_metrics()
                wt_reachable = True
            except WatchtowerClientError as exc:
                errors.append(f"Watchtower: {exc}")

        return evaluate_container_checks(
            container_summary,
            watchtower_configured=settings.watchtower_configured,
            watchtower_reachable=wt_reachable,
        )

    gh_items, (p_summary, p_checks), tn_checks, c_checks = await asyncio.gather(
        _load_github(),
        _load_proxies(),
        _load_truenas(),
        _load_containers(),
    )

    security_issues = sorted(
        gh_items,
        key=lambda item: (
            item.state == "closed",
            SEVERITY_ORDER[item.severity],
            -(
                datetime.fromisoformat(item.updated_at.replace("Z", "+00:00")).timestamp()
                if item.updated_at
                else 0.0
            ),
        ),
    )
    proxy_summary = p_summary
    checks.extend(p_checks)
    checks.extend(tn_checks)
    checks.extend(c_checks)

    return SecurityOverviewResponse(
        posture=build_posture_summary(checks),
        remediation=build_remediation_summary(security_issues),
        proxy_summary=proxy_summary,
        checks=checks,
        issues=security_issues,
        github_configured=github_configured,
        errors=errors,
        fetched_at=datetime.now(timezone.utc).isoformat(),
    )
