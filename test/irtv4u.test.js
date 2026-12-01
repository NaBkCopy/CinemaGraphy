import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCards, parseSeriesEpisodes, parseSeriesInfo, extractPlayerHash, irtv4uGetStreams, irtv4uGetMeta, irtv4uListCatalog} from '../sources/irtv4u.js'

const card = (slug, name, img) => `<article class="irtv24-cc"><a class="irtv24-cc__poster" href="https://www.irtv4u.com/series/${slug}/" aria-label="${name}" draggable="false">\n<img loading="lazy" src="${img}" alt="${name}"></a></article>`
const ep = (n) => `<a class="irtv24-sx-ep" href="https://www.irtv4u.com/episode/golha-va-gonahan-duble-e${String(n).padStart(2, '0')}/" aria-label="x">\n<span class="irtv24-sx-ep__media"><img src="https://t/${n}.jpg" alt="" loading="lazy"><span class="irtv24-sx-ep__num"><small>E</small>${n}</span></span><span><strong>Episode ${n}</strong><time datetime="2026-06-1${n % 10}T10:00:00+00:00">x</time></span></a>`
const seriesPage1 = `<div class="irtv24-sx-hero__bg" aria-hidden="true"><img src="https://bg.jpg" alt=""></div><div class="irtv24-sx-poster">\n<img src="https://poster.png" alt="Golha va Gonahan"></div><h1 class="irtv24-sx-title" dir="ltr">Golha va Gonahan</h1><div class="irtv24-sx-fa" dir="ltr"><span lang="fa" dir="rtl">گل ها و گناهان</span></div><p class="irtv24-sx-summary" dir="auto">Story</p>${ep(3)}${ep(2)}<a href="https://www.irtv4u.com/series/golha-va-gonahan-fa-dub/page/2/#episodes">2</a><div class="irtv24-sx-about__story">\n<h3 dir="auto">Sins and Roses</h3>`

test('IRTV4U parsers', () => {
    assert.deepEqual(parseCards(card('ghanoone-tabiat-fa-dub', 'Ghanoone Tabiat', 'https://p.jpg')), [{slug: 'ghanoone-tabiat-fa-dub', name: 'Ghanoone Tabiat', poster: 'https://p.jpg'}])
    assert.deepEqual(parseSeriesEpisodes(ep(3) + ep(2)).map((e) => [e.episode, e.slug, e.thumb]), [[3, 'golha-va-gonahan-duble-e03', 'https://t/3.jpg'], [2, 'golha-va-gonahan-duble-e02', 'https://t/2.jpg']])
    const info = parseSeriesInfo(seriesPage1)
    assert.equal(info.name, 'Golha va Gonahan')
    assert.equal(info.englishName, 'Sins and Roses')
    assert.equal(info.lastPage, 2)
    assert.equal(extractPlayerHash('<iframe src="https://playertv24.com/video/ff8d9fee05e6c18c987f61ccac7537f4"'), 'ff8d9fee05e6c18c987f61ccac7537f4')
})

test('IRTV4U meta pages episodes and streams resolve the player', async () => {
    const env = {ENABLE_IRTV4U: '1'}
    const posts = []
    const http = {
        get: async (url) => {
            if (url.endsWith('/series/golha-va-gonahan-fa-dub/')) return {data: seriesPage1}
            if (url.endsWith('/series/golha-va-gonahan-fa-dub/page/2/')) return {data: ep(1)}
            if (url.endsWith('/episode/golha-va-gonahan-duble-e02/')) return {data: '<iframe src="https://playertv24.com/video/abcdef0123456789abcdef0123456789">'}
            if (url.includes('/archive/farsi-dubbed/page/2/')) return {data: card('a-fa-dub', 'A', 'x') + card('b-fa-sub', 'B', 'y')}
            return {data: ''}
        },
        post: async (url, body) => {
            posts.push([url, body])
            return {data: JSON.stringify({securedLink: 'https://playertv24.com/cdn/hls/x/master.m3u8?md5=a&expires=1'})}
        },
    }
    const {meta} = await irtv4uGetMeta('irtv4u:golha-va-gonahan-fa-dub', env, http)
    assert.deepEqual(meta.videos.map((v) => v.id), ['irtv4u:golha-va-gonahan-fa-dub:1:1', 'irtv4u:golha-va-gonahan-fa-dub:1:2', 'irtv4u:golha-va-gonahan-fa-dub:1:3'])
    const {streams} = await irtv4uGetStreams('irtv4u:golha-va-gonahan-fa-dub:1:2', env, http)
    assert.equal(streams[0].url, 'https://playertv24.com/cdn/hls/x/master.m3u8?md5=a&expires=1')
    assert.match(posts[0][0], /data=abcdef0123456789abcdef0123456789&do=getVideo/)
    assert.match(posts[0][1], /^hash=abcdef0123456789abcdef0123456789&r=/)
    const {metas} = await irtv4uListCatalog('irtv4u_dubbed', '', env, http, 18)
    assert.deepEqual(metas.map((m) => m.id), ['irtv4u:a-fa-dub'])
})
