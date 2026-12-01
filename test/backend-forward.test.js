import test from 'node:test'
import assert from 'node:assert/strict'
import {createWorkerHandler} from '../cloudflare/worker.js'

test('Worker forwards lookups to the backend and serves the manifest itself', async () => {
    const calls = []
    const realFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
        calls.push([String(url), init?.headers])
        return new Response(JSON.stringify({streams: [{url: 'https://x/a.mp4'}]}), {headers: {'content-type': 'application/json'}})
    }
    try {
        const h = createWorkerHandler()
        const env = {ADDON_BACKEND_URL: 'https://b.example/api/addon'}
        const res = await h(new Request('https://w.example/c/abc/stream/movie/tt1.json'), env)
        assert.equal(res.status, 200)
        assert.equal((await res.json()).streams.length, 1)
        assert.equal(calls[0][0], 'https://b.example/api/addon?path=' + encodeURIComponent('/c/abc/stream/movie/tt1.json'))
        assert.equal(calls[0][1]['x-cg-origin'], 'https://w.example')
        const before = calls.length
        const man = await h(new Request('https://w.example/manifest.json'), env)
        assert.equal(man.status, 200)
        assert.equal(calls.length, before)
    } finally {
        globalThis.fetch = realFetch
    }
})
