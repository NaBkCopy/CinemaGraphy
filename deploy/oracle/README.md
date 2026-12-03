# Running CinemaGraphy on one server (Oracle Cloud Ampere / any Ubuntu VPS)

`server.js` runs the same handler as the Cloudflare Worker, in one Node process: lookups,
`/nk/` and `/hp/` video passthroughs, `/api/f2relay` and `/api/f2mstream`.

1. Open TCP 22/80/443 in the cloud firewall (Oracle: subnet security list).
2. Point a DNS name (e.g. DuckDNS) at the server's public IP.
3. On the server: `DOMAIN=your.name BRANCH=master bash setup.sh`
4. Add `TMDB_API_KEY=...` to `/etc/cinemagraphy.env`, then `sudo systemctl restart cinemagraphy`.

Install link: `https://your.name/manifest.json`

- Logs: `journalctl -u cinemagraphy -f`
- Updates: a timer pulls the branch in `/etc/cinemagraphy-branch` every 10 minutes and restarts on changes.
- HTTPS: Caddy gets and renews the certificate by itself.
- Some Iranian sites throttle Oracle addresses; see the notes in `setup.sh` and `/etc/cinemagraphy.env`.

## Telegram indexer (optional)

Finds Persian-dub streams through Telegram download bots. Full guide: `docs/TELEGRAM.md`.

1. On your PC: `npm install && npm run tg:login` (spare Telegram account). It prints `TG_API_ID`, `TG_API_HASH`, `TG_SESSION`.
2. Add them to `/etc/cinemagraphy.env`, plus `TG_DB_PATH=/var/lib/cinemagraphy/telegram-index.json`.
3. Add the bot to `telegram/recipes.json` (pushed to the branch), then `sudo systemctl restart cinemagraphy`.
4. Check: `curl -s https://your.name/tg/health` and `journalctl -u cinemagraphy -f | grep -i telegram`.
