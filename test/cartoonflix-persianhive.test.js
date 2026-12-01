import test from 'node:test'
import assert from 'node:assert/strict'
import {parseDownloads, englishNameOf, cartoonflixStreamsForTitle, cartoonflixGetMeta} from '../sources/cartoonflix.js'
import {parseSeriesCards, parseCategorySitemap, parseMovieCards, parseEpisodeSlugs, extractPlaylists, persianhiveGetMeta} from '../sources/persianhive.js'

const dl = (id, s, e, q, label) => `<a target="_blank" href="https://z2fwzmlsbwrvd25sb2fkcw.gapfilm.ir/download/CARTOONFLIX/${id}?season=${s}&amp;episode=${e}&amp;src=GF_AG_CARTOONFLIX_40503&amp;quality=${q}" class="button">دانلود ${label}</a>`
const seriesPage = `<div class="tab-pane fade" id="s1"><div class="download_item"><div class="download_info">قسمت 1 - x</div><div>${dl(21338, 1, 1, 5, '1080p')}${dl(21338, 1, 1, 4, '720p')}</div></div><div class="download_item"><div class="download_info">قسمت 2 - y</div><div>${dl(21338, 1, 2, 5, '1080p')}</div></div></div>
<div class="tab-pane fade" id="s5"><div class="download_item"><div class="download_info">قسمت 50</div><div>${dl(21338, 5, 50, 5, '1080p')}</div></div><div class="download_item"><div class="download_info">قسمت 51</div><div>${dl(21338, 5, 51, 5, '1080p')}</div></div></div>`
const moviePage = `<a href="https://z2fwzmlsbwrvd25sb2fkcw.gapfilm.ir/download/CARTOONFLIX/32314?format=mp4&amp;quality=3&amp;src=GF">دانلود 480p</a><a href="https://z2fwzmlsbwrvd25sb2fkcw.gapfilm.ir/download/CARTOONFLIX/32314?format=mp4&amp;quality=5&amp;src=GF">دانلود 1080p</a>`

test('CartoonFlix download parsing: per-season numbering and films', () => {
    const s = parseDownloads(seriesPage)
    assert.deepEqual(s.map((l) => [l.season, l.episode, l.quality]), [[1, 1, '1080p'], [1, 1, '720p'], [1, 2, '1080p'], [5, 1, '1080p'], [5, 2, '1080p']])
    const m = parseDownloads(moviePage)
    assert.deepEqual(m.map((l) => [l.season, l.quality]), [[null, '480p'], [null, '1080p']])
    assert.ok(!m[0].url.includes('&amp;'))
})

test('CartoonFlix English name from content', () => {
    assert.deepEqual(englishNameOf({content: {rendered: '<p>انیمه سگ‌های ولگرد بانگو (Bungo Stray Dogs 2016) دوبله فارسی</p>'}}), {name: 'Bungo Stray Dogs', year: 2016})
    assert.deepEqual(englishNameOf({content: {rendered: '<p>ناخواهری ها Steps (2026) با دوبله</p>'}}), {name: 'Steps', year: 2026})
})

test('CartoonFlix streams for an IMDb id via slug: player page HLS first, then MP4s, no Gapfilm download pages', async () => {
    const http = {get: async (url) => {
        if (url.includes('slug=tt29355505')) return {data: [{id: 31071, slug: 'tt29355505', title: {rendered: 'داستان اسباب بازی 5 &#8211; دوبله آلفامدیا'}, type_of_post: [995], content: {rendered: ''}}]}
        if (url.endsWith('/playonline/?id=31071&row=1')) return {data: String.raw`const qualityFallbackLinks = JSON.parse('[{"url":"https:\/\/s21.uupload.ir\/files\/x\/Toy.Story.5.2026.1080p.WEBRip.mp4","html":"1080p"},{"url":"https:\/\/z2f.gapfilm.ir\/download\/CARTOONFLIX\/1?quality=4","html":"720p"}]'); hls("https:\/\/core.gapfilm.ir\/api\/Play\/Cartoonflix\/32314\/chunk.m3u8?SourceChannel=GF")`}
        return {data: []}
    }}
    const streams = await cartoonflixStreamsForTitle({imdbId: 'tt29355505', title: 'Toy Story 5', type: 'movie'}, {ENABLE_CARTOONFLIX: '1'}, http)
    assert.equal(streams.length, 2)
    assert.match(streams[0].url, /chunk\.m3u8/)
    assert.match(streams[1].title, /1080p · دوبله فارسی · دوبله آلفامدیا/)
    assert.equal(streams[0].audioType, 'dubbed')
})

test('CartoonFlix series meta lists episodes per season', async () => {
    const http = {get: async (url) => url.includes('/wp-json/wp/v2/posts/30887')
        ? {data: {id: 30887, title: {rendered: 'سگ های ولگرد بانگو'}, type_of_post: [48], content: {rendered: '(Bungo Stray Dogs 2016)'}}}
        : {data: seriesPage}}
    const {meta} = await cartoonflixGetMeta('cartoonflix:30887', {ENABLE_CARTOONFLIX: '1'}, http)
    assert.equal(meta.type, 'series')
    assert.deepEqual(meta.videos.map((v) => v.id), ['cartoonflix:30887:1:1', 'cartoonflix:30887:1:2', 'cartoonflix:30887:5:1', 'cartoonflix:30887:5:2'])
})

test('PersianHive parsing helpers', () => {
    const cards = parseSeriesCards('<div class="pciwgas-img-wrapper"><img class="pciwgas-img" src="https://persianhive.com/wp-content/uploads/2026/11/MeymooneMast.webp" alt="Meymoone Mast"></div><div class="pciwgas-title"><a href="https://persianhive.com/category/meymoone-mast/">Meymoone Mast</a></div>')
    assert.deepEqual(cards.get('meymoone-mast'), {name: 'Meymoone Mast', poster: 'https://persianhive.com/wp-content/uploads/2026/11/MeymooneMast.webp'})
    assert.deepEqual(parseCategorySitemap('<loc>https://persianhive.com/category/aban/</loc><loc>https://persianhive.com/category/actor/</loc>'), ['aban'])
    assert.deepEqual(parseMovieCards('<a href="https://persianhive.com/sar-riz/"><div class="mask"></div><img width="500" src="https://persianhive.com/x/SarRiz.webp"></a><a href="https://persianhive.com/taxi-episode-8/"><div class="mask"></div><img src="y"></a>'), [{slug: 'sar-riz', poster: 'https://persianhive.com/x/SarRiz.webp'}])
    assert.deepEqual(parseEpisodeSlugs('<a href="https://persianhive.com/cankel-episode-15/">x</a><a href="https://persianhive.com/divar-be-divar-part-9/">'), [{slug: 'cankel-episode-15', episode: 15}, {slug: 'divar-be-divar-part-9', episode: 9}])
    assert.deepEqual(extractPlaylists('"file":"https:\\/\\/persianhive.stream\\/de3\\/series\\/Cankel\\/15.mp4\\/playlist_fmp4.m3u8"'), ['https://persianhive.stream/de3/series/Cankel/15.mp4/playlist_fmp4.m3u8'])
})

test('PersianHive series meta pages through the category archive', async () => {
    const http = {get: async (url) => {
        if (url.endsWith('/category/cankel/')) return {data: '<a href="https://persianhive.com/cankel-episode-3/">'.repeat(1) + '<a href="https://persianhive.com/cankel-episode-2/">'}
        if (url.endsWith('/category/cankel/page/2/')) return {data: '<a href="https://persianhive.com/cankel-episode-1/">'}
        return {data: ''}
    }}
    const {meta} = await persianhiveGetMeta('persianhive:series:cankel', {ENABLE_PERSIANHIVE: '1'}, http)
    assert.deepEqual(meta.videos.map((v) => [v.episode, v.id]), [[1, 'persianhive:ep:cankel-episode-1'], [2, 'persianhive:ep:cankel-episode-2'], [3, 'persianhive:ep:cankel-episode-3']])
})
