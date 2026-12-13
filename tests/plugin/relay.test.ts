// Plain Node tests of the full board's relay (src/relay.ts): the path and address allowlist, chunked
// answers, and the SSE relay (events forwarded in batches, errors that make the page reconnect).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { boardOrigin, buildUrl, callerId, CHUNK_CHARS, DEFAULT_SOURCES, OLD_DEFAULT_SOURCES, failureCause, GET_ENDPOINTS, GUIDE_URL, parseSources, parseSse, Relay, RelayError, resolveTarget, silenceWatch, STREAM_LEASE_MS, STREAM_SILENCE_MS, type BoardSource } from '../../orca-panel/src/relay.ts'
import { Watcher } from '../../orca-panel/src/worker.ts'

const BASE = 'http://127.0.0.1:8519'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function relayWith(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>, now = () => Date.now(), setting = `Local = ${BASE}`) {
  const posts: { event: string; payload: any; target: string | undefined }[] = []
  const relay = new Relay({
    fetch: fetchImpl as typeof fetch,
    post: (event, payload, target) => posts.push({ event, payload, target }),
    sources: async () => parseSources(setting),
    now
  })
  return { relay, posts }
}

/** The shapes Node's fetch (undici) rejects with, as checked against a real closed port and a timeout. */
const refused = () => new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8519'), { code: 'ECONNREFUSED' }) })
const refusedBoth = () => new TypeError('fetch failed', {
  cause: Object.assign(new AggregateError([Object.assign(new Error('a'), { code: 'ECONNREFUSED' }), Object.assign(new Error('b'), { code: 'ECONNREFUSED' })]), { code: 'ECONNREFUSED' })
})
const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')
const notFound = () => new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND down.example.ts.net'), { code: 'ENOTFOUND' }) })

const isRefusal = (err: unknown) => err instanceof RelayError && err.code === 'invalid_params'

test('board.get reaches only the documented GET endpoints with their documented parameters', async () => {
  const seen: string[] = []
  const { relay } = relayWith(async (url) => (seen.push(url), json({ ok: true })))
  const ok = await relay.get({ path: '/api/snapshot', query: { run: 'run_a', messages: '500' } })
  assert.equal(ok.status, 200)
  assert.deepEqual(JSON.parse(ok.text), { ok: true })
  await relay.get({ path: '/api/health' })
  await relay.get({ path: '/api/history', query: { run: 'active' } })
  await relay.get({ path: '/api/profiles', query: { run: 'run_a', window: '20' } })
  assert.deepEqual(seen, [`${BASE}/api/snapshot?run=run_a&messages=500`, `${BASE}/api/health`, `${BASE}/api/history?run=active`,
    `${BASE}/api/profiles?run=run_a&window=20`])

  for (const bad of [
    { path: '/api/events' }, // a stream, only through board.stream.open
    { path: '/' },
    { path: '/vendor/d3.js' },
    { path: '/api/snapshot/../health' },
    { path: 'http://example.com/api/health' },
    { path: '//example.com/api/health' },
    { path: '/api/nope' },
    { path: 42 },
    { path: '/api/snapshot', query: { run: 'run_a', extra: '1' } },
    { path: '/api/snapshot', query: { run: '../etc' } },
    { path: '/api/snapshot', query: { messages: '5; drop' } },
    { path: '/api/snapshot', query: { run: ['a'] } },
    { path: '/api/health', query: { run: 'run_a' } },
    { path: '/api/profiles', query: { run: 'run_a', window: '1e3' } },
    { path: '/api/profiles', query: { run: 'run_a', messages: '5' } }
  ]) {
    await assert.rejects(relay.get(bad as any), isRefusal, JSON.stringify(bad))
  }
  assert.equal(seen.length, 4, 'a refused request never reaches the network')
})

test('board addresses: loopback http on any port, or https with a host name; nothing else', () => {
  const ok: [string, string][] = [
    ['http://127.0.0.1:8510', 'http://127.0.0.1:8510'],
    ['http://127.0.0.1:8511/', 'http://127.0.0.1:8511'],
    ['http://localhost:9000', 'http://localhost:9000'],
    ['http://[::1]:8510', 'http://[::1]:8510'],
    ['  http://127.0.0.1:8519  ', 'http://127.0.0.1:8519'],
    ['https://board.example.ts.net', 'https://board.example.ts.net'],
    ['https://board.example.ts.net/', 'https://board.example.ts.net'],
    ['https://Board.Example.ts.net:8443', 'https://board.example.ts.net:8443'],
    ['https://board-proxy.internal.example', 'https://board-proxy.internal.example'],
    ['https://localhost:8443', 'https://localhost:8443']
  ]
  for (const [input, origin] of ok) assert.equal(boardOrigin(input), origin, input)
  for (const bad of [
    'http://board.example.ts.net', // plain http beyond loopback
    'http://10.0.0.5:8510',
    'http://192.168.1.20:8510',
    'http://127.0.0.1.example.com:8510',
    'https://10.0.0.5', // an IP address, not a host name
    'https://[fd7a:115c::1]:8443',
    'https://100.101.102.103',
    'https://board.example.ts.net/board', // a path
    'https://board.example.ts.net/?x=1', // a query
    'https://board.example.ts.net/#top',
    'https://board.example.ts.net?',
    'https://user:pw@board.example.ts.net', // credentials
    'http://user@127.0.0.1:8510',
    'https://under_score.example', // not a host name
    'https://board .example',
    'file:///etc/passwd',
    'ftp://board.example.ts.net',
    'ws://127.0.0.1:8510',
    'javascript:alert(1)',
    'board.example.ts.net',
    '127.0.0.1:8510',
    '',
    5,
    null
  ]) {
    assert.equal(boardOrigin(bad), null, String(bad))
  }
})

test('the Board sources setting: label = address per line, refused entries kept with their reason', () => {
  assert.deepEqual(parseSources(undefined), [{ id: 's1', label: 'This desktop', address: 'local', kind: 'local' }])
  assert.deepEqual(parseSources('   '), parseSources(undefined))
  const list = parseSources([
    'This desktop = http://127.0.0.1:8510',
    '# a comment',
    '',
    'Build server = https://board.example.ts.net',
    'https://other.example.ts.net:8443',
    'Bad = http://10.0.0.5:8510',
    'Build server = http://127.0.0.1:8511'
  ].join('\n'))
  assert.deepEqual(list.map((s) => [s.id, s.label, s.address]), [
    ['s1', 'This desktop', 'http://127.0.0.1:8510'],
    ['s2', 'Build server', 'https://board.example.ts.net'],
    ['s3', 'other.example.ts.net:8443', 'https://other.example.ts.net:8443'],
    ['s4', 'Bad', null],
    ['s5', 'Build server (2)', 'http://127.0.0.1:8511']
  ])
  assert.match(list[3].error!, /^address not allowed; use local .*Settings → Plugins → Podwatch → Board sources/)
  assert.deepEqual(parseSources('A = http://127.0.0.1:8519, B = http://127.0.0.1:8520').map((s) => s.label), ['A', 'B'])
  assert.equal(parseSources(Array.from({ length: 12 }, (_, i) => `S${i} = http://127.0.0.1:${9000 + i}`).join('\n')).length, 8)
})

test('a refused address is never repeated, whole or in part: it may hold a password or a token', () => {
  const secret = 'hunter2' + 'hunter2'
  const bad = [
    `https://ada:${secret}@board.example.com`,
    `https://board.example.com/?token=${secret}`,
    `https://${secret}.example.com/path`,
    `http://10.0.0.5/${secret}`,
    secret,
    `${'x'.repeat(30)}${secret}`
  ]
  const told = (v: unknown) => JSON.stringify(v)
  for (const address of bad) {
    for (const line of [address, `Build server = ${address}`]) {
      const [source] = parseSources(line)
      assert.equal(source.address, null, line)
      assert.match(source.error!, /^address not allowed; use local/)
      assert.equal(source.label, line === address ? 'Entry 1' : 'Build server')
      assert.ok(!told(source).includes('hunter'), told(source))
      assert.throws(() => resolveTarget({ source: 's1' }, [source]), (e: any) => isRefusal(e) && !e.message.includes('hunter'))
    }
    assert.throws(() => resolveTarget({ baseUrl: address }, []),
      (e: any) => isRefusal(e) && /^baseUrl not allowed; use http/.test(e.message) && !e.message.includes('hunter'))
  }
  // An address with '=' and no label splits there: the part before it is no label.
  const [split] = parseSources(`https://ada:${secret}@board.example.com/?a=b`)
  assert.equal(split.label, 'Entry 1')
  assert.ok(!told(split).includes('hunter'))
  assert.deepEqual(parseSources(`http://127.0.0.1:8519, ${secret}`).map((s) => s.label), ['127.0.0.1:8519', 'Entry 2'])
})

test('Board sources: the default is the built-in local source; the old default line is kept as a board server', () => {
  assert.equal(DEFAULT_SOURCES, 'This desktop = local')
  const manifest = JSON.parse(readFileSync(new URL('../../orca-panel/orca-plugin.json', import.meta.url), 'utf8'))
  const setting = manifest.contributes.settings.find((s: { key: string }) => s.key === 'sources')
  assert.equal(setting.default, DEFAULT_SOURCES, 'the manifest default is the same')
  // An existing setting with the 0.3 default is read as it is: a board server on this desktop, not rewritten.
  assert.deepEqual(parseSources(OLD_DEFAULT_SOURCES), [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:8510' }])
  assert.deepEqual(parseSources('local\nLaptop = LOCAL\nRemote = https://board.example.ts.net').map((s) => [s.label, s.address, s.kind]), [
    ['This desktop', 'local', 'local'], ['Laptop', 'local', 'local'], ['Remote', 'https://board.example.ts.net', undefined]])
  // local is the only address without a scheme; anything else that looks like it is refused.
  for (const bad of ['local:', 'local/x', 'file:local', 'orca:local']) assert.equal(parseSources(`X = ${bad}`)[0].address, null, bad)
  assert.match(parseSources('X = nope')[0].error!, /use local \(this desktop's own Orca data\), http:\/\/127\.0\.0\.1/)
})

test('board.sources tells the views whether the built-in local source can run here', async () => {
  const make = (local?: { available: boolean }) => new Relay({ post: () => {}, sources: async () => parseSources(OLD_DEFAULT_SOURCES), local })
  assert.equal((await make({ available: true }).list()).localAvailable, true)
  assert.equal((await make({ available: false }).list()).localAvailable, false)
  assert.equal((await make().list()).localAvailable, false, 'not known: not offered')
})

test('Board sources without node:sqlite: local falls back to http://127.0.0.1:8510 and says why', () => {
  const none = { available: false, reason: 'node:sqlite is not available in this Orca\'s worker runtime (Node 20.0.0)' }
  assert.deepEqual(parseSources(undefined, none), [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:8510', fallback: none.reason }])
  // Not twice when the setting already lists that server; other sources stay as they are.
  assert.deepEqual(parseSources('This desktop = local\nServer = http://127.0.0.1:8510\nRemote = https://board.example.ts.net', none).map((s) => [s.id, s.label, s.address]),
    [['s1', 'Server', 'http://127.0.0.1:8510'], ['s2', 'Remote', 'https://board.example.ts.net']])
  assert.deepEqual(parseSources('A = local\nB = local', none).map((s) => [s.label, s.address]), [['A', 'http://127.0.0.1:8510']])
})

test('a local source is reached through the injected fetch with the same allowlist, never over the network', async () => {
  const seen: string[] = []
  const posts: any[] = []
  const relay = new Relay({
    fetch: (async (url: string) => (seen.push(url), json({ ok: true }))) as typeof fetch,
    post: (event, payload) => posts.push({ event, payload }),
    sources: async () => parseSources('This desktop = local\nRemote = https://board.example.ts.net')
  })
  assert.equal((await relay.get({ path: '/api/snapshot', query: { run: 'active', messages: '0' }, source: 's1' })).status, 200)
  await relay.get({ path: '/api/sources', source: 's1' })
  await relay.get({ path: '/api/health', source: 's2' })
  await assert.rejects(relay.get({ path: '/api/snapshot', query: { run: '../x' }, source: 's1' }), isRefusal)
  await assert.rejects(relay.get({ path: '/vendor/d3.js', source: 's1' }), isRefusal)
  // An .orcaboard baseUrl cannot name the local source: it is a board server address only.
  await assert.rejects(relay.get({ path: '/api/health', baseUrl: 'local' }), isRefusal)
  assert.deepEqual(seen, ['local/api/snapshot?run=active&messages=0', 'local/api/sources', 'https://board.example.ts.net/api/health'])
  relay.stop()
})

test('every request names its source; the .orcaboard baseUrl follows the same address rules', async () => {
  const sources: BoardSource[] = parseSources('Desktop = http://127.0.0.1:8519\nRemote = https://board.example.ts.net\nBad = http://10.0.0.5')
  assert.equal(resolveTarget({ source: 's2' }, sources).address, 'https://board.example.ts.net')
  assert.equal(resolveTarget({}, sources).address, 'http://127.0.0.1:8519', 'no source: the first one')
  assert.equal(resolveTarget({ baseUrl: 'https://pinned.example.ts.net' }, sources).address, 'https://pinned.example.ts.net')
  assert.throws(() => resolveTarget({ source: 's3' }, sources), (e: any) => isRefusal(e) && /Bad: address not allowed/.test(e.message))
  assert.throws(() => resolveTarget({ source: 's9' }, sources), isRefusal)
  assert.throws(() => resolveTarget({ source: 7 }, sources), isRefusal)

  const seen: string[] = []
  const { relay } = relayWith(async (url) => (seen.push(url), json({})), undefined, 'Desktop = http://127.0.0.1:8519\nRemote = https://board.example.ts.net')
  await relay.get({ path: '/api/health', source: 's2' })
  await relay.get({ path: '/api/snapshot', query: { run: 'run_a' }, source: 's1' })
  await relay.get({ path: '/api/health', baseUrl: 'http://localhost:8520/' })
  assert.deepEqual(seen, ['https://board.example.ts.net/api/health', 'http://127.0.0.1:8519/api/snapshot?run=run_a', 'http://localhost:8520/api/health'])
  for (const baseUrl of ['http://example.com:8510', 'http://10.0.0.5:8510', 'file:///etc/passwd', 'https://user:pw@x.example', 'https://x.example/path', 5]) {
    await assert.rejects(relay.get({ path: '/api/health', baseUrl }), isRefusal, String(baseUrl))
    await assert.rejects(relay.open({ stream: 's1', baseUrl }, undefined), isRefusal, String(baseUrl))
  }
  // the path allowlist is the same for every source
  await assert.rejects(relay.get({ path: '/vendor/d3.js', source: 's2' }), isRefusal)
  await assert.rejects(relay.get({ path: '/api/snapshot', query: { extra: '1' }, source: 's2' }), isRefusal)
  assert.equal(seen.length, 3)
  assert.deepEqual((await relay.list()).sources.map((s) => s.label), ['Desktop', 'Remote'])
  assert.throws(() => buildUrl(BASE, '/api/health', 'run=x', GET_ENDPOINTS), isRefusal)
})

test('an unreachable server answers status 0 with the address, not an exception', async () => {
  const { relay } = relayWith(async () => { throw new TypeError('fetch failed') })
  const a = await relay.get({ path: '/api/health' })
  assert.equal(a.status, 0)
  assert.match(a.error!, /not reachable at http:\/\/127\.0\.0\.1:8519 \(fetch failed\)/)
  assert.match(a.error!, /Settings → Plugins → Podwatch → Board sources/, 'says where to change the address')
  const pinned = await relay.get({ path: '/api/health', baseUrl: 'http://127.0.0.1:8520' })
  assert.match(pinned.error!, /8520.*baseUrl in this \.orcaboard file/)
})

test('long answers come back in chunks that rebuild the exact text', async () => {
  const body = JSON.stringify({ messages: Array.from({ length: 300 }, (_, i) => ({ i, body: 'x'.repeat(2000) })) })
  assert.ok(body.length > CHUNK_CHARS * 2)
  const { relay } = relayWith(async () => new Response(body, { status: 200 }))
  const first = await relay.get({ path: '/api/history', query: { run: 'run_a' } })
  assert.ok(first.more && first.more.chunks >= 3)
  let text = first.text
  for (let i = 1; i < first.more!.chunks; i++) text += relay.chunk({ id: first.more!.id, index: i }).text
  assert.equal(text, body)
  assert.throws(() => relay.chunk({ id: first.more!.id, index: 1 }), isRefusal, 'chunks are dropped once read')
  assert.throws(() => relay.chunk({ id: 'nope', index: 1 }), isRefusal)
})

test('parseSse keeps names and data, joins data lines and skips pings and data-less blocks', () => {
  const { events, rest } = parseSse('retry: 2000\n\nevent: hello\ndata: {"cursor":1}\n\n: ping\n\nevent: message\ndata: {"a":\ndata: 1}\n\ndata: plain\n\nevent: ta')
  assert.deepEqual(events, [
    { event: 'hello', data: '{"cursor":1}' },
    { event: 'message', data: '{"a":\n1}' },
    { event: 'message', data: 'plain' }
  ])
  assert.equal(rest, 'event: ta')
})

/** A fake /api/events: the test writes SSE text into it and can end it. */
function sseServer() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const urls: string[] = []
  const signals: AbortSignal[] = []
  const enc = new TextEncoder()
  const fetchImpl = async (url: string, init?: RequestInit) => {
    urls.push(url)
    if (init?.signal) signals.push(init.signal)
    const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c } })
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return {
    fetchImpl,
    urls,
    signals,
    write: (text: string) => controller.enqueue(enc.encode(text)),
    end: () => controller.close()
  }
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

test('board.stream relays /api/events to the frame that opened it, in batches', async () => {
  const server = sseServer()
  const { relay, posts } = relayWith(server.fetchImpl)
  await relay.open({ stream: 'es1', run: 'run_a', since: '7' }, 'frame-1')
  await tick()
  assert.deepEqual(server.urls, [`${BASE}/api/events?run=run_a&since=7`])
  server.write('event: hello\ndata: {"cursor":{}}\n\n')
  server.write('event: message\ndata: {"sequence":8,"body":"[redacted:github-token]"}\n\n: ping\n\nevent: task\ndata: {"id":"t1"}\n\n')
  await tick(400)
  assert.equal(posts.length, 1, 'one post for the burst')
  assert.equal(posts[0].event, 'board.sse')
  assert.equal(posts[0].target, 'frame-1')
  assert.equal(posts[0].payload.stream, 'es1')
  assert.deepEqual(posts[0].payload.events.map((e: any) => e.event), ['hello', 'message', 'task'])
  assert.equal(JSON.parse(posts[0].payload.events[1].data).body, '[redacted:github-token]', 'passed through as the server sent it')
  relay.stop()
})

test('a stream that ends tells its frame, which reconnects with a new stream', async () => {
  const server = sseServer()
  const { relay, posts } = relayWith(server.fetchImpl)
  await relay.open({ stream: 'es1', run: 'all' }, 'frame-1')
  await tick()
  server.write('event: hello\ndata: {}\n\n')
  server.end()
  await tick(50)
  const last = posts[posts.length - 1]
  assert.equal(last.payload.stream, 'es1')
  assert.match(last.payload.error, /ended/)
  assert.deepEqual(posts.flatMap((p) => p.payload.events.map((e: any) => e.event)), ['hello'], 'queued events are flushed before the error')
  assert.equal(relay.keep({ stream: 'es1' }).alive, false, 'the ended stream is gone')
  // The page reconnects (as it does after an EventSource error) by opening a new stream.
  await relay.open({ stream: 'es2', run: 'all', since: '9' }, 'frame-1')
  await tick()
  assert.equal(server.urls[1], `${BASE}/api/events?run=all&since=9`)
  assert.equal(relay.keep({ stream: 'es2' }).alive, true)
  relay.stop()
})

test('a server error and a refused connection both end the stream with an error post', async () => {
  const { relay, posts } = relayWith(async () => new Response('busy', { status: 503 }))
  await relay.open({ stream: 'es1' }, 'f')
  await tick(10)
  assert.match(posts[0].payload.error, /503/)
  const down = relayWith(async () => { throw refused() })
  await down.relay.open({ stream: 'es1' }, 'f')
  await tick(10)
  assert.match(down.posts[0].payload.error, /^The Orca Board server is not running at 127\.0\.0\.1:8519 .*uvx orca-board.*Board sources/)
})

test('closing or reopening a stream aborts its connection; streams nobody keeps are swept', async () => {
  let now = 1_000_000
  const server = sseServer()
  const { relay, posts } = relayWith(server.fetchImpl, () => now)
  await relay.open({ stream: 'es1' }, 'f')
  await relay.open({ stream: 'es1' }, 'f') // same id again: the old connection goes
  await tick()
  assert.equal(server.signals[0].aborted, true)
  assert.equal(relay.close({ stream: 'es1' }).closed, true)
  assert.equal(server.signals[1].aborted, true)
  assert.equal(relay.close({ stream: 'es1' }).closed, false)

  await relay.open({ stream: 'dropped' }, 'g')
  await relay.open({ stream: 'kept' }, 'f')
  await tick()
  now += STREAM_LEASE_MS - 1000
  relay.keep({ stream: 'kept' })
  now += 2000
  server.write(': ping\n\n') // the kept stream is not silent either
  await tick()
  relay.sweep()
  assert.deepEqual([...relay.streams.keys()], ['kept'])
  assert.equal(posts.filter((p) => p.payload.error).length, 0, 'closing is silent; only failures post an error')
  await assert.rejects(relay.open({ stream: 'bad id!' }, 'f'), isRefusal)
  await assert.rejects(relay.open({ stream: 's', run: 'a b' }, 'f'), isRefusal)
  relay.stop()
  assert.equal(relay.streams.size, 0)
})

test('callerId reads the asking frame from a request context', () => {
  assert.equal(callerId({ panel: 'p1' }), 'p1')
  assert.equal(callerId({ panel: { id: 'p2', surface: 'editor', contributionId: 'board' } }), 'p2')
  assert.equal(callerId({}), undefined)
  assert.equal(callerId(undefined), undefined)
})

test('streams of two sources are independent: one failing leaves the other relaying', async () => {
  const servers = new Map<string, ReturnType<typeof sseServer>>()
  const ok = sseServer()
  const fetchImpl = async (url: string, init?: RequestInit) => {
    if (new URL(url).host === 'down.example.ts.net') throw new TypeError('getaddrinfo ENOTFOUND')
    return ok.fetchImpl(url, init)
  }
  servers.set('ok', ok)
  const { relay, posts } = relayWith(fetchImpl, undefined, 'Desktop = http://127.0.0.1:8519\nRemote = https://down.example.ts.net')
  await relay.open({ stream: 'a', run: 'run_a', source: 's1' }, 'frame-1')
  await relay.open({ stream: 'b', run: 'run_b', source: 's2' }, 'frame-2')
  await tick(10)
  const failed = posts.find((p) => p.payload.stream === 'b')!
  assert.equal(failed.target, 'frame-2')
  assert.match(failed.payload.error, /not reachable at https:\/\/down\.example\.ts\.net \(getaddrinfo ENOTFOUND\)/)
  ok.write('event: task\ndata: {"id":"t1"}\n\n')
  await tick(400)
  const relayed = posts.filter((p) => p.payload.stream === 'a')
  assert.equal(relayed.length, 1)
  assert.equal(relayed[0].target, 'frame-1')
  assert.equal(relay.keep({ stream: 'a' }).alive, true)
  assert.equal(relay.keep({ stream: 'b' }).alive, false)
  // A changed setting ends every stream with an error, so the frames start over.
  relay.failAll('the Board sources setting changed')
  assert.equal(posts[posts.length - 1].payload.error, 'the Board sources setting changed')
  assert.equal(relay.streams.size, 0)
  relay.stop()
})

test('a board server with --source: /api/sources and source=<label> pass, nothing else is added', async () => {
  const seen: string[] = []
  const server = sseServer()
  const { relay } = relayWith(async (url, init) => (seen.push(url), url.includes('/api/events') ? server.fetchImpl(url, init) : json({})))
  await relay.get({ path: '/api/sources' })
  await relay.get({ path: '/api/snapshot', query: { run: 'active', messages: '0', source: 'Remote' } })
  await relay.get({ path: '/api/history', query: { run: 'run_a', source: 'This machine' } })
  await relay.get({ path: '/api/health', query: { source: 'Remote' } })
  await relay.open({ stream: 'es1', run: 'run_a', boardSource: 'Remote' }, 'frame-1')
  await tick()
  assert.deepEqual(seen, [
    `${BASE}/api/sources`,
    `${BASE}/api/snapshot?run=active&messages=0&source=Remote`,
    `${BASE}/api/history?run=run_a&source=This+machine`,
    `${BASE}/api/health?source=Remote`,
    `${BASE}/api/events?run=run_a&source=Remote`
  ])
  for (const bad of [
    { path: '/api/sources', query: { source: 'Remote' } },
    { path: '/api/snapshot', query: { source: 'a&b=c' } },
    { path: '/api/snapshot', query: { source: '../x' } },
    { path: '/api/snapshot', query: { source: 'x'.repeat(41) } },
    { path: '/api/snapshot', query: { source: 'https://evil.example' } }
  ]) {
    await assert.rejects(relay.get(bad as any), isRefusal, JSON.stringify(bad))
  }
  await assert.rejects(relay.open({ stream: 'es2', boardSource: 'a/b' }, 'frame-1'), isRefusal)
  assert.equal(seen.length, 5, 'a refused request never reaches the network')
  relay.stop()
})

test('the error text is keyed on the cause and says what to do', async () => {
  assert.equal(failureCause(refused()).kind, 'refused')
  assert.equal(failureCause(refusedBoth()).kind, 'refused', 'localhost tried on ::1 and 127.0.0.1')
  assert.equal(failureCause(timedOut()).kind, 'timeout')
  assert.deepEqual(failureCause(notFound()), { kind: 'other', detail: 'fetch failed: ENOTFOUND' })
  assert.deepEqual(failureCause(new TypeError('fetch failed')), { kind: 'other', detail: 'fetch failed' })

  const local = relayWith(async () => { throw refused() })
  const a = await local.relay.get({ path: '/api/health' })
  assert.equal(a.status, 0)
  assert.equal(a.error, `The Orca Board server is not running at 127.0.0.1:8519 (nothing accepts connections there). Start it with \`uvx orca-board\` in a terminal, or change it in Settings → Plugins → Podwatch → Board sources. Help: ${GUIDE_URL}`)

  const slow = relayWith(async () => { throw timedOut() })
  const b = await slow.relay.get({ path: '/api/health' })
  assert.match(b.error!, /^The board server at 127\.0\.0\.1:8519 accepted the connection but did not answer for 20 s\. It may be stopped .* or busy; restart it, or change it in Settings/)

  const remote = relayWith(async (url) => { throw new URL(url).host === 'down.example.ts.net' ? notFound() : refused() }, undefined,
    'Remote = https://down.example.ts.net\nOther = https://up.example.ts.net')
  const c = await remote.relay.get({ path: '/api/health', source: 's1' })
  assert.match(c.error!, /^board server not reachable at https:\/\/down\.example\.ts\.net \(fetch failed: ENOTFOUND\)\. Check that an Orca Board server runs there/)
  const d = await remote.relay.get({ path: '/api/health', source: 's2' })
  assert.match(d.error!, /^The Orca Board server is not running at up\.example\.ts\.net .*Start it on that machine, or change it/, 'no local command for a remote host')
  assert.doesNotMatch(d.error!, /uvx/)

  const pinned = await local.relay.get({ path: '/api/health', baseUrl: 'http://127.0.0.1:8520' })
  assert.match(pinned.error!, /not running at 127\.0\.0\.1:8520.*change baseUrl in this \.orcaboard file/)
  for (const r of [a, b, c, d]) assert.ok(r.error!.endsWith(`Help: ${GUIDE_URL}`))
})

test('a stream that brings no byte for 45 s ends with one error; pings keep it open', async () => {
  let now = 1_000_000
  const server = sseServer()
  const { relay, posts } = relayWith(server.fetchImpl, () => now)
  await relay.open({ stream: 'es1' }, 'f')
  await tick()
  server.write('event: hello\ndata: {}\n\n')
  await tick(300)
  for (let i = 0; i < 6; i++) {  // 90 s of pings every 15 s: never silent
    now += 15_000
    server.write(': ping\n\n')
    await tick()
    relay.keep({ stream: 'es1' })
    relay.sweep()
  }
  assert.equal(posts.filter((p) => p.payload.error).length, 0, 'no error while pings arrive')
  now += STREAM_SILENCE_MS - 1000
  relay.keep({ stream: 'es1' })
  relay.sweep()
  assert.equal(relay.keep({ stream: 'es1' }).alive, true, 'not yet')
  now += 1000
  relay.sweep()
  const errors = posts.filter((p) => p.payload.error)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].target, 'f')
  assert.match(errors[0].payload.error, /^no data from the board server at 127\.0\.0\.1:8519 for 45 s/)
  assert.equal(server.signals[0].aborted, true, 'the silent connection is aborted')
  assert.equal(relay.keep({ stream: 'es1' }).alive, false)
  relay.sweep()
  await tick(10)
  assert.equal(posts.filter((p) => p.payload.error).length, 1, 'exactly one error post')
  relay.stop()
})

test('a server that accepts the connection but never answers is caught by the same watchdog', async () => {
  let now = 5_000_000
  const signals: AbortSignal[] = []
  // Like a suspended server: the connection is accepted, no headers ever come; only an abort ends it.
  const hang = (_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    signals.push(init!.signal!)
    init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  })
  const { relay, posts } = relayWith(hang, () => now)
  await relay.open({ stream: 'es1' }, 'f')
  now += STREAM_SILENCE_MS
  relay.keep({ stream: 'es1' })
  relay.sweep()
  await tick(10)
  assert.equal(signals[0].aborted, true)
  assert.deepEqual(posts.map((p) => /no data .* for 45 s/.test(p.payload.error)), [true])
  relay.stop()
})

/** setTimeout/clearTimeout over a clock the test moves. */
function fakeTimers() {
  let now = 0, seq = 0
  const due = new Map<number, { at: number; fn: () => void }>()
  return {
    setTimeout: ((fn: () => void, ms: number) => (due.set(++seq, { at: now + ms, fn }), seq)) as unknown as typeof setTimeout,
    clearTimeout: ((id: number) => { due.delete(id) }) as unknown as typeof clearTimeout,
    advance(ms: number) {
      const end = now + ms
      for (;;) {
        const next = [...due.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > end) break
        due.delete(next[0])
        now = next[1].at
        next[1].fn()
      }
      now = end
    },
    pending: () => due.size
  }
}

test('silenceWatch fires once after the limit without a touch, and never after stop', () => {
  const timers = fakeTimers()
  let fired = 0
  const w = silenceWatch(45_000, () => fired++, timers)
  timers.advance(30_000); w.touch(); timers.advance(30_000)
  assert.equal(fired, 0)
  timers.advance(15_000)
  assert.equal(fired, 1)
  w.touch(); timers.advance(100_000)
  assert.equal(fired, 1, 'once')
  const v = silenceWatch(45_000, () => fired++, timers)
  v.stop(); timers.advance(100_000)
  assert.equal(fired, 1)
})

test('the compact panel\'s watcher: a silent stream is ended, reported and retried; pings keep it', async () => {
  const timers = fakeTimers()
  const server = sseServer()
  const posts: { event: string; payload: any }[] = []
  const orca = { panels: { post: (event: string, payload: any) => posts.push({ event, payload }) } }
  const w = new Watcher(orca as any, parseSources(`Local = ${BASE}`)[0], { fetch: server.fetchImpl as typeof fetch, timers })
  w.watch('active')
  await tick()
  assert.deepEqual(posts.at(-1), { event: 'board.stream', payload: { source: 's1', connected: true, error: null } })
  for (let i = 0; i < 4; i++) {
    server.write(': ping\n\n')
    await tick()
    timers.advance(15_000)
  }
  assert.equal(posts.length, 1, 'pings keep it connected')
  timers.advance(STREAM_SILENCE_MS)
  await tick()
  assert.equal(server.signals[0].aborted, true)
  assert.equal(posts.length, 2)
  assert.equal(posts[1].payload.connected, false)
  assert.match(posts[1].payload.error, /^no data from the board server at 127\.0\.0\.1:8519 for 45 s/)
  timers.advance(1000)  // first retry
  await tick()
  assert.equal(server.urls.length, 2, 'reconnected')
  w.stop()
  timers.advance(STREAM_SILENCE_MS * 2)
  await tick()
  assert.equal(posts.filter((p) => p.payload.connected === false).length, 1, 'a stopped watcher reports nothing')
})

test('the compact panel\'s watcher: a local stream that connects after a 503 makes the panel re-read its snapshot', async () => {
  const timers = fakeTimers()
  const server = sseServer()
  let calls = 0
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (++calls === 1) return new Response(JSON.stringify({ error: 'orchestration.db does not have the tables and columns Podwatch reads' }), { status: 503 })
    return (server.fetchImpl as typeof fetch)(url, init)
  }) as typeof fetch
  const posts: { event: string; payload: any }[] = []
  const orca = { panels: { post: (event: string, payload: any) => posts.push({ event, payload }) } }
  const local = { id: 's1', label: 'This desktop', address: 'local', kind: 'local' as const }
  const w = new Watcher(orca as any, local, { fetch: fetchImpl, timers })
  w.watch('active')
  await tick()
  assert.deepEqual(posts.map((p) => [p.event, p.payload.connected]), [['board.stream', false]])
  timers.advance(1000)  // first retry: the database was repaired
  await tick()
  timers.advance(1000)  // the change debounce
  await tick()
  assert.deepEqual(posts.map((p) => p.event), ['board.stream', 'board.stream', 'board.changed'])
  assert.equal(posts[1].payload.connected, true)
  w.stop()
})

test('the compact panel\'s watcher reports a refused connection by its cause', async () => {
  const timers = fakeTimers()
  const posts: { event: string; payload: any }[] = []
  const orca = { panels: { post: (event: string, payload: any) => posts.push({ event, payload }) } }
  const w = new Watcher(orca as any, parseSources(`Local = ${BASE}`)[0], { fetch: (async () => { throw refused() }) as typeof fetch, timers })
  w.watch('active')
  await tick()
  assert.equal(posts[0].payload.connected, false)
  assert.match(posts[0].payload.error, /^The Orca Board server is not running at 127\.0\.0\.1:8519/)
  w.stop()
})
