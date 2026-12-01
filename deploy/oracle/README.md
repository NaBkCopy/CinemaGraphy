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
