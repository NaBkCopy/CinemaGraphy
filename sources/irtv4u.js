/**
 * IRTV4U (irtv4u.com, also irantv24.com): Turkish series dubbed into Persian, no login, plays outside Iran.
 * Catalog: /archive/farsi-dubbed/page/N/ (18 cards a page). Series: /series/<slug>/page/N/ lists episodes.
 * Episode pages iframe playertv24.com/video/<hash>; POST /player/index.php?do=getVideo returns a signed
 * HLS master (securedLink), so streams are resolved when they are requested.
 */
export const IRTV4U_PREFIX = 'irtv4u:'
export const IRTV4U_CATALOG_ID = 'irtv4u_dubbed'
export const DEFAULT_IRTV4U_BASEURL = 'https://www.irtv4u.com'
const PLAYER = 'https://playertv24.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const PAGE_SIZE = 18

const flagOn = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase())
export const isIrtv4uEnabled = (env = {}) => flagOn(env.ENABLE_IRTV4U)
const baseOf = (env = {}) => String(env.IRTV4U_BASEURL || DEFAULT_IRTV4U_BASEURL).trim().replace(/\/+$/, '')
const decode = (s) => String(s || '').replace(/&#8211;/g, '-').replace(/&#8217;/g, "'").replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim()

const cache = new Map()
async function getHtml(url, httpClient, ttlMs = 20 * 60_000) {
    const hit = cache.get(url)
    if (hit && Date.now() - hit.at < ttlMs) return hit.data
    const res = await httpClient.get(url, {timeout: 12_000, headers: {'User-Agent': UA, Accept: 'text/html'}})
    const data = typeof res?.data === 'string' ? res.data : ''
    cache.set(url, {at: Date.now(), data})
    if (cache.size > 300) cache.delete(cache.keys().next().value)
    return data
}

export function irtv4uManifestCatalogs(env = {}, lang = 'fa') {
    if (!isIrtv4uEnabled(env)) return []
    const en = String(lang || '').toLowerCase().startsWith('en')
    return [{id: IRTV4U_CATALOG_ID, type: 'series', name: en ? 'IRTV4U Turkish Series (Persian Dub)' : 'سریال ترکی دوبله فارسی — IRTV4U', extra: [{name: 'skip'}, {name: 'search'}]}]
}

/** Series cards on archive and search pages. */
export function parseCards(html) {
    const out = []
    const seen = new Set()
    const re = /<a class="irtv24-cc__poster" href="https?:\/\/[^/]+\/series\/([a-z0-9-]+)\/"[^>]*aria-label="([^"]*)"[\s\S]*?<img[^>]*src="([^"]+)"/gi
    let m
    while ((m = re.exec(String(html || '')))) {
        if (seen.has(m[1])) continue
        seen.add(m[1])
        out.push({slug: m[1], name: decode(m[2]), poster: m[3]})
    }
    return out
}

/** Search results only link series; keep the dubbed ones. */
export function parseSearchSeries(html) {
    return [...new Set([...String(html || '').matchAll(/href="https?:\/\/[^/]+\/series\/([a-z0-9-]+)\/"/gi)].map((m) => m[1]))]
        .filter((slug) => /-(?:fa|farsi|gem|mbc)-dub$/.test(slug))
}

export const isDubSlug = (slug) => /-dub$/.test(String(slug || ''))
const nameFromSlug = (slug) => String(slug).replace(/-(?:fa|farsi|gem|mbc)-dub$/, '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

export async function irtv4uListCatalog(catalogId, search, env, httpClient, skip = 0) {
    if (!isIrtv4uEnabled(env) || catalogId !== IRTV4U_CATALOG_ID) return {metas: []}
    const base = baseOf(env)
    const q = String(search || '').trim()
    const toMeta = (c) => ({id: `${IRTV4U_PREFIX}${c.slug}`, type: 'series', name: c.name, poster: c.poster, posterShape: 'poster'})
    if (q) {
        if (Number(skip) > 0) return {metas: []}
        const html = await getHtml(`${base}/?s=${encodeURIComponent(q)}`, httpClient)
        const cards = new Map(parseCards(html).map((c) => [c.slug, c]))
        return {metas: parseSearchSeries(html).map((slug) => toMeta(cards.get(slug) || {slug, name: nameFromSlug(slug)}))}
    }
    const page = Math.floor((Number(skip) || 0) / PAGE_SIZE) + 1
    const html = await getHtml(`${base}/archive/farsi-dubbed/${page > 1 ? `page/${page}/` : ''}`, httpClient)
    return {metas: parseCards(html).filter((c) => isDubSlug(c.slug)).map(toMeta)}
}

/** Episodes on one series page: [{slug, episode, thumb, released}]. */
export function parseSeriesEpisodes(html) {
    const out = []
    const parts = String(html || '').split(/(?=<a (?:class="[^"]*" )?href="https?:\/\/[^/"]+\/episode\/)/i)
    for (const part of parts) {
        const slug = (part.match(/^<a (?:class="[^"]*" )?href="https?:\/\/[^/"]+\/episode\/([a-z0-9-]+)\/"/i) || [])[1]
        const block = part.slice(0, part.indexOf('</a>') + 1 || 2000)
        const num = (block.match(/irtv24-sx-ep__num"><small>E<\/small>(\d+)</) || [])[1]
        if (!slug || !num) continue
        out.push({slug, episode: Number(num), thumb: (block.match(/<img src="([^"]+)"/) || [])[1], released: (block.match(/<time datetime="([^"]+)"/) || [])[1]})
    }
    return out
}

export function parseSeriesInfo(html) {
    const h = String(html || '')
    const pick = (re) => decode((h.match(re) || [])[1] || '')
    return {
        name: pick(/<h1 class="irtv24-sx-title"[^>]*>([^<]+)</),
        faName: pick(/<div class="irtv24-sx-fa"[^>]*><span lang="fa"[^>]*>([^<]+)</),
        poster: pick(/<div class="irtv24-sx-poster">\s*<img src="([^"]+)"/),
        background: pick(/irtv24-sx-hero__bg"[^>]*><img src="([^"]+)"/),
        description: pick(/<p class="irtv24-sx-summary"[^>]*>([^<]+)</),
        englishName: pick(/irtv24-sx-about__story">\s*<h3[^>]*>([^<]+)</),
        lastPage: Math.max(1, ...[...h.matchAll(/\/page\/(\d+)\/#episodes/g)].map((m) => Number(m[1]))),
    }
}

async function seriesData(slug, env, httpClient) {
    const base = baseOf(env)
    const first = await getHtml(`${base}/series/${slug}/`, httpClient)
    const info = parseSeriesInfo(first)
    const pages = [first]
    const extra = []
    for (let p = 2; p <= Math.min(info.lastPage, 12); p++) extra.push(getHtml(`${base}/series/${slug}/page/${p}/`, httpClient).catch(() => ''))
    pages.push(...(await Promise.all(extra)))
    const eps = new Map()
    for (const html of pages) for (const e of parseSeriesEpisodes(html)) if (!eps.has(e.episode)) eps.set(e.episode, e)
    return {info, episodes: [...eps.values()].sort((a, b) => a.episode - b.episode)}
}

function parseId(id) {
    const m = String(id || '').match(/^irtv4u:([a-z0-9-]+)(?::(\d+):(\d+))?$/i)
    return m ? {slug: m[1].toLowerCase(), season: m[2] ? Number(m[2]) : null, episode: m[3] ? Number(m[3]) : null} : null
}

export async function irtv4uGetMeta(id, env, httpClient) {
    const parsed = parseId(id)
    if (!parsed || !isIrtv4uEnabled(env)) return null
    const {info, episodes} = await seriesData(parsed.slug, env, httpClient)
    const name = info.name || nameFromSlug(parsed.slug)
    return {
        meta: {
            id: `${IRTV4U_PREFIX}${parsed.slug}`,
            type: 'series',
            name,
            poster: info.poster || undefined,
            background: info.background || info.poster || undefined,
            description: [info.faName, info.englishName && info.englishName !== name ? info.englishName : '', info.description, 'دوبله فارسی'].filter(Boolean).join(' · '),
            videos: episodes.map((e) => ({
                id: `${IRTV4U_PREFIX}${parsed.slug}:1:${e.episode}`,
                title: `Episode ${e.episode}`,
                season: 1,
                episode: e.episode,
                thumbnail: e.thumb,
                released: e.released,
            })),
        },
    }
}

export const extractPlayerHash = (html) => (String(html || '').match(/playertv24\.com\/video\/([a-f0-9]{16,64})/i) || [])[1] || null

/** Ask the player for a signed HLS master for one video hash. */
export async function resolvePlayerHash(hash, referer, httpClient) {
    const body = `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(referer)}`
    const res = await httpClient.post(`${PLAYER}/player/index.php?data=${hash}&do=getVideo`, body, {
        timeout: 12_000,
        headers: {
            'User-Agent': UA,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Origin: PLAYER,
            Referer: `${PLAYER}/video/${hash}`,
        },
    })
    let data = res?.data
    if (typeof data === 'string') { try { data = JSON.parse(data) } catch { data = null } }
    return data && (data.securedLink || data.videoSource) ? data : null
}

export async function irtv4uGetStreams(id, env, httpClient) {
    const parsed = parseId(id)
    if (!parsed || !isIrtv4uEnabled(env) || parsed.episode == null) return {streams: []}
    const {episodes} = await seriesData(parsed.slug, env, httpClient)
    const ep = episodes.find((e) => e.episode === parsed.episode)
    if (!ep) return {streams: []}
    const base = baseOf(env)
    const html = await getHtml(`${base}/episode/${ep.slug}/`, httpClient, 6 * 3600_000)
    const hash = extractPlayerHash(html)
    if (!hash) return {streams: []}
    const data = await resolvePlayerHash(hash, `${base}/`, httpClient)
    if (!data) return {streams: []}
    return {
        streams: [{
            name: 'IRTV4U',
            title: `IRTV4U · دوبله فارسی\nHLS 480p-1080p · E${ep.episode}`,
            url: data.securedLink || data.videoSource,
            behaviorHints: {bingeGroup: `irtv4u-${parsed.slug}`},
        }],
    }
}
