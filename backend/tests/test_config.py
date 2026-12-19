from pathlib import Path

from app.config import (
    load_settings,
    normalize_npm_base_url,
    normalize_portainer_base_url,
    normalize_proxmox_base_url,
    normalize_truenas_base_url,
    parse_env_file,
)


def test_parse_env_file_handles_comments_exports_and_quotes(tmp_path: Path) -> None:
    env_file = tmp_path / "sample.env"
    env_file.write_text(
        """
        # Comment line
        export NPM_URL="https://npm.example.local/api/"
        NPM_EMAIL='admin@example.local'
        NPM_PASSWORD=super-secret # inline comment
        EMPTY=
        MALFORMED_LINE
        """.strip(),
        encoding="utf-8",
    )

    parsed = parse_env_file(env_file)
    assert parsed["NPM_URL"] == "https://npm.example.local/api/"
    assert parsed["NPM_EMAIL"] == "admin@example.local"
    assert parsed["NPM_PASSWORD"] == "super-secret"
    assert parsed["EMPTY"] == ""
    assert "MALFORMED_LINE" not in parsed


def test_normalize_urls_strip_api_suffixes() -> None:
    assert normalize_npm_base_url("https://npm.example.local/api/") == "https://npm.example.local"
    assert normalize_npm_base_url("https://npm.example.local/api") == "https://npm.example.local"
    assert normalize_npm_base_url("http://127.0.0.1:81/") == "http://127.0.0.1:81"
    assert normalize_npm_base_url("") is None
    assert normalize_npm_base_url(None) is None

    assert (
        normalize_proxmox_base_url("https://pve.example.local:8006/api2/json/")
        == "https://pve.example.local:8006"
    )
    assert (
        normalize_portainer_base_url("https://port.example.local/api/")
        == "https://port.example.local"
    )
    assert (
        normalize_truenas_base_url("https://nas.example.local/api/v2.0/")
        == "https://nas.example.local"
    )


def test_load_settings_uses_aliases_and_redacts_secrets(tmp_path: Path) -> None:
    npm_env = tmp_path / "npm.env"
    npm_env.write_text(
        "NPM_URL=https://old.example.local/api\n"
        "NPM_EMAIL=ops@example.local\n"
        "NPM_PASSWORD=file-pass\n"
        "NPM_INSECURE=1\n",
        encoding="utf-8",
    )
    gh_env = tmp_path / "github.env"
    gh_env.write_text("GITHUB_TOKEN=tok-12345\n", encoding="utf-8")

    pve_env = tmp_path / "proxmox.env"
    pve_env.write_text(
        "PROXMOX_HOST=https://pve.example.local:8006/api2/json\n"
        "PROXMOX_TOKEN_ID=monitor@pam!dash\n"
        "PROXMOX_TOKEN_SECRET=pve-secret-xyz\n"
        "PROXMOX_INSECURE=1\n",
        encoding="utf-8",
    )
    port_env = tmp_path / "portainer.env"
    port_env.write_text(
        "PORTAINER_URL=https://port.example.local/api/\n"
        "PORTAINER_API_KEY=ptr-secret-abc\n"
        "PORTAINER_INSECURE=1\n",
        encoding="utf-8",
    )
    tn_env = tmp_path / "truenas.env"
    tn_env.write_text(
        "TRUE_NAS_ENDPOINT=https://nas.example.local/api/v2.0\n"
        "TRUE_NAS_API_KEY=tn-secret-999\n"
        "TRUENAS_INSECURE=1\n",
        encoding="utf-8",
    )
    wt_env = tmp_path / "watchtower.env"
    wt_env.write_text(
        "WATCHTOWER_URL=http://wt.example.local:8088/\n"
        "WATCHTOWER_HTTP_API_TOKEN=wt-secret-777\n",
        encoding="utf-8",
    )

    settings = load_settings(
        {
            "NPM_ENV_FILE": str(npm_env),
            "NPM_BASE_URL": "https://override.example.local/api/",
            "GITHUB_ENV_FILE": str(gh_env),
            "GITHUB_ISSUES_REPO": "example/homelab-ops",
            "NPM_CACHE_TTL_SECONDS": "120",
            "PROXMOX_ENV_FILE": str(pve_env),
            "PROXMOX_WEB_URL": "https://pve-ui.example.local",
            "PORTAINER_ENV_FILE": str(port_env),
            "PORTAINER_WEB_URL": "https://port-ui.example.local",
            "PORTAINER_ENDPOINT_ID": "2",
            "TRUENAS_ENV_FILE": str(tn_env),
            "TRUENAS_WEB_URL": "https://nas-ui.example.local",
            "TRUENAS_PROXMOX_VMID": "101",
            "WATCHTOWER_ENV_FILE": str(wt_env),
            "WATCHTOWER_SCHEDULE_LABEL": "Daily 4:00 AM PT",
            "HOST_PROC_MEMINFO_PATH": "/host/proc/meminfo",
            "HOST_PROXMOX_VMID": "100",
        }
    )

    assert settings.npm_base_url == "https://override.example.local"
    assert settings.npm_identity == "ops@example.local"
    assert settings.npm_secret == "file-pass"
    assert settings.npm_verify_ssl is False
    assert settings.npm_cache_ttl_seconds == 120
    assert settings.npm_configured is True

    assert settings.github_token == "tok-12345"
    assert settings.github_issues_repo == "example/homelab-ops"
    assert settings.github_configured is True

    assert settings.proxmox_url == "https://pve.example.local:8006"
    assert settings.proxmox_web_url == "https://pve-ui.example.local"
    assert settings.proxmox_verify_ssl is False
    assert settings.proxmox_configured is True

    assert settings.portainer_url == "https://port.example.local"
    assert settings.portainer_web_url == "https://port-ui.example.local"
    assert settings.portainer_endpoint_id == 2
    assert settings.portainer_verify_ssl is False
    assert settings.portainer_configured is True

    assert settings.truenas_url == "https://nas.example.local"
    assert settings.truenas_web_url == "https://nas-ui.example.local"
    assert settings.truenas_proxmox_vmid == 101
    assert settings.truenas_verify_ssl is False
    assert settings.truenas_configured is True
    assert settings.watchtower_url == "http://wt.example.local:8088"
    assert settings.watchtower_token == "wt-secret-777"
    assert settings.watchtower_schedule == "Daily 4:00 AM PT"
    assert settings.watchtower_configured is True
    assert settings.host_proxmox_vmid == 100

    summary = settings.summary()
    assert summary["watchtower"]["configured"] is True
    assert "file-pass" not in str(summary)
    assert "tok-12345" not in str(summary)
    assert "pve-secret-xyz" not in str(summary)
    assert "ptr-secret-abc" not in str(summary)
    assert "tn-secret-999" not in str(summary)
    assert "wt-secret-777" not in str(summary)
