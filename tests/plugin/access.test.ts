// What the plugin reads, held to orca-panel/ACCESS.md. All against the synthetic fixture (tests/fixture_db.py),
// never a real database:
//
// - the worker opens only the one orchestration.db it is pointed at, read-only, and runs only SELECTs on the
//   tables ACCESS.md lists: an extra table and extra columns full of credential-looking values never reach an
//   answer, and every table a statement names is in the list;
// - ACCESS.md's table of SQL files matches the files: every file has a row, and each row names exactly the tables
//   its file reads, with columns from REQUIRED_COLUMNS that the file really uses;
// - message bodies are redacted before they leave the worker;
// - a database without the tables and columns the SQL reads gets a clear 503 and not one data query; a missing
//   file is opened by nobody and created by nobody. The schema check runs in every read transaction, so a column
//   dropped while the reader holds its connection open is caught by the next request.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { LocalReader, routingFetch } from '../../orca-panel/src/local/index.ts'
import { databaseError } from '../../orca-panel/src/local/reader.ts'
import { REQUIRED_COLUMNS } from '../../orca-panel/src/local/board.ts'
import { fetchOverview, fetchSnapshot } from '../../orca-panel/src/worker.ts'

const ROOT = new URL('../../', import.meta.url)
const ACCESS = readFileSync(new URL('orca-panel/ACCESS.md', ROOT), 'utf8')
const SQL_DIR = new URL('orca-panel/shared/sql/', ROOT)
const OPTIONAL_COLUMNS: Record<string, string[]> = { dispatch_contexts: ['assignee_orca_session_id'] }
/** Names after FROM or JOIN that are not tables of the file: CTEs of the profile queries and table functions. */
const NOT_TABLES = new Set(['win', 'd', 'ranked', 'pct', 'json_each', 'pragma_table_info'])

const tmp = mkdtempSync(join(tmpdir(), 'podwatch-access-'))
const readers: LocalReader[] = []
after(() => {
  readers.forEach((r) => r.close()) // Windows cannot delete a database file that is still open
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

/** A node:sqlite that records every file opened, statement prepared (with its arguments) and exec'd. */
function spy() {
  const log = { opened: [] as { path: string; opts: any }[], prepared: [] as string[], args: [] as [string, unknown[]][], exec: [] as string[] }
  class SpyDatabase extends DatabaseSync {
    constructor(path: string, opts?: any) {
      super(path, opts)
      log.opened.push({ path, opts })
    }
    exec(sql: string) {
      log.exec.push(sql)
      return super.exec(sql)
    }
    prepare(sql: string) {
      log.prepared.push(sql)
      const st = super.prepare(sql)
      return {
        all: (...a: any[]) => (log.args.push([sql, a]), st.all(...a)),
        get: (...a: any[]) => (log.args.push([sql, a]), st.get(...a))
      } as any
    }
  }
  return { sqlite: { DatabaseSync: SpyDatabase as unknown as typeof DatabaseSync }, log }
}

function reader(path: string, sqlite: { DatabaseSync: typeof DatabaseSync }, opts: Partial<ConstructorParameters<typeof LocalReader>[0]> = {}) {
  const r = new LocalReader({ sqlite, dbPath: () => path, pollMs: 20, ...opts })
  readers.push(r)
  return r
}

/** SQL with its string literals and comments blanked, so only identifiers are left to look at. */
const bare = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''")
/** The tables a statement names after FROM or JOIN. */
const tablesIn = (sql: string) =>
  new Set([...bare(sql).matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1]).filter((t) => !NOT_TABLES.has(t)))

/** ACCESS.md's per-file table: file name -> table -> columns. */
function accessRows(): Map<string, Map<string, string[]>> {
  const out = new Map<string, Map<string, string[]>>()
  for (const m of ACCESS.matchAll(/^\| `([a-z_]+\.sql)` \| (.*) \|$/gm)) {
    const tables = new Map<string, string[]>()
    for (const part of m[2].split('; ')) {
      const t = part.match(/^`([a-z_]+)`: ([a-z_, ]+?)(?: \(.*\))?$/)
      if (t) tables.set(t[1], t[2].split(', '))
    }
    out.set(m[1], tables)
  }
  return out
}

/** ACCESS.md's list of all tables and columns: table -> columns. */
function accessTables(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const m of ACCESS.matchAll(/^\| `([a-z_]+)` \| ([a-z_, ]+) \|$/gm)) out.set(m[1], m[2].split(', '))
  return out
}

// Built from pieces, so the source holds no secret-shaped literal; plain canaries prove a value was never read
// at all (redaction would not touch them), token shapes prove nothing slipped through either way.
const CANARY_TABLE = ['canary', 'table', 'row', '5b1f'].join('-')
const CANARY_TASK = ['canary', 'task', 'column', '9c2e'].join('-')
const CANARY_MSG = ['canary', 'message', 'column', '0d4a'].join('-')
const GH_TOKEN = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('')
const PASSWORD = ['hunter', '2', '-not-real-', 'x9'].join('')

// ------------------------------------------------------------------------------------------- the one file, the listed tables

test('ACCESS.md lists exactly REQUIRED_COLUMNS, and every SQL file with the tables it reads', () => {
  const tables = accessTables()
  assert.deepEqual(Object.fromEntries(tables), REQUIRED_COLUMNS, 'the table of all tables and columns')
  const rows = accessRows()
  const files = readdirSync(SQL_DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.deepEqual([...rows.keys()].sort(), files, 'one row per file in shared/sql/')
  for (const file of files) {
    const sql = readFileSync(new URL(file, SQL_DIR), 'utf8')
    const listed = rows.get(file)!
    assert.deepEqual([...listed.keys()].sort(), [...tablesIn(sql)].sort(), `${file}: tables`)
    for (const [table, cols] of listed) {
      const known = [...(REQUIRED_COLUMNS[table] ?? []), ...(OPTIONAL_COLUMNS[table] ?? [])]
      for (const col of cols) {
        assert.ok(known.includes(col), `${file}: ${table}.${col} is not in REQUIRED_COLUMNS`)
        assert.match(bare(sql), new RegExp(`\\b${col}\\b`), `${file}: ${table}.${col} is not in the file`)
      }
    }
  }
})

test('the worker opens only its orchestration.db, read-only, and reads nothing but the listed tables and columns', async () => {
  const path = fixture()
  const w = new DatabaseSync(path)
  w.exec('CREATE TABLE app_credentials (service TEXT, username TEXT, secret TEXT)')
  w.prepare('INSERT INTO app_credentials VALUES (?, ?, ?)').run('github', 'deploy-bot', GH_TOKEN)
  w.prepare('INSERT INTO app_credentials VALUES (?, ?, ?)').run('canary', CANARY_TABLE, PASSWORD)
  w.exec('ALTER TABLE tasks ADD COLUMN api_token TEXT')
  w.prepare('UPDATE tasks SET api_token = ?').run(CANARY_TASK)
  w.exec('ALTER TABLE messages ADD COLUMN auth_header TEXT')
  w.prepare('UPDATE messages SET auth_header = ?').run(CANARY_MSG + ' ' + GH_TOKEN)
  w.close()

  const { sqlite, log } = spy()
  const r = reader(path, sqlite)
  const f = routingFetch(r, async () => assert.fail('a local request went to the network'))
  const texts: string[] = []
  const get = async (request: string) => {
    const res = await f('local' + request)
    const text = await res.text()
    texts.push(text)
    return { status: res.status, body: JSON.parse(text) }
  }
  assert.equal((await get('/api/health')).status, 200)
  await get('/api/sources')
  const snap = await get('/api/snapshot?messages=2000')
  assert.equal(snap.status, 200)
  const runs: string[] = snap.body.runs.map((run: { id: string }) => run.id)
  assert.ok(runs.length >= 3)
  for (const run of runs) {
    for (const q of [`/api/snapshot?run=${run}&messages=2000`, `/api/history?run=${run}`, `/api/profiles?run=${run}`]) {
      assert.equal((await get(q)).status, 200, q)
    }
  }
  // The event stream: hello and a few polls.
  const abort = new AbortController()
  const res = await f('local/api/events?run=all&since=0', { signal: abort.signal })
  const stream = res.body!.getReader()
  const decoder = new TextDecoder()
  const until = Date.now() + 300
  let streamed = ''
  while (Date.now() < until) {
    const chunk = await Promise.race([stream.read(), new Promise<null>((ok) => setTimeout(() => ok(null), until - Date.now()))])
    if (!chunk || chunk.done) break
    streamed += decoder.decode(chunk.value, { stream: true })
  }
  abort.abort()
  await stream.cancel().catch(() => {})
  assert.match(streamed, /^event: hello\n/)
  assert.match(streamed, /event: message\n/, 'since=0 replays the messages')
  texts.push(streamed)

  const all = texts.join('\n')
  for (const value of [CANARY_TABLE, CANARY_TASK, CANARY_MSG, GH_TOKEN, PASSWORD, 'app_credentials', 'api_token', 'auth_header']) {
    assert.ok(!all.includes(value), `${value} reached an answer`)
  }

  // One file, read-only.
  assert.deepEqual([...new Set(log.opened.map((o) => o.path))], [path])
  assert.ok(log.opened.every((o) => o.opts?.readOnly === true), 'opened readOnly')
  // Statements: the PRAGMA, the transaction, and SELECTs on the listed tables only.
  assert.deepEqual([...new Set(log.exec)].sort(), ['BEGIN', 'COMMIT', 'PRAGMA query_only=1'])
  const listed = new Set(accessTables().keys())
  for (const sql of new Set(log.prepared)) {
    assert.match(bare(sql).trimStart(), /^(SELECT|WITH)\b/i, sql)
    assert.doesNotMatch(bare(sql), /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|ATTACH|PRAGMA|VACUUM)\b/i, sql)
    for (const table of tablesIn(sql)) assert.ok(listed.has(table), `${table} is not in ACCESS.md: ${sql.slice(0, 80)}`)
  }
  // pragma_table_info is asked only about the listed tables (column names, no rows).
  for (const [sql, a] of log.args) if (/pragma_table_info/.test(sql)) assert.ok(listed.has(String(a[0])), String(a[0]))
})

test('a missing orchestration.db is opened by nobody and created by nobody', async () => {
  const path = join(tmp, 'not-yet', 'orchestration.db')
  const { sqlite, log } = spy()
  const r = reader(path, sqlite)
  for (const q of ['/api/health', '/api/sources', '/api/snapshot', '/api/history', '/api/profiles']) r.answer(q, new URLSearchParams())
  assert.equal(log.opened.length, 0)
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(join(tmp, 'not-yet')), false)
})

// ------------------------------------------------------------------------------------------- redaction

test('message bodies are redacted before they leave the worker: snapshot, history and the event stream', async () => {
  const path = fixture()
  const body = `deploy notes: token ${GH_TOKEN} and DB_PASSWORD=${PASSWORD} in the env`
  const w = new DatabaseSync(path)
  w.prepare('INSERT INTO messages (id, run_id, sequence, type, priority, from_handle, to_handle, subject, body, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('msg_access_1', 'run_a1a1a1a1a1a1', 9000, 'status', 'normal', 'run:x', 'run:x', 'notes', body, '2026-01-07 10:00:00')
  w.close()
  const r = reader(path, { DatabaseSync })
  const snap = r.answer('/api/snapshot', new URLSearchParams('run=run_a1a1a1a1a1a1&messages=2000')).body as any
  const got = snap.messages.find((m: any) => m.id === 'msg_access_1').body
  assert.equal(got, 'deploy notes: token [redacted:github-token] and DB_PASSWORD=[redacted:secret] in the env')
  const history = JSON.stringify(r.answer('/api/history', new URLSearchParams('run=run_a1a1a1a1a1a1')).body)
  assert.ok(history.includes('[redacted:github-token]'))
  const res = r.fetch('local/api/events?run=run_a1a1a1a1a1a1&since=8999')
  const text = await new Promise<string>((ok) => {
    const stream = res.body!.getReader()
    let buf = ''
    const pump = (): void => {
      stream.read().then(({ value, done }) => {
        if (value) buf += new TextDecoder().decode(value)
        if (done || buf.includes('msg_access_1')) return void stream.cancel().then(() => ok(buf))
        pump()
      })
    }
    pump()
  })
  assert.ok(text.includes('[redacted:github-token]'))
  for (const t of [JSON.stringify(snap), history, text]) {
    assert.ok(!t.includes(GH_TOKEN), 'the token reached an answer')
    assert.ok(!t.includes(PASSWORD), 'the password reached an answer')
  }
})

// ------------------------------------------------------------------------------------------- failure modes

test('compatible, then a column dropped by another connection, then repaired, on one open reader: the 503 runs no data query', async () => {
  const path = fixture()
  const { sqlite, log } = spy()
  const r = reader(path, sqlite)
  // Compatible: the reader opens its connection and reads.
  for (const q of ['/api/snapshot', '/api/profiles']) assert.equal(r.answer(q, new URLSearchParams('run=run_a1a1a1a1a1a1')).status, 200, q)
  const opened = log.opened.length
  // Orca migrates the file on its own connection while the reader keeps its connection open.
  const w = new DatabaseSync(path)
  w.exec('ALTER TABLE tasks DROP COLUMN spec')
  w.close()
  log.prepared.length = 0
  const want = /^orchestration\.db does not have the tables and columns Podwatch reads \(missing: tasks\.spec\), so Podwatch read no data from it\. Check that this is Orca's orchestration database and that the Orca and Podwatch versions are compatible\.$/
  for (const [q, s] of [['/api/snapshot', ''], ['/api/snapshot', 'run=run_a1a1a1a1a1a1'], ['/api/history', 'run=run_a1a1a1a1a1a1'],
    ['/api/profiles', 'run=run_a1a1a1a1a1a1']]) {
    const a = r.answer(q, new URLSearchParams(s))
    assert.equal(a.status, 503, q)
    assert.match((a.body as any).error, want, q)
  }
  const ev = r.fetch('local/api/events?run=all')
  assert.equal(ev.status, 503)
  assert.match(JSON.parse(await ev.text()).error, want)
  // Health still answers, and says what is missing.
  const health = r.answer('/api/health', new URLSearchParams()).body as any
  assert.equal(health.ok, true)
  assert.equal(health.schema_ok, false)
  assert.deepEqual(health.missing, ['tasks.spec'])
  // /api/sources is advisory too: it reports the source as live (health answers), as ACCESS.md says.
  assert.equal((r.answer('/api/sources', new URLSearchParams()).body as any).sources[0].status, 'live')
  // The same connection, and nothing but the column-name check ran on it: no data query.
  assert.equal(log.opened.length, opened, 'no reopen: the check sees the change on the cached connection')
  const tableColumns = readFileSync(new URL('table_columns.sql', SQL_DIR), 'utf8').replace(/^--.*\n/gm, '').trim()
  assert.deepEqual([...new Set(log.prepared)], [tableColumns])
  // The compact panel shows the same reason for the local source.
  const overview = await fetchOverview([{ id: 's1', label: 'This desktop', address: 'local', kind: 'local' }], 'active', routingFetch(r))
  const snap = overview.sources[0].snapshot
  assert.equal(snap.ok, false)
  assert.match(snap.ok ? '' : snap.error, /local answered 503: orchestration\.db does not have the tables and columns Podwatch reads/)
  // Checked again on every request: once the column is back, the reader reads.
  const fix = new DatabaseSync(path)
  fix.exec("ALTER TABLE tasks ADD COLUMN spec TEXT NOT NULL DEFAULT ''")
  fix.close()
  assert.equal(r.answer('/api/snapshot', new URLSearchParams()).status, 200)
})

test('a board server\'s error in the compact panel: its status and the fix at once; its body is not waited for or shown', async () => {
  const stalled = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('{"error": "text from the ser')) })
  const fetchFn = (async () => new Response(stalled, { status: 500 })) as typeof fetch
  const where = { address: 'https://board.example.ts.net', label: 'Remote', fix: 'change it in Settings → Plugins → Podwatch → Board sources' }
  const snap = await Promise.race([fetchSnapshot(where, 'active', fetchFn), new Promise<null>((ok) => setTimeout(() => ok(null), 1000))])
  assert.ok(snap, 'answered without waiting for the body')
  assert.equal(snap.ok ? '' : snap.error, 'https://board.example.ts.net answered 500; change it in Settings → Plugins → Podwatch → Board sources')
})

test('a file that is not Orca\'s database: 503 naming the first missing tables, nothing read', () => {
  const path = join(tmp, 'other.db')
  const w = new DatabaseSync(path)
  w.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)')
  w.prepare('INSERT INTO notes (text) VALUES (?)').run(CANARY_TABLE)
  w.close()
  const { sqlite, log } = spy()
  const r = reader(path, sqlite)
  const a = r.answer('/api/snapshot', new URLSearchParams())
  assert.equal(a.status, 503)
  const error = (a.body as any).error as string
  assert.match(error, /\(missing: runs, run_coordinator_handles, tasks, .*, and 2 more\), so Podwatch read no data from it/)
  assert.ok(!JSON.stringify(a.body).includes(CANARY_TABLE))
  assert.ok(log.prepared.every((sql) => /pragma_table_info/.test(sql)))
})

test('a locked database is named as such: the request returned no data', () => {
  assert.equal(databaseError(new Error('database is locked')),
    'orchestration.db is locked by another process (database is locked); this request returned no data, the next one tries again')
  assert.equal(databaseError(new Error('disk I/O error')), 'database: disk I/O error')
})
