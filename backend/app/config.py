from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping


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


def normalize_npm_base_url(url: str | None) -> str | None:
    if not url:
        return None
    normalized = url.strip().rstrip("/")
    if normalized.endswith("/api"):
        normalized = normalized[:-4].rstrip("/")
    return normalized or None


@dataclass(frozen=True)
class Settings:
    npm_base_url: str | None = None
    npm_identity: str | None = None
    npm_secret: str | None = None
    npm_token: str | None = None
    npm_verify_ssl: bool = True
    npm_cache_ttl_seconds: int = 60

    github_token: str | None = None
    github_api_url: str = "https://api.github.com"
    github_issues_repo: str | None = None

    data_dir: Path = Path("./data")
    static_dir: Path = Path("/app/static")

    @property
    def npm_configured(self) -> bool:
        has_auth = bool(self.npm_token) or (bool(self.npm_identity) and bool(self.npm_secret))
        return bool(self.npm_base_url) and has_auth

    @property
    def github_configured(self) -> bool:
        return bool(self.github_token) and bool(self.github_issues_repo)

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
            },
        }


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    environ = os.environ if env is None else env
    npm_file_vars = parse_env_file(environ.get("NPM_ENV_FILE"))
    github_file_vars = parse_env_file(environ.get("GITHUB_ENV_FILE"))

    npm_sources: list[Mapping[str, str]] = [environ, npm_file_vars]
    github_sources: list[Mapping[str, str]] = [environ, github_file_vars]

    npm_base_url = normalize_npm_base_url(
        _first_value(npm_sources, ("NPM_BASE_URL", "NPM_URL", "NPM_API_URL", "NPM_HOST"))
    )
    npm_identity = _first_value(
        npm_sources, ("NPM_IDENTITY", "NPM_EMAIL", "NPM_USERNAME", "NPM_USER")
    )
    npm_secret = _first_value(npm_sources, ("NPM_SECRET", "NPM_PASSWORD", "NPM_PASS"))
    npm_token = _first_value(npm_sources, ("NPM_TOKEN", "NPM_API_TOKEN"))

    insecure_flag = _first_value(npm_sources, ("NPM_INSECURE",))
    if insecure_flag is not None and insecure_flag.lower() in ("1", "true", "yes", "on"):
        npm_verify_ssl = False
    else:
        npm_verify_ssl = _parse_bool(_first_value(npm_sources, ("NPM_VERIFY_SSL",)), default=True)

    ttl_raw = _first_value([environ, npm_file_vars], ("NPM_CACHE_TTL_SECONDS",))
    try:
        npm_cache_ttl_seconds = max(0, int(ttl_raw)) if ttl_raw is not None else 60
    except ValueError:
        npm_cache_ttl_seconds = 60

    github_token = _first_value(github_sources, ("GITHUB_TOKEN", "GH_TOKEN"))
    if github_token == "REPLACE_ME":
        github_token = None
    github_api_url = (
        _first_value(github_sources, ("GITHUB_API_URL",)) or "https://api.github.com"
    ).rstrip("/")
    github_issues_repo = _first_value(github_sources, ("GITHUB_ISSUES_REPO",))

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
        github_api_url=github_api_url,
        github_issues_repo=github_issues_repo,
        data_dir=data_dir,
        static_dir=static_dir,
    )
