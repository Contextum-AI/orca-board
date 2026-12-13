// Who the worker follows the sources for (src/worker.ts Watchers): only compact panels that are open. A panel that
// closes gives its watch back, one that vanished loses it after WATCH_LEASE_MS, and with nobody left the local
// source is not polled and Orca's terminals are not listed (the promise in orca-panel/ACCESS.md, section 3).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { LocalReader, routingFetch } from '../../orca-panel/src/local/index.ts'
import { CACHE_MS, FLOATING, TerminalProbe } from '../../orca-panel/src/local/terminals.ts'
import { parseSources } from '../../orca-panel/src/relay.ts'
import * as worker from '../../orca-panel/src/worker.ts'

const { WATCH_LEASE_MS, Watchers } = worker
const tmp = mkdtempSync(join(tmpdir(), 'podwatch-watchers-'))
const readers: LocalReader[] = []
after(() => {
  readers.forEach((r) => r.close())
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
})
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
async function until(what: string, ok: () => boolean) {
  for (const end = Date.now() + 5000; !ok(); await wait(5)) if (Date.now() > end) assert.fail(`timed out: ${what}`)
}

/** Timers and a clock the test moves. */
function fakeClock() {
  let now = 0, seq = 0
  const due = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    timers: {
      setTimeout: ((fn: () => void, ms: number) => (due.set(++seq, { at: now + ms, fn }), seq)) as unknown as typeof setTimeout,
      clearTimeout: ((id: number) => { due.delete(id) }) as unknown as typeof clearTimeout
    },
    advance(ms: number) {
      for (const end = now + ms; ; ) {
        const next = [...due.entries()].filter(([, d]) => d.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) return void (now = end)
        due.delete(next[0])
        now = next[1].at
        next[1].fn()
      }
    }
  }
}

/** A board server whose event streams stay open until they are aborted. */
function streams() {
  const open = new Map<string, number>()
  const add = (url: string, n: number) => open.set(url, (open.get(url) ?? 0) + n)
  const asked: string[] = []
  const live = new Set<ReadableStreamDefaultController>()
  return {
    asked,
    ping: () => live.forEach((ctl) => ctl.enqueue(new TextEncoder().encode(': ping\n\n'))),
    open: () => [...open].filter(([, n]) => n > 0).map(([url]) => url).sort(),
    fetch: (async (url: string, init?: RequestInit) => {
      asked.push(url)
      add(url, 1)
      const body = new ReadableStream({
        start(ctl) {
          live.add(ctl)
          init!.signal!.addEventListener('abort', () => (add(url, -1), live.delete(ctl), ctl.close()))
        }
      })
      return new Response(body)
    }) as typeof fetch
  }
}
const orca = { panels: { post: () => {} } } as any
const A = 'http://127.0.0.1:8519', B = 'http://127.0.0.1:8520'
const ALL = '/api/events?run=all'

test('a panel is followed until it closes; the last one to close ends every stream', async () => {
  const server = streams(), clock = fakeClock()
  const w = new Watchers(orca, async () => parseSources(`A = ${A}, B = ${B}`), { fetch: server.fetch, ...clock })
  assert.equal(await w.watch('p1', 'active'), false, 'new')
  assert.equal(await w.watch('p2', 'active'), false)
  assert.deepEqual(server.open(), [A + ALL, B + ALL])
  assert.equal(await w.watch('p1', 'active'), true, 'renewed')
  assert.equal(server.asked.length, 2, 'one stream per source, whoever asks')
  assert.equal(w.unwatch('p1'), true)
  assert.equal(server.open().length, 2, 'p2 is still there')
  assert.equal(w.unwatch('p2'), true)
  assert.deepEqual(server.open(), [])
  assert.equal(w.unwatch('p2'), false)
  clock.advance(10 * WATCH_LEASE_MS)
  assert.equal(server.asked.length, 2, 'nothing starts again')
})

test('a panel that vanished without a word is let go after its lease; asking again in time keeps it', async () => {
  const server = streams(), clock = fakeClock()
  const w = new Watchers(orca, async () => parseSources(`A = ${A}`), { fetch: server.fetch, ...clock })
  /** Time goes by with the board server's ping every 15 s, so only the lease can end the stream. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 15_000) {
      server.ping()
      await wait(0)
      clock.advance(Math.min(left, 15_000))
    }
  }
  await w.watch('p1', 'active')
  for (let i = 0; i < 5; i++) {
    await pass(WATCH_LEASE_MS - 1)
    assert.equal(server.open().length, 1)
    assert.equal(await w.watch('p1', 'active'), true)
  }
  assert.equal(server.asked.length, 1, 'the same stream all along')
  await pass(WATCH_LEASE_MS)
  assert.deepEqual(server.open(), [])
  await pass(WATCH_LEASE_MS)
  assert.equal(server.asked.length, 1)
  assert.equal(await w.watch('p1', 'active'), false, 'back after a gap: the panel reads again')
  assert.equal(server.open().length, 1)
  w.stop()
  assert.deepEqual(server.open(), [])
})

test('panels that show different runs share a stream of all runs', async () => {
  const server = streams(), clock = fakeClock()
  const w = new Watchers(orca, async () => parseSources(`A = ${A}`), { fetch: server.fetch, ...clock })
  await w.watch('p1', 's1~run_a')
  assert.deepEqual(server.open(), [`${A}/api/events?run=run_a`])
  await w.watch('p2', 's1~run_b')
  assert.deepEqual(server.open(), [A + ALL])
  const asked = server.asked.length
  await w.watch('p1', 's1~run_a')
  await w.watch('p2', 's1~run_b')
  assert.equal(server.asked.length, asked, 'renewing does not switch the stream to and fro')
  w.unwatch('p1')
  await until('p2 alone', () => server.open()[0] === `${A}/api/events?run=run_b`)
  w.stop()
})

test('a panel that closes while the settings are still being read is not followed', async () => {
  const server = streams(), clock = fakeClock()
  let give = (_: unknown) => {}
  const slow = new Promise((ok) => (give = ok))
  const w = new Watchers(orca, async () => (await slow, parseSources(`A = ${A}`)), { fetch: server.fetch, ...clock })
  const watching = w.watch('p1', 'active')
  w.unwatch('p1')
  give(null)
  await watching
  assert.deepEqual(server.asked, [])
})

test('closing the last compact panel stops the polling of the local source and the listing of terminals', async () => {
  const path = join(tmp, 'orchestration.db')
  const built = spawnSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    [fileURLToPath(new URL('../fixture_db.py', import.meta.url)), path], { encoding: 'utf8' })
  assert.equal(built.status, 0, built.stderr)
  let now = 0, listed = 0, read = 0
  const host = {
    has: () => true,
    call: async (name: string, params: any) => {
      if (name === 'workspace.list') return (listed++, { workspaces: [{ id: 'w1' }], truncated: false })
      return { terminals: params.workspaceId === FLOATING ? [] : [{ id: 'term_a' }], truncated: false }
    }
  }
  const probe = new TerminalProbe(host, { now: () => now })
  const r = new LocalReader({ sqlite: { DatabaseSync }, dbPath: () => path, pollMs: 5, live: () => (read++, probe.live()) })
  readers.push(r)
  const w = new Watchers(orca, async () => parseSources('This desktop = local'), { fetch: routingFetch(r) })
  await w.watch('p1', 'active')
  await until('the first listing', () => listed === 1)
  await probe.pending
  now += CACHE_MS
  await until('a listing per interval while the panel is open', () => listed === 2)
  await probe.pending
  w.unwatch('p1')
  const before = read
  now += 5 * CACHE_MS
  await wait(60)
  assert.equal(read, before, 'the local source is not read any more')
  assert.equal(listed, 2, 'and no terminal is listed')
})

test('the worker: a changed setting starts nothing before a panel is there, and restarts for an open one', async () => {
  const server = streams()
  const handlers = new Map<string, (input: any) => any>()
  const posts: string[] = [], hostCalls: string[] = []
  let setting = 'This desktop = local', changed = (_: { key: string }) => {}
  const saved = globalThis.fetch
  globalThis.fetch = server.fetch
  try {
    worker.default({
      settings: { get: async () => setting, onDidChange: (fn: typeof changed) => ((changed = fn), { dispose() {} }) },
      panels: { handle: (name: string, fn: any) => handlers.set(name, fn), post: (event: string) => posts.push(event) },
      host: { has: () => true, call: async (name: string) => (hostCalls.push(name), { workspaces: [], terminals: [] }) },
      log: () => {}
    } as any)
    changed({ key: 'sources' })
    setting = `A = ${A}`
    changed({ key: 'sources' })
    await wait(20)
    assert.deepEqual([server.asked, hostCalls, posts], [[], [], ['board.sources.changed', 'board.sources.changed']])

    assert.deepEqual(await handlers.get('board.watch')!({ viewer: 'p1', run: 'active' }), { renewed: false })
    assert.deepEqual(server.open(), [A + ALL])
    setting = `B = ${B}`
    changed({ key: 'sources' })
    await until('the new source', () => server.open()[0] === B + ALL)
    assert.deepEqual(server.open(), [B + ALL])
    assert.deepEqual(await handlers.get('board.unwatch')!({ viewer: 'p1' }), { known: true })
    assert.deepEqual(server.open(), [])
    changed({ key: 'sources' })
    await wait(20)
    assert.equal(server.asked.length, 2, 'and nothing after it closed')
  } finally {
    worker.deactivate()
    globalThis.fetch = saved
  }
})
