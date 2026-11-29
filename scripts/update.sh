#!/usr/bin/env bash
# Pulls the latest version from GitHub and restarts the service when something changed.
# Run by the family-dashboard-update systemd timer every few minutes.
set -euo pipefail
cd /opt/family-dashboard
git fetch -q origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  git reset -q --hard origin/main
  systemctl restart family-dashboard
  echo "Family board updated to $(git rev-parse --short HEAD)"
fi
