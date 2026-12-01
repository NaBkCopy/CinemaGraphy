/** /diag/sources — checks whether each provider site answers requests sent from this Worker.
 *  Tries the addon's own User-Agent and a normal browser User-Agent so blocks by UA vs by IP can be told apart.
 *  Only fetches fixed, public search URLs; returns status metadata, never page bodies. */
const ADDON_UA = 'Mozilla/5.0 (compatible; StremioIRProviders/2.3)'
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const DIAG_TARGETS = [
    {key: 'f2media', envKey: 'F2MEDIA_BASEURL', path: '/wp-json/wp/v2/posts?search=avatar&per_page=3'},
    {key: 'f2media-html', envKey: 'F2MEDIA_BASEURL', path: '/?s=avatar'},
    {key: 'f2media-page', envKey: 'F2MEDIA_BASEURL', path: '/4223/avatar-2009-farsi-dubbed/'},
    {key: 'cinamatic', envKey: 'CINAMATIC_BASEURL', path: '/?s=avatar'},
    {key: 'aslmoviez', envKey: 'ASLMOVIEZ_BASEURL', path: '/?s=avatar'},
    {key: 'serialblog', envKey: 'SERIALBLOG_BASEURL', path: '/?s=avatar'},
    {key: 'animex', envKey: 'ANIMEX_BASEURL', path: '/?s=naruto'},
    {key: 'digimovie', envKey: 'DIGIMOVIE_BASEURL', path: '/?s=avatar'},
    {key: 'avamovie', envKey: 'AVAMOVIE_BASEURL', path: '/?s=avatar'},
    {key: 'donyayeserial', envKey: 'DONYAYESERIAL_BASEURL', path: '/?s=avatar'},
    {key: 'peepboxtv', envKey: 'PEEPBOXTV_BASEURL', path: '/'},
    {key: 'farsiplex', envKey: 'FARSIPLEX_BASEURL', path: '/'},
]

async function probe(url, ua, fetcher) {
    const t0 = Date.now()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 12_000)
    try {
        const res = await fetcher(url, {headers: {'User-Agent': ua, Accept: 'text/html,application/json,*/*'}, redirect: 'follow', signal: ctrl.signal})
        const text = await res.text()
        const title = (text.match(/<title[^>]*>([^<]{0,120})/i) || [])[1] || null
        return {
            status: res.status,
            ms: Date.now() - t0,
            finalUrl: res.url,
            server: res.headers.get('server'),
            contentType: res.headers.get('content-type'),
            bytes: text.length,
            title: title ? title.trim() : null,
            looksLikeLogin: /sign-in|login|ورود|captcha|challenge/i.test(res.url + ' ' + (title || '')),
        }
    } catch (error) {
        return {error: error?.name === 'AbortError' ? 'timeout' : String(error?.message || error), ms: Date.now() - t0}
    } finally {
        clearTimeout(timer)
    }
}

export async function runSourceDiagnostics(env = {}, fetcher = fetch) {
    const results = await Promise.all(DIAG_TARGETS.map(async (t) => {
        const base = String(env[t.envKey] || '').replace(/\/+$/, '')
        if (!base) return {key: t.key, configured: false}
        const url = base + t.path
        const [addonUa, browserUa] = await Promise.all([probe(url, ADDON_UA, fetcher), probe(url, BROWSER_UA, fetcher)])
        return {key: t.key, configured: true, url, addonUa, browserUa}
    }))
    return {checkedAt: new Date().toISOString(), results}
}
