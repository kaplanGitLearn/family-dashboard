#!/usr/bin/env bash
# Family board installer for a Debian/Ubuntu server (e.g. the free Google Cloud e2-micro).
# Works next to SafeChat on the same machine (separate port, user, data and HTTPS address).
# Usage (in the server's SSH window):
#   curl -fsSL https://raw.githubusercontent.com/kaplanGitLearn/family-dashboard/main/scripts/install.sh | bash
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/kaplanGitLearn/family-dashboard.git}"
APP_DIR=/opt/family-dashboard
DATA_DIR=/var/lib/family-dashboard
PORT="${PORT:-3001}"

echo "== לוח משפחתי: התקנה =="

if [ -z "${ADMIN_CODE:-}" ] && [ ! -f /etc/family-dashboard.env ]; then
  read -r -p "בחר קוד מנהל (4-10 ספרות, ליציאה ממצב קיוסק ולניהול): " ADMIN_CODE </dev/tty
  [[ "$ADMIN_CODE" =~ ^[0-9]{4,10}$ ]] || { echo "הקוד צריך להיות 4 עד 10 ספרות"; exit 1; }
fi

sudo apt-get update -qq
sudo apt-get install -y -qq curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https >/dev/null

# Node.js 22 (skipped when already installed, e.g. by SafeChat)
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi

# Caddy (automatic HTTPS)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -qq && sudo apt-get install -y -qq caddy >/dev/null
fi

# App (no npm dependencies)
sudo id familyboard >/dev/null 2>&1 || sudo useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin familyboard
if [ -d "$APP_DIR/.git" ]; then sudo git -C "$APP_DIR" pull -q; else sudo git clone -q "$REPO_URL" "$APP_DIR"; fi
sudo mkdir -p "$DATA_DIR" && sudo chown -R familyboard:familyboard "$DATA_DIR"

# Public address: family.<ip>.sslip.io – a free hostname so HTTPS works without buying a domain
IP=$(curl -fs -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip || curl -fs https://api.ipify.org)
DOMAIN="${DOMAIN:-family.${IP//./-}.sslip.io}"

if [ ! -f /etc/family-dashboard.env ]; then
  sudo tee /etc/family-dashboard.env >/dev/null <<ENV
ADMIN_CODE=$ADMIN_CODE
DATA_DIR=$DATA_DIR
HOST=127.0.0.1
PORT=$PORT
PUBLIC_URL=https://$DOMAIN
TZ=Asia/Jerusalem
ENV
  sudo chmod 600 /etc/family-dashboard.env
fi

sudo tee /etc/systemd/system/family-dashboard.service >/dev/null <<UNIT
[Unit]
Description=Family board
After=network-online.target
Wants=network-online.target

[Service]
User=familyboard
WorkingDirectory=$APP_DIR
EnvironmentFile=/etc/family-dashboard.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

# Add our site to Caddy without touching other sites (SafeChat)
CADDYFILE=/etc/caddy/Caddyfile
if ! sudo grep -q "^$DOMAIN " "$CADDYFILE" 2>/dev/null; then
  # a fresh Caddy install ships a default ':80' example site – remove it
  if sudo grep -q '^:80' "$CADDYFILE" 2>/dev/null; then echo -n | sudo tee "$CADDYFILE" >/dev/null; fi
  printf '\n%s {\n  reverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$PORT" | sudo tee -a "$CADDYFILE" >/dev/null
fi

sudo systemctl daemon-reload
sudo systemctl enable --now family-dashboard >/dev/null
sudo systemctl restart family-dashboard
sudo systemctl reload caddy || sudo systemctl restart caddy
sudo bash "$APP_DIR/scripts/enable-auto-update.sh" >/dev/null

# Print the connector address (generated on first start)
for i in $(seq 1 20); do sudo test -f "$DATA_DIR/secrets.json" && break; sleep 0.5; done
TOKEN=$(sudo node -p "require('$DATA_DIR/secrets.json').mcpToken" 2>/dev/null || echo "?")

echo
echo "== ההתקנה הסתיימה =="
echo "הלוח:            https://$DOMAIN"
echo "מסך ניהול:        https://$DOMAIN/admin.html"
echo "מחבר ל-Claude:    https://$DOMAIN/mcp/$TOKEN"
echo "(ייתכן שתעבור דקה עד שהכתובת תעבוד)"
