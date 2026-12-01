import axios from 'axios'
import Aslmoviez from './aslmoviez.js'
import {decodePagePath, normalizeText} from './html-source.js'
import {logAxiosError} from '../utils.js'
import {extractVideoLinks} from './video-links.js'

/** SerialBlog (serialblog2.top). Its own WordPress theme: search cards are article.postItems and
 *  detail pages list direct DonyayeSerial-hosted .mkv links (Dubbed / SoftSub in the path). */
export default class Serialblog extends Aslmoviez {
    key = 'serialblog'

    constructor(baseUrl, logger = console, httpClient = axios, env = process.env) {
        super(baseUrl, logger, httpClient, env)
        this.providerID = `${this.key}${this.idSeparator}`
        this.dlHost = String(env?.SERIALBLOG_DL_HOST || 'irankala-dlhost-th.top')
    }

    /** SerialBlog hands visitors different mirrors of the same DonyayeSerial files. The mirror it gives
     *  Cloudflare (dlsN.varzeshha3-uploader.top) drops connections from players outside Iran, while
     *  dlsN.irankala-dlhost-th.top serves the identical path. Rewrite to the mirror that plays.
     *  Override with SERIALBLOG_DL_HOST (set to "off" to keep the original). */
    preferredDownloadUrl(url) {
        const target = String(this.dlHost || '').trim()
        if (!target || target === 'off') return url
        try {
            const u = new URL(url)
            const m = u.hostname.match(/^(dls\d+)\.(varzeshha\d*-uploader\.top|[a-z0-9-]+-dlhost[a-z0-9-]*\.top)$/i)
            if (!m || !/^\/DonyayeSerial\//i.test(u.pathname)) return url
            u.hostname = `${m[1]}.${target}`
            return u.toString()
        } catch {
            return url
        }
    }

    async search(text) {
        const query = normalizeText(text)
        if (!this.baseUrl || !query) return []
        try {
            const $ = await this.fetchDocument('/', {params: {s: query}})
            if (!$) return []
            const tokens = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1)
            const results = []
            const seen = new Set()
            $('article.postItems').each((_, card) => {
                const $card = $(card)
                const a = $card.find('.post-title a[href], h2 a[href]').first()
                const href = a.attr('href')
                const path = this.pagePath(href)
                const id = this.pageId(path)
                const rawName = normalizeText(a.text() || a.attr('title'))
                if (!id || !rawName || seen.has(id)) return
                const name = rawName.replace(/^(فیلم|سریال|انیمیشن|انیمه|مستند)\s+/, '').trim()
                const lower = name.toLowerCase()
                if (tokens.length && !tokens.every((t) => lower.includes(t))) return
                seen.add(id)
                const img = $card.find('img').first()
                const imdbId = String(img.attr('src') || '').match(/(tt\d{5,})/)?.[1] ?? null
                results.push({
                    id,
                    name,
                    poster: img.attr('src') ?? null,
                    type: /^\/series\//.test(path) || /^سریال/.test(rawName) ? 'series' : 'movie',
                    imdbId,
                    genres: [],
                })
            })
            this.logger.debug('SerialBlog search completed', {query, resultCount: results.length})
            return results
        } catch (error) {
            logAxiosError(error, this.logger, 'SerialBlog search failed')
            return []
        }
    }

    async getMovieData(type, id) {
        const path = decodePagePath(id)
        if (!this.baseUrl || !path) return null
        try {
            const $ = await this.fetchDocument(path)
            if (!$) return null
            const title = normalizeText($('h1').first().text())
            const imdbId = ($('a[href*="imdb.com/title/tt"]').first().attr('href') || '').match(/\/title\/(tt\d+)/)?.[1] ?? null
            const isSeries = type === 'series' || /^\/series\//.test(path)
            const links = extractVideoLinks($).map((link) => ({...link, url: this.preferredDownloadUrl(link.url)}))
            this.logger.debug('SerialBlog detail completed', {path, linkCount: links.length})
            return {path, title, imdbId, isSeries, links}
        } catch (error) {
            logAxiosError(error, this.logger, 'SerialBlog detail request failed')
            return null
        }
    }
}
