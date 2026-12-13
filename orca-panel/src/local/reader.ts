// The built-in local source: the board API (docs/reference/api.md) answered inside the plugin's worker from
// this desktop's own orchestration.db, with no server and no port. It is plugged into the relay and the
// compact panel as a `fetch` (localFetch), so the frames cannot tell it from a board server:
//
//   GET local/api/health | snapshot | history | profiles | sources   -> a JSON Response, as the server answers
//   GET local/api/events                                              -> a text/event-stream Response
//
// The same SQL files (orca_board/sql), redaction patterns (orca_board/redact.json) and golden answers
// (tests/golden) as the Python server; tests/plugin/local.test.ts holds the two equal.
//
// Read-only, three ways, as the server: node:sqlite opens the file with readOnly (SQLite refuses every
// write), PRAGMA query_only=1 is set on the connection, and every query is a SELECT. Each snapshot and each
// poll of the change feed runs inside one read transaction (BEGIN ... COMMIT), so a write that lands
// mid-poll is seen whole or not at all.
//
// All or nothing, for a database that is not what the SQL expects: inside every read transaction, before its
// first data query, the schema is checked against REQUIRED_COLUMNS (pragma_table_info: column names, no rows).
// The check and the queries see the same schema, so a migration on another connection between two requests is
// caught by the next one. When a table or column is missing, every data endpoint answers 503 with the list and
// runs no data query; /api/health reports it as schema_ok false. A locked database answers 503 too, with no
// data returned; the next request or poll tries again. ACCESS.md (in the plugin folder) describes what the user
// sees, and what the check does not cover (it checks names, not that they are ordinary tables).
import { existsSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import * as B from './board.ts'
import { loadRedact, loadSql, type SqlName } from './data.ts'
import { locateDb } from './paths.ts'
import { compileRedact, scrub, type Redactor } from './redact.ts'
import type { LiveTerminals } from './terminals.ts'

/** The address a local source carries in place of an origin; URLs are `local/api/...`. */
export const LOCAL_ADDRESS = 'local'
export const POLL_MS = 1000
export const PING_MS = 15_000
const DEFAULT_MESSAGES = 200
const MAX_MESSAGES = 2000
const PROFILE_TTL_MS = 30_000
const PROFILE_CACHE_MAX = 32
const BUSY_TIMEOUT_MS = 5000
/** Missing columns named in the 503 text; the full list is in /api/health. */
const MISSING_SHOWN = 8

type Sqlite = { DatabaseSync: typeof DatabaseSync }

export interface LocalOptions {
  /** The node:sqlite module (default: the built-in one). */
  sqlite: Sqlite
  /** Where orchestration.db is (default: paths.ts locateDb(), asked again while the file is missing). */
  dbPath?: () => string
  pollMs?: number
  pingMs?: number
  /** Label in /api/sources. */
  label?: string
  /** Mask secrets (default true, as the server). */
  redact?: boolean
  /** The live terminals for `coordinator_open` (terminals.ts TerminalProbe.live); default: unknown. Never waits. */
  live?: () => LiveTerminals | null
  now?: () => number
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const notFound = (what = 'unknown run') => new HttpError(404, what)

/** The 503 text for a database without the tables and columns the SQL reads. */
export function schemaError(missing: string[]): string {
  const shown = missing.slice(0, MISSING_SHOWN).join(', ') + (missing.length > MISSING_SHOWN ? `, and ${missing.length - MISSING_SHOWN} more` : '')
  return `orchestration.db does not have the tables and columns Podwatch reads (missing: ${shown}), so Podwatch read no data from it. ` +
    "Check that this is Orca's orchestration database and that the Orca and Podwatch versions are compatible."
}

/** The 503 text for any other database error: a locked file is retried, everything else is named as it is. */
export function databaseError(err: unknown): string {
  const msg = String((err as Error)?.message ?? err)
  if (/locked|busy/i.test(msg)) return `orchestration.db is locked by another process (${msg}); this request returned no data, the next one tries again`
  return `database: ${msg}`
}

/** The public Cursor object: four fields, timestamps as 'YYYY-MM-DD HH:MM:SS' (server.api_cursor). */
function apiCursor(cur: { message_seq: number; task_ts: string; dispatch_ts: string; gate_ts: string }) {
  return { message_seq: cur.message_seq, task_ts: cur.task_ts.slice(0, 19), dispatch_ts: cur.dispatch_ts.slice(0, 19), gate_ts: cur.gate_ts.slice(0, 19) }
}

/** server._int: an integer query value clamped to [lo, hi], the default when empty, 400 when not a number. */
function intParam(raw: string | null, dflt: number, lo: number, hi: number, name: string): number {
  if (raw === null || raw === '') return dflt
  const text = raw.trim()
  if (!/^[+-]?[0-9]+$/.test(text)) throw new HttpError(400, `${name} must be an integer`)
  return Math.max(lo, Math.min(hi, parseInt(text, 10)))
}

const sig = (o: unknown) => JSON.stringify(o)
const statsSig = (st: B.Json | null) => {
  if (!st) return null
  const { idle_s: _idle, ...time } = st.time
  return sig({ ...st, time })
}
const utcNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ')

/** Per-stream change tracker, a port of server.ChangeFeed (read its comments there). */
export class ChangeFeed {
  runId: string | null
  msgSeq = 0
  taskTs = ''
  dispatchTs = ''
  gateTs = ''
  runTs = ''
  private taskSig = new Map<string, string>()
  private dispatchSig = new Map<string, string>()
  private gateSig = new Map<string, string>()
  private runSig = new Map<string, string>()
  private statsSig: string | null = null
  private live: LiveTerminals | null = null

  /** With `c`, the feed starts at the database's current state; without, at an empty database (the file
   * does not exist yet), so everything in it is new once it appears. */
  constructor(c: B.Conn | null, runId: string | null, since: number | null) {
    this.runId = runId
    if (c) {
      this.live = c.live ?? null
      const cur = B.cursor(c)
      this.msgSeq = cur.message_seq
      this.taskTs = cur.task_ts
      this.dispatchTs = cur.dispatch_ts
      this.gateTs = cur.gate_ts
      this.runTs = cur.run_ts
      for (const t of B.tasks(c, runId)) this.taskSig.set(t.id, sig(t))
      for (const d of B.dispatches(c, runId)) this.dispatchSig.set(d.id, sig(d))
      for (const g of B.gates(c, runId)) this.gateSig.set(g.id, sig(g))
      for (const r of B.runs(c)) this.runSig.set(r.id, sig(r))
      this.statsSig = runId ? statsSig(B.stats(c, runId)) : null
    }
    if (since !== null) this.msgSeq = since
  }

  cursor() {
    return apiCursor({ message_seq: this.msgSeq, task_ts: this.taskTs, dispatch_ts: this.dispatchTs, gate_ts: this.gateTs })
  }

  private static changed(rows: B.Changed[], sigs: Map<string, string>): B.Json[] {
    const out: B.Json[] = []
    for (const [obj] of rows) {
      const s = sig(obj)
      if (sigs.get(obj.id) !== s) {
        sigs.set(obj.id, s)
        out.push(obj)
      }
    }
    return out
  }

  private static advance(current: string, rows: B.Changed[]): string {
    let m = current
    for (const [, ts] of rows) if (ts && ts > m) m = ts
    return m
  }

  /** Everything that changed since the last poll, as [event name, data]. Run it inside a read transaction. */
  poll(c: B.Conn): [string, B.Json][] {
    const events: [string, B.Json][] = []
    for (const m of B.messages(c, this.runId, { afterSeq: this.msgSeq })) {
      events.push(['message', m])
      this.msgSeq = Math.max(this.msgSeq, m.sequence)
    }
    const dRows = B.dispatchesSince(c, this.runId, this.dispatchTs)
    const changedD = ChangeFeed.changed(dRows, this.dispatchSig)
    this.dispatchTs = ChangeFeed.advance(this.dispatchTs, dRows)

    let tRows = B.tasksSince(c, this.runId, this.taskTs)
    const seen = new Set(tRows.map(([t]) => t.id))
    const extra = [...new Set(changedD.map((d) => d.task_id).filter((id) => id && !seen.has(id)))]
    if (extra.length) tRows = tRows.concat(B.tasks(c, this.runId, extra).map((t): B.Changed => [t, null]))
    const changedT = ChangeFeed.changed(tRows, this.taskSig)
    this.taskTs = ChangeFeed.advance(this.taskTs, tRows)

    const gRows = B.gatesSince(c, this.runId, this.gateTs)
    const changedG = ChangeFeed.changed(gRows, this.gateSig)
    this.gateTs = ChangeFeed.advance(this.gateTs, gRows)

    for (const t of changedT) events.push(['task', t])
    for (const d of changedD) events.push(['dispatch', d])
    for (const g of changedG) events.push(['gate', g])

    // A coordinator terminal that opened or closed changes no row: the changed set of live terminals does.
    const curRunTs = B.cursor(c).run_ts
    const live = c.live ?? null
    if (events.length || curRunTs !== this.runTs || live !== this.live) {
      this.runTs = curRunTs
      this.live = live
      for (const r of B.runs(c)) {
        const s = sig(r)
        if (this.runSig.get(r.id) !== s) {
          this.runSig.set(r.id, s)
          events.push(['run', r])
        }
      }
    }
    if (this.runId && events.some(([name]) => name !== 'run')) {
      const st = B.stats(c, this.runId)
      const s = statsSig(st)
      if (st && s !== this.statsSig) {
        this.statsSig = s
        events.push(['stats', st])
      }
    }
    return events
  }
}

/** One answer: HTTP status and JSON body. */
export interface Answer {
  status: number
  body: unknown
}

export class LocalReader {
  private sqlite: Sqlite
  private dbPath: () => string
  private sql: Record<SqlName, string>
  private redactor: Redactor | null
  private live: () => LiveTerminals | null
  readonly pollMs: number
  readonly pingMs: number
  private label: string
  private now: () => number
  private db: DatabaseSync | null = null
  private openPath: string | null = null
  private profileCache = new Map<string, [number, B.Json]>()
  private closers = new Set<() => void>()

  constructor(opts: LocalOptions) {
    this.sqlite = opts.sqlite
    this.dbPath = opts.dbPath ?? (() => locateDb())
    this.sql = loadSql()
    this.redactor = opts.redact === false ? null : compileRedact(loadRedact())
    this.live = opts.live ?? (() => null)
    this.pollMs = opts.pollMs ?? POLL_MS
    this.pingMs = opts.pingMs ?? PING_MS
    this.label = opts.label ?? 'This desktop'
    this.now = opts.now ?? Date.now
  }

  /** The database file this source reads (it may not exist yet). */
  path(): string {
    return this.openPath ?? this.dbPath()
  }

  // -- connection

  /** The open connection, or null when orchestration.db does not exist (yet). Throws when it cannot be opened. */
  private conn(): B.Conn | null {
    const path = this.dbPath()
    if (this.db && this.openPath === path && existsSync(path)) return this.connOf(this.db)
    this.closeDb()
    if (!existsSync(path)) return null
    const db = new this.sqlite.DatabaseSync(path, { readOnly: true, timeout: BUSY_TIMEOUT_MS } as ConstructorParameters<typeof DatabaseSync>[1])
    try {
      db.exec('PRAGMA query_only=1')
      // A pure function the profile queries group by; it reads and writes nothing. It cuts titles to 80
      // characters, so secrets are masked before, as in the titles the page compares the patterns with.
      db.function('title_pattern', { deterministic: true }, (t: unknown) =>
        B.titlePattern(this.redactor && typeof t === 'string' ? this.redactor(t) : t))
    } catch (err) {
      db.close()
      throw err
    }
    this.db = db
    this.openPath = path
    return this.connOf(db)
  }

  private connOf(db: DatabaseSync): B.Conn {
    return { db: db as unknown as B.Db, sql: this.sql, redact: this.redactor, live: this.live() }
  }

  private closeDb(): void {
    try {
      this.db?.close()
    } catch {
      /* already closed */
    }
    this.db = null
    this.openPath = null
  }

  /**
   * Runs `fn` in one read transaction. A failed open or query drops the connection, so the next call reopens.
   * Unless `checkSchema` is false (health, which reports the schema itself), `fn` runs only when the database
   * has every column of REQUIRED_COLUMNS, checked in this same transaction (never cached: another connection may
   * have migrated the file since the last request); otherwise it throws a 503 before any data query.
   */
  private read<T>(fn: (c: B.Conn | null) => T, checkSchema = true): T {
    const c = this.conn()
    if (!c) return fn(null)
    const db = this.db!
    db.exec('BEGIN')
    try {
      if (checkSchema) {
        const missing = B.missingColumns(c)
        if (missing.length) throw new HttpError(503, schemaError(missing))
      }
      return fn(c)
    } catch (err) {
      if (!(err instanceof HttpError)) this.closeOnFatal(err)
      throw err
    } finally {
      if (this.db === db && (db as { isTransaction?: boolean }).isTransaction !== false) {
        try {
          db.exec('COMMIT')
        } catch {
          this.closeDb()
        }
      }
    }
  }

  private closeOnFatal(err: unknown): void {
    // "database is locked" / busy: keep the connection, retry next time. Anything else: reopen.
    const msg = String((err as Error)?.message ?? err)
    if (!/locked|busy/i.test(msg)) this.closeDb()
  }

  /** server.resolve_run: 'active' (or empty) is the active run (null when there is none); an unknown id is a 404. */
  private resolveRun(c: B.Conn | null, value: string | null): string | null {
    if (!value || value === 'active') return c ? B.activeRunId(c) : null
    if (!c || B.run(c, value) === null) throw notFound()
    return value
  }

  // -- endpoints

  snapshot(runParam: string, n: number): B.Json {
    return this.read((c) => {
      const runId = this.resolveRun(c, runParam)
      if (!c) {
        return { generated_at: utcNow(), cursor: apiCursor({ message_seq: 0, task_ts: '', dispatch_ts: '', gate_ts: '' }), runs: [], run: null,
          tasks: [], dispatches: [], gates: [], messages: [], stats: null }
      }
      const resolver = new B.Resolver(c)
      const cur = B.cursor(c)
      const found = B.starters(c)
      return {
        generated_at: B.now(c),
        cursor: apiCursor(cur),
        runs: B.runs(c, found),
        run: runId ? B.run(c, runId, found) : null,
        tasks: runId ? B.tasks(c, runId) : [],
        dispatches: runId ? B.dispatches(c, runId) : [],
        gates: runId ? B.gates(c, runId) : [],
        messages: runId ? B.messages(c, runId, { lastN: n, resolver }) : [],
        stats: runId ? B.stats(c, runId) : null
      }
    })
  }

  history(runParam: string | null): B.Json {
    return this.read((c) => {
      let runId: string | null
      if (!runParam || runParam === 'active') {
        runId = c ? B.activeRunId(c) : null
        if (runId === null) throw notFound()
      } else runId = this.resolveRun(c, runParam)
      return { run: B.run(c!, runId!), events: B.history(c!, runId!) }
    })
  }

  profiles(runParam: string, window: number): B.Json {
    return this.read((c) => {
      const runId = this.resolveRun(c, runParam)
      if (runId === null || !c) throw notFound()
      const key = `${runId}\u0000${window}`
      const hit = this.profileCache.get(key)
      if (hit && this.now() - hit[0] < PROFILE_TTL_MS) return hit[1]
      const out = B.profiles(c, runId, window, B.MIN_SAMPLES_DEFAULT)
      if (out === null) throw notFound()
      const [limits, derivedFrom] = B.deriveThresholds({}, out.history)
      const answer = { generated_at: B.now(c), run: runId, thresholds: limits, derived_from: derivedFrom, ...out }
      if (this.profileCache.size >= PROFILE_CACHE_MAX) this.profileCache.clear()
      this.profileCache.set(key, [this.now(), answer])
      return answer
    })
  }

  /** server.health, plus `db_exists` (false: Orca has not run an orchestration yet; not an error here). */
  health(): B.Json {
    const path = this.dbPath()
    const out: B.Json = { ok: true, db: path, read_only: true, schema_ok: false, missing: [] }
    try {
      this.read((c) => {
        if (!c) {
          out.schema_ok = true
          out.db_exists = false
          return
        }
        out.missing = B.missingColumns(c)
        out.schema_ok = !out.missing.length
      }, false)
    } catch (err) {
      out.ok = false
      out.error = String((err as Error)?.message ?? err)
    }
    return out
  }

  sources(): B.Json {
    const h = this.health()
    return { sources: [{ label: this.label, kind: 'local', status: h.ok ? 'live' : 'unreachable', error: h.ok ? null : h.error ?? null, address: null }] }
  }

  /** One GET of a JSON endpoint, as the server answers it (status and body, redacted). */
  answer(path: string, query: URLSearchParams): Answer {
    const q = (k: string) => query.get(k)
    let status = 200
    let body: unknown
    try {
      if (path === '/api/health') body = this.health()
      else if (path === '/api/sources') body = this.sources()
      else if (path === '/api/snapshot') body = this.snapshot(q('run') ?? 'active', intParam(q('messages'), DEFAULT_MESSAGES, 0, MAX_MESSAGES, 'messages'))
      else if (path === '/api/history') body = this.history(q('run'))
      else if (path === '/api/profiles') body = this.profiles(q('run') ?? 'active', intParam(q('window'), B.WINDOW_DEFAULT, 1, B.WINDOW_MAX, 'window'))
      else throw notFound('not found')
    } catch (err) {
      if (err instanceof HttpError) [status, body] = [err.status, { error: err.message }]
      else [status, body] = [503, { error: databaseError(err) }]
    }
    return { status, body: this.redactor ? scrub(body, this.redactor) : body }
  }

  // -- event stream

  private event(name: string, data: unknown): string {
    return `event: ${name}\ndata: ${JSON.stringify(this.redactor ? scrub(data, this.redactor) : data)}\n\n`
  }

  /**
   * GET /api/events: `hello`, then every second the changes (server._stream), and `: ping` every pingMs so
   * the relay's silence watchdog stays quiet. Answers 404 for an unknown run and 400 for a bad `since`.
   */
  events(query: URLSearchParams, signal?: AbortSignal | null): Response {
    const runParam = query.get('run') || 'all'
    const sinceRaw = query.get('since')
    let since: number | null = null
    let feed: ChangeFeed
    try {
      if (sinceRaw !== null && sinceRaw !== '') {
        if (!/^\s*[+-]?[0-9]+\s*$/.test(sinceRaw)) throw new HttpError(400, 'since must be an integer')
        since = parseInt(sinceRaw, 10)
      }
      feed = this.read((c) => new ChangeFeed(c, runParam === 'all' ? null : this.resolveRun(c, runParam), since))
    } catch (err) {
      const [status, error] = err instanceof HttpError ? [err.status, err.message] : [503, databaseError(err)]
      return jsonResponse(status, this.redactor ? scrub({ error }, this.redactor) : { error })
    }
    const encoder = new TextEncoder()
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let lastPing = this.now()
    let pending: ChangeFeed | null = feed
    const stop = () => {
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
      this.closers.delete(close)
      signal?.removeEventListener('abort', close)
    }
    let ctl: ReadableStreamDefaultController<Uint8Array> | null = null
    const close = () => {
      stop()
      try {
        ctl?.close()
      } catch {
        /* already closed or errored */
      }
    }
    const tick = () => {
      if (!ctl) return
      let text = ''
      try {
        const f = pending!
        // A feed that started before the file existed sees its whole content once the file appears.
        text = this.read((c) => (c ? f.poll(c) : [])).map(([name, data]) => this.event(name, data)).join('')
      } catch {
        text = '' // e.g. the database briefly locked during a checkpoint: retry on the next tick
      }
      if (this.now() - lastPing >= this.pingMs) {
        text += ': ping\n\n'
        lastPing = this.now()
      }
      if (text) {
        try {
          ctl.enqueue(encoder.encode(text))
        } catch {
          stop()
        }
      }
    }
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        ctl = controller
        if (signal?.aborted) return close()
        controller.enqueue(encoder.encode(this.event('hello', { cursor: feed.cursor() })))
        signal?.addEventListener('abort', close, { once: true })
        this.closers.add(close)
        pollTimer = setInterval(tick, this.pollMs)
        ;(pollTimer as { unref?: () => void }).unref?.()
      },
      cancel: () => {
        stop()
        pending = null
      }
    })
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' } })
  }

  /** The `fetch` the relay and the compact panel use for this source: `local/api/<endpoint>?<query>`. */
  fetch(input: string, init?: { signal?: AbortSignal | null }): Response {
    const url = new URL(String(input).slice(LOCAL_ADDRESS.length), 'http://local.invalid')
    if (url.pathname === '/api/events') return this.events(url.searchParams, init?.signal)
    const { status, body } = this.answer(url.pathname, url.searchParams)
    return jsonResponse(status, body)
  }

  /** Ends every open event stream and closes the database. */
  close(): void {
    for (const close of [...this.closers]) close()
    this.closeDb()
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}
