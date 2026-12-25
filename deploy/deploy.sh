#!/usr/bin/env bash
#
# One-shot deployment script for smotrim-vmeste.
# Run this on the VPS itself. It:
#   1. Checks prerequisites (Node >= 20, pnpm, Docker).
#   2. Ensures PostgreSQL is running (via Docker Compose).
#   3. Installs dependencies and builds the apps.
#   4. Installs and (re)starts the systemd services (backend + frontend).
#
# Usage:
#   bash deploy/deploy.sh
#
# See README.md ("Развертывание на VPS") for the full first-time setup.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# ---------------------------------------------------------------------------
# 1. Prerequisites
# ---------------------------------------------------------------------------
need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "ERROR: '$1' not found. $2" >&2
    exit 1
  fi
}

need node "Install Node.js >= 20 (e.g. via nvm or your distro's repo)."
need pnpm "Install pnpm: npm install -g pnpm"
need docker "Install Docker: curl -fsSL https://get.docker.com | sh"
if ! command -v docker compose >/dev/null 2>&1 && ! command -v docker-compose >/dev/null 2>&1; then
  echo "ERROR: docker compose (or docker-compose) not found." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "ERROR: Node.js >= 20 required (found $(node -v))." >&2
  exit 1
fi

echo "==> Prerequisites OK (node $(node -v), pnpm $(pnpm -v))"

# ---------------------------------------------------------------------------
# 1b. Root check (systemd unit installation requires root)
# ---------------------------------------------------------------------------
if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: run as root: sudo bash deploy/deploy.sh" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# 2. Environment
# ---------------------------------------------------------------------------
if [ ! -f .env ]; then
  echo "WARNING: no .env file — falling back to defaults (postgres user/pass 'smotrim')."
  echo "         For a public VPS create .env first (see deploy/.env.example)."
fi

# ---------------------------------------------------------------------------
# 3. Database
# ---------------------------------------------------------------------------
echo "==> Starting PostgreSQL via docker compose..."
if docker compose version >/dev/null 2>&1; then
  docker compose up -d postgres
else
  docker-compose up -d postgres
fi

echo "==> Waiting for PostgreSQL to become ready..."
for i in $(seq 1 30); do
  if docker exec smotrim-postgres pg_isready -U smotrim >/dev/null 2>&1; then
    break
  fi
  if [ "$i" -eq 30 ]; then
    echo "ERROR: PostgreSQL did not become ready in time." >&2
    exit 1
  fi
  sleep 1
done

# ---------------------------------------------------------------------------
# 4. Dependencies & build
# ---------------------------------------------------------------------------
echo "==> Installing dependencies..."
pnpm install --frozen-lockfile

echo "==> Building apps..."
pnpm -r build

# ---------------------------------------------------------------------------
# 5. Systemd services
# ---------------------------------------------------------------------------
echo "==> Installing systemd units..."
bash deploy/install-systemd.sh

echo "==> (Re)starting services..."
systemctl restart smotrim-backend
systemctl enable smotrim-backend
systemctl restart smotrim-frontend
systemctl enable smotrim-frontend

echo "==> Done."
echo "    Backend : http://localhost:3001 (systemd: smotrim-backend)"
echo "    Frontend: http://localhost:3000 (systemd: smotrim-frontend)"
echo "    Put nginx in front of them and open 80/443 — see README.md."
