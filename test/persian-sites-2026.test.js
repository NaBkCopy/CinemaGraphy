import test from 'node:test'
import assert from 'node:assert/strict'
import Serialblog from '../sources/serialblog.js'
import Aslmoviez from '../sources/aslmoviez.js'
import {parseVideoFileName} from '../sources/video-links.js'

const silent = {debug() {}, info() {}, warn() {}, error() {}}
const client = (pages) => ({
    async get(url, config = {}) {
        const u = new URL(url)
        for (const [k, v] of Object.entries(config.params || {})) u.searchParams.set(k, v)
        const key = u.pathname + (u.search || '')
        const body = pages[key] ?? pages[u.pathname]
        if (body == null) throw Object.assign(new Error('404 ' + key), {response: {status: 404}})
        return {status: 200, data: body, headers: {}}
    },
})

const SB_SEARCH = `<main>
<article class="postItems bg-custom mb-3" id="postID-7153"><div class="post-title"><h2>
<a href="https://serialblog2.top/avatar-2009/" title="فیلم Avatar آواتار 2009">فیلم Avatar آواتار 2009</a></h2></div>
<div class="imgWrapper"><a href="https://serialblog2.top/avatar-2009/"><img src="https://serialblog2.top/wp-content/uploads/2026/10/tt0499549-210x315.webp"></a></div></article>
<article class="postItems bg-custom mb-3"><div class="post-title"><h2>
<a href="https://serialblog2.top/series/breaking-bad/">سریال Breaking Bad بریکینگ بد</a></h2></div></article>
</main>`

const SB_MOVIE = `<h1>فیلم Avatar آواتار 2009</h1><a href="https://www.imdb.com/title/tt0499549">imdb</a>
<div class="download"><h3>لینک های دانلود دوبله فارسی</h3>
<div class="dl-items"><div class="download-info"><span data-original-title="حجم : 2.1 گیگ">1080p</span></div>
<div class="download-links"><a class="dl-link-item" href="https://dls4.irankala-dlhost-th.top/DonyayeSerial/movies/2009/tt0499549/Dubbed/Avatar.2009.1080p.BluRay.Dubbed.YIFY.DonyayeSerial.mkv">دانلود</a></div></div>
<h3>لینک های دانلود زیرنویس چسبیده</h3>
<div class="dl-items"><div class="download-links"><a class="dl-link-item" href="https://dls7.irankala-dlhost-th.top/DonyayeSerial/movies/2009/tt0499549/SoftSub/Avatar.2009.720p.BluRay.SoftSub.YIFY.DonyayeSerial.mkv">دانلود</a></div></div></div>`

const SB_SERIES = `<h1>سریال Breaking Bad</h1>
<div class="dl-items"><div class="download-info"><span data-original-title="حجم : 1.07 گیگ">قسمت 1</span></div>
<div class="download-links"><a class="dl-link-item" href="https://dls7.irankala-dlhost-th.top/DonyayeSerial/series2/tt0903747/Dubbed/S01/1080p.BluRay/Breaking.Bad.S01E01.1080p.BluRay.Dubbed.Unknown.DonyayeSerial.mkv">دانلود</a></div></div>
<div class="dl-items"><div class="download-links"><a class="dl-link-item" href="https://dls7.irankala-dlhost-th.top/DonyayeSerial/series2/tt0903747/Dubbed/S01/1080p.BluRay/Breaking.Bad.S01E02.1080p.BluRay.Dubbed.Unknown.DonyayeSerial.mkv">دانلود</a></div></div>`

test('SerialBlog search reads postItems cards with IMDb id and type', async () => {
    const sb = new Serialblog('https://serialblog2.top', silent, client({'/?s=avatar': SB_SEARCH, '/?s=breaking+bad': SB_SEARCH}))
    const movies = await sb.search('avatar')
    assert.equal(movies.length, 1)
    assert.equal(movies[0].type, 'movie')
    assert.equal(movies[0].imdbId, 'tt0499549')
    assert.match(movies[0].name, /^Avatar/)
    const series = await sb.search('breaking bad')
    assert.equal(series[0].type, 'series')
})

test('SerialBlog detail returns dubbed and subbed direct links', async () => {
    const sb = new Serialblog('https://serialblog2.top', silent, client({'/avatar-2009/': SB_MOVIE}))
    const [hit] = await new Serialblog('https://serialblog2.top', silent, client({'/?s=avatar': SB_SEARCH})).search('avatar')
    const data = await sb.getMovieData('movie', hit.id)
    const links = sb.getLinks('movie', null, data)
    assert.equal(links.length, 2)
    assert.equal(links[0].audioType, 'dubbed')
    assert.equal(links[0].quality, '1080p')
    assert.equal(links[0].size, '2.1 GB')
    assert.equal(links[1].audioType, 'subtitled')
})

test('SerialBlog series links filter by season and episode', async () => {
    const sb = new Serialblog('https://serialblog2.top', silent, client({'/series/breaking-bad/': SB_SERIES}))
    const id = Buffer.from('/series/breaking-bad/').toString('base64url')
    const data = await sb.getMovieData('series', id)
    const ep2 = sb.getLinks('series', `${id}:1:2`, data)
    assert.equal(ep2.length, 1)
    assert.match(ep2[0].url, /S01E02/)
    assert.equal(ep2[0].audioType, 'dubbed')
})

const ASL_SEARCH = `<article class="film_cat acard" data-link="https://aslmoviez.com/tt0499549-avatar" data-title="Avatar" data-year="2009" data-genre="اکشن، ماجراجویی">
<a class="tk" href="https://aslmoviez.com/tt0499549-avatar" aria-label="دانلود فیلم Avatar"><img src="https://aslmoviez.com/p.jpg"></a></article>
<article class="film_cat acard" data-link="https://aslmoviez.com/tt9018736-avatar-the-last-airbender" data-title="Avatar: The Last Airbender" data-year="2024">
<a class="tk" href="https://aslmoviez.com/tt9018736-avatar-the-last-airbender" aria-label="دانلود سریال Avatar: The Last Airbender"></a></article>`

const ASL_MOVIE = `<h1>دانلود فیلم Avatar</h1><div class="dlbox_group"><span class="dlbox_group_title">نسخه زیرنویس فارسی</span>
<div class="dlbox_group_body"><div class="dlbox_row"><div class="dlbox_row_info"><span class="dlbox_quality"><span class="dlbox_q_main">Blu-ray 1080p</span></span><span class="dlbox_meta_compact"><span class="dlbox_meta_compact_item">3.39 GB</span></span></div>
<div class="dlbox_row_actions"><a class="dlbox_btn" href="https://cdn.asldl.site/movies/2009/tt0499549/softsub/Avatar.2009.EXTENDED.1080p.BluRay.x264.YIFY.SoftSub.Aslmoviez.mkv?md5=x&amp;u=0&amp;expires=1">دانلود</a></div></div></div></div>`

test('AslMoviez search reads film_cat cards (2026 theme)', async () => {
    const asl = new Aslmoviez('https://aslmoviez.com', silent, client({'/?s=avatar': ASL_SEARCH}))
    const results = await asl.search('avatar')
    assert.equal(results.length, 2)
    assert.equal(results[0].imdbId, 'tt0499549')
    assert.equal(results[0].type, 'movie')
    assert.equal(results[1].type, 'series')
})

test('AslMoviez movie page falls back to direct video links', async () => {
    const asl = new Aslmoviez('https://aslmoviez.com', silent, client({'/tt0499549-avatar': ASL_MOVIE}))
    const id = Buffer.from('/tt0499549-avatar').toString('base64url')
    const data = await asl.getMovieData('movie', id)
    const links = asl.getLinks('movie', null, data)
    assert.equal(links.length, 1)
    assert.match(links[0].url, /cdn\.asldl\.site/)
    assert.equal(links[0].quality, '1080p')
})

test('parseVideoFileName reads episode, quality and dub flag', () => {
    const info = parseVideoFileName('https://x/Dubbed/S02/Show.S02E05.720p.WEB-DL.Dubbed.mkv')
    assert.deepEqual([info.season, info.episode, info.quality, info.audioType], [2, 5, '720p', 'dubbed'])
})

test('Cinamatic logs in with secrets when links point to the sign-in page, then re-reads', async () => {
    const {default: Cinamatic} = await import('../sources/cinamatic.js')
    const page = (href) => `<h1>Avatar</h1><div class="downloadWrapper"><div class="downloadBox"><div class="boxHead"><p>دوبله فارسی</p></div>
<div class="boxRows"><div class="row"><div class="infos"><span class="name">1080p</span><span class="size">2 GB</span></div><a class="download" href="${href}">دانلود</a></div></div></div></div>`
    const calls = []
    const http = {
        async get(url, config = {}) {
            calls.push(['GET', url, config.headers?.Cookie || ''])
            if (url.endsWith('/sign-in/')) {
                return {status: 200, data: '<form method="post"><input name="username"><input type="password" name="password"><input type="hidden" name="_nonce" value="abc"></form>', headers: {'set-cookie': ['PHPSESSID=s1; path=/']}}
            }
            const logged = /wordpress_logged_in/.test(config.headers?.Cookie || '')
            return {status: 200, data: page(logged ? 'https://dl.cinamatic.top/Avatar.2009.1080p.Dubbed.mkv' : 'https://cinamatic.top/panel/sign-in/'), headers: {}}
        },
        async post(url, body, config = {}) {
            calls.push(['POST', url, body])
            const p = new URLSearchParams(body)
            assert.equal(p.get('username'), 'u1')
            assert.equal(p.get('password'), 'p1')
            assert.equal(p.get('_nonce'), 'abc')
            assert.match(config.headers.Cookie, /PHPSESSID=s1/)
            return {status: 302, data: '', headers: {'set-cookie': ['wordpress_logged_in_x=tok; path=/']}}
        },
    }
    const c = new Cinamatic('https://cinamatic.top', silent, http, {CINAMATIC_USERNAME: 'u1', CINAMATIC_PASSWORD: 'p1'})
    const data = await c.getMovieData('movie', Buffer.from('/avatar/').toString('base64url'))
    assert.ok(data, 'movie data')
    assert.ok(calls.some((x) => x[0] === 'POST'), 'logged in')
    assert.ok(data.links.length >= 1)
    assert.ok(data.links.every((l) => !/sign-in/.test(l.url)))
})

test('SerialBlog rewrites the Cloudflare-facing mirror to the playable one', () => {
    const sb = new Serialblog('https://serialblog2.top', silent, client({}), {})
    assert.equal(
        sb.preferredDownloadUrl('https://dls7.varzeshha3-uploader.top/DonyayeSerial/series2/tt0903747/Dubbed/S01/x.mkv'),
        'https://dls7.irankala-dlhost-th.top/DonyayeSerial/series2/tt0903747/Dubbed/S01/x.mkv',
    )
    assert.equal(sb.preferredDownloadUrl('https://cdn.other.site/a.mkv'), 'https://cdn.other.site/a.mkv')
    const off = new Serialblog('https://serialblog2.top', silent, client({}), {SERIALBLOG_DL_HOST: 'off'})
    assert.match(off.preferredDownloadUrl('https://dls7.varzeshha3-uploader.top/DonyayeSerial/x.mkv'), /varzeshha3/)
})

test('applyDubPreference puts Persian dub first and DUB_ONLY hides the rest', async () => {
    const {applyDubPreference} = await import('../cloudflare/worker.js')
    const list = [{url: 'a', title: 'sub'}, {url: 'b', title: 'x', audioType: 'dubbed'}, {url: 'https://h/Dubbed/c.mkv', title: 'y'}]
    assert.deepEqual(applyDubPreference(list, {}).map((s) => s.url), ['b', 'https://h/Dubbed/c.mkv', 'a'])
    assert.deepEqual(applyDubPreference(list, {DUB_ONLY: '1'}).map((s) => s.url), ['b', 'https://h/Dubbed/c.mkv'])
    assert.ok(applyDubPreference(list, {}).every((s) => !('audioType' in s)))
})

test('Iran-only mirrors are hidden for viewers outside Iran', async () => {
    const {applyDubPreference} = await import('../cloudflare/worker.js')
    const list = [{url: 'https://dls4.irankala-dlhost-th.top/DonyayeSerial/Dubbed/a.mkv', title: 'dub'}, {url: 'https://cdn.asldl.site/b.mkv', title: 'sub'}]
    assert.deepEqual(applyDubPreference(list, {__VIEWER_COUNTRY: 'SE'}).map((s) => s.url), ['https://cdn.asldl.site/b.mkv'])
    assert.equal(applyDubPreference(list, {__VIEWER_COUNTRY: 'IR'}).length, 2)
    assert.equal(applyDubPreference(list, {__VIEWER_COUNTRY: 'SE', SHOW_IRAN_ONLY: '1'}).length, 2)
    assert.equal(applyDubPreference(list, {}).length, 2)
})

test('FarsiPlex reads the tokenised mirror from its JW Player page', async () => {
    const {parsePlayerFile} = await import('../sources/farsiplex.js')
    const html = '<script>var jw = {"file":"https:\\/\\/pl.farsiplex.buzz\\/movies\\/1405\\/a-480.new.mp4?md5=Tok","file2":"https:\\/\\/pl.farsiland.buzz\\/b.mp4"};</script>'
    assert.equal(parsePlayerFile(html), 'https://pl.farsiplex.buzz/movies/1405/a-480.new.mp4?md5=Tok')
    assert.equal(parsePlayerFile('nothing'), null)
})
