#!/usr/bin/env bash
# One-time setup of an Ubuntu 22.04/24.04 server (Oracle Cloud Ampere or any VPS) for CinemaGraphy.
# Usage (as the default user, e.g. ubuntu):  DOMAIN=copystream.duckdns.org BRANCH=master bash setup.sh
# Safe to run again: every step checks what is already there.
set -euo pipefail
DOMAIN="${DOMAIN:?set DOMAIN, e.g. copystream.duckdns.org}"
BRANCH="${BRANCH:-master}"
REPO="${REPO:-https://github.com/NaBkCopy/CinemaGraphy.git}"
APP_DIR=/opt/cinemagraphy
SVC_USER=cinemagraphy

echo "== Firewall: open 80/443 in iptables (Oracle images allow only 22) =="
for p in 80 443; do
  sudo iptables -C INPUT -p tcp -m state --state NEW --dport "$p" -j ACCEPT 2>/dev/null \
    || sudo iptables -I INPUT 5 -p tcp -m state --state NEW --dport "$p" -j ACCEPT
done
sudo DEBIAN_FRONTEND=noninteractive apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq iptables-persistent git curl ca-certificates debian-keyring debian-archive-keyring apt-transport-https gnupg >/dev/null
sudo netfilter-persistent save >/dev/null

echo "== Node.js 24 =="
if ! node -v 2>/dev/null | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi
node -v

echo "== Caddy (automatic HTTPS) =="
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -qq && sudo apt-get install -y -qq caddy >/dev/null
fi

echo "== App user and code =="
id "$SVC_USER" >/dev/null 2>&1 || sudo useradd --system --create-home --home-dir /var/lib/$SVC_USER --shell /usr/sbin/nologin "$SVC_USER"
if [ ! -d "$APP_DIR/.git" ]; then
  sudo git clone -q --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
sudo chown -R "$SVC_USER:$SVC_USER" "$APP_DIR"
sudo -u "$SVC_USER" git -C "$APP_DIR" fetch -q origin "$BRANCH"
sudo -u "$SVC_USER" git -C "$APP_DIR" checkout -q -B "$BRANCH" "origin/$BRANCH"
sudo -u "$SVC_USER" bash -c "cd $APP_DIR && npm ci --omit=dev --no-audit --no-fund --loglevel=error"
echo "$BRANCH" | sudo tee /etc/cinemagraphy-branch >/dev/null

echo "== Settings file /etc/cinemagraphy.env (secrets live only here) =="
if [ ! -f /etc/cinemagraphy.env ]; then
  sudo install -m 600 -o "$SVC_USER" -g "$SVC_USER" /dev/null /etc/cinemagraphy.env
  # F2Media and CartoonFlix throttle Oracle Cloud addresses to a few KB/s, so their *pages* are read
  # through the Vercel relay (videos still play directly). Cinamatic never answers Oracle; it stays off.
  printf 'PORT=7000\nHOST=127.0.0.1\nPUBLIC_BASE_URL=https://%s\nF2MEDIA_RELAY_URL=%s\nSITE_RELAY_HOSTS=cartoonflix.ir\nCINAMATIC_BASEURL=\nADDON_NAME=CopyStream\n' \
    "$DOMAIN" "${RELAY_URL:-https://cinema-graphy-gamma.vercel.app/api/f2relay}" | sudo tee /etc/cinemagraphy.env >/dev/null
  echo "Add secrets with: sudo nano /etc/cinemagraphy.env  (TMDB_API_KEY=...)"
fi

echo "== systemd service, auto-update timer, Caddy site =="
sudo install -m 644 "$APP_DIR/deploy/oracle/cinemagraphy.service" /etc/systemd/system/
sudo install -m 644 "$APP_DIR/deploy/oracle/cinemagraphy-update.service" /etc/systemd/system/
sudo install -m 644 "$APP_DIR/deploy/oracle/cinemagraphy-update.timer" /etc/systemd/system/
sudo install -m 755 "$APP_DIR/deploy/oracle/update.sh" /usr/local/bin/cinemagraphy-update
sed "s/{DOMAIN}/$DOMAIN/" "$APP_DIR/deploy/oracle/Caddyfile" | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now cinemagraphy.service cinemagraphy-update.timer
sudo systemctl restart cinemagraphy.service
sudo systemctl reload caddy || sudo systemctl restart caddy
sleep 2
curl -fsS http://127.0.0.1:7000/health && echo " <- addon is up"
echo "Done. Install link: https://$DOMAIN/manifest.json"
