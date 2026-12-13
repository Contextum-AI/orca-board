// Plain Node tests of the board page's transport adapter: the boardTransport() block of
// orca_board/static/index.html (between the orca-adapter markers), run against a fake window.
// Without window.orca it must hand back the browser's own fetch and EventSource untouched (one
// server, no source UI). With a fake window.orca every API call goes through orca.plugin.request,
// several board sources are read at once, run ids are kept apart per source, and one failing
// source never breaks the others.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { boardOrigin } from '../../orca-panel/src/relay.ts'

const PAGE = new URL('../../orca_board/static/index.html', import.meta.url)
const html = readFileSync(PAGE, 'utf8')
const block = /\/\/ orca-adapter:begin\n([\s\S]*?)\/\/ orca-adapter:end/.exec(html)
if (!block) throw new Error('orca-adapter markers not found in index.html')

let guardIn: any = null

/** Loads boardTransport into a fresh context, with the page helper it uses. */
function load(win: any) {
  const ctx = vm.createContext({ URL, URLSearchParams, JSON, Map, Set, Promise, console, Date, Math, String, Object, Array, TypeError, window: win })
  vm.runInContext('const asArray = (v) => Array.isArray(v) ? v : [];\n' + block![1] + '\nthis.boardTransport = boardTransport; this.groupRuns = groupRuns; this.staleGuard = staleGuard;', ctx)
  guardIn = (ctx as any).staleGuard
  const net = (ctx as any).boardTransport(win)
  // Values made in the vm context are other-realm objects; compare them as plain JSON.
  if (typeof net.sources === 'function') {
    const sources = net.sources
    net.sources = () => JSON.parse(JSON.stringify(sources()))
  }
  return net
}

/** The run rail as the page draws it, with the page's own renderRail: each source heading's text and tooltip. */
function railHeadings(net: any): { text: string; title: string }[] {
  const source = /\nfunction renderRail\(\) \{\n[\s\S]*?\n\}\n/.exec(html)
  assert.ok(source, 'renderRail is in the page')
  const el = (_tag: string, cls = '', text = '') => ({
    cls, text: String(text), title: '', kids: [] as any[], append(...kids: any[]) { this.kids.push(...kids) }
  })
  let items: any[] = []
  const ul = { replaceChildren: (...kids: any[]) => { items = kids } }
  const groupRuns = () => ({ perSource: { get: () => [] }, counts: new Map(), shared: [] })
  vm.runInNewContext(`${source![0]}\nrenderRail()`, {
    Map, String, el, net, groupRuns, $: () => ul, S: { runs: new Map(), run: null }, railKids: null,
    railNow: () => 0, supersededBy: () => new Map(), railGroups: () => []
  })
  const text = (n: any): string => n.text + n.kids.map(text).join(' ')
  return items.filter((i) => i.cls.startsWith('src-h')).map((i) => ({ text: text(i), title: i.title }))
}

function fakeDocument() {
  const classes = new Set<string>()
  return { classes, documentElement: { classList: { add: (c: string) => classes.add(c) } } }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

/** Run lists that collide on purpose: both sources have a run_a, as two copies of the mock do. */
function snapshotOf(source: string, run: string, lastActivity: string) {
  return {
    runs: [{ id: 'run_a', objective: `${source} run`, last_activity: lastActivity }, { id: `run_${source}`, objective: `${source} other` }],
    run: { id: run === 'active' ? 'run_a' : run, objective: `${source} run`, last_activity: lastActivity },
    tasks: [{ id: 't1', run_id: run === 'active' ? 'run_a' : run, title: `${source} task` }],
    dispatches: [], gates: [], messages: [{ id: 'm1', run_id: 'run_a', sequence: 1 }], stats: null
  }
}

/**
 * A fake Orca frame over a fake worker with two sources, Desktop (s1) and Remote (s2). `down` makes a
 * source unreachable; requests, timers and intervals are recorded so the test can drive them.
 */
function fakeFrame(opts: { sources?: any[]; document?: unknown; activity?: Record<string, string>; serverSources?: Record<string, any[]>; localAvailable?: boolean } = {}) {
  const requests: { name: string; input: any }[] = []
  const listeners = new Map<string, Set<(p: any) => void>>()
  const timers: { fn: () => void; ms: number }[] = []
  const intervals: (() => void)[] = []
  const down = new Set<string>()
  const activity = opts.activity ?? { s1: '2026-11-29 10:00:00', s2: '2026-11-29 11:00:00' }
  const label: Record<string, string> = { s1: 'Desktop', s2: 'Remote' }
  const address: Record<string, string> = { s1: 'http://127.0.0.1:8519', s2: 'https://board.example.ts.net' }
  const answer = (name: string, input: any): any => {
    if (name === 'board.sources') {
      return { sources: opts.sources ?? [{ id: 's1', label: 'Desktop', address: address.s1 }, { id: 's2', label: 'Remote', address: address.s2 }],
        ...(opts.localAvailable !== undefined ? { localAvailable: opts.localAvailable } : {}) }
    }
    if (name === 'board.get') {
      const src = input.baseUrl ? 'pinned' : input.source
      if (down.has(src)) return { status: 0, text: '', error: `board server not reachable at ${address[src]} (fetch failed). Check that an Orca Board server runs there, or change it in Settings → Plugins → Podwatch → Board sources.` }
      const who = label[src] ?? 'Pinned'
      if (input.path === '/api/sources') {
        const list = opts.serverSources?.[src]
        return list ? { status: 200, text: JSON.stringify({ sources: list }) } : { status: 404, text: '{"error": "not found"}' }
      }
      if (input.path === '/api/health') return { status: 200, text: JSON.stringify({ ok: true, schema_ok: src !== 's2', missing: src === 's2' ? ['x.y'] : [] }) }
      if (input.path === '/api/history') return { status: 200, text: JSON.stringify({ run: { id: input.query.run }, events: [{ kind: 'task_created', data: { id: 't1', run_id: input.query.run } }] }) }
      if (input.path === '/api/profiles') return { status: 200, text: JSON.stringify({ run: input.query.run, window: { runs: Number(input.query.window || 20) }, thresholds: { stalled_s: src === 's2' ? 120 : 300 } }) }
      if (input.query.run !== 'active' && input.query.run !== 'run_a' && input.query.run !== `run_${who}`) return { status: 404, text: '{"error": "unknown run"}' }
      return { status: 200, text: JSON.stringify(snapshotOf(who, input.query.run, activity[src] ?? '')) }
    }
    if (name === 'board.stream.keep') return { alive: true }
    return {}
  }
  const win: any = {
    document: fakeDocument(),
    getComputedStyle: () => ({ getPropertyValue: (name: string) => (name === '--orca-background' ? ' #1e1e1e' : '') }),
    location: { reloads: 0, reload() { this.reloads++ } },
    setTimeout: (fn: () => void, ms: number) => (timers.push({ fn, ms }), timers.length),
    clearTimeout: () => {},
    setInterval: (fn: () => void) => (intervals.push(fn), intervals.length),
    clearInterval: () => {},
    orca: {
      plugin: {
        request: async (name: string, input: any) => {
          requests.push({ name, input: structuredClone(input) })
          return answer(name, input)
        },
        on: (event: string, fn: (p: any) => void) => {
          if (!listeners.has(event)) listeners.set(event, new Set())
          listeners.get(event)!.add(fn)
          return { dispose: () => listeners.get(event)!.delete(fn) }
        }
      },
      ...(opts.document ? { document: opts.document } : {})
    }
  }
  const push = (event: string, payload: any) => listeners.get(event)?.forEach((fn) => fn(payload))
  return { win, requests, push, timers, intervals, down }
}

/** The board.get calls, without the one-time GET /api/sources each source is asked (see the expansion tests). */
const gets = (requests: { name: string; input: any }[]) =>
  requests.filter((q) => q.name === 'board.get' && q.input.path !== '/api/sources').map((q) => q.input)

test('without window.orca the page keeps the browser transport, untouched, and shows no sources', async () => {
  const fetchCalls: unknown[] = []
  class NativeES {}
  const win: any = {
    document: fakeDocument(),
    fetch(this: unknown, url: string) { fetchCalls.push([this, url]); return Promise.resolve({ ok: false, status: 404, json: async () => ({}) }) },
    EventSource: NativeES
  }
  const net = load(win)
  assert.equal(net.inOrca, false)
  assert.equal(net.EventSource, NativeES)
  assert.equal(net.sources, null, 'no source UI in a browser')
  assert.equal(net.hint(), '')
  assert.deepEqual(JSON.parse(JSON.stringify(await net.ready)), { run: null }, 'an older server (no /api/sources) stays as before')
  assert.equal(net.EventSource, NativeES, 'still the native EventSource')
  assert.equal(net.sources, null)
  net.fetch('/api/health')
  assert.equal((fetchCalls[0] as unknown[])[0], win, 'fetch is called on the window, as the page did before')
  assert.deepEqual(fetchCalls.map((c) => (c as unknown[])[1]), ['/api/sources', '/api/health'])
  assert.equal(win.document.classes.size, 0, 'no Orca classes in a browser')
  assert.equal(load({ ...win, orca: { tagName: 'DIV' } }).inOrca, false, 'an element with id="orca" is not Orca')
})

test('a browser on a server with one source (no --source) keeps the plain transport', async () => {
  class NativeES {}
  const win: any = {
    document: fakeDocument(),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ sources: [{ label: 'This machine', kind: 'local', status: 'live' }] }) }),
    EventSource: NativeES
  }
  const net = load(win)
  await net.ready
  assert.equal(net.EventSource, NativeES)
  assert.equal(net.sources, null, 'one source: no source UI, the page looks as before')
})

test('inside Orca the frame gets the Orca classes; colours follow Orca only when its variables exist', async () => {
  const f = fakeFrame()
  load(f.win)
  assert.ok(f.win.document.classes.has('orca-frame'))
  assert.ok(f.win.document.classes.has('in-orca'))
  const bare = fakeFrame()
  bare.win.getComputedStyle = () => ({ getPropertyValue: () => '' })
  load(bare.win)
  assert.ok(bare.win.document.classes.has('orca-frame'))
  assert.equal(bare.win.document.classes.has('in-orca'), false)
})

test('"active" asks every source, opens the newest run, and lists the runs of all sources apart', async () => {
  const f = fakeFrame()
  const net = load(f.win)
  await net.ready
  assert.deepEqual(net.sources().map((s: any) => [s.id, s.label, s.status]), [['s1', 'Desktop', 'connecting'], ['s2', 'Remote', 'connecting']])
  const r = await net.fetch('/api/snapshot?run=active&messages=500')
  const j = await r.json()
  assert.deepEqual(gets(f.requests).map((g) => [g.source, g.query.run, g.query.messages]), [['s1', 'active', '500'], ['s2', 'active', '500']])
  assert.equal(j.run.id, 's2~run_a', 'Remote has the newest activity')
  assert.equal(j.run.raw_id, 'run_a')
  assert.equal(j.run.source_label, 'Remote')
  assert.equal(j.tasks[0].run_id, 's2~run_a')
  assert.equal(j.messages[0].run_id, 's2~run_a')
  assert.deepEqual(j.runs.map((x: any) => x.id).sort(), ['s1~run_Desktop', 's1~run_a', 's2~run_Remote', 's2~run_a'], 'colliding run ids stay apart')
  assert.deepEqual(net.sources().map((s: any) => s.status), ['live', 'live'])
})

test('a namespaced run is drawn, replayed and followed from its own source, with its raw id', async () => {
  const f = fakeFrame()
  const net = load(f.win)
  await net.ready
  await net.fetch('/api/snapshot?run=active&messages=500')
  f.requests.length = 0
  const j = await (await net.fetch('/api/snapshot?run=s1~run_a&messages=500')).json()
  assert.deepEqual(gets(f.requests), [{ path: '/api/snapshot', query: { run: 'run_a', messages: '500' }, source: 's1' }])
  assert.equal(j.run.id, 's1~run_a')
  assert.equal(j.runs.length, 4, 'the other source keeps its runs in the rail')
  const h = await (await net.fetch('/api/history?run=s1~run_a')).json()
  assert.deepEqual(gets(f.requests)[1], { path: '/api/history', query: { run: 'run_a' }, source: 's1' })
  assert.equal(h.run.id, 's1~run_a')
  assert.equal(h.events[0].data.run_id, 's1~run_a')
  const nf = await net.fetch('/api/snapshot?run=s1~run_nope')
  assert.equal(nf.status, 404, 'an unknown run stays a 404, so the page falls back to "active"')
  const health = await (await net.fetch('/api/health')).json()
  assert.deepEqual(health, { ok: true, schema_ok: false, missing: ['x.y'] }, 'schema drift on any source shows')
  await assert.rejects(net.fetch('/vendor/d3.js'), /not a board API path/)
})

test('profiles and thresholds come from the run\'s own source', async () => {
  const f = fakeFrame()
  const net = load(f.win)
  await net.ready
  await net.fetch('/api/snapshot?run=active&messages=500')
  f.requests.length = 0
  const p = await (await net.fetch('/api/profiles?run=s2~run_a&window=50')).json()
  assert.deepEqual(gets(f.requests), [{ path: '/api/profiles', query: { run: 'run_a', window: '50' }, source: 's2' }])
  assert.deepEqual([p.run, p.window.runs, p.thresholds.stalled_s], ['run_a', 50, 120])
  const q = await (await net.fetch('/api/profiles?run=s1~run_a')).json()
  assert.deepEqual(gets(f.requests)[1], { path: '/api/profiles', query: { run: 'run_a' }, source: 's1' })
  assert.equal(q.thresholds.stalled_s, 300)
  await assert.rejects(net.fetch('/api/profiles?run=run_a'), /unknown run/)
})

test('one unreachable source is marked with its address, retried, and never breaks the others', async () => {
  const f = fakeFrame()
  f.down.add('s2')
  const net = load(f.win)
  await net.ready
  const j = await (await net.fetch('/api/snapshot?run=active&messages=500')).json()
  assert.equal(j.run.id, 's1~run_a', 'the reachable source still draws')
  assert.deepEqual(j.runs.map((x: any) => x.id).sort(), ['s1~run_Desktop', 's1~run_a'])
  const [desktop, remote] = net.sources()
  assert.equal(desktop.status, 'live')
  assert.equal(remote.status, 'unreachable')
  assert.match(remote.detail, /not reachable at https:\/\/board\.example\.ts\.net.*Board sources/)
  assert.equal(net.hint(), remote.detail, 'the page error names the same address')

  // A stream on Desktop is open; Remote's retry timer runs and finds it back: its runs reach the rail.
  const es = new net.EventSource('/api/events?run=s1~run_a')
  const runs: string[] = []
  es.addEventListener('run', (e: any) => runs.push(JSON.parse(e.data).id))
  await settle()
  const retry = f.timers.filter((t) => t.ms === 5000).pop()!
  assert.ok(retry, 'the unreachable source is retried after 5 s')
  f.down.delete('s2')
  retry.fn()
  await settle()
  await settle()
  assert.equal(net.sources()[1].status, 'live')
  assert.deepEqual(runs.sort(), ['s2~run_Remote', 's2~run_a'])

  // Every source down: the page gets an error naming an address and where to change it.
  f.down.add('s1')
  f.down.add('s2')
  await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'), /not reachable at .*Board sources/)
})

test('the EventSource stand-in follows the run on its source and tags what it relays', async () => {
  const f = fakeFrame()
  const net = load(f.win)
  await net.ready
  await net.fetch('/api/snapshot?run=active&messages=500')
  const es = new net.EventSource('/api/events?run=s2~run_a&since=12')
  const got: [string, any][] = []
  for (const name of ['hello', 'message', 'task', 'run', 'stats']) es.addEventListener(name, (e: any) => got.push([e.type, JSON.parse(e.data)]))
  let errors = 0
  es.onerror = () => errors++
  await settle()
  const open = f.requests.find((q) => q.name === 'board.stream.open')!
  assert.deepEqual(open.input, { stream: es.id, source: 's2', run: 'run_a', since: '12' })
  f.push('board.sse', { stream: 'someone-else', events: [{ event: 'task', data: '{}' }] })
  f.push('board.sse', { stream: es.id, events: [
    { event: 'hello', data: '{"cursor":{}}' },
    { event: 'message', data: '{"id":"m2","run_id":"run_a","sequence":13}' },
    { event: 'run', data: '{"id":"run_a","objective":"x"}' },
    { event: 'stats', data: '{"tasks":{}}' }
  ] })
  assert.deepEqual(got.map(([n]) => n), ['hello', 'message', 'run', 'stats'])
  assert.equal(got[1][1].run_id, 's2~run_a')
  assert.equal(got[2][1].id, 's2~run_a')
  assert.equal(net.sources()[1].status, 'live')
  f.intervals[0]()
  await settle()
  assert.ok(f.requests.some((q) => q.name === 'board.stream.keep' && q.input.stream === es.id))
  f.push('board.sse', { stream: es.id, events: [], error: 'event stream ended' })
  f.push('board.sse', { stream: es.id, events: [], error: 'again' })
  assert.equal(errors, 1, 'onerror once, then the page reconnects')
  assert.equal(net.sources()[1].status, 'reconnecting')
  es.close()
  await settle()
  assert.equal(f.requests.some((q) => q.name === 'board.stream.close'), false, 'a failed stream is already closed in the worker')
})

test('chunked answers are put back together', async () => {
  const f = fakeFrame()
  const parts = ['{"runs":[],"run":null,', '"tasks":[],"x":"', 'y'.repeat(10), '"}']
  const request = f.win.orca.plugin.request
  f.win.orca.plugin.request = async (name: string, input: any) => {
    if (name === 'board.get') return { status: 200, text: parts[0], more: { id: 'g1', chunks: parts.length } }
    if (name === 'board.get.chunk') return { text: parts[input.index] }
    return request(name, input)
  }
  const net = load(f.win)
  await net.ready
  const j = await (await net.fetch('/api/snapshot?run=s1~run_a')).json()
  assert.equal(j.x, 'y'.repeat(10))
})

function editorDoc(text: string) {
  let onChange: ((d: any) => void) | null = null
  const doc = (t: string) => ({ version: 1, readOnly: false, content: { kind: 'text', text: t } })
  return {
    document: { get: async () => doc(text), onDidChange: (fn: (d: any) => void) => { onChange = fn } },
    change: (t: string) => onChange!(doc(t))
  }
}

test('an .orcaboard file can pin a source by label, or its own baseUrl; empty means all sources', async () => {
  const bySource = editorDoc('{"source": "remote"}')
  const a = fakeFrame({ document: bySource.document })
  const netA = load(a.win)
  await netA.ready
  assert.deepEqual(netA.sources().map((s: any) => s.label), ['Remote'])
  await netA.fetch('/api/snapshot?run=active&messages=500')
  assert.deepEqual(gets(a.requests).map((g) => g.source), ['s2'])
  bySource.change('{"source": "remote"}')
  assert.equal(a.win.location.reloads, 0, 'the same settings do not reload')
  bySource.change('{"source": "Desktop"}')
  assert.equal(a.win.location.reloads, 1, 'new settings restart the board')

  const pinned = fakeFrame({ document: editorDoc('{"run": "run_a", "baseUrl": "http://127.0.0.1:8520"}').document })
  const netB = load(pinned.win)
  const cfg = await netB.ready
  assert.equal(cfg.run, 'run_a')
  assert.deepEqual(netB.sources().map((s: any) => [s.label, s.address]), [['127.0.0.1:8520', 'http://127.0.0.1:8520']])
  const j = await (await netB.fetch('/api/snapshot?run=run_a&messages=500')).json()
  assert.equal(gets(pinned.requests)[0].baseUrl, 'http://127.0.0.1:8520', 'the file address travels with the request')
  assert.equal(gets(pinned.requests)[0].source, undefined)
  assert.equal(j.run.raw_id, 'run_a')
  assert.equal(pinned.requests.some((q) => q.name === 'board.sources'), false, 'a pinned tab does not read the setting')

  const missing = fakeFrame({ document: editorDoc('{"source": "Nope"}').document })
  const netC = load(missing.win)
  await netC.ready
  assert.equal(netC.sources()[0].status, 'unreachable')
  assert.match(netC.sources()[0].detail, /no board source named "Nope".*Board sources/)
  await assert.rejects(netC.fetch('/api/snapshot?run=active'), /no board source named/)

  for (const content of ['', '   \n', 'not json', '[1,2]', '{"run": 5}']) {
    const f = fakeFrame({ document: editorDoc(content).document })
    const warn = console.warn
    console.warn = () => {}
    try {
      const net = load(f.win)
      const c = await net.ready
      assert.deepEqual({ ...c }, { run: null, source: null, baseUrl: null }, JSON.stringify(content))
      assert.equal(net.sources().length, 2, 'all sources')
    } finally {
      console.warn = warn
    }
  }
})

test('the address in an .orcaboard file is shown only once the worker has accepted it', async () => {
  const file = (baseUrl: string) => fakeFrame({ document: editorDoc(JSON.stringify({ baseUrl })).document })
  // Refused by the worker's own rule; that its message does not repeat the address is relay.test.ts's to check.
  const refusal = 'baseUrl not allowed; change it in this .orcaboard file.'
  const secret = 'hunter2-not-a-real-one'
  for (const bad of [`http//ada:${secret}@board`, `https://ada:${secret}@board.example.ts.net`, `https://board.example.ts.net/?key=${secret}`]) {
    const f = file(bad)
    const request = f.win.orca.plugin.request
    const before: any[] = []
    let net: any = null
    f.win.orca.plugin.request = async (name: string, input: any) => {
      if (name === 'board.get') {
        before.push(...railHeadings(net))
        if (!boardOrigin(input.baseUrl)) throw new Error(refusal)
      }
      return request(name, input)
    }
    net = load(f.win)
    await net.ready
    await assert.rejects(net.fetch('/api/snapshot?run=active'), /baseUrl not allowed/)
    assert.equal(before[0].title, 'address not checked yet', 'while the worker is being asked')
    const [heading] = railHeadings(net)
    assert.match(heading.text, /\.orcaboard file.*unreachable/)
    assert.equal(heading.title, refusal)
    assert.equal(net.sources()[0].address, null)
    const seen = JSON.stringify([before, railHeadings(net), net.sources(), net.hint()])
    for (const part of [secret, 'ada', 'board.example']) assert.equal(seen.includes(part), false, `${part} of ${bad}`)
  }

  const good = file('http://127.0.0.1:8520/')
  const net = load(good.win)
  await net.ready
  assert.equal(good.requests.find((q) => q.name === 'board.get')!.input.baseUrl, 'http://127.0.0.1:8520/', 'sent as the file says it')
  const [heading] = railHeadings(net)
  assert.match(heading.text, /127\.0\.0\.1:8520/)
  assert.equal(heading.title, 'http://127.0.0.1:8520')

  // An allowed address where no server answers is shown too: the person has to find out which one it is.
  const dead = file('http://127.0.0.1:8520')
  dead.down.add('pinned')
  const off = load(dead.win)
  await off.ready
  assert.match(railHeadings(off)[0].title, /^http:\/\/127\.0\.0\.1:8520\n/)
})

test('a plain run id from an .orcaboard file is looked up on every source', async () => {
  const f = fakeFrame({ document: editorDoc('{"run": "run_Desktop"}').document })
  const net = load(f.win)
  const cfg = await net.ready
  const j = await (await net.fetch('/api/snapshot?run=' + cfg.run + '&messages=500')).json()
  assert.equal(j.run.id, 's1~run_Desktop')
  const nf = await net.fetch('/api/snapshot?run=run_none')
  assert.equal(nf.status, 404)
})

test('a changed Board sources setting reloads the view', async () => {
  const f = fakeFrame()
  const net = load(f.win)
  await net.ready
  f.push('board.sources.changed', {})
  assert.equal(f.win.location.reloads, 1)
})

test('the page loads d3 by a relative path and has one inline script, as the server CSP expects', () => {
  assert.deepEqual([...html.matchAll(/<script([^>]*)>/gi)].map((m) => m[1]), [' src="vendor/d3.js"', ''])
  const calls = html.match(/(?<![.\w])fetch\(|new EventSource\(/g) ?? []
  assert.deepEqual(calls, [], 'every API call goes through net.fetch / net.EventSource')
})

test('the editor boot script points at the board page in the plugin folder, a copy of the real one', () => {
  const require = createRequire(import.meta.url)
  const boot = require('../../orca-panel/editor/boot.js')
  const resolved = new URL(boot.BOARD_PAGE, new URL('../../orca-panel/editor/index.html', import.meta.url))
  assert.equal(resolved.href, new URL('../../orca-panel/shared/static/index.html', import.meta.url).href)
  assert.equal(readFileSync(resolved, 'utf8'), readFileSync(PAGE, 'utf8'), 'run python3 dev/sync_plugin.py')
})

test('a board server with sources of its own is expanded into them, without listing a source twice', async () => {
  const f = fakeFrame({
    serverSources: {
      s1: [
        { label: 'This machine', kind: 'local', status: 'live', error: null, address: null },
        { label: 'Remote', kind: 'remote', status: 'live', error: null, address: 'https://board.example.ts.net' },
        { label: 'Lab', kind: 'remote', status: 'unreachable', error: 'Lab: not reachable (connection refused)', address: 'https://lab.example.ts.net' }
      ]
    }
  })
  const net = load(f.win)
  await net.ready
  assert.deepEqual(net.sources().map((s: any) => [s.id, s.label, s.status]), [
    ['s1', 'Desktop · This machine', 'connecting'],
    ['s1.1', 'Desktop · Lab', 'unreachable'],
    ['s2', 'Remote', 'connecting']
  ], 'Remote is the plugin\'s own s2 already, so the server\'s Remote is not listed again')
  assert.equal(net.sources()[1].address, 'https://lab.example.ts.net', 'the rail shows the address the server reads')
  assert.equal(net.sources()[1].detail, 'Lab: not reachable (connection refused)')
  const r = await net.fetch('/api/snapshot?run=active&messages=500')
  assert.equal(r.status, 200)
  const asked = gets(f.requests).filter((g) => g.query.messages === '500').map((g) => [g.source, g.query.source])
  assert.deepEqual(asked, [['s1', 'This machine'], ['s2', undefined]],
    'each source is asked through its own server; Lab, which its server reports as down, is not asked at all')
  assert.equal(net.sources()[1].status, 'unreachable')
  // A run of the expanded source is followed through the same server, with its label.
  const es = new net.EventSource('/api/events?run=' + encodeURIComponent('s1.1~run_a'))
  await settle()
  const open = f.requests.find((q) => q.name === 'board.stream.open')!.input
  assert.equal(open.source, 's1')
  assert.equal(open.boardSource, 'Lab')
  assert.equal(open.run, 'run_a')
  es.close()
})

test('one plugin source on a server with sources: the server\'s own labels, nothing else', async () => {
  const f = fakeFrame({
    sources: [{ id: 's1', label: 'Desktop', address: 'http://127.0.0.1:8519' }],
    serverSources: { s1: [{ label: 'This machine', kind: 'local' }, { label: 'Remote', kind: 'remote', address: 'https://board.example.ts.net' }] }
  })
  const net = load(f.win)
  await net.ready
  assert.deepEqual(net.sources().map((s: any) => s.label), ['This machine', 'Remote'])
})

test('a browser on a server with --source shows every source and routes each call to it', async () => {
  const calls: string[] = []
  const streams: any[] = []
  class FakeES {
    url: string
    listeners = new Map<string, (e: any) => void>()
    onerror: null | (() => void) = null
    closed = false
    constructor(url: string) { this.url = url; streams.push(this) }
    addEventListener(name: string, fn: (e: any) => void) { this.listeners.set(name, fn) }
    close() { this.closed = true }
  }
  const list = [
    { label: 'This machine', kind: 'local', status: 'live', error: null, address: null },
    { label: 'Remote', kind: 'remote', status: 'live', error: null, address: 'https://board.example.ts.net' }
  ]
  const answer = (url: string) => {
    const u = new URL(url, 'http://127.0.0.1:8531')
    if (u.pathname === '/api/sources') return { status: 200, body: { sources: list } }
    const who = u.searchParams.get('source') === 'Remote' ? 'Remote' : 'Local'
    if (u.pathname === '/api/health') return { status: 200, body: { ok: true, schema_ok: true, missing: [] } }
    if (u.searchParams.get('source') === 'Remote' && u.searchParams.get('messages') === '500' && u.searchParams.get('run') === 'gone') return { status: 502, body: { error: 'Remote: not reachable (connection refused)' } }
    return { status: 200, body: snapshotOf(who, u.searchParams.get('run') || 'active', who === 'Remote' ? '2026-11-29 12:00:00' : '2026-11-29 09:00:00') }
  }
  const win: any = {
    document: fakeDocument(),
    location: { origin: 'http://127.0.0.1:8531', reload() {} },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    fetch: async (url: string) => {
      calls.push(url)
      const a = answer(url)
      return { ok: a.status === 200, status: a.status, text: async () => JSON.stringify(a.body), json: async () => a.body }
    },
    EventSource: FakeES
  }
  const net = load(win)
  await net.ready
  const srcs = () => JSON.parse(JSON.stringify(net.sources()))  // set after load(): other-realm objects
  assert.equal(win.document.classes.size, 0, 'a browser gets no Orca layout')
  assert.deepEqual(srcs().map((s: any) => [s.label, s.address]), [['This machine', 'http://127.0.0.1:8531'], ['Remote', 'https://board.example.ts.net']])
  const r = await net.fetch('/api/snapshot?run=active&messages=500')
  const j = await r.json()
  assert.equal(j.run.objective, 'Remote run', 'the newest activity wins, here the remote one')
  assert.equal(j.run.id, 'b.1~run_a')
  assert.ok(calls.includes('/api/snapshot?run=active&messages=500&source=This+machine'))
  assert.ok(calls.includes('/api/snapshot?run=active&messages=500&source=Remote'))
  const es = new net.EventSource('/api/events?run=' + encodeURIComponent(j.run.id) + '&since=3')
  await settle()
  assert.equal(streams[0].url, '/api/events?run=run_a&since=3&source=Remote', 'the page asks its own server, never the remote')
  const got: any[] = []
  es.addEventListener('message', (e: any) => got.push(JSON.parse(e.data)))
  streams[0].listeners.get('message')({ data: JSON.stringify({ id: 'm9', run_id: 'run_a', sequence: 9 }) })
  assert.equal(got[0].run_id, 'b.1~run_a', 'relayed rows carry the namespaced run id')
  let failed = 0
  es.onerror = () => failed++
  streams[0].onerror()
  assert.equal(failed, 1, 'an EventSource error reaches the page, which reconnects')
  assert.equal(srcs()[1].status, 'reconnecting')
  const h = await net.fetch('/api/history?run=' + encodeURIComponent('b~run_a'))
  assert.equal(h.status, 200)
  assert.ok(calls.includes('/api/history?run=run_a&source=This+machine'))
  // A source the server cannot reach: its error text is shown, not the board's own address.
  assert.equal((await net.fetch('/api/snapshot?run=' + encodeURIComponent('b.1~gone') + '&messages=500')).status, 502)
  assert.equal(srcs()[1].status, 'unreachable')
  assert.equal(srcs()[1].detail, 'Remote: not reachable (connection refused)')
  assert.equal(srcs()[0].status, 'live', 'the other source is untouched')
})

/** groupRuns() from the page: the run rail's merge of runs that several sources have. */
function groupRunsOf(runs: any[], sources: any[]) {
  const ctx = vm.createContext({ URL, URLSearchParams, JSON, Map, Set, Promise, console, Date, Math, String, Object, Array, TypeError, window: {} })
  vm.runInContext('const asArray = (v) => Array.isArray(v) ? v : [];\n' + block![1] + '\nthis.groupRuns = groupRuns;', ctx)
  const g = (ctx as any).groupRuns(runs, sources)
  return JSON.parse(JSON.stringify({ perSource: Object.fromEntries(g.perSource), shared: g.shared, counts: Object.fromEntries(g.counts) }))
}
const run = (src: string, id: string, created: string, activity: string) =>
  ({ id: `${src}~${id}`, raw_id: id, source_id: src, source_label: src === 'b' ? 'This desktop' : 'Remote', created_at: created, last_activity: activity })
const TWO = [{ id: 'b', label: 'This desktop', status: 'live' }, { id: 'b.1', label: 'Remote', status: 'live' }]

test('a run id on two sources is listed once, with both copies; other runs stay under their source', () => {
  const g = groupRunsOf([
    run('b', 'run_shared', '2026-11-29 10:00:00', '2026-11-29 10:05:00'),
    run('b.1', 'run_shared', '2026-11-29 10:00:00', '2026-11-29 10:09:00'),
    run('b', 'run_local', '2026-11-29 09:00:00', '2026-11-29 09:10:00'),
    run('b.1', 'run_remote', '2026-11-29 11:00:00', '2026-11-29 11:10:00'),
    run('b.1', 'run_remote2', '2026-11-29 08:00:00', '2026-11-29 08:10:00')
  ], TWO)
  assert.deepEqual(g.perSource.b.map((r: any) => r.raw_id), ['run_local'])
  assert.deepEqual(g.perSource['b.1'].map((r: any) => r.raw_id), ['run_remote', 'run_remote2'], 'newest first')
  assert.equal(g.shared.length, 1)
  assert.deepEqual(g.shared[0].copies.map((r: any) => r.id), ['b~run_shared', 'b.1~run_shared'], 'copies in source order')
  assert.equal(g.shared[0].run.id, 'b.1~run_shared', 'drawn from the copy with the newest activity')
  assert.deepEqual(g.counts, { b: 2, 'b.1': 3 })
})

test('a tie in activity draws the local copy; an unreachable source falls back to the other copy', () => {
  const same = [run('b', 'run_x', '2026-11-29 10:00:00', '2026-11-29 10:05:00'), run('b.1', 'run_x', '2026-11-29 10:00:00', '2026-11-29 10:05:00')]
  assert.equal(groupRunsOf(same, TWO).shared[0].run.id, 'b~run_x', 'tie: the source listed first (local)')
  const fresher = [run('b', 'run_x', '2026-11-29 10:00:00', '2026-11-29 10:05:00'), run('b.1', 'run_x', '2026-11-29 10:00:00', '2026-11-29 10:50:00')]
  assert.equal(groupRunsOf(fresher, TWO).shared[0].run.id, 'b.1~run_x')
  const down = [{ ...TWO[0] }, { ...TWO[1], status: 'unreachable' }]
  assert.equal(groupRunsOf(fresher, down).shared[0].run.id, 'b~run_x', 'the remote copy is newer but its source is down')
  const allDown = down.map((s) => ({ ...s, status: 'unreachable' }))
  assert.equal(groupRunsOf(fresher, allDown).shared[0].run.id, 'b.1~run_x', 'all down: the newest copy still shows')
})

test('switching a shared run to its other copy reads that source', async () => {
  const f = fakeFrame()
  const net = load(f.win)
  await net.ready
  await net.fetch('/api/snapshot?run=active&messages=500')
  // Both fake sources have run_a: the rail lists it once; the badge switches between s1~run_a and s2~run_a.
  const runs = [...JSON.parse(JSON.stringify(net.sources())).map((s: any) => s.id)]
  assert.deepEqual(runs, ['s1', 's2'])
  const before = gets(f.requests).length
  const r1 = await (await net.fetch('/api/snapshot?run=' + encodeURIComponent('s1~run_a') + '&messages=500')).json()
  const r2 = await (await net.fetch('/api/snapshot?run=' + encodeURIComponent('s2~run_a') + '&messages=500')).json()
  assert.deepEqual(gets(f.requests).slice(before).map((g) => [g.source, g.query.run]), [['s1', 'run_a'], ['s2', 'run_a']])
  assert.equal(r1.run.objective, 'Desktop run')
  assert.equal(r2.run.objective, 'Remote run')
  assert.deepEqual([r1.run.source_id, r2.run.source_id], ['s1', 's2'])
  const g = groupRunsOf(r2.runs, JSON.parse(JSON.stringify(net.sources())))
  assert.deepEqual(g.shared.map((m: any) => m.copies.map((r: any) => r.id)), [['s1~run_a', 's2~run_a']])
})

test('first run: the only source is the default local address and it never answered', async () => {
  const fresh = [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:8510' }]
  const f = fakeFrame({ sources: fresh })
  f.down.add('s1')
  const net = load(f.win)
  await net.ready
  // ready already asked it once (GET /api/sources), and that failed
  assert.equal(net.sources()[0].status, 'unreachable')
  assert.equal(net.firstRun(), true, 'the page shows the setup card, not a red error')
  // The server starts: the card goes and never comes back, also when the server stops again.
  f.down.delete('s1')
  await (await net.fetch('/api/snapshot?run=active&messages=500')).json()
  assert.equal(net.firstRun(), false)
  f.down.add('s1')
  await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'))
  assert.equal(net.sources()[0].status, 'unreachable')
  assert.equal(net.firstRun(), false, 'once reachable, an outage is an error with its cause')
})

test('first run: the built-in local source never shows the card; a fallback to 8510 does, saying why', async () => {
  const local = fakeFrame({ sources: [{ id: 's1', label: 'This desktop', address: 'local', kind: 'local' }] })
  local.down.add('s1')
  let net = load(local.win)
  await net.ready
  await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'))
  assert.equal(net.firstRun(), false, 'nothing to start for the local source')
  assert.equal(net.fallback(), '')
  const reason = "node:sqlite is not available in this Orca's worker runtime (Node 20.0.0)"
  const fb = fakeFrame({ sources: [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:8510', fallback: reason }] })
  fb.down.add('s1')
  net = load(fb.win)
  await net.ready
  assert.equal(net.firstRun(), true)
  assert.equal(net.fallback(), reason)
})

test('0.3 hint: a saved http line that never answered, with node:sqlite here, suggests This desktop = local', async () => {
  const hinted = async (sources: any[], localAvailable: boolean | undefined) => {
    const f = fakeFrame({ sources, localAvailable })
    for (const s of sources) f.down.add(s.id)
    const net = load(f.win)
    await net.ready
    await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'))
    return net.localHint()
  }
  const saved = [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:8510' }]
  assert.equal(await hinted(saved, true), true, 'shown: the 0.3 default saved in the setting, never answered')
  assert.equal(await hinted([{ id: 's1', label: 'Mine', address: 'http://localhost:8511' }], true), true, 'shown: any loopback http address')
  // Not shown:
  assert.equal(await hinted(saved, false), false, 'node:sqlite unavailable here: local cannot run')
  assert.equal(await hinted(saved, undefined), false, 'a worker that does not say (older plugin): not offered')
  assert.equal(await hinted([{ ...saved[0], fallback: 'node:sqlite is not available' }], true), false, 'the fallback case')
  assert.equal(await hinted([{ id: 's1', label: 'Remote', address: 'https://board.example.ts.net' }], true), false, 'a remote https source')
  assert.equal(await hinted([{ id: 's1', label: 'This desktop', address: 'local', kind: 'local' }], true), false, 'already local')
  // Once the server has answered, an outage is an error, not a reason to switch.
  const f = fakeFrame({ sources: saved, localAvailable: true })
  const net = load(f.win)
  await net.ready
  await (await net.fetch('/api/snapshot?run=active&messages=500')).json()
  f.down.add('s1')
  await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'))
  assert.equal(net.localHint(), false)
  assert.equal(load({ document: fakeDocument(), fetch: () => Promise.reject(new TypeError('x')), EventSource: class {} }).localHint(), false, 'a browser')
})

test('the setup card and the empty board carry the switch line only through localHint()', () => {
  const fn = /function showNoServer\(\) \{[\s\S]*?\n\}/.exec(html)![0]
  assert.match(html, /const LOCAL_HINT = 'Or switch Board sources to This desktop = local \(no server needed\): Settings → Plugins → Podwatch → Board sources\.';/)
  assert.match(fn, /const switchHint = net\.localHint && net\.localHint\(\) \? LOCAL_HINT : '';/)
  assert.equal((fn.match(/LOCAL_HINT|This desktop = local/g) || []).length, 1, 'no other place in the card offers local')
  assert.match(fn, /if \(switchHint\) card\.append/)
})

test('first run: not for another address, several sources, a pinned file or a browser', async () => {
  for (const sources of [
    [{ id: 's1', label: 'Mine', address: 'http://127.0.0.1:8519' }],
    [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:8510' }, { id: 's2', label: 'Remote', address: 'https://board.example.ts.net' }]
  ]) {
    const f = fakeFrame({ sources })
    f.down.add('s1'); f.down.add('s2')
    const net = load(f.win)
    await net.ready
    await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'))
    assert.equal(net.firstRun(), false, JSON.stringify(sources))
  }
  const pinned = fakeFrame({ document: { get: async () => ({ content: { kind: 'text', text: '{"baseUrl": "http://127.0.0.1:8510"}' } }) } })
  pinned.down.add('pinned')
  const net = load(pinned.win)
  await net.ready
  await assert.rejects(net.fetch('/api/snapshot?run=active&messages=500'))
  assert.equal(net.firstRun(), false, 'an .orcaboard file chose that address itself')
  const browser = load({ document: fakeDocument(), fetch: () => Promise.reject(new TypeError('Failed to fetch')), EventSource: class {} })
  assert.equal(browser.firstRun(), false)
})

test('browser streams: a quiet stream is checked with /api/health and ended when that does not answer', async () => {
  load(fakeFrame().win)
  const timers: { fn: () => void; ms: number; id: number }[] = []
  let seq = 0
  const win = {
    setTimeout: (fn: () => void, ms: number) => (timers.push({ fn, ms, id: ++seq }), seq),
    clearTimeout: (id: number) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) }
  }
  const fire = async () => { const t = timers.shift()!; assert.equal(t.ms, 45000); t.fn(); await settle(); await settle() }
  let healthy = true, probes = 0, stale = 0
  const g = guardIn(win, 45000, async () => (probes++, healthy), () => stale++)
  g.touch(); g.touch()
  assert.equal(timers.length, 1, 'an event re-arms the one timer')
  await fire()
  assert.deepEqual([probes, stale, timers.length], [1, 0, 1], 'an idle run on a healthy server stays live')
  healthy = false
  await fire()
  assert.deepEqual([probes, stale, timers.length], [2, 1, 0], 'no answer: the stream is ended once')
  const t = guardIn(win, 45000, async () => { throw new TypeError('Failed to fetch') }, () => stale++)
  await fire()
  assert.equal(stale, 2, 'a probe that fails counts as no answer')
  const s = guardIn(win, 45000, async () => false, () => stale++)
  s.stop()
  assert.equal(timers.length, 0)
  void t
})
