#!/usr/bin/env bash
# Installs a systemd timer that runs scripts/update.sh every 5 minutes.
set -euo pipefail
cat > /etc/systemd/system/family-dashboard-update.service <<UNIT
[Unit]
Description=Update family board from GitHub
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash /opt/family-dashboard/scripts/update.sh
UNIT
cat > /etc/systemd/system/family-dashboard-update.timer <<UNIT
[Unit]
Description=Check GitHub for family board updates every 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now family-dashboard-update.timer
echo "Auto-update enabled"
