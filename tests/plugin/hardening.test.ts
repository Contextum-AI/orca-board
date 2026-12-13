// The worker's boundaries under pressure, against real sockets, a real lock and the synthetic fixture:
//
// - a board server that answers with a redirect is refused, and the address it names is never asked: the address
//   rules (loopback http or https) hold for every request, not only for the first one of a chain;
// - secrets are masked before a message body is cut to its cap, so no start of one is left at the cut;
// - the columns each SQL statement really reads, as SQLite itself reports them, are the ones ACCESS.md lists;
// - a database another process holds locked answers 503 with no data, and reads again once it is released.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants, DatabaseSync } from 'node:sqlite'
import { BODY_CAP } from '../../orca-panel/src/local/board.ts'
import { loadRedact, loadSql, type SqlName } from '../../orca-panel/src/local/data.ts'
import { LocalReader } from '../../orca-panel/src/local/index.ts'
import { compileRedact, REDACT_MARGIN, redactThenCap } from '../../orca-panel/src/local/redact.ts'
import { parseSources, Relay } from '../../orca-panel/src/relay.ts'
import { fetchSnapshot, Watcher } from '../../orca-panel/src/worker.ts'

const ROOT = new URL('../../', import.meta.url)
const tmp = mkdtempSync(join(tmpdir(), 'podwatch-hardening-'))
const closers: (() => unknown)[] = []
after(async () => {
  for (const close of closers) await close()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
})

const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
let built = 0
function fixture(): string {
  const path = join(tmp, `orchestration-${++built}.db`)
  const r = spawnSync(PYTHON, [fileURLToPath(new URL('tests/fixture_db.py', ROOT)), path], { encoding: 'utf8' })
  assert.equal(r.status, 0, `building the fixture with ${PYTHON} failed: ${r.error ?? r.stderr}`)
  return path
}
function reader(path: string, sqlite: { DatabaseSync: typeof DatabaseSync } = { DatabaseSync }, opts: object = {}): LocalReader {
  const r = new LocalReader({ sqlite, dbPath: () => path, ...opts })
  closers.unshift(() => r.close())
  return r
}

// ------------------------------------------------------------------------------------------- redirects

async function listen(server: Server): Promise<string> {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  closers.unshift(() => new Promise((ok) => (server.close(ok), server.closeAllConnections())))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** A listed board server that redirects everything to another server, which counts what reaches it. */
async function redirecting(status: number) {
  const reached: string[] = []
  const other = await listen(createServer((req, res) => {
    reached.push(String(req.url))
    res.writeHead(200, { 'content-type': req.url!.startsWith('/api/events') ? 'text/event-stream' : 'application/json' })
    res.end(req.url!.startsWith('/api/events') ? 'event: hello\ndata: {}\n\n' : '{"runs": []}')
  }))
  const asked: string[] = []
  const board = await listen(createServer((req, res) => {
    asked.push(String(req.url))
    res.writeHead(status, { location: other + req.url })
    res.end()
  }))
  return { board, asked, reached }
}

const NOT_FOLLOWED = /answered with a redirect to another address, which Podwatch does not follow\..*Settings → Plugins → Podwatch → Board sources/

for (const status of [301, 302, 303, 307, 308]) {
  test(`a board server's ${status} is refused by every request of the worker, and its target is never asked`, async () => {
    const { board, asked, reached } = await redirecting(status)
    const sources = parseSources(`Board = ${board}`)
    const posts: any[] = []
    const relay = new Relay({ sources: async () => sources, post: (_event, payload) => posts.push(payload) })

    // The full board: one GET, then its event stream.
    const got = await relay.get({ path: '/api/snapshot', query: { run: 'active' } })
    assert.equal(got.status, 0)
    assert.equal(got.text, '')
    assert.match(got.error!, NOT_FOLLOWED)
    await relay.open({ stream: 'a' }, undefined)
    while (!posts.length) await new Promise((ok) => setTimeout(ok, 5))
    assert.match(posts[0].error, NOT_FOLLOWED)
    relay.stop()

    // The compact panel: its snapshot, then its watcher.
    const where = { address: board, label: 'Board', fix: 'change it in Settings → Plugins → Podwatch → Board sources' }
    const snap = await fetchSnapshot(where, 'active')
    assert.match(snap.ok ? '' : snap.error, NOT_FOLLOWED)
    const streamed: any[] = []
    const watcher = new Watcher({ panels: { post: (_e: string, p: unknown) => streamed.push(p) } } as any, sources[0])
    watcher.watch('active')
    while (!streamed.length) await new Promise((ok) => setTimeout(ok, 5))
    watcher.stop()
    assert.equal(streamed[0].connected, false)
    assert.match(streamed[0].error, NOT_FOLLOWED)

    assert.deepEqual(asked.map((u) => u.split('?')[0]), ['/api/snapshot', '/api/events', '/api/snapshot', '/api/events'])
    assert.deepEqual(reached, [], 'the redirect target was asked')
  })
}

// ------------------------------------------------------------------------------------------- redaction before the cap

// Built from pieces, so the source holds no secret-shaped literal.
const GH = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('')
const JWT = ['eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJ', 'x'.repeat(1500), '.', 'sIgNaTuRe1234'].join('')
const redact = compileRedact(loadRedact())

test('a secret across the 4000-character cut is masked, wherever the cut falls in it', () => {
  for (const [secret, kind] of [[GH, 'github-token'], [JWT, 'jwt']]) {
    for (const before of [1, 5, 20, secret.length - 1]) {
      const tail = ' and the rest of the message'.repeat(80)
      const body = 'x'.repeat(BODY_CAP - before - 1) + ' ' + secret + tail
      const [out, cut] = redactThenCap(body, BODY_CAP, redact)
      assert.equal(out, (body.slice(0, BODY_CAP - before) + `[redacted:${kind}]${tail}`).slice(0, BODY_CAP), `${kind} cut at ${before}`)
      assert.equal(cut, true)
    }
  }
})

test('masking that shortens the text never brings a split secret at the end of the read part into view', () => {
  // Tokens much longer than their marker, and one of them across the end of the part that is read.
  const token = ['github', '_pat_', 'A1b2C3d4E5'.repeat(12)].join('')
  const body = `${token} `.repeat(Math.ceil((BODY_CAP + REDACT_MARGIN) / token.length) + 3)
  assert.notEqual((BODY_CAP + REDACT_MARGIN) % (token.length + 1), 0)
  const [out, cut] = redactThenCap(body, BODY_CAP, redact)
  assert.equal(cut, true)
  assert.ok(out.length < BODY_CAP)
  assert.match(out, /^(\[redacted:github-token\] ?)+$/)
})

test('a body is only called truncated when text was left out, and is cut by code points', () => {
  assert.deepEqual(redactThenCap('short', BODY_CAP, redact), ['short', false])
  const masked = GH + ' ' + 'y'.repeat(BODY_CAP - 30)
  assert.deepEqual(redactThenCap(masked, BODY_CAP, redact), [`[redacted:github-token] ${'y'.repeat(BODY_CAP - 30)}`, false])
  const [out, cut] = redactThenCap('😀'.repeat(BODY_CAP + 5), BODY_CAP, redact)
  assert.deepEqual([Array.from(out).length, cut], [BODY_CAP, true])
  // A very large unbroken body stays quick: only the part near the cut is read.
  const t = performance.now()
  redactThenCap('a-'.repeat(1_000_000), BODY_CAP, redact)
  assert.ok(performance.now() - t < 5000)
})

test('the reader masks before it cuts: snapshot, history and profile patterns', () => {
  const path = fixture()
  const w = new DatabaseSync(path)
  const run = 'run_a1a1a1a1a1a1'
  w.prepare('INSERT INTO messages (id, run_id, sequence, type, priority, from_handle, to_handle, subject, body, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('msg_cut', run, 9000, 'status', 'normal', 'run:x', 'run:x', 'notes', 'x'.repeat(BODY_CAP - 21) + ' ' + GH, '2026-01-07 10:00:00')
  w.prepare('UPDATE tasks SET task_title = ?, display_name = NULL WHERE run_id = ?').run(`${'t'.repeat(60)} ${GH}`, run)
  w.close()
  const r = reader(path)
  const snap = r.answer('/api/snapshot', new URLSearchParams(`run=${run}&messages=2000`)).body as any
  const message = snap.messages.find((m: any) => m.id === 'msg_cut')
  assert.equal(message.body.length, BODY_CAP)
  assert.equal(message.body_truncated, true)
  assert.equal(message.body.slice(BODY_CAP - 21), ' [redacted:github-tok')
  const all = JSON.stringify([snap, r.answer('/api/history', new URLSearchParams(`run=${run}`)).body, r.answer('/api/profiles', new URLSearchParams(`run=${run}`)).body])
  assert.ok(!all.includes(GH.slice(0, 12)), 'a start of the token reached an answer')
  assert.ok(!all.toLowerCase().includes('ghp_a#'), 'a start of the token reached a profile pattern')
})

test('the JSON error of an event stream that cannot open is masked too', async () => {
  const bad = { DatabaseSync: class { constructor() { throw new Error(`cannot open: token ${GH}`) } } as unknown as typeof DatabaseSync }
  const res = reader(fixture(), bad).fetch('local/api/events?run=all')
  assert.equal(res.status, 503)
  assert.match(await res.text(), /token \[redacted:github-token\]/)
})

// ------------------------------------------------------------------------------------------- the column inventory

/** ACCESS.md's per-file table: file name -> the "table.column"s it lists. */
function listedColumns(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const m of readFileSync(new URL('orca-panel/ACCESS.md', ROOT), 'utf8').matchAll(/^\| `([a-z_]+)\.sql` \| (.*) \|$/gm)) {
    const columns = new Set<string>()
    for (const t of m[2].matchAll(/`([a-z_]+)`: ([a-z_]+(?:, [a-z_]+)*)/g)) for (const col of t[2].split(', ')) columns.add(`${t[1]}.${col}`)
    out.set(m[1], columns)
  }
  return out
}

test('every column a SQL file reads is in ACCESS.md, and every listed one is read: SQLite\'s own account',
  { skip: typeof (DatabaseSync.prototype as any).setAuthorizer !== 'function' && 'this Node has no DatabaseSync.setAuthorizer' }, () => {
    const path = fixture()
    const w = new DatabaseSync(path)
    w.exec('ALTER TABLE dispatch_contexts ADD COLUMN assignee_orca_session_id TEXT')
    w.close()
    const db = new DatabaseSync(path, { readOnly: true })
    closers.unshift(() => db.close())
    db.function('title_pattern', (t: unknown) => t as string)
    let reads = new Set<string>()
    ;(db as any).setAuthorizer((code: number, table: string | null, column: string | null) => {
      // An empty column is "some row of this table" (count(*)): the table is still listed, with the columns it filters by.
      if (code === constants.SQLITE_READ && column && table !== 'pragma_table_info') reads.add(`${table}.${column}`)
      return constants.SQLITE_OK
    })
    const readsOf = (sql: string) => {
      reads = new Set()
      db.prepare(sql)
      return reads
    }
    const sql = loadSql()
    const listed = listedColumns()
    assert.deepEqual([...listed.keys()].sort(), readdirSync(new URL('orca-panel/shared/sql/', ROOT)).map((f) => f.replace(/\.sql$/, '')).sort())
    // The profile files are parts of one statement: each is prepared with the parts it needs (board.ts profiles()).
    const rows = sql.profile_dispatch_rows.replace('{scope}', ' AND dc.run_id = ?')
    const stats = sql.profile_group_stats.replaceAll('{key}', 'agent')
    const whole: Record<string, SqlName[]> = {}
    const parts = (text: string, files: SqlName[]) => (whole[text] = files)
    for (const name of Object.keys(sql) as SqlName[]) if (!name.startsWith('profile_')) parts(sql[name], [name])
    for (const name of ['profile_window_runs', 'profile_fanout', 'profile_heartbeat_gaps', 'profile_heartbeat_count'] as const) {
      parts(`${sql.profile_window}\n${sql[name]}`, ['profile_window', name])
    }
    parts([sql.profile_window + ',', rows, stats].join('\n'), ['profile_window', 'profile_dispatch_rows', 'profile_group_stats'])
    const covered = new Set<string>()
    for (const [text, files] of Object.entries(whole)) {
      const want = new Set(files.flatMap((f) => [...listed.get(f)!]))
      assert.deepEqual([...readsOf(text)].sort(), [...want].sort(), files.join(' + '))
      for (const f of files) covered.add(f)
    }
    assert.deepEqual([...covered].sort(), [...listed.keys()].sort(), 'every file was prepared')
  })

// ------------------------------------------------------------------------------------------- a locked database

test('a database another connection holds locked: 503, no data, and the next request after the release reads', async () => {
  const path = fixture()
  // The reader waits up to 5 s for a lock; the test does not.
  class Impatient extends DatabaseSync {
    constructor(p: string, opts: object) {
      super(p, { ...opts, timeout: 50 } as any)
    }
  }
  const r = reader(path, { DatabaseSync: Impatient as unknown as typeof DatabaseSync }, { pollMs: 20 })
  const ask = (q: string) => r.answer(q, new URLSearchParams('run=run_a1a1a1a1a1a1'))
  assert.equal(ask('/api/snapshot').status, 200, 'the reader has its connection open before the lock')

  // A stream that is open when the lock comes: it stays quiet, and goes on after the release.
  const res = r.fetch('local/api/events?run=all')
  const stream = res.body!.getReader()
  let text = ''
  const pump = (async () => {
    for (;;) {
      const { value, done } = await stream.read()
      if (done) return
      text += new TextDecoder().decode(value)
    }
  })()

  const w = new DatabaseSync(path)
  w.exec('PRAGMA journal_mode=DELETE')
  w.exec('BEGIN EXCLUSIVE')
  try {
    for (const q of ['/api/snapshot', '/api/history', '/api/profiles']) {
      const a = ask(q)
      assert.equal(a.status, 503, q)
      assert.deepEqual(Object.keys(a.body as object), ['error'], q)
      assert.match((a.body as any).error, /^orchestration\.db is locked by another process \(.*\); this request returned no data, the next one tries again$/, q)
    }
    const opening = r.fetch('local/api/events?run=all')
    assert.equal(opening.status, 503)
    assert.match(await opening.text(), /is locked by another process/)
    const health = r.answer('/api/health', new URLSearchParams()).body as any
    assert.equal(health.ok, false)
    await new Promise((ok) => setTimeout(ok, 200))
    assert.ok(!text.includes('event: task'), 'nothing was sent while the file was locked')
    w.exec("UPDATE tasks SET status = 'completed', completed_at = strftime('%Y-%m-%d %H:%M:%S', 'now') WHERE id = (SELECT id FROM tasks WHERE status != 'completed' LIMIT 1)")
  } finally {
    w.exec('COMMIT')
    w.close()
  }
  for (const q of ['/api/snapshot', '/api/history', '/api/profiles']) assert.equal(ask(q).status, 200, q)
  const until = Date.now() + 3000
  while (!text.includes('event: task') && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20))
  assert.ok(text.includes('event: task'), 'the open stream picks up what was written under the lock')
  r.close()
  await pump
})
