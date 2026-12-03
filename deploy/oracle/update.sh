#!/usr/bin/env bash
# Pull the latest code from GitHub; restart only if something changed. Run by cinemagraphy-update.timer.
set -euo pipefail
APP_DIR=/opt/cinemagraphy
BRANCH="$(cat /etc/cinemagraphy-branch 2>/dev/null || echo master)"
cd "$APP_DIR"
sudo -u cinemagraphy git fetch -q origin "$BRANCH"
G="sudo -u cinemagraphy git"
OLD="$($G rev-parse HEAD)"; NEW="$($G rev-parse "origin/$BRANCH")"
[ "$OLD" = "$NEW" ] && exit 0
sudo -u cinemagraphy git checkout -q -B "$BRANCH" "origin/$BRANCH"
if ! $G diff --quiet "$OLD" "$NEW" -- package.json package-lock.json; then
  sudo -u cinemagraphy npm ci --omit=dev --no-audit --no-fund --loglevel=error
fi
systemctl restart cinemagraphy.service
echo "updated $OLD -> $NEW"
