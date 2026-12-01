/** Fetch-based HTTP client compatible with the axios-like .get/.post used by providers/utils.
 *  Critical: axios serializes `config.params` into the query string. Without this,
 *  TMDB calls miss api_key and landing/meta return empty arrays on Cloudflare.
 *  `maxRedirects: 0` maps to fetch's manual redirect so login flows can read Set-Cookie,
 *  and `headers['set-cookie']` is always an array (like axios in Node).
 */
function withParams(url, params) {
    let finalUrl = String(url || '')
    if (!params || typeof params !== 'object') return finalUrl
    try {
        const u = new URL(finalUrl)
        for (const [k, v] of Object.entries(params)) {
            if (v === undefined || v === null) continue
            if (Array.isArray(v)) {
                u.searchParams.delete(k)
                for (const item of v) u.searchParams.append(k, String(item))
            } else {
                u.searchParams.set(k, String(v))
            }
        }
        return u.toString()
    } catch {
        const qs = Object.entries(params)
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            .join('&')
        return qs ? finalUrl + (finalUrl.includes('?') ? '&' : '?') + qs : finalUrl
    }
}

export function createFetchHttpClient(fetcher = fetch) {
    async function request(method, url, body, config = {}) {
        const timeout = Number(config.timeout) || 15_000
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), timeout)
        try {
            const finalUrl = withParams(url, config.params)
            const headers = {...(config.headers || {})}
            const wantBuffer = config.responseType === 'arraybuffer' || config.responseType === 'blob'
            const init = {
                method,
                headers,
                signal: ctrl.signal,
                redirect: config.maxRedirects === 0 ? 'manual' : 'follow',
            }
            if (body != null && method !== 'GET' && method !== 'HEAD') {
                init.body = typeof body === 'string' || body instanceof URLSearchParams || body instanceof ArrayBuffer
                    ? body
                    : JSON.stringify(body)
                if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
                    headers['Content-Type'] = body instanceof URLSearchParams
                        ? 'application/x-www-form-urlencoded'
                        : typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json'
                }
            }

            const res = await fetcher(finalUrl, init)

            const ct = res.headers.get('content-type') || ''
            let data
            if (wantBuffer) {
                data = await res.arrayBuffer()
            } else if (ct.includes('application/json')) {
                const text = await res.text()
                try { data = JSON.parse(text) } catch { data = text }
            } else {
                data = await res.text()
            }

            const outHeaders = {}
            res.headers.forEach((v, k) => {
                outHeaders[k] = v
                outHeaders[k.toLowerCase()] = v
            })
            const setCookies = typeof res.headers.getSetCookie === 'function'
                ? res.headers.getSetCookie()
                : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : [])
            if (setCookies.length) outHeaders['set-cookie'] = setCookies

            const ok = config.validateStatus ? config.validateStatus(res.status) : res.status < 400
            if (!ok) {
                const err = new Error(`Request failed with status ${res.status}`)
                err.response = {status: res.status, data, headers: outHeaders}
                throw err
            }

            return {data, status: res.status, headers: outHeaders, statusText: res.statusText, url: res.url}
        } finally {
            clearTimeout(timer)
        }
    }

    return {
        get: (url, config = {}) => request('GET', url, null, config),
        post: (url, body, config = {}) => request('POST', url, body, config),
    }
}
