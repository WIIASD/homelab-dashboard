from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import Settings, load_settings
from app.db import MetadataStore
from app.routers import health, issues, portainer, proxies, proxmox, truenas
from app.services.github_client import GitHubIssuesClient
from app.services.npm_client import NpmClient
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
) -> FastAPI:
    resolved_settings = settings or load_settings()

    app = FastAPI(
        title="Homelab Dashboard API",
        version="0.2.0",
        description=(
            "Searchable Nginx Proxy Manager directory, GitHub Issues action items, "
            "Proxmox server status, and Portainer container health/logs."
        ),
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

    app.include_router(health.router, prefix="/api")
    app.include_router(proxies.router, prefix="/api")
    app.include_router(issues.router, prefix="/api")
    app.include_router(proxmox.router, prefix="/api")
    app.include_router(portainer.router, prefix="/api")
    app.include_router(truenas.router, prefix="/api")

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
