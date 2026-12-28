# Homelab Dashboard

A clean, fast home server dashboard built with **FastAPI** and **React + TypeScript + Tailwind**. Designed to run as a single Docker container on a LAN/VPN with zero hardcoded host details or secrets.

## Features

Five focused tabs synced with clean URL paths:

- **Proxies (`#/`) — Nginx Proxy Manager Directory & Management**
  - Live sync from NPM's REST API with automatic JWT login, token refresh on expiry/401, and configurable server-side caching.
  - Full write support: **Create** proxy hosts (with wildcard SSL certificate auto-selection), **Edit** hosts (preserving custom `advanced_config` and `locations`), **Enable/Disable**, and **Delete** with inline confirmation and NPM self-protection warning.
  - Instant keyboard search (`/` or `⌘K` / `Ctrl+K`) matching domains, forward IP/host, port, custom names, categories, and notes.
  - Cards and compact table views, status filters (`All`, `Pinned`, `HTTPS`, `Disabled`), dynamic category pills, SSL expiry warnings, one-click target copy, and pinned quick-launch bar.
  - Local SQLite persistence for pins, friendly display names, categories, and notes (automatically cleaned up on delete).
- **Action Items (`#/actions`) — Read-Only GitHub Issues Viewer**
  - Dedicated GitHub-Issues-style page backed by a private GitHub repository (reachable even when your server is down).
  - Filters out pull requests automatically; supports Open/Closed tabs, multi-label filtering, assignee display & filtering (list badges, dropdown filter, and detail-view assignees), and keyword search.
  - Click any issue to open a full detail view with XSS-safe rendered Markdown (headings, checklists, code blocks, links) and the full comments timeline.
- **Pull Requests (`/prs`) — Unified Multi-Repo PR Inbox**
  - Aggregates open, closed, and merged pull requests across all tracked GitHub repositories via `/api/prs` with live open-PR nav badge, repository pill filters, Ready/Draft filter, search, and CI check status badges.
  - Click any PR to open a read-only detail view (`/api/prs/{repo_slug}/{number}`) with CI checks, Markdown description, reviews, comments, inline review comments, and a **Files Changed** sub-tab.
- **Server Status (`#/server`) — Proxmox + TrueNAS Monitoring & Real vs. Cached Memory**
  - Live CPU, memory, root disk, swap, load average, and uptime monitoring for your Proxmox host and VMs/LXCs (templates filtered out), with a 15-second auto-refresh toggle and Proxmox Web UI shortcut.
  - **Real vs. Cached stacked memory bars**: reads Linux `/proc/meminfo` (bind-mounted read-only) for the host VM (`Apps` vs `Page Cache`) and TrueNAS Reporting API (`Services` vs `ZFS ARC`).
  - **Integrated TrueNAS live status**: displays pool health/usage %, active alerts, and scrub state on the TrueNAS VM card and full details (pools, alerts, SMB/NFS shares, Web UI shortcut) inside the VM detail page.
  - Click any **host machine** to inspect storage pools, physical disks (with SMART health), network interfaces, kernel, and CPU specs.
  - Click any **VM/LXC** to inspect BIOS/boot settings, CPU/memory config, attached disks, network adapters, PCI/USB passthrough, runtime status, and snapshots.
- **Containers (`#/containers`) — Portainer Health, Controls & Logs**
  - Highlights restarting/unhealthy containers first, with search, status filters, stack badges, deduplicated published ports, and **per-container deep links** straight into Portainer.
  - Inline **Start / Stop / Restart** controls with two-step confirmation for Stop/Restart (and extra warning for `homelab-dashboard` / `portainer`).
  - Built-in Docker log viewer with multiplexed stdout/stderr demuxing, ANSI stripping, tail selector (`100` / `250` / `500`), timestamps toggle, stream & keyword filtering, and copy button.
- **Security (`/security`) — Posture Checks & Remediation Progress**
  - Aggregates live security posture checks from the dashboard (`CSRF` & authentication status), Nginx Proxy Manager (`HTTPS`, `Force SSL`, exploit blocking, TLS certificate expiry, access lists), TrueNAS (alerts & pool health), and Portainer/Watchtower (container health & automated patching) via `/api/security/overview`.
  - Tracks security-labeled and `[P0]`–`[P3]` GitHub issues across all tracked repositories with resolved-issue, checklist, and per-tier progress bars, severity/state/repo filters, and direct links into Action Items.
- **OpenRouter (`/openrouter`) — LLM Credits, Spend & Activity**
  - Tracks account credit balance, depletion progress, active-key spend windows (today / week / month / all-time), optional key spend limits, free-model daily quota, data policy, and local SQLite daily UTC snapshots via `/api/openrouter/overview`.
  - Automatically unlocks 30-day daily activity charts (spend / requests / tokens), searchable/sortable per-model & provider breakdowns, and a multi-key spend table when an optional read-only `OPENROUTER_MANAGEMENT_KEY` is configured.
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
| `PROXMOX_HOST` | Base URL of Proxmox API (trailing `/api2/json` stripped) | — |
| `PROXMOX_TOKEN_ID` / `PROXMOX_TOKEN_SECRET` | Proxmox API token credentials | — |
| `PROXMOX_WEB_URL` | Shortcut link URL for Proxmox Web UI | `PROXMOX_HOST` |
| `PROXMOX_ENV_FILE` | Optional path to a mounted `.env` file providing Proxmox variables | — |
| `PROXMOX_VERIFY_SSL` | Set `false` for self-signed TLS certificates | `true` |
| `PROXMOX_CACHE_TTL_SECONDS` | Server-side cache TTL for Proxmox overview | `15` |
| `PORTAINER_URL` | Base URL of Portainer API (trailing `/api` stripped) | — |
| `PORTAINER_API_KEY` | Portainer API key | — |
| `PORTAINER_ENDPOINT_ID` | Docker environment ID (auto-discovers first endpoint if unset) | auto |
| `PORTAINER_WEB_URL` | Shortcut link URL for Portainer Web UI | `PORTAINER_URL` |
| `PORTAINER_ENV_FILE` | Optional path to a mounted `.env` file providing Portainer variables | — |
| `PORTAINER_VERIFY_SSL` | Set `false` for self-signed TLS certificates | `true` |
| `TRUENAS_URL` / `TRUENAS_API_KEY` | TrueNAS API v2.0 base URL and Bearer API key | — |
| `TRUENAS_WEB_URL` | Shortcut link URL for TrueNAS Web UI | `TRUENAS_URL` |
| `TRUENAS_PROXMOX_VMID` | Proxmox VMID to enrich with TrueNAS status & ZFS ARC memory | — |
| `TRUENAS_ENV_FILE` | Optional path to a mounted `.env` file providing TrueNAS variables | — |
| `OPENROUTER_API_KEY` | OpenRouter API key for balance, spend windows, free quota, and policy | — |
| `OPENROUTER_MANAGEMENT_KEY` | Optional read-only management key for 30-day activity, model breakdown, and keys table | — |
| `OPENROUTER_ENV_FILE` | Optional path to a mounted `.env` file providing OpenRouter variables | — |
| `OPENROUTER_API_URL` | OpenRouter API v1 base URL | `https://openrouter.ai/api/v1` |
| `OPENROUTER_CACHE_TTL_SECONDS` | Server-side cache TTL for OpenRouter overview | `60` |
| `OPENROUTER_WEB_URL` | Shortcut link URL for OpenRouter Activity | `https://openrouter.ai/activity` |
| `HOST_PROC_MEMINFO_PATH` | Optional read-only path to host `/proc/meminfo` (e.g. `/host/proc/meminfo`) | — |
| `HOST_DISK_PATH` | Optional path on the host root filesystem (e.g. `/data`) to read VM root disk usage via `statvfs` | — |
| `HOST_PROXMOX_VMID` | Proxmox VMID to enrich with Linux real vs. page-cache memory and root disk usage | — |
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

## Security Notes

- **Optional Authentication & Read-Only Mode:** Auth is opt-in so existing LAN/VPN setups remain backwards-compatible until configured via environment variables or `DASHBOARD_AUTH_ENV_FILE` (mounted read-only at `/run/secrets/dashboard-auth.env`). Supported methods (combinable):
  - **Session login** (`DASHBOARD_AUTH_USERNAME` + `DASHBOARD_AUTH_PASSWORD_HASH` preferred, or `DASHBOARD_AUTH_PASSWORD`) with `HttpOnly` `SameSite=Lax` signed cookies, auto-persisted signing secret (`DATA_DIR/.session_secret`), and per-IP failed-login rate limiting. Generate a hash with:
    ```bash
    python -c "from app.auth import hash_password; print(hash_password('your-strong-password'))"
    ```
  - **Bearer API token** (`DASHBOARD_AUTH_TOKEN`) for scripts/automation.
  - **Trusted reverse-proxy header** (`DASHBOARD_AUTH_TRUSTED_HEADER`, e.g. `Remote-User` or `Cf-Access-Authenticated-User-Email`) when running behind an authenticating proxy. Only enable this when the proxy strips client-supplied copies of that header and clients cannot bypass the proxy directly.
  - **Read-only mode** (`DASHBOARD_READ_ONLY=true`) blocks all mutating API routes (`POST`/`PUT`/`PATCH`/`DELETE`) except login/logout.
- **CSRF Protection (Always On):** Mutating `/api/*` requests (except Bearer-token calls) enforce `Sec-Fetch-Site` / `Origin` / `Referer` checks (honoring `X-Forwarded-Proto` / `X-Forwarded-Host` and optional `DASHBOARD_CSRF_TRUSTED_ORIGINS`), and cookie-authenticated sessions additionally require matching `X-CSRF-Token`.
- `/api/health` and `/api/auth/status` remain unauthenticated for container healthchecks and login-state bootstrapping.
- Credentials are never exposed to the browser; all external API calls run server-side.
