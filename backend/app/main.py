from __future__ import annotations

import hmac
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.auth import (
    CSRF_HEADER_NAME,
    MUTATING_METHODS,
    LoginRateLimiter,
    authenticate_request,
    resolve_session_secret,
    validate_csrf_origin,
)
from app.config import Settings, load_settings
from app.db import MetadataStore
from app.routers import (
    auth,
    health,
    host,
    issues,
    openrouter,
    portainer,
    proxies,
    proxmox,
    pull_requests,
    security,
    truenas,
)
from app.services.github_client import GitHubIssuesClient
from app.services.npm_client import NpmClient
from app.services.openrouter_client import OpenRouterClient
from app.services.portainer_client import PortainerClient
from app.services.proxmox_client import ProxmoxClient
from app.services.truenas_client import TrueNasClient
from app.services.watchtower_client import WatchtowerClient


def create_app(
    settings: Settings | None = None,
    npm_client: NpmClient | None = None,
    github_client: GitHubIssuesClient | None = None,
    proxmox_client: ProxmoxClient | None = None,
    portainer_client: PortainerClient | None = None,
    truenas_client: TrueNasClient | None = None,
    watchtower_client: WatchtowerClient | None = None,
    openrouter_client: OpenRouterClient | None = None,
) -> FastAPI:
    resolved_settings = settings or load_settings()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            gh_client = getattr(app_instance.state, "github_client", None)
            if gh_client is not None and hasattr(gh_client, "aclose"):
                await gh_client.aclose()

    app = FastAPI(
        title="Homelab Dashboard API",
        version="0.2.0",
        description=(
            "Searchable Nginx Proxy Manager directory, GitHub Issues action items, "
            "Proxmox server status, and Portainer container health/logs."
        ),
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.metadata_store = MetadataStore(resolved_settings.db_path)
    app.state.metadata_store.seed_tracked_repos(resolved_settings.github_issues_repos)
    app.state.npm_client = npm_client or NpmClient(resolved_settings)
    app.state.github_client = github_client or GitHubIssuesClient(resolved_settings)
    app.state.proxmox_client = proxmox_client or ProxmoxClient(resolved_settings)
    app.state.portainer_client = portainer_client or PortainerClient(resolved_settings)
    app.state.truenas_client = truenas_client or TrueNasClient(resolved_settings)
    app.state.watchtower_client = watchtower_client or WatchtowerClient(resolved_settings)
    app.state.openrouter_client = openrouter_client or OpenRouterClient(resolved_settings)
    app.state.session_secret = resolve_session_secret(resolved_settings)
    app.state.login_rate_limiter = LoginRateLimiter()

    public_api_paths = frozenset({"/api/health", "/api/auth/status"})
    auth_exempt_paths = frozenset(
        {"/api/health", "/api/auth/status", "/api/auth/login", "/api/auth/logout"}
    )
    read_only_exempt_paths = frozenset({"/api/auth/login", "/api/auth/logout"})

    @app.middleware("http")
    async def security_middleware(request: Request, call_next):
        path = request.url.path
        if not path.startswith("/api/") and path != "/api":
            return await call_next(request)

        if request.method == "GET" and path in public_api_paths:
            return await call_next(request)

        settings_obj: Settings = app.state.settings
        authenticated, username, auth_method, csrf_token = authenticate_request(
            request, settings_obj, app.state.session_secret
        )
        request.state.authenticated = authenticated
        request.state.auth_username = username
        request.state.auth_method = auth_method
        request.state.csrf_token = csrf_token

        if settings_obj.auth_enabled and path not in auth_exempt_paths and not authenticated:
            return JSONResponse(status_code=401, content={"detail": "Authentication required"})

        if request.method in MUTATING_METHODS:
            if auth_method != "bearer":
                origin_error = validate_csrf_origin(request, settings_obj.csrf_trusted_origins)
                if origin_error:
                    return JSONResponse(status_code=403, content={"detail": origin_error})

                if auth_method == "session" and path != "/api/auth/login":
                    provided_csrf = request.headers.get(CSRF_HEADER_NAME) or ""
                    if not csrf_token or not hmac.compare_digest(
                        provided_csrf.encode("utf-8"),
                        csrf_token.encode("utf-8"),
                    ):
                        return JSONResponse(
                            status_code=403,
                            content={"detail": "Invalid or missing CSRF token"},
                        )

            if settings_obj.read_only and path not in read_only_exempt_paths:
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Dashboard is running in read-only mode"},
                )

        return await call_next(request)

    app.include_router(auth.router, prefix="/api")
    app.include_router(health.router, prefix="/api")
    app.include_router(host.router, prefix="/api")
    app.include_router(proxies.router, prefix="/api")
    app.include_router(issues.router, prefix="/api")
    app.include_router(pull_requests.router, prefix="/api")
    app.include_router(proxmox.router, prefix="/api")
    app.include_router(portainer.router, prefix="/api")
    app.include_router(truenas.router, prefix="/api")
    app.include_router(security.router, prefix="/api")
    app.include_router(openrouter.router, prefix="/api")

    static_dir: Path = resolved_settings.static_dir
    index_file = static_dir / "index.html"
    assets_dir = static_dir / "assets"

    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    if index_file.is_file():
        resolved_static = static_dir.resolve()

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")
            if full_path:
                candidate = (static_dir / full_path).resolve()
                try:
                    candidate.relative_to(resolved_static)
                except ValueError as exc:
                    raise HTTPException(status_code=404, detail="Not found") from exc
                if candidate.is_file():
                    return FileResponse(str(candidate))
            return FileResponse(str(index_file))

    return app


app = create_app()
