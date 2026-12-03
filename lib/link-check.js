// Cheap dead-link filter for stream lists (server.js only).
//
// Each link gets one tiny request: GET with "Range: bytes=0-0" (one byte), redirects followed,
// a few seconds at most. A link is hidden when it times out, answers 4xx/5xx, or answers with
// a web page (text/html) instead of video. Results are remembered (good: hours, dead: minutes),
// and a site whose links keep failing is skipped for a while without new requests.
// Streams without an http url (torrents) and Telegram relay links are never checked.

const DEFAULTS = {timeoutMs: 3000, okTtlMs: 3 * 3600_000, deadTtlMs: 30 * 60_000, hostDownAfter: 3, hostDownMs: 10 * 60_000, concurrency: 16, budgetMs: 4500}

export function createLinkChecker(options = {}) {
    const o = {...DEFAULTS, ...options}
    const fetcher = o.fetcher || fetch
    const results = new Map() // url -> {ok, until, why}
    const hosts = new Map() // host -> {fails, downUntil}

    function remember(url, ok, why) {
        results.set(url, {ok, why, until: Date.now() + (ok ? o.okTtlMs : o.deadTtlMs)})
        if (results.size > 20_000) results.delete(results.keys().next().value)
        let host = ''
        try { host = new URL(url).host } catch { /* ignore */ }
        const h = hosts.get(host) || {fails: 0, downUntil: 0}
        if (ok) h.fails = 0
        else if (++h.fails >= o.hostDownAfter) h.downUntil = Date.now() + o.hostDownMs
        hosts.set(host, h)
        return ok
    }

    /** true = playable, false = dead. Never throws. */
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
            if (res.status >= 400) return remember(url, false, `http ${res.status}`)
            const type = String(res.headers.get('content-type') || '').toLowerCase()
            const isPlaylist = /\.m3u8(?:[?#]|$)/i.test(url) || /mpegurl/.test(type)
            if (type.includes('text/html') && !isPlaylist) return remember(url, false, 'web page, not video')
            return remember(url, true, 'ok')
        } catch (error) {
            return remember(url, false, controller.signal.aborted ? 'timeout' : String(error?.message || error))
        } finally {
            clearTimeout(timer)
        }
    }

    /**
     * Keep the streams that answer. `localize(url)` may map links that point at this server to a
     * loopback address. Links still unchecked when the time budget runs out are kept.
     */
    async function filter(streams, {skip = () => false, localize = (u) => u} = {}) {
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
        return streams.filter((_, i) => verdict[i])
    }

    return {check, filter, stats: () => ({urls: results.size, hostsDown: [...hosts.values()].filter((h) => h.downUntil > Date.now()).length})}
}
