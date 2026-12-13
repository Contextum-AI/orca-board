// The plugin's reader of Orca's schema: a port of orca_board/board_sql.py (and of thresholds.derive) over
// node:sqlite. The SQL is not here: it is orca_board/sql/*.sql, the same files the Python server runs
// (data.ts). This file adds only what board_sql.py adds around them (run, since and id filters, ORDER BY)
// and shapes rows exactly as it does, so both readers give the same JSON (tests/golden/*.json, checked by
// tests/plugin/local.test.ts). SELECT only; the connection is opened read-only (reader.ts).
import type { SqlName } from './data.ts'
import { capText, redactThenCap, type Redactor } from './redact.ts'
import { coordinatorOpen, type LiveTerminals } from './terminals.ts'

export const BODY_CAP = 4000
const ACTIVE_STATES = ['starting', 'ready', 'stopping']

/** Every column the readers use, checked against `pragma table_info` by /api/health (board_sql.REQUIRED_COLUMNS). */
export const REQUIRED_COLUMNS: Record<string, string[]> = {
  runs: ['id', 'objective', 'coordinator_handle', 'created_at', 'updated_at'],
  run_coordinator_handles: ['run_id', 'terminal_handle', 'first_bound_at'],
  tasks: ['id', 'run_id', 'parent_id', 'task_title', 'display_name', 'spec', 'status', 'deps', 'result', 'created_at', 'completed_at'],
  dispatch_contexts: ['id', 'run_id', 'task_id', 'status', 'assignee_handle', 'creator_dispatch_id', 'retry_of_dispatch_id', 'depth',
    'dispatched_at', 'completed_at', 'created_at'],
  worker_dispatches: ['dispatch_id', 'state', 'stage', 'worktree_id', 'agent_terminal_handle', 'start_options', 'last_error', 'updated_at'],
  worker_dock_facts: ['dispatch_id', 'model'],
  worker_presence: ['dispatch_id', 'presence', 'updated_at'],
  decision_gates: ['id', 'run_id', 'task_id', 'question', 'options', 'status', 'resolution', 'created_at', 'resolved_at'],
  messages: ['id', 'run_id', 'sequence', 'type', 'priority', 'from_handle', 'to_handle', 'thread_id', 'subject', 'body', 'created_at'],
  message_dispatch_provenance: ['message_id', 'dispatch_id', 'task_id']
}

const ORDER_RUNS = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', r.created_at) DESC, r.id DESC"
const ORDER_TASKS = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', t.created_at), t.rowid"
const ORDER_DISPATCHES = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', dc.created_at), dc.rowid"
const ORDER_GATES = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', g.created_at), g.rowid"

export type Row = Record<string, any>
export type Json = Record<string, any>
type Value = string | number | null

/** What this module needs of a node:sqlite DatabaseSync (tests may pass any object with these). */
export interface Db {
  prepare(sql: string): { all(...args: Value[]): Row[]; get(...args: Value[]): Row | undefined }
}

/** One open database and the SQL to run on it. */
export interface Conn {
  db: Db
  sql: Record<SqlName, string>
  /** Masks secrets in a message body before it is cut to BODY_CAP, so the cut never splits one into a visible part. */
  redact?: Redactor | null
  /** The live terminals for `coordinator_open` (terminals.ts); absent or null: unknown. */
  live?: LiveTerminals | null
}

const all = (c: Conn, sql: string, args: Value[] = []): Row[] => c.db.prepare(sql).all(...args)
const one = (c: Conn, sql: string, args: Value[] = []): Row | undefined => c.db.prepare(sql).get(...args)
/** The first column of a row, as board_sql reads `row[0]`. */
const first = (row: Row | undefined): any => (row ? Object.values(row)[0] : undefined)

// ------------------------------------------------------------------------------------------- helpers

/** Python's json.loads with the fallback board_sql._json uses: the value itself when it is not JSON. */
function parseJson(value: unknown): any {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** Python truthiness, for board_sql's `x or default`. */
const truthy = (v: unknown): boolean => !(v === null || v === undefined || v === false || v === 0 || v === '' ||
  (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0))

/** 'YYYY-MM-DD HH:MM:SS.fff' -> 'YYYY-MM-DD HH:MM:SS'. */
const secs = (ts: string | null | undefined): string | null | undefined => (ts ? ts.slice(0, 19) : ts)

/** Python's str < str: code point order (the same as UTF-16 order outside surrogates, which is enough here). */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Python's max() over strings. */
const maxStr = (values: string[]): string => values.reduce((m, v) => (v > m ? v : m))

function runFilter(runId: string | null, alias: string): [string, Value[]] {
  return runId === null ? ['', []] : [` AND ${alias}.run_id = ?`, [runId]]
}

// ------------------------------------------------------------------------------------------- schema

export function missingColumns(c: Conn): string[] {
  const missing: string[] = []
  for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
    const have = new Set(all(c, c.sql.table_columns, [table]).map((r) => r.name))
    if (!have.size) {
      missing.push(table)
      continue
    }
    for (const col of cols) if (!have.has(col)) missing.push(`${table}.${col}`)
  }
  return missing
}

export const now = (c: Conn): string => first(one(c, c.sql.now))

// ------------------------------------------------------------------------------------------- runs

/** Worker handle -> [dispatch id, run id, task id, at][] oldest first (board_sql.starters). */
export type Starters = Map<string, [string, string, string | null, string | null][]>

/** Optional column (board_sql.SESSION_COLUMN): Orca versions without structured sessions lack it. */
const SESSION_COLUMN = ['dispatch_contexts', 'assignee_orca_session_id'] as const

export function starters(c: Conn): Starters {
  const out: Starters = new Map()
  const names: SqlName[] = ['run_starters']
  const [table, column] = SESSION_COLUMN
  if (all(c, c.sql.table_columns, [table]).some((r) => r.name === column)) names.push('run_starters_sessions')
  for (const name of names) {
    for (const r of all(c, c.sql[name])) {
      const list = out.get(r.handle) ?? []
      list.push([r.dispatch_id, r.run_id, r.task_id, r.at])
      out.set(r.handle, list)
    }
  }
  return out
}

/** The worker in another run that started this run, created no later than it (board_sql.started_by), or null. */
export function startedBy(r: Row, found: Starters): Json | null {
  const handles = parseJson(r.coordinator_handles)
  const key: string | null = r.created_key ?? null
  for (const handle of [...(truthy(handles) ? handles : []), r.coordinator_handle]) {
    const rows = handle ? (found.get(handle) ?? []).filter((s) => s[1] !== r.id && (s[3] === null || key === null || s[3] <= key)) : []
    if (rows.length) {
      const [dispatchId, runId, taskId] = rows[rows.length - 1]
      return { run_id: runId, dispatch_id: dispatchId, task_id: taskId }
    }
  }
  return null
}

function shapeRun(c: Conn, r: Row, found: Starters | null = null): Json {
  const handles = parseJson(r.coordinator_handles)
  const counts = parseJson(r.task_counts)
  return {
    id: r.id,
    objective: r.objective,
    coordinator_handle: r.coordinator_handle,
    coordinator_handles: truthy(handles) ? handles : [],
    created_at: r.created_at,
    updated_at: r.updated_at,
    task_counts: truthy(counts) ? counts : {},
    active_workers: r.active_workers,
    pending_gates: r.pending_gates,
    last_activity: secs(r.last_activity),
    open_issues: truthy(parseJson(r.open_issues)) ? parseJson(r.open_issues) : { failed: 0, blocked: 0 },
    started_by: found ? startedBy(r, found) : null,
    coordinator_open: coordinatorOpen({ coordinator_handles: handles, coordinator_handle: r.coordinator_handle }, c.live ?? null)
  }
}

export function runs(c: Conn, found: Starters | null = null): Json[] {
  const rows = all(c, c.sql.run_summary + ORDER_RUNS)
  const have = found ?? starters(c)
  return rows.map((r) => shapeRun(c, r, have))
}

export function run(c: Conn, runId: string, found: Starters | null = null): Json | null {
  const r = one(c, c.sql.run_summary + ' WHERE r.id = ?', [runId])
  return r ? shapeRun(c, r, found ?? starters(c)) : null
}

/** The run with the newest last_activity (then newest created_at); the first such run in runs() order. */
export function activeRunId(c: Conn): string | null {
  const rows = runs(c)
  if (!rows.length) return null
  let best = rows[0]
  const key = (r: Json) => [r.last_activity || '', r.created_at || ''] as const
  for (const r of rows.slice(1)) {
    const [a1, a2] = key(r)
    const [b1, b2] = key(best)
    if (a1 > b1 || (a1 === b1 && a2 > b2)) best = r
  }
  return best.id
}

// ------------------------------------------------------------------------------------------- tasks

function shapeTask(r: Row): Json {
  const deps = parseJson(r.deps)
  return {
    id: r.id,
    run_id: r.run_id,
    parent_id: r.parent_id,
    title: r.task_title,
    display_name: r.display_name,
    status: r.status,
    deps: deps !== null ? deps : [],
    spec: r.spec,
    result: r.result,
    created_at: r.created_at,
    completed_at: r.completed_at
  }
}

export type Changed = [Json, string | null]

function taskRows(c: Conn, runId: string | null, since: string | null, ids: string[] | null): Changed[] {
  let sql = c.sql.tasks
  const args: Value[] = []
  const [f, a] = runFilter(runId, 't')
  sql += f
  args.push(...a)
  if (ids !== null) {
    if (!ids.length) return []
    sql += ' AND t.id IN (SELECT value FROM json_each(?))'
    args.push(JSON.stringify(ids))
  }
  if (since !== null) {
    sql += ' AND change_ts >= ?'
    args.push(since)
  }
  return all(c, sql + ORDER_TASKS, args).map((r) => [shapeTask(r), r.change_ts])
}

export const tasks = (c: Conn, runId: string | null = null, ids: string[] | null = null): Json[] =>
  taskRows(c, runId, null, ids).map(([t]) => t)
export const tasksSince = (c: Conn, runId: string | null, since: string): Changed[] => taskRows(c, runId, since, null)

// ------------------------------------------------------------------------------------------- dispatches

function shapeDispatch(r: Row): Json {
  return {
    id: r.id,
    run_id: r.run_id,
    task_id: r.task_id,
    status: r.status,
    state: r.state,
    stage: r.stage,
    last_error: r.last_error,
    worktree_id: r.worktree_id,
    terminal_handle: r.agent_terminal_handle,
    assignee_handle: r.assignee_handle,
    creator_dispatch_id: r.creator_dispatch_id,
    retry_of_dispatch_id: r.retry_of_dispatch_id,
    depth: r.depth,
    agent: r.agent,
    model: r.model,
    presence: r.presence,
    presence_at: r.presence_at,
    dispatched_at: r.dispatched_at,
    completed_at: r.completed_at,
    created_at: r.created_at,
    updated_at: r.updated_at
  }
}

function dispatchRows(c: Conn, runId: string | null, since: string | null): Changed[] {
  let sql = c.sql.dispatches
  const args: Value[] = []
  const [f, a] = runFilter(runId, 'dc')
  sql += f
  args.push(...a)
  if (since !== null) {
    sql += ' AND change_ts >= ?'
    args.push(since)
  }
  return all(c, sql + ORDER_DISPATCHES, args).map((r) => [shapeDispatch(r), r.change_ts])
}

export const dispatches = (c: Conn, runId: string | null = null): Json[] => dispatchRows(c, runId, null).map(([d]) => d)
export const dispatchesSince = (c: Conn, runId: string | null, since: string): Changed[] => dispatchRows(c, runId, since)

// ------------------------------------------------------------------------------------------- gates

function shapeGate(r: Row): Json {
  const options = parseJson(r.options)
  return {
    id: r.id,
    run_id: r.run_id,
    task_id: r.task_id,
    question: r.question,
    options: options !== null ? options : [],
    status: r.status,
    resolution: r.resolution,
    created_at: r.created_at,
    resolved_at: r.resolved_at
  }
}

function gateRows(c: Conn, runId: string | null, since: string | null): Changed[] {
  let sql = c.sql.gates
  const args: Value[] = []
  const [f, a] = runFilter(runId, 'g')
  sql += f
  args.push(...a)
  if (since !== null) {
    sql += ' AND change_ts >= ?'
    args.push(since)
  }
  return all(c, sql + ORDER_GATES, args).map((r) => [shapeGate(r), r.change_ts])
}

export const gates = (c: Conn, runId: string | null = null): Json[] => gateRows(c, runId, null).map(([g]) => g)
export const gatesSince = (c: Conn, runId: string | null, since: string): Changed[] => gateRows(c, runId, since)

// ------------------------------------------------------------------------------------------- handles

/** Maps message handles to {kind, id} (docs/reference/api.md, Handles), as board_sql.Resolver does. */
export class Resolver {
  private termDispatch = new Map<string, string>()
  private termRun = new Map<string, string | null>()
  private assigneeDispatch = new Map<string, string>()
  private assigneeRun = new Map<string, string | null>()
  private termRuns = new Map<string, Set<string>>()

  constructor(c: Conn) {
    for (const r of all(c, c.sql.resolver_terminals)) {
      const [id, handle, runId] = Object.values(r)
      this.termDispatch.set(handle, id)
      this.termRun.set(handle, runId ?? null)
    }
    for (const r of all(c, c.sql.resolver_assignees)) {
      const [id, handle, runId] = Object.values(r)
      this.assigneeDispatch.set(handle, id)
      this.assigneeRun.set(handle, runId ?? null)
    }
    for (const r of all(c, c.sql.resolver_coordinators)) {
      const [runId, handle] = Object.values(r)
      if (!this.termRuns.has(handle)) this.termRuns.set(handle, new Set())
      this.termRuns.get(handle)!.add(runId)
    }
  }

  resolve(handle: string | null, runId: string | null = null): { kind: string; id: string | null } {
    if (handle && handle.startsWith('run:')) return { kind: 'coordinator', id: handle.slice(4) }
    if (handle && handle.startsWith('dispatch:')) return { kind: 'dispatch', id: handle.slice(9) }
    if (handle && handle.startsWith('term_')) {
      const own = this.termRuns.get(handle)
      // A run started from inside a worker has that worker's terminal as its coordinator: within its own run,
      // the terminal is the coordinator, not the other run's worker; a worker of this very run stays the worker
      // (board_sql.Resolver).
      const mine = this.termDispatch.has(handle) ? this.termRun.get(handle) : this.assigneeRun.get(handle)
      if (own && runId !== null && own.has(runId) && mine !== runId) return { kind: 'coordinator', id: runId }
      if (this.termDispatch.has(handle)) return { kind: 'dispatch', id: this.termDispatch.get(handle)! }
      if (this.assigneeDispatch.has(handle)) return { kind: 'dispatch', id: this.assigneeDispatch.get(handle)! }
      const owners = this.termRuns.get(handle)
      if (owners && owners.size) {
        // One terminal can coordinate several runs: prefer the message's own run.
        const rid = runId !== null && owners.has(runId) ? runId : [...owners].sort(cmp).at(-1)!
        return { kind: 'coordinator', id: rid }
      }
    }
    return { kind: 'unknown', id: handle }
  }
}

// ------------------------------------------------------------------------------------------- messages

function shapeMessage(c: Conn, r: Row, resolver: Resolver): Json {
  // Redact first, then cut: a secret across the cut would leave a start that no pattern recognises.
  const text: string = r.body || ''
  const [body, cut] = c.redact ? redactThenCap(text, BODY_CAP, c.redact) : capText(text, BODY_CAP)
  return {
    id: r.id,
    run_id: r.run_id,
    sequence: r.sequence,
    type: r.type,
    priority: r.priority,
    from_handle: r.from_handle,
    to_handle: r.to_handle,
    from: resolver.resolve(r.from_handle, r.run_id),
    to: resolver.resolve(r.to_handle, r.run_id),
    dispatch_id: r.prov_dispatch_id,
    task_id: r.prov_task_id,
    thread_id: r.thread_id,
    subject: r.subject,
    body,
    body_truncated: cut,
    created_at: r.created_at
  }
}

export function messages(c: Conn, runId: string | null = null, opts: { afterSeq?: number | null; lastN?: number | null; resolver?: Resolver } = {}): Json[] {
  const resolver = opts.resolver ?? new Resolver(c)
  let sql = c.sql.messages
  const args: Value[] = []
  const [f, a] = runFilter(runId, 'm')
  sql += f
  args.push(...a)
  if (opts.afterSeq !== undefined && opts.afterSeq !== null) {
    sql += ' AND m.sequence > ?'
    args.push(opts.afterSeq)
  }
  if (opts.lastN !== undefined && opts.lastN !== null) {
    sql = 'SELECT * FROM (' + sql + ' ORDER BY m.sequence DESC LIMIT ?) ORDER BY sequence'
    args.push(Math.trunc(opts.lastN))
  } else {
    sql += ' ORDER BY m.sequence'
  }
  return all(c, sql, args).map((r) => shapeMessage(c, r, resolver))
}

// ------------------------------------------------------------------------------------------- cursor

export interface Cursor {
  message_seq: number
  task_ts: string
  dispatch_ts: string
  gate_ts: string
  run_ts: string
}

/** Current change cursors: timestamps normalised, '' when empty. run_ts is internal to the change feed. */
export function cursor(c: Conn): Cursor {
  const r = one(c, c.sql.cursor)!
  return {
    message_seq: r.message_seq,
    task_ts: r.task_ts || '',
    dispatch_ts: maxStr([r.dc_ts || '', r.wd_ts || '', r.wp_ts || '']),
    gate_ts: r.gate_ts || '',
    run_ts: r.run_ts || ''
  }
}

export function normTs(c: Conn, value: string | null): string | null {
  if (value === null || value === undefined) return null
  return first(one(c, c.sql.norm_ts, [value])) ?? null
}

// ------------------------------------------------------------------------------------------- history

/** Every event of one run in time order (board_sql.history). */
export function history(c: Conn, runId: string): Json[] {
  const resolver = new Resolver(c)
  const out: [string, number | null, string, string, Json][] = []
  const add = (ts: string | null, kind: string, ref: string, data: Json, seq: number | null = null) => {
    if (ts === null || ts === undefined) return
    const t = normTs(c, ts)
    if (t === null) return
    out.push([t, seq, kind, ref, data])
  }
  for (const t of tasks(c, runId)) {
    add(t.created_at, 'task_created', t.id, t)
    add(t.completed_at, 'task_completed', t.id, t)
  }
  for (const d of dispatches(c, runId)) {
    const started = d.dispatched_at || d.created_at
    add(started, 'dispatch_started', d.id, d)
    if (d.updated_at && d.updated_at !== started) add(d.updated_at, 'dispatch_updated', d.id, d)
  }
  for (const g of gates(c, runId)) {
    add(g.created_at, 'gate_created', g.id, g)
    add(g.resolved_at, 'gate_resolved', g.id, g)
  }
  for (const m of messages(c, runId, { resolver })) add(m.created_at, 'message', m.id, m, m.sequence)
  // By t in whole seconds, then seq (messages keep their sequence order), then the full-precision time.
  out.sort((a, b) => cmp(secs(a[0])!, secs(b[0])!) || (a[1] ?? -1) - (b[1] ?? -1) || cmp(a[0], b[0]))
  return out.map(([t, seq, kind, ref, data]) => ({ t: secs(t), kind, seq, ref, data }))
}

// ------------------------------------------------------------------------------------------- stats

function median(values: (number | null)[]): number | null {
  const vals = values.filter((v): v is number => v !== null && v !== undefined && v >= 0).sort((a, b) => a - b)
  if (!vals.length) return null
  const mid = vals.length >> 1
  return vals.length % 2 ? vals[mid] : Math.floor((vals[mid - 1] + vals[mid]) / 2)
}

const pairs = (rows: Row[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const r of rows) {
    const [k, v] = Object.values(r)
    out[k] = v
  }
  return out
}
const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0)

/** Run totals for the stats strip (board_sql.stats); null when the run is unknown. */
export function stats(c: Conn, runId: string): Json | null {
  const byStatus = pairs(all(c, c.sql.stats_task_status, [runId]))
  const taskDurs = all(c, c.sql.stats_task_durations, [runId]).map(first)
  const workers = all(c, c.sql.stats_workers, [runId])
  const byState: Record<string, number> = {}
  const byAgent: Record<string, number> = {}
  for (const w of workers) {
    const st = w.state || 'unknown'
    byState[st] = (byState[st] ?? 0) + 1
    const ag = w.agent || 'unknown'
    byAgent[ag] = (byAgent[ag] ?? 0) + 1
  }
  const byType = pairs(all(c, c.sql.stats_message_types, [runId]))
  const gateRowsAll = all(c, c.sql.stats_gates, [runId])
  const t = one(c, c.sql.stats_time, [runId])
  if (!t) return null
  // seconds_between is julianday(?1) - julianday(?2), so the placeholders bind as (b, a).
  const between = (a: string | null, b: string | null): number | null => (a && b ? first(one(c, c.sql.seconds_between, [b, a])) : null)
  const active = sum(ACTIVE_STATES.map((s) => byState[s] ?? 0))
  return {
    tasks: { total: sum(Object.values(byStatus)), by_status: byStatus, done: byStatus.completed ?? 0, failed: byStatus.failed ?? 0 },
    workers: {
      total: workers.length, active, by_state: byState, by_agent: byAgent,
      retries: workers.filter((w) => w.retry_of_dispatch_id).length,
      spawned: workers.filter((w) => w.creator_dispatch_id).length
    },
    messages: { total: sum(Object.values(byType)), by_type: byType },
    gates: {
      total: gateRowsAll.length,
      pending: gateRowsAll.filter((g) => g.status === 'pending').length,
      resolved: gateRowsAll.filter((g) => g.status === 'resolved').length,
      median_resolve_s: median(gateRowsAll.filter((g) => g.status === 'resolved').map((g) => g.dur))
    },
    time: {
      started_at: t.created_at,
      last_activity: secs(t.last),
      elapsed_s: between(t.created_at, t.last),
      idle_s: between(t.last, t.now),
      first_dispatch_s: between(t.created_at, t.first_dispatch),
      median_task_s: median(taskDurs),
      median_worker_s: median(workers.map((w) => w.dur))
    }
  }
}

// ------------------------------------------------------------------------------------------- profiles

/**
 * A task title with its numbers taken out (board_sql.title_pattern; the page has the same function): lower
 * case, each run of ASCII digits as '#', white space collapsed, at most 80 characters. Registered as the SQL
 * function title_pattern() on every connection.
 */
export function titlePattern(title: unknown): string | null {
  if (title === null || title === undefined) return null
  const words = String(title).toLowerCase().replace(/[0-9]+/g, '#').split(/\s+/u).filter(Boolean)
  const text = Array.from(words.join(' ')).slice(0, 80).join('')
  return text || null
}

/** Python's round(x, digits) for a float: the nearest, ties (exact in binary) to even. */
export function pyRound(x: number, digits: number): number {
  if (!Number.isFinite(x)) return x
  // 30 more decimals than kept: far finer than the gap between a double and a tie it is not equal to.
  const [int, frac] = Math.abs(x).toFixed(digits + 30).split('.')
  const head = BigInt(int + frac.slice(0, digits))
  const tail = frac.slice(digits)
  const half = '5'.padEnd(tail.length, '0')
  const n = tail > half || (tail === half && head % 2n === 1n) ? head + 1n : head
  const v = Number(n) / 10 ** digits
  return x < 0 ? -v : v
}

const profileSql = (...parts: string[]) => parts.join('\n')

interface Group {
  dispatches: number
  finished: number
  failed: number
  failure_rate: number | null
  samples: number
  median_s: number | null
  p95_s: number | null
  title?: string | null
}

function groups(c: Conn, runId: string, window: number, key: 'agent' | 'pattern', onlyRun = false): Map<string, Group> {
  const sql = profileSql(c.sql.profile_window + ',',
    c.sql.profile_dispatch_rows.replace('{scope}', onlyRun ? ' AND dc.run_id = ?' : ''),
    c.sql.profile_group_stats.replaceAll('{key}', key))
  const args: Value[] = [runId, window, ...(onlyRun ? [runId] : [])]
  const out = new Map<string, Group>()
  for (const r of all(c, sql, args)) {
    const finished = r.finished || 0
    out.set(r.k, {
      dispatches: r.dispatches, finished, failed: r.failed || 0,
      failure_rate: finished ? pyRound((r.failed || 0) / finished, 3) : null,
      samples: r.samples || 0, median_s: r.median_s, p95_s: r.p95_s, title: r.title
    })
  }
  return out
}

function nearestRank(values: (number | null)[], p: number): number | null {
  const vals = values.filter((v): v is number => v !== null && v !== undefined).sort((a, b) => a - b)
  if (!vals.length) return null
  return vals[Math.max(0, Math.ceil((p * vals.length) / 100) - 1)]
}

const withoutTitle = (g: Group): Json => {
  const { title: _title, ...rest } = g
  return rest
}

/** Agent profiles, slowest task kinds and the history figures of `runId` (board_sql.profiles); null when unknown. */
export function profiles(c: Conn, runId: string, window = 20, minSamples = 5, slowest = 10): Json | null {
  if (one(c, c.sql.run_exists, [runId]) === undefined) return null
  const win = all(c, profileSql(c.sql.profile_window, c.sql.profile_window_runs), [runId, window])

  const agentsAll = groups(c, runId, window, 'agent')
  const agentsRun = groups(c, runId, window, 'agent', true)
  const agents = [...agentsAll.entries()]
    .sort((a, b) => b[1].dispatches - a[1].dispatches || cmp(a[0], b[0]))
    .map(([name, row]) => {
      const cur = agentsRun.get(name)
      return { ...withoutTitle(row), agent: name, run: cur ? withoutTitle(cur) : null }
    })

  const patterns = groups(c, runId, window, 'pattern')
  const ranked = [...patterns.entries()].filter(([, v]) => v.p95_s !== null && v.p95_s !== undefined)
    .sort((a, b) => b[1].p95_s! - a[1].p95_s! || b[1].samples - a[1].samples || cmp(a[0], b[0]))
  const slow = ranked.slice(0, slowest).map(([k, v]) => ({
    pattern: k, example: v.title, dispatches: v.dispatches, failed: v.failed, samples: v.samples, median_s: v.median_s, p95_s: v.p95_s
  }))

  const fan = all(c, profileSql(c.sql.profile_window, c.sql.profile_fanout), [runId, window, runId])
  const widths = fan.map((f) => Math.max(f.tasks_wide || 0, f.spawn_wide || 0))
  const depths = fan.map((f) => f.deepest || 0)
  const gaps = all(c, profileSql(c.sql.profile_window, c.sql.profile_heartbeat_gaps), [runId, window])
    .map(first).filter((g) => g !== null && g !== undefined && g >= 0)
  const heartbeats = Number(first(one(c, profileSql(c.sql.profile_window, c.sql.profile_heartbeat_count), [runId, window]))) || 0

  const baseline = (m: Map<string, Group>) => {
    const out: Record<string, { samples: number; p95_s: number | null }> = {}
    for (const [k, v] of m) if (v.samples >= minSamples) out[k] = { samples: v.samples, p95_s: v.p95_s }
    return out
  }
  return {
    window: { kind: 'runs', runs: window, included: win.length, from: win.length ? win[0].created_at : null, to: win.length ? win.at(-1)!.created_at : null },
    agents,
    slowest: slow,
    baselines: { agent: baseline(agentsAll), pattern: baseline(patterns) },
    history: {
      earlier_runs: fan.length,
      fanout_p95: nearestRank(widths, 95), depth_p95: nearestRank(depths, 95),
      heartbeat_gaps: gaps.length, heartbeat_p95_s: nearestRank(gaps, 95),
      heartbeats
    }
  }
}

// ------------------------------------------------------------------------------------------- thresholds
// orca_board/thresholds.py: the local source has no --threshold, so every value is derived or a default.

/** name -> [API key, default, lowest, highest] (thresholds.NAMES, same order). */
export const THRESHOLDS: [string, number | null, number, number][] = [
  ['stalled_s', null, 30, 86400],
  ['gate_wait_s', 600, 30, 7 * 86400],
  ['retry_storm', 3, 1, 100],
  ['fanout_children', null, 2, 10000],
  ['fanout_depth', null, 1, 100],
  ['long_running_min_samples', 5, 2, 1000],
  ['window_runs', 20, 1, 200]
]
export const WINDOW_DEFAULT = 20
export const WINDOW_MAX = 200
export const MIN_SAMPLES_DEFAULT = 5

export function deriveThresholds(configured: Record<string, number>, history: Json | null): [Json, Json] {
  const h = history || {}
  const out: Json = {}
  const src: Json = {}
  const put = (key: string, value: number, how: string) => ((out[key] = value), (src[key] = how))
  for (const [key, dflt] of THRESHOLDS) {
    if (key in configured) put(key, configured[key], 'configured')
    else if (dflt !== null) put(key, dflt, 'default')
  }
  if (!('stalled_s' in out)) {
    const p95 = h.heartbeat_p95_s
    if (p95 !== null && p95 !== undefined && (h.heartbeat_gaps ?? 0) >= 5) put('stalled_s', Math.max(60, Math.min(3600, 3 * p95)), 'heartbeats')
    else if (h.heartbeats === 0) put('stalled_s', 1800, 'no-heartbeats')
    else put('stalled_s', 300, 'default')
  }
  const enough = (h.earlier_runs ?? 0) >= 5
  if (!('fanout_children' in out)) {
    if (enough && h.fanout_p95 !== null && h.fanout_p95 !== undefined) put('fanout_children', Math.max(5, h.fanout_p95), 'history')
    else put('fanout_children', 12, 'default')
  }
  if (!('fanout_depth' in out)) {
    if (enough && h.depth_p95 !== null && h.depth_p95 !== undefined) put('fanout_depth', Math.max(2, h.depth_p95), 'history')
    else put('fanout_depth', 3, 'default')
  }
  out.long_running_percentile = 95
  return [out, src]
}
