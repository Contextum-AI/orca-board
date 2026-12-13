// coordinator_open in the built-in local source (src/local/terminals.ts): Orca's terminals listed through the host
// API with the access the plugin already has, and what the reader makes of them. No Orca: a stand-in host.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { LocalReader } from '../../orca-panel/src/local/index.ts'
import { CACHE_MS, coordinatorOpen, FLOATING, listTerminals, MAX_WORKSPACES, TerminalProbe, type LiveTerminals } from '../../orca-panel/src/local/terminals.ts'
import { runState } from '../../orca-panel/src/logic.ts'

const ROOT = new URL('../../', import.meta.url)
const tmp = mkdtempSync(join(tmpdir(), 'podwatch-terminals-'))
const readers: LocalReader[] = []
after(() => {
  readers.forEach((r) => r.close())
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
})

const UUID = '00000000-0000-4000-8000-0000000000a1'
type Answer = unknown | (() => unknown)
/** A host whose workspaces hold the given terminals; an Error as a value makes that call fail. */
function host(workspaces: Answer, terminals: Record<string, Answer>, has = ['workspace.list', 'terminal.list']) {
  const calls: [string, any][] = []
  const give = (a: Answer) => {
    const v = typeof a === 'function' ? (a as () => unknown)() : a
    if (v instanceof Error) throw v
    return v
  }
  return {
    calls,
    has: (name: string) => has.includes(name),
    call: async (name: string, params: any) => {
      calls.push([name, params])
      if (name === 'workspace.list') return give(workspaces)
      if (name === 'terminal.list') return give(params.workspaceId in terminals ? terminals[params.workspaceId] : new Error('no workspace has this id'))
      throw new Error(`unexpected host call ${name}`)
    }
  }
}
const ws = (...ids: string[]) => ({ workspaces: ids.map((id) => ({ id, path: `/w/${id}`, name: 'private name' })), truncated: false })
const terms = (...ids: string[]) => ({ terminals: ids.map((id) => ({ id, title: 'private title' })), truncated: false })
const live = (complete: boolean, ...ids: string[]): LiveTerminals => ({ ids: new Set(ids), complete })

test('coordinator_open: true with a live handle, false only when the whole list lacks it, null when unknown', () => {
  const run = { coordinator_handles: ['term_a', 'term_b'], coordinator_handle: 'term_b' }
  assert.equal(coordinatorOpen(run, live(true, 'term_b')), true)
  assert.equal(coordinatorOpen(run, live(false, 'term_a')), true, 'found in part of the list is found')
  assert.equal(coordinatorOpen(run, live(true, 'term_x')), false)
  assert.equal(coordinatorOpen(run, live(false, 'term_x')), null, 'an incomplete list cannot say closed')
  assert.equal(coordinatorOpen(run, null), null)
  assert.equal(coordinatorOpen({ coordinator_handles: ['orca_session_id:x'], coordinator_handle: null }, live(true)), null, 'no terminal handle')
  assert.equal(coordinatorOpen({ coordinator_handle: `term_${UUID}` }, live(true, UUID)), true, 'the same terminal by its uuid')
})

test('the list covers every workspace and the floating terminals, with read calls only, and keeps ids alone', async () => {
  const h = host(ws('w1', 'w2'), { [FLOATING]: terms('term_float'), w1: terms('term_a'), w2: terms(`runtime:x|term_${UUID}`) })
  const found = await listTerminals(h)
  assert.deepEqual([...found.ids].sort(), [UUID, `runtime:x|term_${UUID}`, 'term_a', 'term_float'])
  assert.equal(found.complete, true)
  assert.deepEqual([...new Set(h.calls.map(([name]) => name))].sort(), ['terminal.list', 'workspace.list'])
  assert.ok(!JSON.stringify([...found.ids]).includes('private'))
})

test('workspaces without a live terminal are not asked; an Orca without includeStatus is asked again without it', async () => {
  const list = { workspaces: [{ id: 'w1', status: { terminalCount: 0 } }, { id: 'w2', status: { terminalCount: 1 } }, { id: 'w3' }], truncated: false }
  const h = host(list, { [FLOATING]: terms(), w2: terms('term_b'), w3: terms() })
  assert.equal((await listTerminals(h)).complete, true)
  assert.deepEqual(h.calls.filter(([n]) => n === 'terminal.list').map(([, p]) => p.workspaceId).sort(), [FLOATING, 'w2', 'w3'].sort())
  let first = true
  const old = host(() => (first ? ((first = false), new Error('invalid_params')) : ws('w1')), { [FLOATING]: terms(), w1: terms('term_a') })
  assert.equal((await listTerminals(old)).complete, true)
  assert.deepEqual(old.calls.slice(0, 2).map(([, p]) => p), [{ includeStatus: true }, {}])
})

test('a listing that failed, was cut short or is empty is incomplete, so it never ends a run', async () => {
  const ok = { [FLOATING]: terms(), w1: terms('term_a') }
  for (const [name, h] of Object.entries({
    'a workspace that cannot be listed': host(ws('w1', 'gone'), ok),
    'more terminals than a list holds': host(ws('w1'), { ...ok, w1: { ...terms('term_a'), truncated: true } }),
    'more workspaces than a list holds': host({ ...ws('w1'), truncated: true }, ok),
    'more workspaces than one refresh asks': host(ws(...Array.from({ length: MAX_WORKSPACES + 1 }, () => 'w1')), ok),
    'an Orca that cannot list floating terminals': host(ws('w1'), { w1: terms('term_a') }),
    'a window attached to another runtime (no workspaces)': host(ws(), ok)
  })) {
    const found = await listTerminals(h)
    assert.equal(found.complete, false, name)
    assert.equal(coordinatorOpen({ coordinator_handle: 'term_z' }, found), null, name)
  }
})

test('the probe never waits, asks at most every 30 s, and is unknown without the host API, on failure and when late', async () => {
  let now = 0
  let open = ['term_a']
  const h = host(() => ws('w1'), { [FLOATING]: terms(), w1: () => terms(...open) })
  const probe = new TerminalProbe(h, { now: () => now })
  assert.equal(probe.live(), null, 'the first answer is not waited for')
  assert.equal(probe.live(), null)
  await probe.pending
  const first = probe.live()
  assert.deepEqual([...first!.ids], ['term_a'])
  assert.equal(h.calls.length, 3)
  now = CACHE_MS - 1
  probe.live()
  assert.equal(h.calls.length, 3, 'cached')
  now = CACHE_MS
  assert.equal(probe.live(), first, 'the old answer while the new one is on its way')
  await probe.pending
  assert.equal(probe.live(), first, 'the same object while nothing changed')
  open = []
  now = 3 * CACHE_MS
  probe.live()
  await probe.pending
  assert.deepEqual([...probe.live()!.ids], [])

  for (const none of [null, host(ws('w1'), {}, ['terminal.focus'])]) {
    const p = new TerminalProbe(none)
    assert.equal(p.live(), null)
    assert.equal(p.pending, null, 'nothing is asked')
  }
  const broken = new TerminalProbe(host(new Error('capability_denied'), {}))
  broken.live()
  await broken.pending
  assert.equal(broken.live(), null)
  const stuck = new TerminalProbe({ has: () => true, call: () => new Promise(() => {}) }, { timeoutMs: 10 })
  stuck.live()
  await stuck.pending
  assert.equal(stuck.live(), null)
})

test('a listing that timed out asks for nothing more, holds the next one back, and its late answer is dropped', async () => {
  const tick = () => new Promise((ok) => setTimeout(ok, 1))
  for (const fails of [false, true]) {
    // Two workspace replies that the test holds back longer than the timeout.
    const calls: string[] = []
    const held: (() => void)[] = []
    const h = {
      has: () => true,
      call: (name: string) => {
        calls.push(name)
        if (name !== 'workspace.list') return Promise.resolve(terms('term_a'))
        return new Promise((ok, no) => held.push(() => (fails ? no(new Error('invalid_params')) : ok(ws('w1')))))
      }
    }
    let now = 0
    const probe = new TerminalProbe(h, { now: () => now, timeoutMs: 8 })
    probe.live()
    await probe.pending
    assert.equal(probe.live(), null)
    for (let i = 0; i < 3; i++) {
      now += CACHE_MS
      assert.equal(probe.live(), null)
      assert.equal(probe.pending, null)
    }
    assert.deepEqual(calls, ['workspace.list'], 'no second listing while a call of the first is open')
    held[0]()
    await tick()
    assert.equal(probe.live(), null, 'the late answer is dropped')
    await probe.pending // the second listing: it times out too
    held[1]()
    await tick()
    assert.equal(probe.live(), null)
    assert.deepEqual(calls, ['workspace.list', 'workspace.list'], `neither retried nor asked for terminals (reply ${fails ? 'fails' : 'arrives'})`)
  }
})

test('a timeout between two terminal lists leaves the rest of the workspaces unasked', async () => {
  const asked: string[] = []
  const held: (() => void)[] = []
  const many = Array.from({ length: 20 }, (_, i) => `w${i}`)
  const h = {
    has: () => true,
    call: (name: string, params: any) => {
      if (name === 'workspace.list') return Promise.resolve(ws(...many))
      asked.push(params.workspaceId)
      return new Promise((ok) => held.push(() => ok(terms('term_a'))))
    }
  }
  const probe = new TerminalProbe(h, { timeoutMs: 8 })
  probe.live()
  await probe.pending
  const open = asked.length
  assert.ok(open > 0 && open <= 4)
  held.forEach((go) => go())
  await new Promise((ok) => setTimeout(ok, 5))
  assert.equal(asked.length, open)
  assert.equal(probe.live(), null)
})

test('the local reader: coordinator_open in every run summary, and a closed coordinator sends a run event', async () => {
  const path = join(tmp, 'orchestration.db')
  const built = spawnSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    [fileURLToPath(new URL('tests/fixture_db.py', ROOT)), path], { encoding: 'utf8' })
  assert.equal(built.status, 0, built.stderr)
  let state: LiveTerminals | null = null
  const r = new LocalReader({ sqlite: { DatabaseSync }, dbPath: () => path, pollMs: 10, live: () => state })
  readers.push(r)
  const snap = () => r.answer('/api/snapshot', new URLSearchParams()).body as any
  const before = snap()
  assert.ok(before.runs.every((x: any) => x.coordinator_open === null))
  const withTerm = before.runs.find((x: any) => String(x.coordinator_handle).startsWith('term_') && !x.active_workers && !x.pending_gates)
    ?? before.runs.find((x: any) => String(x.coordinator_handle).startsWith('term_'))
  assert.ok(withTerm, 'the fixture has a run with a terminal coordinator')

  const stream = r.fetch('local/api/events?run=all').body!.getReader()
  let text = ''
  const pump = (async () => {
    for (;;) {
      const { value, done } = await stream.read()
      if (done) return
      text += new TextDecoder().decode(value)
    }
  })()
  state = live(true, 'term_somebody_else')
  const until = Date.now() + 3000
  while (!text.includes('"coordinator_open":false') && Date.now() < until) await new Promise((ok) => setTimeout(ok, 10))
  assert.match(text, /event: run\ndata: .*"coordinator_open":false/, 'told to an open stream, with no row changed')
  const closed = snap().runs.find((x: any) => x.id === withTerm.id)
  assert.equal(closed.coordinator_open, false)
  assert.equal((r.answer('/api/history', new URLSearchParams(`run=${withTerm.id}`)).body as any).run.coordinator_open, false)
  state = live(true, withTerm.coordinator_handle)
  assert.equal(snap().runs.find((x: any) => x.id === withTerm.id).coordinator_open, true)
  r.close()
  await pump
  // What the views make of it: open work, nothing running, coordinator closed.
  const idle = { ...closed, active_workers: 0, pending_gates: 0, task_counts: { failed: 1 }, last_activity: closed.last_activity }
  assert.equal(runState(idle, Date.now()).state, 'ended')
})

test('no new access: the worker\'s host calls are the ones ACCESS.md names, and all are in the two granted capabilities', () => {
  const used = new Set<string>()
  for (const f of ['jump.ts', 'local/terminals.ts', 'worker.ts', 'relay.ts', 'local/reader.ts']) {
    const src = readFileSync(new URL(`orca-panel/src/${f}`, ROOT), 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '')
    for (const m of src.matchAll(/\bcall\(\s*'([a-z]+\.[A-Za-z]+)'/g)) used.add(m[1])
  }
  assert.deepEqual([...used].sort(), ['terminal.focus', 'terminal.list', 'workspace.list', 'workspace.open'])
  const manifest = JSON.parse(readFileSync(new URL('orca-panel/orca-plugin.json', ROOT), 'utf8'))
  assert.deepEqual(manifest.capabilities.map((c: any) => c.kind), ['settings:own', 'workspace:read', 'workspace:write'])
  assert.equal(manifest.execution, 'trusted-worker')
})
