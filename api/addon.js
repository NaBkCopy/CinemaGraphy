// Heavy half of the addon, run on Vercel.
//
// The Cloudflare Worker (the address users install) keeps the manifest and the video
// passthroughs, and forwards catalog/meta/stream lookups here, because those search and
// parse several sites and need far more than the 10 ms of CPU the Workers free plan allows.
// This runs the exact same Worker handler in Node. The Worker sends the original path
// (including /c/<config>/), the viewer's country and its own origin, so stream URLs that
// go through /nk/ or /hp/ still point at the Worker.
// Optional BACKEND_KEY env (same value on both sides): then the Worker must send it.
import fs from 'node:fs'
import {createWorkerHandler} from '../cloudflare/worker.js'

const KNOWN_PREFIXES = /^\/(?:c\/[^/]+\/)?(?:catalog|meta|stream|subtitles)\//

function workerVars() {
    try {
        const raw = fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
        return JSON.parse(raw).vars || {}
    } catch {
        return {}
    }
}

const VARS = workerVars()
const handler = createWorkerHandler()

export default async function addon(req, res) {
    const key = String(process.env.BACKEND_KEY || '')
    if (key && req.headers['x-cg-key'] !== key) {
        res.statusCode = 403
        return res.end('forbidden')
    }
    const query = new URL(req.url, 'http://backend.local').searchParams
    const path = String(query.get('path') || '')
    if (!KNOWN_PREFIXES.test(path)) {
        res.statusCode = 404
        return res.end('not found')
    }
    const origin = /^https:\/\/[a-z0-9.-]+$/i.test(String(req.headers['x-cg-origin'] || '')) ? req.headers['x-cg-origin'] : `https://${req.headers.host}`
    const country = String(req.headers['x-cg-country'] || req.headers['x-vercel-ip-country'] || '').slice(0, 2).toUpperCase()
    const env = {
        ...VARS,
        ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === 'string')),
        __BACKEND: '1',
        __FORWARD_ORIGIN: origin,
        __FORWARD_COUNTRY: country,
    }
    const response = await handler(new Request(`${origin}${path}`, {method: 'GET', headers: {'user-agent': String(req.headers['user-agent'] || '')}}), env)
    res.statusCode = response.status
    response.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding'].includes(k)) res.setHeader(k, v) })
    res.end(Buffer.from(await response.arrayBuffer()))
}
