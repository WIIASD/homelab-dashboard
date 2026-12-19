from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request, status

from app.models import (
    ProxyDeleteResponse,
    ProxyHost,
    ProxyHostWriteRequest,
    ProxyListResponse,
    ProxyMetadata,
    ProxyMetadataUpdate,
    ProxyOptionsResponse,
    ProxyToggleResponse,
)
from app.services.npm_client import NpmClientError

router = APIRouter(prefix="/proxies", tags=["proxies"])


def _merge_metadata(host: ProxyHost, meta: ProxyMetadata | None) -> ProxyHost:
    if meta is None:
        return host
    return host.model_copy(
        update={
            "pinned": meta.pinned,
            "display_name": meta.display_name,
            "category": meta.category,
            "notes": meta.notes,
        }
    )


@router.get("", response_model=ProxyListResponse)
async def list_proxies(
    request: Request,
    refresh: bool = Query(default=False, description="Bypass cache and fetch fresh data from NPM"),
) -> ProxyListResponse:
    settings = request.app.state.settings
    npm_client = request.app.state.npm_client
    store = request.app.state.metadata_store

    if not settings.npm_configured:
        return ProxyListResponse(
            items=[],
            cached=False,
            fetched_at=None,
            configured=False,
            error="Nginx Proxy Manager is not configured. Set NPM_BASE_URL and credentials.",
        )

    try:
        hosts, cached, fetched_at = await npm_client.list_proxy_hosts(refresh=refresh)
    except NpmClientError as exc:
        return ProxyListResponse(
            items=[],
            cached=False,
            fetched_at=None,
            configured=True,
            error=str(exc),
        )

    metadata_map = store.get_all_metadata()
    merged = [_merge_metadata(host, metadata_map.get(host.id)) for host in hosts]
    merged.sort(
        key=lambda h: (
            not h.pinned,
            (h.display_name or (h.domain_names[0] if h.domain_names else "")).lower(),
        )
    )

    return ProxyListResponse(
        items=merged,
        cached=cached,
        fetched_at=fetched_at,
        configured=True,
        error=None,
    )


@router.get("/options", response_model=ProxyOptionsResponse)
async def get_proxy_options(request: Request) -> ProxyOptionsResponse:
    settings = request.app.state.settings
    npm_client = request.app.state.npm_client
    if not settings.npm_configured:
        return ProxyOptionsResponse(
            certificates=[],
            access_lists=[],
            configured=False,
            error="Nginx Proxy Manager is not configured.",
        )
    try:
        certs, acls = await npm_client.get_options()
    except NpmClientError as exc:
        return ProxyOptionsResponse(
            certificates=[],
            access_lists=[],
            configured=True,
            error=str(exc),
        )
    return ProxyOptionsResponse(
        certificates=certs,
        access_lists=acls,
        configured=True,
        error=None,
    )


@router.post("", response_model=ProxyHost, status_code=status.HTTP_201_CREATED)
async def create_proxy(payload: ProxyHostWriteRequest, request: Request) -> ProxyHost:
    npm_client = request.app.state.npm_client
    store = request.app.state.metadata_store
    try:
        host = await npm_client.create_proxy_host(payload)
    except NpmClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return _merge_metadata(host, store.get_metadata(host.id))


@router.put("/{proxy_id}", response_model=ProxyHost)
async def update_proxy(
    proxy_id: int,
    payload: ProxyHostWriteRequest,
    request: Request,
) -> ProxyHost:
    npm_client = request.app.state.npm_client
    store = request.app.state.metadata_store
    try:
        host = await npm_client.update_proxy_host(proxy_id, payload)
    except NpmClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return _merge_metadata(host, store.get_metadata(proxy_id))


@router.post("/{proxy_id}/enable", response_model=ProxyToggleResponse)
async def enable_proxy(proxy_id: int, request: Request) -> ProxyToggleResponse:
    npm_client = request.app.state.npm_client
    try:
        enabled = await npm_client.set_proxy_host_enabled(proxy_id, True)
    except NpmClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return ProxyToggleResponse(id=proxy_id, enabled=enabled)


@router.post("/{proxy_id}/disable", response_model=ProxyToggleResponse)
async def disable_proxy(proxy_id: int, request: Request) -> ProxyToggleResponse:
    npm_client = request.app.state.npm_client
    try:
        enabled = await npm_client.set_proxy_host_enabled(proxy_id, False)
    except NpmClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return ProxyToggleResponse(id=proxy_id, enabled=enabled)


@router.delete("/{proxy_id}", response_model=ProxyDeleteResponse)
async def delete_proxy(proxy_id: int, request: Request) -> ProxyDeleteResponse:
    npm_client = request.app.state.npm_client
    store = request.app.state.metadata_store
    try:
        await npm_client.delete_proxy_host(proxy_id)
    except NpmClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    store.delete_metadata(proxy_id)
    return ProxyDeleteResponse(id=proxy_id, deleted=True)


@router.patch("/{proxy_id}/meta", response_model=ProxyMetadata)
async def update_proxy_metadata(
    proxy_id: int,
    payload: ProxyMetadataUpdate,
    request: Request,
) -> ProxyMetadata:
    store = request.app.state.metadata_store
    return store.upsert_metadata(proxy_id, payload)
