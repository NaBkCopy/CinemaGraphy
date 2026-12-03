// Single-server runtime (VPS, e.g. Oracle Cloud): runs the same handler as the Cloudflare
// Worker, but everything in one Node process — catalog/meta/stream lookups, the Namakade and
// PersianHive video passthroughs (/nk/, /hp/), and the F2Media page relay and Film2Movie
// video relay (/api/f2relay, /api/f2mstream). No CPU limit here, so nothing is forwarded.
//
// Settings: the "vars" of wrangler.jsonc, overridden by the process environment
// (run with `node --env-file=.env server.js`). Put it behind Caddy/nginx for HTTPS; the
// public address is taken from Host + X-Forwarded-Proto, or PUBLIC_BASE_URL if set.
import fs from 'node:fs'
import http from 'node:http'
import {Readable} from 'node:stream'
import {pathToFileURL} from 'node:url'

import {createWorkerHandler} from './cloudflare/worker.js'
import f2relay from './api/f2relay.js'
import f2mstream from './api/f2mstream.js'
import {createTelegramFromEnv, handleTelegramRequest, parseStreamPath, telegramStreamsFor} from './telegram/http.js'
import {createLinkChecker} from './lib/link-check.js'

// Small in-memory stand-in for the Workers Cache API (caches.default), used for the 90 s stream cache.
export function createMemoryCache({maxEntries = 2000} = {}) {
    const store = new Map()
    const keyOf = (req) => (typeof req === 'string' ? req : req.url)
    return {
        async match(req) {
            const k = keyOf(req)
            const hit = store.get(k)
            if (!hit) return undefined
            if (hit.expires < Date.now()) { store.delete(k); return undefined }
            return new Response(hit.body, {status: hit.status, headers: hit.headers})
        },
        async put(req, response) {
            const cc = response.headers.get('cache-control') || ''
            const age = Number((cc.match(/s-maxage=(\d+)/) || cc.match(/max-age=(\d+)/) || [])[1]) || 60
            const body = await response.arrayBuffer()
            if (store.size >= maxEntries) store.delete(store.keys().next().value)
            store.set(keyOf(req), {body, status: response.status, headers: [...response.headers], expires: Date.now() + age * 1000})
        },
        async delete(req) { return store.delete(keyOf(req)) },
    }
}

export function loadServerEnv(processEnv = process.env, wranglerPath = new URL('./wrangler.jsonc', import.meta.url)) {
    let vars = {}
    try { vars = JSON.parse(fs.readFileSync(wranglerPath, 'utf8')).vars || {} } catch { /* none */ }
    const env = {...vars, ...Object.fromEntries(Object.entries(processEnv).filter(([, v]) => typeof v === 'string'))}
    // Those point at the Vercel half of the Cloudflare setup; here everything runs locally.
    for (const k of ['ADDON_BACKEND_URL', 'F2MEDIA_RELAY_URL', 'FILM2MOVIE_RELAY_URL']) {
        if (!processEnv[k]) delete env[k]
    }
    return env
}

/**
 * Finish a /stream/ JSON response: drop links that don't answer (when a checker is given), then
 * put the Telegram streams first (dubbed, so they lead). The Telegram lookup has its own time
 * limit (TG_STREAM_WAIT_MS); when it runs out the other streams are shown without it.
 */
export async function mergeTelegramStreams(response, tgStreamsPromise, {checker = null, localize} = {}) {
    if (response.status !== 200) return response
    let data
    try { data = JSON.parse(await response.clone().text()) } catch { return response }
    let rest = Array.isArray(data?.streams) ? data.streams : []
    const dropped = []
    const onDrop = (st, why) => { let host = ''; try { host = new URL(st.url).host } catch { /* */ } dropped.push(`${host}: ${why}`) }
    const checking = checker ? checker.filter(rest, {skip: (s) => /\/tg\/v\//.test(s.url), localize, onDrop}).catch(() => rest) : Promise.resolve(rest)
    const [extra, checked] = await Promise.all([Promise.resolve(tgStreamsPromise).catch(() => []), checking])
    if (dropped.length) console.log(JSON.stringify({level: 'info', message: 'dead links hidden', total: rest.length, hidden: dropped.length, why: dropped.slice(0, 20)}))
    if (!extra?.length && checked.length === rest.length) return response
    rest = checked
    const streams = [...(extra || []), ...rest]
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    headers.set('cache-control', 'no-store')
    return new Response(JSON.stringify({...data, streams}), {status: 200, headers})
}

function publicBase(req, env) {
    const fixed = String(env.PUBLIC_BASE_URL || '').replace(/\/+$/, '')
    if (fixed) return fixed
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim()
    return `${proto === 'https' ? 'https' : 'http'}://${host}`
}

export function createServer(env = loadServerEnv(), {telegram = createTelegramFromEnv(env), fetcher = fetch} = {}) {
    if (typeof globalThis.caches === 'undefined') globalThis.caches = {default: createMemoryCache()}
    const handler = createWorkerHandler()
    // Dead-link filter for stream lists; LINK_CHECK=0 turns it off.
    const checker = /^(0|false|off)$/i.test(String(env.LINK_CHECK || '')) ? null : createLinkChecker({
        fetcher,
        timeoutMs: Number(env.LINK_CHECK_TIMEOUT_MS) || 3000,
    })
    const localPort = Number(env.PORT) > 0 ? Number(env.PORT) : 7000
    return http.createServer(async (req, res) => {
        try {
            const base = publicBase(req, env)
            const path = req.url || '/'
            // Film2Movie video relay always points at this server.
            const reqEnv = {...env}
            if (!reqEnv.FILM2MOVIE_RELAY_URL) reqEnv.FILM2MOVIE_RELAY_URL = `${base}/api/f2mstream`
            if (/^\/api\/f2relay(?:\?|$)/.test(path)) return await f2relay(req, res)
            if (/^\/api\/f2mstream(?:\?|$)/.test(path)) return await f2mstream(req, res)
            // Telegram indexer: video relay and health (only when TG_* settings are present).
            if (path.startsWith('/tg/') && await handleTelegramRequest(telegram, req, res)) return
            // Persian-dub streams found through Telegram bots, looked up next to the other sources.
            const streamPath = req.method === 'GET' ? parseStreamPath(path.split('?')[0]) : null
            const tgStreams = streamPath && telegram ? telegramStreamsFor(telegram, path.split('?')[0], base, env, fetcher).catch(() => []) : null

            const headers = new Headers()
            for (const [k, v] of Object.entries(req.headers)) {
                if (v === undefined || k.startsWith(':')) continue
                headers.set(k, Array.isArray(v) ? v.join(', ') : String(v))
            }
            // Optional: a country header from the reverse proxy (e.g. a GeoIP module) hides Iran-only hosts abroad.
            const country = String(req.headers['x-country'] || env.DEFAULT_VIEWER_COUNTRY || '').slice(0, 2).toUpperCase()
            if (country) headers.set('cf-ipcountry', country)
            const controller = new AbortController()
            res.on('close', () => { if (!res.writableFinished) controller.abort() })
            const request = new Request(`${base}${path}`, {method: req.method, headers, signal: controller.signal})
            let response = await handler(request, reqEnv)
            if (streamPath && (tgStreams || checker)) {
                // Links that point back at this server (/nk/, /hp/, relays) are checked over loopback.
                const localize = (u) => (u.startsWith(base) ? `http://127.0.0.1:${localPort}${u.slice(base.length)}` : u)
                response = await mergeTelegramStreams(response, tgStreams || [], {checker, localize})
            }

            res.statusCode = response.status
            response.headers.forEach((v, k) => {
                if (['content-encoding', 'transfer-encoding', 'connection'].includes(k)) return
                res.setHeader(k, v)
            })
            if (!response.body || req.method === 'HEAD') { res.end(); return }
            // Stream bodies (video passthrough) instead of buffering them.
            const body = Readable.fromWeb(response.body)
            body.on('error', () => res.destroy())
            body.pipe(res)
        } catch (error) {
            if (!res.headersSent) { res.statusCode = 500; res.setHeader('content-type', 'text/plain') }
            res.end('internal error')
            console.error(JSON.stringify({level: 'error', message: 'request failed', error: String(error?.message || error)}))
        }
    })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const env = loadServerEnv()
    const port = Number(env.PORT) > 0 ? Number(env.PORT) : 7000
    const host = env.HOST || '127.0.0.1'
    const telegram = createTelegramFromEnv(env)
    const server = createServer(env, {telegram})
    server.listen(port, host, () => console.log(`CinemaGraphy server on http://${host}:${port}/manifest.json`))
    if (telegram) {
        // Log in at start so the first stream request doesn't wait for it; check bots periodically.
        telegram.connect().catch(() => {})
        telegram.startHealthTimer()
        console.log(`Telegram indexer on: ${telegram.recipes.map((r) => '@' + r.bot).join(', ')}`)
    }
    const stop = () => server.close(() => process.exit(0))
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
}
