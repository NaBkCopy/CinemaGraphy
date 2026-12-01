/**
 * PersianHive (persianhive.com): full Iranian series and films, no login, plays outside Iran.
 * Series are WordPress categories (/category/<slug>/), episodes are posts "<slug>-episode-N"
 * (or "-part-N"), and each page embeds an unsigned HLS playlist on persianhive.stream.
 */
export const PERSIANHIVE_PREFIX = 'persianhive:'
export const DEFAULT_PERSIANHIVE_BASEURL = 'https://persianhive.com'
export const PERSIANHIVE_MOVIE_CATALOG_ID = 'persianhive_movies'
export const PERSIANHIVE_SERIES_CATALOG_ID = 'persianhive_series'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
// Categories in the sitemap that are not series.
const NOT_SERIES = new Set(['actor', 'tvshows', 'movies', 'movies_films', 'films', 'uncategorized', 'live-tv', 'music', 'news', 'series', 'series-web'])
const PAGE_SIZE = 50

const flagOn = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase())
export const isPersianhiveEnabled = (env = {}) => flagOn(env.ENABLE_PERSIANHIVE)
export const persianhiveBase = (env = {}) => String(env.PERSIANHIVE_BASEURL || DEFAULT_PERSIANHIVE_BASEURL).trim().replace(/\/+$/, '')

const titleCase = (slug) => String(slug || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim()
const decodeEntities = (s) => String(s || '').replace(/&#8211;/g, '-').replace(/&#8217;/g, "'").replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"')

const cache = new Map()
async function getHtml(url, httpClient, ttlMs = 15 * 60_000) {
    const hit = cache.get(url)
    if (hit && Date.now() - hit.at < ttlMs) return hit.data
    const res = await httpClient.get(url, {timeout: 12_000, headers: {'User-Agent': UA, Accept: 'text/html,application/xml'}})
    const data = typeof res?.data === 'string' ? res.data : ''
    cache.set(url, {at: Date.now(), data})
    if (cache.size > 200) cache.delete(cache.keys().next().value)
    return data
}

export function persianhiveManifestCatalogs(env = {}, lang = 'fa') {
    if (!isPersianhiveEnabled(env)) return []
    const en = String(lang || '').toLowerCase().startsWith('en')
    return [
        {id: PERSIANHIVE_SERIES_CATALOG_ID, type: 'series', name: en ? 'PersianHive Iranian Series' : 'پرشین هایو — سریال ایرانی', extra: [{name: 'skip'}, {name: 'search'}]},
        {id: PERSIANHIVE_MOVIE_CATALOG_ID, type: 'movie', name: en ? 'PersianHive Iranian Movies' : 'پرشین هایو — فیلم ایرانی', extra: [{name: 'skip'}, {name: 'search'}]},
    ]
}

/** Latest series with posters from /series-web/: Map slug -> {name, poster}. */
export function parseSeriesCards(html) {
    const out = new Map()
    const re = /<img class="pciwgas-img" src="([^"]+)" alt="([^"]*)"[\s\S]{0,600}?href="https?:\/\/[^/]+\/category\/([a-z0-9-]+)\/"/gi
    let m
    while ((m = re.exec(String(html || '')))) if (!out.has(m[3])) out.set(m[3], {name: decodeEntities(m[2]), poster: m[1]})
    return out
}

export function parseCategorySitemap(xml) {
    return [...String(xml || '').matchAll(/<loc>\s*https?:\/\/[^/]+\/category\/([a-z0-9-]+)\/\s*<\/loc>/gi)].map((m) => m[1]).filter((s) => !NOT_SERIES.has(s))
}

/** Movie cards: post links with a poster image right inside. */
export function parseMovieCards(html, base) {
    const out = []
    const seen = new Set()
    const re = /<a href="(https?:\/\/[^"/]+\/([a-z0-9-]+)\/)"><div class="mask"><\/div><img[^>]*src="([^"]+)"/gi
    let m
    while ((m = re.exec(String(html || '')))) {
        const slug = m[2]
        if (seen.has(slug) || /-(episode|part)-\d+$/.test(slug)) continue
        seen.add(slug)
        out.push({slug, poster: m[3]})
    }
    return out
}

async function seriesIndex(env, httpClient) {
    const base = persianhiveBase(env)
    const [xml, web] = await Promise.all([
        getHtml(`${base}/category-sitemap.xml`, httpClient, 6 * 3600_000).catch(() => ''),
        getHtml(`${base}/series-web/`, httpClient).catch(() => ''),
    ])
    const cards = parseSeriesCards(web)
    const slugs = [...new Set([...cards.keys(), ...parseCategorySitemap(xml)])]
    return slugs.map((slug) => ({slug, name: cards.get(slug)?.name || titleCase(slug), poster: cards.get(slug)?.poster}))
}

export async function persianhiveListCatalog(catalogId, search, env, httpClient, skip = 0) {
    if (!isPersianhiveEnabled(env)) return {metas: []}
    const base = persianhiveBase(env)
    const q = String(search || '').trim().toLowerCase()
    const start = Number(skip) || 0
    if (catalogId === PERSIANHIVE_SERIES_CATALOG_ID) {
        let items = await seriesIndex(env, httpClient)
        if (q) {
            const words = q.split(/\s+/).filter(Boolean)
            items = items.filter((it) => words.every((w) => `${it.name} ${it.slug}`.toLowerCase().includes(w)))
        }
        return {metas: items.slice(start, start + PAGE_SIZE).map((it) => ({id: `${PERSIANHIVE_PREFIX}series:${it.slug}`, type: 'series', name: it.name, poster: it.poster, posterShape: 'poster'}))}
    }
    if (start > 0) return {metas: []}
    const html = await getHtml(q ? `${base}/?s=${encodeURIComponent(q)}` : `${base}/movies_films/`, httpClient).catch(() => '')
    let cards = parseMovieCards(html, base)
    if (q) {
        // Search results mix in episodes and pages; keep posts that are not part of a series.
        const seriesSlugs = new Set((await seriesIndex(env, httpClient)).map((s) => s.slug))
        cards = cards.filter((c) => !seriesSlugs.has(c.slug))
    }
    return {metas: cards.map((c) => ({id: `${PERSIANHIVE_PREFIX}movie:${c.slug}`, type: 'movie', name: titleCase(c.slug), poster: c.poster, posterShape: 'poster'}))}
}

function parseId(id) {
    const m = String(id || '').match(/^persianhive:(series|movie|ep):([a-z0-9-]+)$/i)
    return m ? {kind: m[1].toLowerCase(), slug: m[2].toLowerCase()} : null
}

/** Episode post slugs for a series category, across its archive pages. */
export function parseEpisodeSlugs(html, seriesSlug) {
    const out = []
    const re = /href="https?:\/\/[^/"]+\/([a-z0-9-]+?-(?:episode|part)-(\d+))\/"/gi
    let m
    while ((m = re.exec(String(html || '')))) out.push({slug: m[1], episode: Number(m[2])})
    return out
}

async function seriesEpisodes(slug, env, httpClient) {
    const base = persianhiveBase(env)
    const eps = new Map()
    for (let page = 1; page <= 15; page++) {
        const html = await getHtml(`${base}/category/${slug}/${page > 1 ? `page/${page}/` : ''}`, httpClient).catch(() => '')
        const found = parseEpisodeSlugs(html, slug)
        const before = eps.size
        for (const e of found) if (!eps.has(e.episode)) eps.set(e.episode, e)
        if (!found.length || eps.size === before) break
    }
    return [...eps.values()].sort((a, b) => a.episode - b.episode)
}

export async function persianhiveGetMeta(id, env, httpClient) {
    const parsed = parseId(id)
    if (!parsed || !isPersianhiveEnabled(env)) return null
    if (parsed.kind === 'movie' || parsed.kind === 'ep') {
        return {meta: {id, type: 'movie', name: titleCase(parsed.slug), description: 'PersianHive'}}
    }
    const index = await seriesIndex(env, httpClient).catch(() => [])
    const info = index.find((s) => s.slug === parsed.slug)
    const eps = await seriesEpisodes(parsed.slug, env, httpClient)
    return {
        meta: {
            id,
            type: 'series',
            name: info?.name || titleCase(parsed.slug),
            poster: info?.poster,
            background: info?.poster,
            description: 'PersianHive',
            videos: eps.map((e) => ({id: `${PERSIANHIVE_PREFIX}ep:${e.slug}`, title: `Episode ${e.episode}`, season: 1, episode: e.episode})),
        },
    }
}

export function extractPlaylists(html) {
    const text = String(html || '').replace(/\\\//g, '/')
    return [...new Set(text.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/gi) || [])]
}

export async function persianhiveGetStreams(id, env, httpClient) {
    const parsed = parseId(id)
    if (!parsed || !isPersianhiveEnabled(env) || parsed.kind === 'series') return {streams: []}
    const html = await getHtml(`${persianhiveBase(env)}/${parsed.slug}/`, httpClient)
    return {
        streams: extractPlaylists(html).map((url) => ({
            name: 'PersianHive',
            title: 'PersianHive\nHLS',
            url,
            behaviorHints: {bingeGroup: 'persianhive'},
        })),
    }
}
