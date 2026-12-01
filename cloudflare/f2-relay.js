import {isF2MediaHost} from '../sources/f2media.js'

function withParams(url, params) {
    const u = new URL(String(url))
    for (const [k, v] of Object.entries(params || {})) {
        if (v === undefined || v === null) continue
        u.searchParams.set(k, String(v))
    }
    return u.toString()
}

/**
 * F2Media blocks Cloudflare Workers (400 on every page). When F2MEDIA_RELAY_URL is set
 * (the /api/f2relay function of this repo deployed on Vercel), F2Media page requests go
 * through it; everything else uses the normal client.
 */
export function createF2RelayClient(httpClient, env = {}) {
    const relay = String(env.F2MEDIA_RELAY_URL || '').trim()
    if (!relay || !httpClient) return httpClient
    const key = String(env.F2MEDIA_RELAY_KEY || '').trim()
    const route = (url, config = {}) => {
        let target
        try { target = new URL(withParams(url, config.params)) } catch { return [url, config] }
        if (!isF2MediaHost(target.hostname)) return [url, config]
        const params = {url: target.toString()}
        if (key) params.key = key
        const {params: _ignored, ...rest} = config
        const headers = {...(rest.headers || {})}
        delete headers.Cookie
        delete headers.cookie
        return [relay, {...rest, headers, params, timeout: Math.max(Number(rest.timeout) || 0, 25_000)}]
    }
    return {
        ...httpClient,
        get: (url, config) => httpClient.get(...route(url, config)),
        post: (url, body, config) => httpClient.post(url, body, config),
    }
}
