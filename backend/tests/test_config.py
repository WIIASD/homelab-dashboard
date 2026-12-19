from pathlib import Path

from app.config import load_settings, normalize_npm_base_url, parse_env_file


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


def test_normalize_npm_base_url_strips_trailing_slash_and_api() -> None:
    assert normalize_npm_base_url("https://npm.example.local/api/") == "https://npm.example.local"
    assert normalize_npm_base_url("https://npm.example.local/api") == "https://npm.example.local"
    assert normalize_npm_base_url("http://127.0.0.1:81/") == "http://127.0.0.1:81"
    assert normalize_npm_base_url("") is None
    assert normalize_npm_base_url(None) is None


def test_load_settings_uses_aliases_and_env_precedence(tmp_path: Path) -> None:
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

    settings = load_settings(
        {
            "NPM_ENV_FILE": str(npm_env),
            "NPM_BASE_URL": "https://override.example.local/api/",
            "GITHUB_ENV_FILE": str(gh_env),
            "GITHUB_ISSUES_REPO": "example/homelab-ops",
            "NPM_CACHE_TTL_SECONDS": "120",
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

    summary = settings.summary()
    assert "file-pass" not in str(summary)
    assert "tok-12345" not in str(summary)
