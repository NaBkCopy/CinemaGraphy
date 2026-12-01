import test from 'node:test'
import assert from 'node:assert/strict'
import {routeNamakadeStreams, handleNamakadeMedia} from '../cloudflare/namakade-media.js'

test('Namakade stream URLs go through the Worker and Range/Referer are forwarded', async () => {
    const [stream] = routeNamakadeStreams([{title: 'x', url: 'https://media.negahestan.com/ipnx/media/series/episodes/Tulsa_King_S4_E01.mp4', behaviorHints: {notWebReady: true, proxyHeaders: {request: {Referer: 'https://namakade.com/'}}, bingeGroup: 'namakade'}}], 'https://w.example')
    assert.match(stream.url, /^https:\/\/w\.example\/nk\/[A-Za-z0-9_-]+\/Tulsa_King_S4_E01\.mp4$/)
    assert.deepEqual(stream.behaviorHints, {bingeGroup: 'namakade', notWebReady: false})
    let seen
    const fetcher = async (url, init) => {
        seen = {url, init}
        return new Response('abc', {status: 206, headers: {'content-type': 'video/mp4', 'content-range': 'bytes 0-2/100590345', 'content-length': '3'}})
    }
    const res = await handleNamakadeMedia(new Request(stream.url, {headers: {Range: 'bytes=0-2'}}), new URL(stream.url).pathname, fetcher)
    assert.equal(seen.url, 'https://media.negahestan.com/ipnx/media/series/episodes/Tulsa_King_S4_E01.mp4')
    assert.equal(seen.init.headers.Referer, 'https://namakade.com/')
    assert.equal(seen.init.headers.Range, 'bytes=0-2')
    assert.equal(res.status, 206)
    assert.equal(res.headers.get('content-range'), 'bytes 0-2/100590345')
})

test('other hosts are left alone', () => {
    const s = [{url: 'https://cdn.asldl.site/a.mkv'}]
    assert.deepEqual(routeNamakadeStreams(s, 'https://w.example'), s)
})
