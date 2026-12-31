from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping
from urllib.parse import urlsplit


def parse_env_file(path: str | Path | None) -> dict[str, str]:
    """Parse a shell-style .env file without executing it."""
    if not path:
        return {}
    file_path = Path(path)
    if not file_path.is_file():
        return {}

    values: dict[str, str] = {}
    for raw_line in file_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if not key:
            continue
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        elif " #" in val:
            val = val.split(" #", 1)[0].strip()
        values[key] = val
    return values


def _first_value(sources: list[Mapping[str, str]], keys: tuple[str, ...]) -> str | None:
    for source in sources:
        for key in keys:
            val = source.get(key)
            if val is not None and val.strip() != "":
                return val.strip()
    return None


def _parse_bool(val: str | None, default: bool = True) -> bool:
    if val is None:
        return default
    return val.strip().lower() not in ("0", "false", "no", "off")


def _parse_optional_bool(val: str | None) -> bool | None:
    if val is None or val.strip() == "":
        return None
    lowered = val.strip().lower()
    if lowered in ("1", "true", "yes", "on"):
        return True
    if lowered in ("0", "false", "no", "off"):
        return False
    return None


def _normalize_origin_value(raw: str) -> str | None:
    candidate = raw.strip()
    if not candidate or candidate.lower() == "null":
        return None
    parts = urlsplit(candidate)
    scheme = parts.scheme.lower()
    if scheme not in ("http", "https") or not parts.hostname:
        return None
    host = parts.hostname.lower()
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    try:
        port = parts.port
    except ValueError:
        return None
    if port is None or (scheme == "http" and port == 80) or (scheme == "https" and port == 443):
        return f"{scheme}://{host}"
    return f"{scheme}://{host}:{port}"


def _parse_int(val: str | None, default: int, minimum: int = 0) -> int:
    if val is None:
        return default
    try:
        return max(minimum, int(val))
    except ValueError:
        return default


def _parse_optional_int(val: str | None) -> int | None:
    if val is None:
        return None
    try:
        return int(val)
    except ValueError:
        return None


def _clean_secret(val: str | None) -> str | None:
    if not val or val == "REPLACE_ME":
        return None
    return val


def _strip_suffix(url: str | None, suffix: str) -> str | None:
    if not url:
        return None
    normalized = url.strip().rstrip("/")
    if normalized.endswith(suffix):
        normalized = normalized[: -len(suffix)].rstrip("/")
    return normalized or None


def normalize_npm_base_url(url: str | None) -> str | None:
    return _strip_suffix(url, "/api")


def normalize_proxmox_base_url(url: str | None) -> str | None:
    return _strip_suffix(url, "/api2/json")


def normalize_portainer_base_url(url: str | None) -> str | None:
    return _strip_suffix(url, "/api")


def normalize_truenas_base_url(url: str | None) -> str | None:
    return _strip_suffix(url, "/api/v2.0")


def _resolve_verify_ssl(
    sources: list[Mapping[str, str]], insecure_key: str, verify_key: str
) -> bool:
    insecure_flag = _first_value(sources, (insecure_key,))
    if insecure_flag is not None and insecure_flag.lower() in ("1", "true", "yes", "on"):
        return False
    return _parse_bool(_first_value(sources, (verify_key,)), default=True)


@dataclass(frozen=True)
class Settings:
    npm_base_url: str | None = None
    npm_identity: str | None = None
    npm_secret: str | None = None
    npm_token: str | None = None
    npm_verify_ssl: bool = True
    npm_cache_ttl_seconds: int = 60

    github_token: str | None = None
    github_notifications_token: str | None = None
    github_api_url: str = "https://api.github.com"
    github_issues_repo: str | None = None
    github_issues_repos: tuple[str, ...] = ()

    proxmox_url: str | None = None
    proxmox_token_id: str | None = None
    proxmox_token_secret: str | None = None
    proxmox_verify_ssl: bool = True
    proxmox_web_url: str | None = None
    proxmox_cache_ttl_seconds: int = 15

    portainer_url: str | None = None
    portainer_api_key: str | None = None
    portainer_endpoint_id: int | None = None
    portainer_verify_ssl: bool = True
    portainer_web_url: str | None = None
    portainer_stats_cache_ttl_seconds: int = 15

    truenas_url: str | None = None
    truenas_api_key: str | None = None
    truenas_verify_ssl: bool = True
    truenas_web_url: str | None = None
    truenas_proxmox_vmid: int | None = None
    truenas_cache_ttl_seconds: int = 30

    host_proc_meminfo_path: Path | None = None
    host_disk_path: Path | None = None
    host_proxmox_vmid: int | None = None
    host_systemd_status_path: Path | None = None
    host_systemd_stale_seconds: int = 300

    watchtower_url: str | None = None
    watchtower_token: str | None = None
    watchtower_verify_ssl: bool = True
    watchtower_schedule: str | None = None

    openrouter_api_url: str = "https://openrouter.ai/api/v1"
    openrouter_api_key: str | None = None
    openrouter_management_key: str | None = None
    openrouter_cache_ttl_seconds: int = 60
    openrouter_web_url: str = "https://openrouter.ai/activity"

    auth_username: str = "admin"
    auth_password: str | None = None
    auth_password_hash: str | None = None
    auth_api_token: str | None = None
    auth_trusted_header: str | None = None
    auth_session_secret: str | None = None
    auth_session_ttl_seconds: int = 604800
    auth_cookie_secure: bool | None = None
    read_only: bool = False
    csrf_trusted_origins: tuple[str, ...] = ()

    data_dir: Path = Path("./data")
    static_dir: Path = Path("/app/static")

    @property
    def npm_configured(self) -> bool:
        has_auth = bool(self.npm_token) or (bool(self.npm_identity) and bool(self.npm_secret))
        return bool(self.npm_base_url) and has_auth

    @property
    def github_configured(self) -> bool:
        return bool(self.github_token) and bool(
            self.github_issues_repo or self.github_issues_repos
        )

    @property
    def github_notifications_configured(self) -> bool:
        return bool(self.github_notifications_token)

    @property
    def proxmox_configured(self) -> bool:
        return (
            bool(self.proxmox_url)
            and bool(self.proxmox_token_id)
            and bool(self.proxmox_token_secret)
        )

    @property
    def portainer_configured(self) -> bool:
        return bool(self.portainer_url) and bool(self.portainer_api_key)

    @property
    def truenas_configured(self) -> bool:
        return bool(self.truenas_url) and bool(self.truenas_api_key)

    @property
    def watchtower_configured(self) -> bool:
        return bool(self.watchtower_url) and bool(self.watchtower_token)

    @property
    def openrouter_configured(self) -> bool:
        return bool(self.openrouter_api_key or self.openrouter_management_key)

    @property
    def openrouter_management_configured(self) -> bool:
        return bool(self.openrouter_management_key)

    @property
    def host_systemd_configured(self) -> bool:
        return self.host_systemd_status_path is not None

    @property
    def auth_password_configured(self) -> bool:
        return bool(self.auth_password or self.auth_password_hash)

    @property
    def auth_enabled(self) -> bool:
        return (
            self.auth_password_configured
            or bool(self.auth_api_token)
            or bool(self.auth_trusted_header)
        )

    @property
    def db_path(self) -> Path:
        return self.data_dir / "dashboard.db"

    def summary(self) -> dict:
        """Safe non-secret status summary for health checks and diagnostics."""
        return {
            "npm": {
                "configured": self.npm_configured,
                "base_url": self.npm_base_url,
            },
            "github": {
                "configured": self.github_configured,
                "repo": self.github_issues_repo,
                "notifications_sync_configured": self.github_notifications_configured,
            },
            "proxmox": {
                "configured": self.proxmox_configured,
                "base_url": self.proxmox_url,
                "web_url": self.proxmox_web_url or self.proxmox_url,
            },
            "portainer": {
                "configured": self.portainer_configured,
                "base_url": self.portainer_url,
                "web_url": self.portainer_web_url or self.portainer_url,
            },
            "truenas": {
                "configured": self.truenas_configured,
                "base_url": self.truenas_url,
                "web_url": self.truenas_web_url or self.truenas_url,
            },
            "watchtower": {
                "configured": self.watchtower_configured,
                "base_url": self.watchtower_url,
            },
            "openrouter": {
                "configured": self.openrouter_configured,
                "management_configured": self.openrouter_management_configured,
                "web_url": self.openrouter_web_url,
            },
            "host_systemd": {
                "configured": self.host_systemd_configured,
            },
        }


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    environ = os.environ if env is None else env
    npm_file_vars = parse_env_file(environ.get("NPM_ENV_FILE"))
    github_file_vars = parse_env_file(environ.get("GITHUB_ENV_FILE"))
    github_notifications_file_vars = parse_env_file(environ.get("GITHUB_NOTIFICATIONS_ENV_FILE"))
    proxmox_file_vars = parse_env_file(environ.get("PROXMOX_ENV_FILE"))
    portainer_file_vars = parse_env_file(environ.get("PORTAINER_ENV_FILE"))
    truenas_file_vars = parse_env_file(environ.get("TRUENAS_ENV_FILE"))
    watchtower_file_vars = parse_env_file(environ.get("WATCHTOWER_ENV_FILE"))
    openrouter_file_vars = parse_env_file(environ.get("OPENROUTER_ENV_FILE"))
    auth_file_vars = parse_env_file(environ.get("DASHBOARD_AUTH_ENV_FILE"))

    npm_sources: list[Mapping[str, str]] = [environ, npm_file_vars]
    github_sources: list[Mapping[str, str]] = [environ, github_file_vars]
    github_notifications_sources: list[Mapping[str, str]] = [
        environ,
        github_notifications_file_vars,
        github_file_vars,
    ]
    proxmox_sources: list[Mapping[str, str]] = [environ, proxmox_file_vars]
    portainer_sources: list[Mapping[str, str]] = [environ, portainer_file_vars]
    truenas_sources: list[Mapping[str, str]] = [environ, truenas_file_vars]
    watchtower_sources: list[Mapping[str, str]] = [environ, watchtower_file_vars]
    openrouter_sources: list[Mapping[str, str]] = [environ, openrouter_file_vars]
    auth_sources: list[Mapping[str, str]] = [environ, auth_file_vars]

    npm_base_url = normalize_npm_base_url(
        _first_value(npm_sources, ("NPM_BASE_URL", "NPM_URL", "NPM_API_URL", "NPM_HOST"))
    )
    npm_identity = _first_value(
        npm_sources, ("NPM_IDENTITY", "NPM_EMAIL", "NPM_USERNAME", "NPM_USER")
    )
    npm_secret = _first_value(npm_sources, ("NPM_SECRET", "NPM_PASSWORD", "NPM_PASS"))
    npm_token = _clean_secret(_first_value(npm_sources, ("NPM_TOKEN", "NPM_API_TOKEN")))
    npm_verify_ssl = _resolve_verify_ssl(npm_sources, "NPM_INSECURE", "NPM_VERIFY_SSL")
    npm_cache_ttl_seconds = _parse_int(
        _first_value(npm_sources, ("NPM_CACHE_TTL_SECONDS",)), default=60
    )

    github_token = _clean_secret(_first_value(github_sources, ("GITHUB_TOKEN", "GH_TOKEN")))
    github_notifications_token = _clean_secret(
        _first_value(
            github_notifications_sources,
            ("GITHUB_NOTIFICATIONS_TOKEN", "GH_NOTIFICATIONS_TOKEN"),
        )
    )
    github_api_url = (
        _first_value(github_sources, ("GITHUB_API_URL",)) or "https://api.github.com"
    ).rstrip("/")
    github_issues_repo = _first_value(github_sources, ("GITHUB_ISSUES_REPO",))
    repos_raw = _first_value(github_sources, ("GITHUB_ISSUES_REPOS",)) or ""
    combined_repos: list[str] = []
    seen_repos: set[str] = set()
    for candidate in ([github_issues_repo] if github_issues_repo else []) + [
        part.strip() for part in repos_raw.split(",")
    ]:
        if not candidate:
            continue
        key = candidate.lower()
        if key not in seen_repos:
            seen_repos.add(key)
            combined_repos.append(candidate)
    if not github_issues_repo and combined_repos:
        github_issues_repo = combined_repos[0]
    github_issues_repos = tuple(combined_repos)

    proxmox_url = normalize_proxmox_base_url(
        _first_value(proxmox_sources, ("PROXMOX_HOST", "PROXMOX_URL", "PROXMOX_BASE_URL"))
    )
    proxmox_token_id = _first_value(proxmox_sources, ("PROXMOX_TOKEN_ID",))
    proxmox_token_secret = _clean_secret(_first_value(proxmox_sources, ("PROXMOX_TOKEN_SECRET",)))
    proxmox_verify_ssl = _resolve_verify_ssl(
        proxmox_sources, "PROXMOX_INSECURE", "PROXMOX_VERIFY_SSL"
    )
    proxmox_web_url = _first_value(proxmox_sources, ("PROXMOX_WEB_URL",)) or proxmox_url
    proxmox_cache_ttl_seconds = _parse_int(
        _first_value(proxmox_sources, ("PROXMOX_CACHE_TTL_SECONDS",)), default=15
    )

    portainer_url = normalize_portainer_base_url(
        _first_value(portainer_sources, ("PORTAINER_URL", "PORTAINER_BASE_URL"))
    )
    portainer_api_key = _clean_secret(
        _first_value(portainer_sources, ("PORTAINER_API_KEY", "PORTAINER_TOKEN"))
    )
    portainer_endpoint_id = _parse_optional_int(
        _first_value(portainer_sources, ("PORTAINER_ENDPOINT_ID",))
    )
    portainer_verify_ssl = _resolve_verify_ssl(
        portainer_sources, "PORTAINER_INSECURE", "PORTAINER_VERIFY_SSL"
    )
    portainer_web_url = _first_value(portainer_sources, ("PORTAINER_WEB_URL",)) or portainer_url
    portainer_stats_cache_ttl_seconds = _parse_int(
        _first_value(portainer_sources, ("PORTAINER_STATS_CACHE_TTL_SECONDS",)), default=15
    )

    truenas_url = normalize_truenas_base_url(
        _first_value(truenas_sources, ("TRUE_NAS_ENDPOINT", "TRUENAS_URL", "TRUENAS_BASE_URL"))
    )
    truenas_api_key = _clean_secret(
        _first_value(truenas_sources, ("TRUE_NAS_API_KEY", "TRUENAS_API_KEY"))
    )
    truenas_verify_ssl = _resolve_verify_ssl(
        truenas_sources, "TRUENAS_INSECURE", "TRUENAS_VERIFY_SSL"
    )
    truenas_web_url = _first_value(truenas_sources, ("TRUENAS_WEB_URL",)) or truenas_url
    truenas_proxmox_vmid = _parse_optional_int(
        _first_value(truenas_sources, ("TRUENAS_PROXMOX_VMID",))
    )
    truenas_cache_ttl_seconds = _parse_int(
        _first_value(truenas_sources, ("TRUENAS_CACHE_TTL_SECONDS",)), default=30
    )

    meminfo_raw = _first_value([environ], ("HOST_PROC_MEMINFO_PATH",))
    host_proc_meminfo_path = Path(meminfo_raw) if meminfo_raw else None
    disk_path_raw = _first_value([environ], ("HOST_DISK_PATH",))
    host_disk_path = Path(disk_path_raw) if disk_path_raw else None
    host_proxmox_vmid = _parse_optional_int(_first_value([environ], ("HOST_PROXMOX_VMID",)))
    systemd_status_raw = _first_value([environ], ("HOST_SYSTEMD_STATUS_PATH",))
    host_systemd_status_path = Path(systemd_status_raw) if systemd_status_raw else None
    host_systemd_stale_seconds = _parse_int(
        _first_value([environ], ("HOST_SYSTEMD_STALE_SECONDS",)),
        default=300,
        minimum=60,
    )

    watchtower_url = _strip_suffix(
        _first_value(watchtower_sources, ("WATCHTOWER_URL", "WATCHTOWER_BASE_URL")), "/v1"
    )
    watchtower_token = _clean_secret(
        _first_value(
            watchtower_sources,
            ("WATCHTOWER_HTTP_API_TOKEN", "WATCHTOWER_API_TOKEN", "WATCHTOWER_TOKEN"),
        )
    )
    watchtower_verify_ssl = _resolve_verify_ssl(
        watchtower_sources, "WATCHTOWER_INSECURE", "WATCHTOWER_VERIFY_SSL"
    )
    watchtower_schedule = _first_value(
        watchtower_sources, ("WATCHTOWER_SCHEDULE_LABEL", "WATCHTOWER_SCHEDULE")
    )

    openrouter_api_url = (
        _first_value(openrouter_sources, ("OPENROUTER_API_URL", "OPENROUTER_BASE_URL"))
        or "https://openrouter.ai/api/v1"
    ).rstrip("/")
    openrouter_api_key = _clean_secret(
        _first_value(openrouter_sources, ("OPENROUTER_API_KEY", "OPENROUTER_KEY"))
    )
    openrouter_management_key = _clean_secret(
        _first_value(
            openrouter_sources, ("OPENROUTER_MANAGEMENT_KEY", "OPENROUTER_PROVISIONING_KEY")
        )
    )
    openrouter_cache_ttl_seconds = _parse_int(
        _first_value(openrouter_sources, ("OPENROUTER_CACHE_TTL_SECONDS",)), default=60
    )
    openrouter_web_url = (
        _first_value(openrouter_sources, ("OPENROUTER_WEB_URL",))
        or "https://openrouter.ai/activity"
    )

    auth_username = _first_value(auth_sources, ("DASHBOARD_AUTH_USERNAME",)) or "admin"
    auth_password = _clean_secret(_first_value(auth_sources, ("DASHBOARD_AUTH_PASSWORD",)))
    auth_password_hash = _clean_secret(
        _first_value(auth_sources, ("DASHBOARD_AUTH_PASSWORD_HASH",))
    )
    auth_api_token = _clean_secret(_first_value(auth_sources, ("DASHBOARD_AUTH_TOKEN",)))
    auth_trusted_header = _first_value(auth_sources, ("DASHBOARD_AUTH_TRUSTED_HEADER",))
    auth_session_secret = _clean_secret(
        _first_value(auth_sources, ("DASHBOARD_AUTH_SESSION_SECRET",))
    )
    auth_session_ttl_seconds = _parse_int(
        _first_value(auth_sources, ("DASHBOARD_AUTH_SESSION_TTL_SECONDS",)),
        default=604800,
        minimum=300,
    )
    auth_cookie_secure = _parse_optional_bool(
        _first_value(auth_sources, ("DASHBOARD_AUTH_COOKIE_SECURE",))
    )
    read_only = _parse_bool(_first_value(auth_sources, ("DASHBOARD_READ_ONLY",)), default=False)
    origins_raw = _first_value(auth_sources, ("DASHBOARD_CSRF_TRUSTED_ORIGINS",)) or ""
    trusted_origins_list: list[str] = []
    seen_origins: set[str] = set()
    for raw_origin in origins_raw.split(","):
        normalized = _normalize_origin_value(raw_origin)
        if normalized and normalized not in seen_origins:
            seen_origins.add(normalized)
            trusted_origins_list.append(normalized)
    csrf_trusted_origins = tuple(trusted_origins_list)

    data_dir = Path(_first_value([environ], ("DATA_DIR",)) or "./data")
    static_dir = Path(_first_value([environ], ("STATIC_DIR",)) or "/app/static")

    return Settings(
        npm_base_url=npm_base_url,
        npm_identity=npm_identity,
        npm_secret=npm_secret,
        npm_token=npm_token,
        npm_verify_ssl=npm_verify_ssl,
        npm_cache_ttl_seconds=npm_cache_ttl_seconds,
        github_token=github_token,
        github_notifications_token=github_notifications_token,
        github_api_url=github_api_url,
        github_issues_repo=github_issues_repo,
        github_issues_repos=github_issues_repos,
        proxmox_url=proxmox_url,
        proxmox_token_id=proxmox_token_id,
        proxmox_token_secret=proxmox_token_secret,
        proxmox_verify_ssl=proxmox_verify_ssl,
        proxmox_web_url=proxmox_web_url,
        proxmox_cache_ttl_seconds=proxmox_cache_ttl_seconds,
        portainer_url=portainer_url,
        portainer_api_key=portainer_api_key,
        portainer_endpoint_id=portainer_endpoint_id,
        portainer_verify_ssl=portainer_verify_ssl,
        portainer_web_url=portainer_web_url,
        portainer_stats_cache_ttl_seconds=portainer_stats_cache_ttl_seconds,
        truenas_url=truenas_url,
        truenas_api_key=truenas_api_key,
        truenas_verify_ssl=truenas_verify_ssl,
        truenas_web_url=truenas_web_url,
        truenas_proxmox_vmid=truenas_proxmox_vmid,
        truenas_cache_ttl_seconds=truenas_cache_ttl_seconds,
        host_proc_meminfo_path=host_proc_meminfo_path,
        host_disk_path=host_disk_path,
        host_proxmox_vmid=host_proxmox_vmid,
        host_systemd_status_path=host_systemd_status_path,
        host_systemd_stale_seconds=host_systemd_stale_seconds,
        watchtower_url=watchtower_url,
        watchtower_token=watchtower_token,
        watchtower_verify_ssl=watchtower_verify_ssl,
        watchtower_schedule=watchtower_schedule,
        openrouter_api_url=openrouter_api_url,
        openrouter_api_key=openrouter_api_key,
        openrouter_management_key=openrouter_management_key,
        openrouter_cache_ttl_seconds=openrouter_cache_ttl_seconds,
        openrouter_web_url=openrouter_web_url,
        auth_username=auth_username,
        auth_password=auth_password,
        auth_password_hash=auth_password_hash,
        auth_api_token=auth_api_token,
        auth_trusted_header=auth_trusted_header,
        auth_session_secret=auth_session_secret,
        auth_session_ttl_seconds=auth_session_ttl_seconds,
        auth_cookie_secure=auth_cookie_secure,
        read_only=read_only,
        csrf_trusted_origins=csrf_trusted_origins,
        data_dir=data_dir,
        static_dir=static_dir,
    )
