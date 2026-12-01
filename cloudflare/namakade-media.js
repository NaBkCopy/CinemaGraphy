// Namakade's CDN (media.negahestan.com) answers every request without a namakade.com Referer
// with the same 41 MB placeholder clip. Many players (Nuvio, Stremio web) can't send that header,
// so the Worker streams the file itself: /nk/<base64url path>/<file name>.

const MEDIA_HOST = 'media.negahestan.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']

const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s) => {
    const b = String(s).replace(/-/g, '+').replace(/_/g, '/')
    return decodeURIComponent(escape(atob(b + '='.repeat((4 - (b.length % 4)) % 4))))
}

/** Rewrite Namakade stream URLs to go through this Worker. */
export function routeNamakadeStreams(streams, origin) {
    if (!origin || !Array.isArray(streams)) return streams
    return streams.map((stream) => {
        let u
        try { u = new URL(stream?.url) } catch { return stream }
        if (u.hostname !== MEDIA_HOST) return stream
        const file = u.pathname.split('/').pop() || 'video.mp4'
        const {behaviorHints = {}, ...rest} = stream
        const {proxyHeaders, notWebReady, ...hints} = behaviorHints
        return {...rest, url: `${origin}/nk/${b64url(u.pathname + u.search)}/${file}`, behaviorHints: {...hints, notWebReady: false}}
    })
}

export async function handleNamakadeMedia(request, pathname, fetcher = fetch) {
    const m = pathname.match(/^\/nk\/([A-Za-z0-9_-]+)(?:\/[^/]*)?$/)
    if (!m) return new Response('Not Found', {status: 404})
    let path
    try { path = unb64url(m[1]) } catch { return new Response('Bad Request', {status: 400}) }
    if (!path.startsWith('/') || path.startsWith('//')) return new Response('Bad Request', {status: 400})
    const headers = {Referer: 'https://namakade.com/', 'User-Agent': UA, Accept: '*/*'}
    const range = request.headers.get('range')
    if (range) headers.Range = range
    const upstream = await fetcher(`https://${MEDIA_HOST}${path}`, {method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers, redirect: 'follow'})
    const out = new Headers()
    for (const h of PASS_HEADERS) {
        const v = upstream.headers.get(h)
        if (v) out.set(h, v)
    }
    if (!out.has('accept-ranges')) out.set('accept-ranges', 'bytes')
    out.set('access-control-allow-origin', '*')
    out.set('cache-control', 'public, max-age=86400')
    return new Response(request.method === 'HEAD' ? null : upstream.body, {status: upstream.status, headers: out})
}
