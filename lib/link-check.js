// Cheap dead-link filter for stream lists (server.js only).
//
// Each link gets one tiny request: GET with "Range: bytes=0-0" (one byte), redirects followed,
// a few seconds at most. A link is hidden only on a clear "no": 404/410 or another 4xx/5xx
// (except 401/403/429, which often mean "not from this server's network"), or a web page
// (text/html) instead of video. A timeout or network error says more about the route from this
// server than about the viewer's, so those links stay. Results are remembered (good: hours, dead: minutes),
// and a site whose links keep failing is skipped for a while without new requests.
// Streams without an http url (torrents) and Telegram relay links are never checked.

const DEFAULTS = {timeoutMs: 3000, okTtlMs: 3 * 3600_000, deadTtlMs: 30 * 60_000, hostDownAfter: 3, hostDownMs: 10 * 60_000, concurrency: 16, budgetMs: 4500}

export function createLinkChecker(options = {}) {
    const o = {...DEFAULTS, ...options}
    const fetcher = o.fetcher || fetch
    const results = new Map() // url -> {ok, until, why}
    const hosts = new Map() // host -> {fails, downUntil}

    function remember(url, ok, why, {soft = false} = {}) {
        // soft = no clear answer (timeout, network error): keep the link, remember briefly, and
        // don't count it against the site.
        results.set(url, {ok, why, until: Date.now() + (ok ? (soft ? 10 * 60_000 : o.okTtlMs) : o.deadTtlMs)})
        if (results.size > 20_000) results.delete(results.keys().next().value)
        let host = ''
        try { host = new URL(url).host } catch { /* ignore */ }
        const h = hosts.get(host) || {fails: 0, downUntil: 0}
        if (soft) { /* no verdict on the site */ } else if (ok) h.fails = 0
        else if (++h.fails >= o.hostDownAfter) h.downUntil = Date.now() + o.hostDownMs
        hosts.set(host, h)
        return ok
    }

    const lastWhy = (url) => results.get(url)?.why || ''

    /** true = playable (or unknown), false = dead. Never throws. */
    async function check(url, headers = {}, targetUrl = url) {
        const cached = results.get(url)
        if (cached && cached.until > Date.now()) return cached.ok
        let host = ''
        try { host = new URL(url).host } catch { return remember(url, false, 'bad url') }
        if ((hosts.get(host)?.downUntil || 0) > Date.now()) return false
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), o.timeoutMs)
        try {
            const res = await fetcher(targetUrl, {
                method: 'GET',
                redirect: 'follow',
                signal: controller.signal,
                headers: {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', ...headers, Range: 'bytes=0-0'},
            })
            try { await res.body?.cancel() } catch { /* ignore */ }
            if ([401, 403, 429].includes(res.status)) return remember(url, true, `http ${res.status} (kept)`, {soft: true})
            if (res.status >= 400) return remember(url, false, `http ${res.status}`)
            const type = String(res.headers.get('content-type') || '').toLowerCase()
            const isPlaylist = /\.m3u8(?:[?#]|$)/i.test(url) || /mpegurl/.test(type)
            if (type.includes('text/html') && !isPlaylist) return remember(url, false, 'web page, not video')
            return remember(url, true, 'ok')
        } catch (error) {
            return remember(url, true, controller.signal.aborted ? 'timeout (kept)' : `network: ${error?.message || error} (kept)`, {soft: true})
        } finally {
            clearTimeout(timer)
        }
    }

    /**
     * Keep the streams that answer. `localize(url)` may map links that point at this server to a
     * loopback address. Links still unchecked when the time budget runs out are kept.
     */
    async function filter(streams, {skip = () => false, localize = (u) => u, onDrop = () => {}} = {}) {
        if (!Array.isArray(streams) || !streams.length) return streams
        const verdict = new Array(streams.length).fill(true)
        const jobs = []
        streams.forEach((s, i) => {
            if (!s?.url || !/^https?:\/\//i.test(s.url) || skip(s)) return
            jobs.push(() => check(s.url, s.behaviorHints?.proxyHeaders?.request || {}, localize(s.url)).then((ok) => { verdict[i] = ok }))
        })
        let next = 0
        const worker = async () => { while (next < jobs.length) await jobs[next++]() }
        const all = Promise.all(Array.from({length: Math.min(o.concurrency, jobs.length)}, worker))
        await Promise.race([all, new Promise((r) => { const t = setTimeout(r, o.budgetMs); t.unref?.() })])
        streams.forEach((s, i) => { if (!verdict[i]) onDrop(s, lastWhy(s.url) || 'site down') })
        return streams.filter((_, i) => verdict[i])
    }

    return {check, filter, stats: () => ({urls: results.size, hostsDown: [...hosts.values()].filter((h) => h.downUntil > Date.now()).length})}
}
