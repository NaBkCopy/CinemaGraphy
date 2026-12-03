import assert from 'node:assert/strict'
import test from 'node:test'

import {createMemoryCache, createServer, loadServerEnv} from '../server.js'

test('memory cache honours max-age', async () => {
    const cache = createMemoryCache()
    await cache.put('https://x/a', new Response('hi', {headers: {'cache-control': 'public, max-age=90'}}))
    assert.equal(await (await cache.match('https://x/a')).text(), 'hi')
    assert.equal(await cache.match('https://x/b'), undefined)
})

test('server env drops the Vercel forwarding settings unless set explicitly', () => {
    const env = loadServerEnv({TMDB_API_KEY: 'k'})
    assert.equal(env.ADDON_BACKEND_URL, undefined)
    assert.equal(env.F2MEDIA_RELAY_URL, undefined)
    assert.equal(env.TMDB_API_KEY, 'k')
    assert.equal(loadServerEnv({F2MEDIA_RELAY_URL: 'https://r/'}).F2MEDIA_RELAY_URL, 'https://r/')
})

test('server answers /health and the manifest with the forwarded https origin', async () => {
    const server = createServer(loadServerEnv({}))
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const {port} = server.address()
    try {
        assert.equal(await (await fetch(`http://127.0.0.1:${port}/health`)).text(), 'ok')
        const res = await fetch(`http://127.0.0.1:${port}/`, {headers: {'x-forwarded-proto': 'https', 'x-forwarded-host': 'example.duckdns.org'}})
        assert.equal(res.status, 200)
        assert.match(await res.text(), /https:\/\/example\.duckdns\.org/)
    } finally {
        server.close()
    }
})

test('ADDON_NAME renames the addon in the manifest', async () => {
    const {createWorkerManifest} = await import('../cloudflare/worker.js')
    assert.equal(createWorkerManifest({ADDON_NAME: 'CopyStream'}).name, 'CopyStream')
    assert.equal(createWorkerManifest({}).name, 'سینماگرافی')
})
