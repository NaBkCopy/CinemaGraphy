import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

import {createLinkChecker} from '../lib/link-check.js'
import {mergeTelegramStreams} from '../server.js'

async function withServer(fn) {
    const hits = []
    const server = http.createServer((req, res) => {
        hits.push(`${req.url} ${req.headers.range || ''}`)
        if (req.url.startsWith('/ok')) { res.writeHead(206, {'content-type': 'video/x-matroska', 'content-range': 'bytes 0-0/1000'}); return res.end('x') }
        if (req.url.startsWith('/redirect')) { res.writeHead(302, {location: '/ok-after-redirect.mkv'}); return res.end() }
        if (req.url.startsWith('/html')) { res.writeHead(200, {'content-type': 'text/html'}); return res.end('<html>login</html>') }
        if (req.url.startsWith('/playlist.m3u8')) { res.writeHead(200, {'content-type': 'text/html'}); return res.end('#EXTM3U') }
        if (req.url.startsWith('/slow')) return setTimeout(() => { res.writeHead(200); res.end('x') }, 1500)
        if (req.url.startsWith('/referer') && req.headers.referer !== 'https://site/') { res.writeHead(404); return res.end() }
        if (req.url.startsWith('/geo')) { res.writeHead(403); return res.end() }
        if (req.url.startsWith('/referer')) { res.writeHead(200, {'content-type': 'video/mp4'}); return res.end('x') }
        res.writeHead(404); res.end()
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    try { return await fn(`http://127.0.0.1:${server.address().port}`, hits) } finally { server.close() }
}

test('keeps links that answer with video or don\'t answer in time, hides 404 and web pages', () => withServer(async (base, hits) => {
    const checker = createLinkChecker({timeoutMs: 300})
    const streams = [
        {title: 'good', url: `${base}/ok.mkv`},
        {title: 'redirect', url: `${base}/redirect.mkv`},
        {title: 'missing', url: `${base}/missing.mkv`},
        {title: 'login page', url: `${base}/html.mkv`},
        {title: 'hls', url: `${base}/playlist.m3u8`},
        {title: 'slow', url: `${base}/slow.mkv`},
        {title: 'needs referer', url: `${base}/referer.mp4`, behaviorHints: {proxyHeaders: {request: {Referer: 'https://site/'}}}},
        {title: 'torrent', infoHash: 'abc'},
        {title: 'telegram', url: `${base}/tg/v/abc/x.mkv`},
    ]
    const kept = await checker.filter(streams, {skip: (s) => /\/tg\/v\//.test(s.url)})
    assert.deepEqual(kept.map((s) => s.title), ['good', 'redirect', 'hls', 'slow', 'needs referer', 'torrent', 'telegram'])
    assert.ok(hits.every((h) => h.endsWith('bytes=0-0')), 'only one byte is asked for')
    assert.ok(!hits.some((h) => h.startsWith('/tg/')), 'Telegram links are not checked')
}))

test('results are remembered, so the second open costs no requests', () => withServer(async (base, hits) => {
    const checker = createLinkChecker({timeoutMs: 300})
    const streams = [{url: `${base}/ok.mkv`}, {url: `${base}/missing.mkv`}]
    await checker.filter(streams)
    const n = hits.length
    assert.equal((await checker.filter(streams)).length, 1)
    assert.equal(hits.length, n)
}))

test('a site that keeps failing is skipped for a while', () => withServer(async (base, hits) => {
    const checker = createLinkChecker({timeoutMs: 300, hostDownAfter: 3})
    await checker.filter([{url: `${base}/a.mkv`}, {url: `${base}/b.mkv`}, {url: `${base}/c.mkv`}])
    const n = hits.length
    assert.equal((await checker.filter([{url: `${base}/ok-new.mkv`}])).length, 0)
    assert.equal(hits.length, n, 'no request to a site that is down')
}))

test('links not checked within the time budget are kept', () => withServer(async (base) => {
    const checker = createLinkChecker({timeoutMs: 2000, budgetMs: 100})
    assert.equal((await checker.filter([{url: `${base}/slow.mkv`}])).length, 1)
}))

test('stream response: Telegram first, dead links gone, the rest shown when Telegram has nothing', () => withServer(async (base) => {
    const checker = createLinkChecker({timeoutMs: 300})
    const body = {streams: [{title: 'ok', url: `${base}/ok.mkv`}, {title: 'dead', url: `${base}/missing.mkv`}]}
    const make = () => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}})
    const withTg = await (await mergeTelegramStreams(make(), Promise.resolve([{title: 'tg', url: 'https://me/tg/v/abc/x.mkv'}]), {checker})).json()
    assert.deepEqual(withTg.streams.map((s) => s.title), ['tg', 'ok'])
    const noTg = await (await mergeTelegramStreams(make(), Promise.resolve([]), {checker})).json()
    assert.deepEqual(noTg.streams.map((s) => s.title), ['ok'])
    const failedTg = await (await mergeTelegramStreams(make(), Promise.reject(new Error('x')), {checker})).json()
    assert.deepEqual(failedTg.streams.map((s) => s.title), ['ok'])
}))

test('403 (often a region block) and timeouts keep the link and do not mark the site down', () => withServer(async (base) => {
    const checker = createLinkChecker({timeoutMs: 200, hostDownAfter: 2})
    const dropped = []
    const kept = await checker.filter([{url: `${base}/geo1.mkv`}, {url: `${base}/geo2.mkv`}, {url: `${base}/slow.mkv`}, {url: `${base}/ok.mkv`}], {onDrop: (s, why) => dropped.push(why)})
    assert.equal(kept.length, 4)
    assert.deepEqual(dropped, [])
    const gone = []
    await checker.filter([{url: `${base}/missing.mkv`}], {onDrop: (s, why) => gone.push(why)})
    assert.deepEqual(gone, ['http 404'])
}))

test('503 (busy server) keeps the link and does not mark the site down', async () => {
    const fetcher = async () => new Response('busy', {status: 503})
    const checker = createLinkChecker({fetcher, hostDownAfter: 1})
    const dropped = []
    const kept = await checker.filter([{url: 'https://busy.example/a.mkv'}, {url: 'https://busy.example/b.mkv'}], {onDrop: (s, why) => dropped.push(why)})
    assert.equal(kept.length, 2)
    assert.deepEqual(dropped, [])
    assert.equal(checker.stats().hostsDown, 0)
})

test('never more than 2 checks at once against one host', async () => {
    let now = 0
    let peak = 0
    const fetcher = async () => {
        peak = Math.max(peak, ++now)
        await new Promise((r) => setTimeout(r, 30))
        now--
        return new Response('x', {status: 206, headers: {'content-type': 'video/mp4'}})
    }
    const checker = createLinkChecker({fetcher})
    const streams = Array.from({length: 6}, (_, i) => ({url: `https://one.example/${i}.mkv`}))
    assert.equal((await checker.filter(streams)).length, 6)
    assert.equal(peak, 2)
})
