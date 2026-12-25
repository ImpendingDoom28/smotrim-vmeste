#!/usr/bin/env bash
#
# Installs the systemd units from this repo and substitutes __REPO_ROOT__
# with the actual repository path, so the units work wherever the repo lives.
#
# Run from the repository root (requires root or sudo):
#   sudo bash deploy/install-systemd.sh
#
# Then:
#   sudo systemctl daemon-reload
#   sudo systemctl enable --now smotrim-backend smotrim-frontend

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "This script must be run as root (use sudo)." >&2
  exit 1
fi

for unit in smotrim-backend smotrim-frontend; do
  src="$REPO_ROOT/deploy/${unit}.service"
  dst="/etc/systemd/system/${unit}.service"
  sed "s|__REPO_ROOT__|${REPO_ROOT}|g" "$src" > "$dst"
  echo "Installed $dst"
done

systemctl daemon-reload
echo "Done. Start with: systemctl enable --now smotrim-backend smotrim-frontend"