import assert from 'node:assert/strict'
import test from 'node:test'

import handler, {allowedTarget, parseRange} from '../api/headread.js'

test('Range relay function: only small ranges of media files on public https hosts', async () => {
    assert.deepEqual(parseRange('bytes=0-1048575'), {start: 0, end: 1048575})
    for (const bad of ['', 'bytes=0-', 'bytes=8-0', `bytes=0-${18 << 20}`, 'bytes=-5']) assert.equal(parseRange(bad), null, bad)
    for (const bad of ['http://a.example/x.mkv', 'https://127.0.0.1/x', 'https://192.168.1.2/x', 'https://localhost/x', 'https://u:p@a.example/x']) assert.equal(allowedTarget(bad), null, bad)
    assert.ok(allowedTarget('https://dl5.asldl.site/movies/a.mkv'))
    const run = async (url, range, upstream) => {
        const real = globalThis.fetch
        globalThis.fetch = async () => upstream
        const res = {statusCode: 0, headers: {}, chunks: [], setHeader(k, v) { this.headers[k.toLowerCase()] = v }, write(c) { this.chunks.push(c) }, end(c) { if (c) this.chunks.push(Buffer.from(c)) }}
        try { await handler({method: 'GET', url: `/api/headread?url=${encodeURIComponent(url)}`, headers: range ? {range} : {}}, res) } finally { globalThis.fetch = real }
        return {status: res.statusCode, body: Buffer.concat(res.chunks), headers: res.headers}
    }
    const file = () => new Response(new Uint8Array(4096).fill(7), {status: 206, headers: {'content-type': 'video/x-matroska', 'content-range': 'bytes 0-99/5000000'}})
    const ok = await run('https://a.example/x.mkv', 'bytes=0-99', file())
    assert.equal(ok.status, 206)
    assert.equal(ok.body.length, 100)
    assert.equal((await run('https://a.example/x.mkv', '', file())).status, 416)
    assert.equal((await run('https://a.example/page.mkv', 'bytes=0-99', new Response('<html>', {status: 200, headers: {'content-type': 'text/html'}}))).status, 415)
    assert.equal((await run('https://a.example/page.html', 'bytes=0-99', file())).status, 400, 'media files only')
    const hops = []
    const real = globalThis.fetch
    globalThis.fetch = async (u) => { hops.push(String(u)); return hops.length === 1 ? new Response(null, {status: 302, headers: {location: 'https://169.254.169.254/latest'}}) : file() }
    const res = {statusCode: 0, setHeader() {}, write() {}, end() {}}
    try { await handler({method: 'GET', url: `/api/headread?url=${encodeURIComponent('https://a.example/x.mkv')}`, headers: {range: 'bytes=0-9'}}, res) } finally { globalThis.fetch = real }
    assert.equal(res.statusCode, 502, 'a redirect into a private network is refused')
    assert.equal(hops.length, 1)
})
