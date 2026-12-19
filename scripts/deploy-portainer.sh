#!/usr/bin/env bash
set -euo pipefail

# Generic build & deploy helper using the local portainer-api wrapper.
# Configure target details via environment variables before running.

: "${PORTAINER_ENDPOINT_ID:?Set PORTAINER_ENDPOINT_ID}"
: "${NPM_BASE_URL:?Set NPM_BASE_URL}"
: "${GITHUB_ISSUES_REPO:?Set GITHUB_ISSUES_REPO}"
: "${DATA_HOST_DIR:?Set DATA_HOST_DIR}"
: "${NPM_ENV_HOST_PATH:?Set NPM_ENV_HOST_PATH}"
: "${GITHUB_ENV_HOST_PATH:?Set GITHUB_ENV_HOST_PATH}"
: "${PROXMOX_ENV_HOST_PATH:?Set PROXMOX_ENV_HOST_PATH}"
: "${PORTAINER_ENV_HOST_PATH:?Set PORTAINER_ENV_HOST_PATH}"
: "${TRUENAS_ENV_HOST_PATH:?Set TRUENAS_ENV_HOST_PATH}"

PORTAINER_API="${PORTAINER_API:-$HOME/.local/bin/portainer-api}"
STACK_NAME="${STACK_NAME:-homelab-dashboard}"
IMAGE_TAG="${IMAGE_TAG:-homelab-dashboard:latest}"
HOST_PORT="${HOST_PORT:-7576}"
NPM_VERIFY_SSL="${NPM_VERIFY_SSL:-true}"
PROXMOX_WEB_URL="${PROXMOX_WEB_URL:-}"
PORTAINER_WEB_URL="${PORTAINER_WEB_URL:-}"
TRUENAS_WEB_URL="${TRUENAS_WEB_URL:-}"
TRUENAS_PROXMOX_VMID="${TRUENAS_PROXMOX_VMID:-}"
HOST_PROXMOX_VMID="${HOST_PROXMOX_VMID:-}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_TAR="$(mktemp /tmp/homelab-dashboard-build-XXXXXX.tar)"
trap 'rm -f "$TMP_TAR"' EXIT

tar -cf "$TMP_TAR" -C "$REPO_ROOT" \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='.venv' \
  --exclude='__pycache__' \
  --exclude='frontend/dist' \
  --exclude='data' \
  .

echo "Building ${IMAGE_TAG} via Portainer endpoint ${PORTAINER_ENDPOINT_ID}..."
"$PORTAINER_API" POST "/endpoints/${PORTAINER_ENDPOINT_ID}/docker/build?t=${IMAGE_TAG}&rm=true" \
  --no-buffer \
  -H "Content-Type: application/x-tar" \
  --data-binary "@${TMP_TAR}" | python3 -c '
import json, sys
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    evt = json.loads(line)
    if "stream" in evt:
        sys.stdout.write(evt["stream"])
        sys.stdout.flush()
    if "error" in evt or "errorDetail" in evt:
        err = evt.get("error") or evt.get("errorDetail")
        print(f"BUILD ERROR: {err}", file=sys.stderr)
        raise SystemExit(1)
'

COMPOSE_CONTENT="$(cat <<EOF
services:
  homelab-dashboard:
    image: ${IMAGE_TAG}
    container_name: ${STACK_NAME}
    restart: unless-stopped
    ports:
      - "${HOST_PORT}:8000"
    environment:
      - NPM_BASE_URL=${NPM_BASE_URL}
      - NPM_ENV_FILE=/run/secrets/npm.env
      - NPM_VERIFY_SSL=${NPM_VERIFY_SSL}
      - GITHUB_ENV_FILE=/run/secrets/github.env
      - GITHUB_ISSUES_REPO=${GITHUB_ISSUES_REPO}
      - PROXMOX_ENV_FILE=/run/secrets/proxmox.env
      - PROXMOX_WEB_URL=${PROXMOX_WEB_URL}
      - PORTAINER_ENV_FILE=/run/secrets/portainer.env
      - PORTAINER_WEB_URL=${PORTAINER_WEB_URL}
      - PORTAINER_ENDPOINT_ID=${PORTAINER_ENDPOINT_ID}
      - TRUENAS_ENV_FILE=/run/secrets/truenas.env
      - TRUENAS_WEB_URL=${TRUENAS_WEB_URL}
      - TRUENAS_PROXMOX_VMID=${TRUENAS_PROXMOX_VMID}
      - HOST_PROC_MEMINFO_PATH=/host/proc/meminfo
      - HOST_PROXMOX_VMID=${HOST_PROXMOX_VMID}
      - DATA_DIR=/data
    volumes:
      - ${DATA_HOST_DIR}:/data
      - /proc/meminfo:/host/proc/meminfo:ro
      - ${NPM_ENV_HOST_PATH}:/run/secrets/npm.env:ro
      - ${GITHUB_ENV_HOST_PATH}:/run/secrets/github.env:ro
      - ${PROXMOX_ENV_HOST_PATH}:/run/secrets/proxmox.env:ro
      - ${PORTAINER_ENV_HOST_PATH}:/run/secrets/portainer.env:ro
      - ${TRUENAS_ENV_HOST_PATH}:/run/secrets/truenas.env:ro
EOF
)"

EXISTING_ID="$("$PORTAINER_API" GET /stacks | python3 -c "
import json, sys
stacks = json.load(sys.stdin)
match = next((s['Id'] for s in stacks if s['Name'] == '${STACK_NAME}'), '')
print(match)
")"

PAYLOAD="$(STACK_NAME="$STACK_NAME" COMPOSE_CONTENT="$COMPOSE_CONTENT" python3 - <<'PY'
import json, os
print(json.dumps({
    "name": os.environ["STACK_NAME"],
    "stackFileContent": os.environ["COMPOSE_CONTENT"],
    "prune": True,
    "pullImage": False,
}))
PY
)"

if [[ -n "$EXISTING_ID" ]]; then
  echo "Updating Portainer stack ${STACK_NAME} (id=${EXISTING_ID})..."
  "$PORTAINER_API" PUT "/stacks/${EXISTING_ID}?endpointId=${PORTAINER_ENDPOINT_ID}" -d "$PAYLOAD" >/dev/null
else
  echo "Creating Portainer stack ${STACK_NAME}..."
  "$PORTAINER_API" POST "/stacks/create/standalone/string?endpointId=${PORTAINER_ENDPOINT_ID}" -d "$PAYLOAD" >/dev/null
fi

echo "Deployed ${STACK_NAME} on host port ${HOST_PORT}."
