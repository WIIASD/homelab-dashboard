# Homelab Dashboard

A clean, fast home server dashboard built with **FastAPI** and **React + TypeScript + Tailwind**. Designed to run as a single Docker container on a LAN/VPN with zero hardcoded host details or secrets.

## Features

- **Searchable Nginx Proxy Manager Directory (read-only V1)**
  - Live sync from NPM's REST API with automatic JWT login, token refresh on expiry/401, and configurable server-side caching.
  - Instant keyboard search (`/` or `⌘K` / `Ctrl+K`) matching domains, forward IP/host, port, custom names, categories, and notes.
  - Cards and compact table views, status filters (`All`, `Pinned`, `HTTPS`, `Disabled`), dynamic category pills, SSL expiry warnings, one-click target copy, and pinned quick-launch bar.
  - Local SQLite persistence for pins, friendly display names, categories, and notes.
- **GitHub Issues Action Items**
  - Connects directly to a private GitHub repository for homelab tasks (works even when your server is down).
  - Filters out pull requests automatically.
  - Filter by open/closed state, label, or keyword; create new issues (including quick `+ Task` pre-fill from any proxy card); close/reopen issues in one click.
- **Build-Time Testing & Single-Container Packaging**
  - Multi-stage `Dockerfile` runs frontend typecheck + Vitest tests and backend pytest unit tests during `docker build`, then copies only production artifacts into a slim runtime image.

## Configuration

All personal hostnames, repos, and credentials are supplied at runtime via environment variables or mounted `.env` files. See [.env.example](.env.example).

| Variable | Description | Default |
| :--- | :--- | :--- |
| `NPM_BASE_URL` | Base URL of Nginx Proxy Manager (trailing `/api` stripped automatically) | — |
| `NPM_IDENTITY` / `NPM_SECRET` | NPM login email/username and password (or `NPM_TOKEN`) | — |
| `NPM_ENV_FILE` | Optional path to a mounted `.env` file providing NPM variables | — |
| `NPM_VERIFY_SSL` | Set `false` for self-signed TLS certificates | `true` |
| `NPM_CACHE_TTL_SECONDS` | Server-side cache TTL for NPM proxy hosts | `60` |
| `GITHUB_ISSUES_REPO` | Repository holding action items (`owner/repo`) | — |
| `GITHUB_TOKEN` | Fine-grained GitHub PAT with `Issues: Read & Write` | — |
| `GITHUB_ENV_FILE` | Optional path to a mounted `.env` file providing `GITHUB_TOKEN` | — |
| `DATA_DIR` | Directory for `dashboard.db` SQLite metadata | `./data` |

## Local Development

### Backend
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
ruff check app tests
pytest -v
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run typecheck
npm test
npm run dev
```

### Docker Build (includes unit tests)
```bash
docker build -t homelab-dashboard:latest .
```

### Integration Test
```bash
python3 tests/integration/test_container.py
```

## Deployment

See `docker-compose.yml` for a generic deployment, or use `scripts/deploy-portainer.sh` with `PORTAINER_ENDPOINT_ID`, `HOST_PORT`, `NPM_BASE_URL`, `GITHUB_ISSUES_REPO`, `DATA_HOST_DIR`, `NPM_ENV_HOST_PATH`, and `GITHUB_ENV_HOST_PATH` set in your environment.

## Security Notes

- Designed for **LAN / VPN-only** access in V1. If exposing publicly later, place it behind an auth proxy such as Cloudflare Access.
- Credentials are never exposed to the browser; all external API calls run server-side.
