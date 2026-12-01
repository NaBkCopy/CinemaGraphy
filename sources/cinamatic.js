import axios from 'axios'
import {load} from 'cheerio'
import HtmlSource, {decodePagePath, normalizeText} from './html-source.js'
import {logAxiosError, searchAndGetTMDB} from '../utils.js'

function numberFromText(value) {
    const normalized = String(value ?? '')
        .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
        .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    const match = normalized.match(/\d+/)
    return match ? Number(match[0]) : null
}

function extractImdbId($) {
    const imdbHref = $('a[href*="imdb.com/title/tt"]').first().attr('href') ?? ''
    let id = imdbHref.match(/\/title\/(tt\d+)/)?.[1] ?? null
    if (id) {
        return id
    }

    const articleImg = $('article.postItem .thumbnailWrapper img[src*="tt"]').first()
    const articleSrc = articleImg.attr('src') ?? ''
    id = articleSrc.match(/tt\d+/)?.[0] ?? null
    if (id) {
        return id
    }

    $('img[src*="tt"]').each((_, img) => {
        const src = $(img).attr('src') ?? ''
        const match = src.match(/tt\d+/)
        if (match) {
            id = match[0]
            return false
        }
    })

    return id ?? null
}

function detectAudioType(text) {
    if (text.includes('دوبله')) {
        return 'dubbed'
    }
    if (text.includes('زیرنویس')) {
        return 'subtitled'
    }
    return 'original'
}

function audioTypeLabel(type) {
    if (type === 'dubbed') {
        return 'دوبله فارسی'
    }
    if (type === 'subtitled') {
        return 'زیرنویس فارسی'
    }
    return ''
}

function parseCinamaticMovieLinks($) {
    const links = []
    $('.downloadWrapper .downloadBox').each((_, box) => {
        const boxHeadText = normalizeText($(box).find('.boxHead p').text())
        const audioType = detectAudioType(boxHeadText)
        const label = audioTypeLabel(audioType)

        $(box).find('.boxRows .row').each((__, row) => {
            const url = $(row).find('a.download').attr('href')
            const quality = normalizeText($(row).find('.infos .name').text())
            const size = normalizeText($(row).find('.infos .size').text())

            if (!url) {
                return
            }

            const titleParts = [quality, label, size].filter(Boolean)
            links.push({
                url,
                quality,
                size,
                audioType,
                title: titleParts.join(' - '),
            })
        })
    })
    return links
}

function parseCinamaticSeriesLinks($) {
    const links = []
    $('.downloadWrapper .downloadBox').each((_, box) => {
        const boxHeadText = normalizeText($(box).find('.boxHead p').text())
        if (!boxHeadText.includes('فصل')) {
            return
        }

        const season = numberFromText(boxHeadText)
        if (season == null) {
            return
        }

        const audioType = detectAudioType(boxHeadText)
        const label = audioTypeLabel(audioType)

        $(box).find('.boxRows .row').each((__, row) => {
            const url = $(row).find('a.download').attr('href')
            const nameText = normalizeText($(row).find('.infos .name').text())
            const size = normalizeText($(row).find('.infos .size').text())

            if (!url) {
                return
            }

            const episode = numberFromText(nameText)
            if (episode == null) {
                return
            }

            const quality = normalizeText(
                $(box).find('.boxHead p span').filter((__, s) => normalizeText($(s).text()).includes('کیفیت'))
                    .first().text().replace(/کیفیت\s*/, '')
            )

            const titleParts = [
                `S${season}E${String(episode).padStart(2, '0')}`,
                quality,
                label,
                size,
            ].filter(Boolean)

            links.push({
                url,
                season,
                episode,
                quality: quality || nameText,
                size,
                audioType,
                title: titleParts.join(' - '),
            })
        })
    })
    return links
}

/** Per-isolate login cookie so a warm Worker does not log in on every request. */
const cinamaticSession = {cookie: '', at: 0, pending: null}

function isSignInUrl(url) {
    try {
        return /\/(panel\/)?sign-?in(\/|$)|wp-login\.php/i.test(new URL(String(url || '')).pathname)
    } catch {
        return false
    }
}

function collectSetCookies(response) {
    const raw = response?.headers?.['set-cookie'] ?? response?.headers?.get?.('set-cookie')
    if (!raw) return []
    return Array.isArray(raw) ? raw : [raw]
}

function mergeCookies(existing, setCookies) {
    const jar = new Map()
    for (const part of String(existing || '').split(';')) {
        const i = part.indexOf('=')
        if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
    }
    for (const header of setCookies) {
        const first = String(header).split(';')[0]
        const i = first.indexOf('=')
        if (i > 0) {
            const value = first.slice(i + 1).trim()
            if (value && value !== 'deleted') jar.set(first.slice(0, i).trim(), value)
        }
    }
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

export default class Cinamatic extends HtmlSource {
    key = 'cinamatic'

    constructor(baseUrl, logger = console, httpClient = axios, env = process.env) {
        super(baseUrl, logger, httpClient)
        this.providerID = `${this.key}${this.idSeparator}`
        this.tmdbApiKey = env.TMDB_API_KEY
        // Download links are only shown to signed-in members. Set these as Worker secrets, never in the /c/ config URL.
        this.username = String(env?.CINAMATIC_EMAIL || env?.CINAMATIC_USERNAME || '').trim()
        this.password = String(env?.CINAMATIC_PASSWORD || '')
        this.cookie = String(env?.CINAMATIC_COOKIE || '').trim() || cinamaticSession.cookie
    }

    requestConfig() {
        const config = super.requestConfig()
        if (this.cookie) config.headers = {...config.headers, Cookie: this.cookie}
        return config
    }

    hasCredentials() {
        return Boolean(this.username && this.password)
    }

    async isLogin() {
        return /wordpress_logged_in/i.test(this.cookie)
    }

    /** WordPress form login (cinamatic.top/sign-in/: username + password, no captcha as of Dec 2026). */
    async login() {
        if (!this.baseUrl || !this.hasCredentials()) return false
        if (cinamaticSession.pending) return cinamaticSession.pending
        cinamaticSession.pending = (async () => {
            try {
                const base = String(this.baseUrl).replace(/\/+$/, '')
                const page = await this.httpClient.get(`${base}/sign-in/`, {
                    ...super.requestConfig(),
                    validateStatus: (s) => s >= 200 && s < 400,
                })
                let cookie = mergeCookies('', collectSetCookies(page))
                const fields = {}
                const html = typeof page.data === 'string' ? page.data : ''
                if (html) {
                    const $ = load(html)
                    const form = $('form').filter((_, f) => $(f).find('input[type=password]').length > 0).first()
                    form.find('input[name]').each((_, input) => {
                        const name = $(input).attr('name')
                        const type = String($(input).attr('type') || '').toLowerCase()
                        if (type === 'checkbox') return
                        fields[name] = $(input).attr('value') ?? ''
                    })
                    if (form.find('input[name=rememberme]').length) fields.rememberme = 'forever'
                }
                const userField = Object.keys(fields).find((k) => /user|login|email|mobile/i.test(k)) || 'username'
                const passField = Object.keys(fields).find((k) => /pass|pwd/i.test(k)) || 'password'
                fields[userField] = this.username
                fields[passField] = this.password
                const res = await this.httpClient.post(`${base}/sign-in/`, new URLSearchParams(fields).toString(), {
                    headers: {
                        ...super.requestConfig().headers,
                        'Content-Type': 'application/x-www-form-urlencoded',
                        Referer: `${base}/sign-in/`,
                        Origin: base,
                        ...(cookie ? {Cookie: cookie} : {}),
                    },
                    maxRedirects: 0,
                    validateStatus: (s) => s >= 200 && s < 400,
                })
                cookie = mergeCookies(cookie, collectSetCookies(res))
                const ok = /wordpress_logged_in/i.test(cookie)
                if (ok) {
                    cinamaticSession.cookie = cookie
                    cinamaticSession.at = Date.now()
                    this.cookie = cookie
                } else {
                    this.logger.warn?.('Cinamatic login failed', {status: res.status})
                }
                return ok
            } catch (error) {
                logAxiosError(error, this.logger, 'Cinamatic login failed')
                return false
            } finally {
                cinamaticSession.pending = null
            }
        })()
        return cinamaticSession.pending
    }

    async search(text) {
        const query = normalizeText(text)
        if (!this.baseUrl) {
            this.logger.warn('Cinamatic search skipped', {reason: 'CINAMATIC_BASEURL is missing'})
            return []
        }
        if (!query) {
            this.logger.debug('Cinamatic search skipped', {reason: 'empty query'})
            return []
        }

        try {
            this.logger.debug('Cinamatic search started', {query, baseUrl: this.baseUrl})
            const $ = await this.fetchDocument('/', {params: {s: query}})
            if (!$) {
                return []
            }

            const results = []
            $('article h2 a').each((_, anchor) => {
                const item = $(anchor).closest('article')
                const href = $(anchor).attr('href')
                const path = this.pagePath(href)
                const id = this.pageId(path)
                const name = normalizeText($(anchor).text())

                if (!id || !name || !path) {
                    return
                }

                const linkTitle = normalizeText($(anchor).attr('title') ?? '')
                const imgAlt = normalizeText(item.find('img').first().attr('alt') ?? '')
                const categoryLinks = item.find('a[href*="/category/"]').map((__, l) => $(l).attr('href')).get()
                const hasSeriesCategory = categoryLinks.some((href) => href.includes('/category/series/'))
                const hasSeriesLink = item.find('a[href*="/series/"]').length > 0
                const type = hasSeriesCategory || hasSeriesLink ? 'series' : 'movie'
                const poster = item.find('img').first().attr('src') ?? null

                results.push({
                    id,
                    name,
                    poster,
                    type,
                    genres: [],
                })
            })

            this.logger.debug('Cinamatic search completed', {query, resultCount: results.length})
            return results
        } catch (error) {
            logAxiosError(error, this.logger, 'Cinamatic search failed')
            return []
        }
    }

    async getMovieData(type, id, retried = false) {
        const path = decodePagePath(id)
        if (!this.baseUrl || !path) {
            return null
        }

        try {
            this.logger.debug('Cinamatic detail started', {type, path})
            const $ = await this.fetchDocument(path)
            if (!$) {
                return null
            }

            const title = normalizeText($('h1').first().text())
            const imdbId = extractImdbId($)

            let isSeries = false
            $('.downloadWrapper .downloadBox .boxHead p').each((_, p) => {
                if (normalizeText($(p).text()).includes('فصل')) {
                    isSeries = true
                    return false
                }
            })

            let links = isSeries ? parseCinamaticSeriesLinks($) : parseCinamaticMovieLinks($)
            // Logged-out pages swap every download link for the sign-in page; log in once and re-read.
            if (links.length && links.every((l) => isSignInUrl(l.url)) && this.hasCredentials() && !retried) {
                if (this.cookie === cinamaticSession.cookie) cinamaticSession.cookie = ''
                this.cookie = ''
                if (await this.login()) return this.getMovieData(type, id, true)
            }
            const audioTypes = [...new Set(links.map((item) => item.audioType).filter(Boolean))]

            const result = {path, title, imdbId, isSeries, links, audioTypes}
            this.logger.debug('Cinamatic detail completed', {
                path,
                title,
                imdbId: imdbId ?? null,
                isSeries,
                linkCount: links.length,
            })
            return result
        } catch (error) {
            logAxiosError(error, this.logger, 'Cinamatic detail request failed')
            return null
        }
    }

    getMovieLinks(movieData) {
        return Array.isArray(movieData?.links) ? movieData.links : []
    }

    getSeriesLinks(movieData, videoId) {
        const [, seasonText, episodeText] = String(videoId ?? '').split(':')
        const season = Number(seasonText)
        const episode = Number(episodeText)
        if (!Number.isInteger(season) || !Number.isInteger(episode) || season < 0 || episode < 1) {
            return []
        }
        return this.getMovieLinks(movieData)
            .filter((item) => item.season === season && item.episode === episode)
    }

    getLinks(type, videoId, movieData) {
        if (type === 'movie') {
            return this.getMovieLinks(movieData)
        }
        if (type === 'series') {
            return this.getSeriesLinks(movieData, videoId)
        }
        return []
    }

    async imdbID(movieData, type) {
        if (movieData?.imdbId) {
            return movieData.imdbId
        }

        const title = normalizeText(movieData?.title ?? '')
            .replace(/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿].*$/, '')
            .replace(/\s+(?:19|20)\d{2}\s*$/, '')
            .trim()

        if (!title) {
            return null
        }

        const tmdbData = await searchAndGetTMDB(title, type, this.httpClient, this.logger, this.tmdbApiKey)
        return tmdbData?.external_ids?.imdb_id ?? null
    }
}
