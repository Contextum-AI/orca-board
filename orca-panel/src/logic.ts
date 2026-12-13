// The part of the board page's logic the compact panel needs: which tasks are left open, where a run stands,
// the order of the run list, and how long a worker ran. A port of the board-logic block (and of RAIL_LABEL and
// stateText) in shared/static/index.html, over the rows of /api/snapshot as the API sends them. The rules are
// explained there; tests/plugin/compact.test.ts runs both on the same rows and requires the same results.

type Json = Record<string, any>

const FINAL_STATES = ['succeeded', 'failed', 'stopped', 'abandoned', 'stop_unknown', 'done']
export const LEFT_OPEN_AFTER_S = 6 * 3600
export const STALE_AFTER_S = 6 * 3600
export const ABANDONED_AFTER_S = 12 * 3600
const RUN_QUIET_NOTE_S = 15 * 60
const LEGACY_RUN_ID = 'run_legacy_local'

export const RUN_STATES = ['gate', 'attention', 'running', 'idle', 'stale', 'abandoned', 'ended', 'done'] as const
export type RunStateName = (typeof RUN_STATES)[number]
export const RAIL_LABEL: Record<RunStateName, string> = {
  gate: 'Needs you', attention: 'Needs attention', running: 'Running', idle: 'Quiet',
  stale: 'Stale 6h+', abandoned: 'Stale 12h+', ended: 'Ended', done: 'Done'
}

export interface RunState {
  state: RunStateName
  quiet_s: number | null
  failed: number
  blocked: number
  total: number
  open?: number
  superseded_by?: Json | null
  closed?: boolean
}

const rows = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])

/** Milliseconds of one of Orca's two UTC timestamp formats, or null. */
export function tMs(t: unknown): number | null {
  if (!t) return null
  const s = String(t).replace(' ', 'T')
  const ms = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(String(t)) ? s : s + 'Z').getTime()
  return Number.isNaN(ms) ? null : ms
}

/** Whether a worker runs: presence only counts while its state is not final (Orca leaves it at 'working'). */
export function isRunning(d: { state?: string | null; presence?: string | null }): boolean {
  return d.state === 'starting' || d.state === 'ready' || (d.presence === 'working' && !FINAL_STATES.includes(d.state ?? ''))
}

/** Seconds a worker ran: from its dispatch to its end (its last update once settled), or to `now` while it runs. */
export function workerSeconds(d: Json, now: number): number | null {
  const start = tMs(d.dispatched_at) ?? tMs(d.created_at)
  if (start === null) return null
  const end = isRunning(d) ? now : tMs(d.completed_at) ?? tMs(d.updated_at) ?? now
  return Math.max(0, (end - start) / 1000)
}

/** A short run time: "45s", "12m", "3h 05m", "2d 4h"; '' when there is none. */
export function fmtShort(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s) || s < 0) return ''
  if (s < 60) return `${Math.round(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  const m = Math.floor(Math.round(s) / 60)
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

const titleKey = (t: Json): string =>
  String(t.title || t.display_name || '').replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/^ +| +$/g, '')

/**
 * Tasks Orca still lists as open that nobody is on any more: task id -> 'redone' (a later task with the same
 * title completed) or 'stale' (nothing touched it for LEFT_OPEN_AFTER_S).
 */
export function leftOpen(tasksIn: unknown, dispatchesIn: unknown, gatesIn: unknown, now: number): Map<string, 'redone' | 'stale'> {
  const tasks = new Map(rows(tasksIn).map((t) => [String(t.id), t]))
  const by = (list: Json[]) => {
    const out = new Map<string, Json[]>()
    for (const x of list) if (x.task_id) out.set(String(x.task_id), [...(out.get(String(x.task_id)) ?? []), x])
    return out
  }
  const workersOf = by(rows(dispatchesIn))
  const gatesOf = by(rows(gatesIn))
  const doneAt = new Map<string, number[]>()
  for (const t of tasks.values()) {
    const key = titleKey(t)
    const at = tMs(t.created_at)
    if (t.status === 'completed' && key && at !== null) doneAt.set(key, [...(doneAt.get(key) ?? []), at])
  }
  const found = new Map<string, 'redone' | 'stale'>()
  for (const [id, t] of tasks) {
    if (t.status === 'completed') continue
    const workers = workersOf.get(id) ?? []
    const gates = gatesOf.get(id) ?? []
    if (workers.some(isRunning) || gates.some((g) => g.status === 'pending')) continue
    const made = tMs(t.created_at)
    if (made !== null && (doneAt.get(titleKey(t)) ?? []).some((at) => at > made)) {
      found.set(id, 'redone')
      continue
    }
    const touched = [made, tMs(t.completed_at)]
    for (const d of workers) touched.push(tMs(d.created_at), tMs(d.dispatched_at), tMs(d.completed_at), tMs(d.updated_at), tMs(d.presence_at))
    for (const g of gates) touched.push(tMs(g.created_at), tMs(g.resolved_at))
    const seen = touched.filter((x): x is number => x !== null)
    if (seen.length && (now - Math.max(...seen)) / 1000 > LEFT_OPEN_AFTER_S) found.set(id, 'stale')
  }
  // A task that waits for one that is still open, and not itself left open, stays.
  for (const id of [...found.keys()]) {
    const deps: unknown = tasks.get(id)!.deps
    const waits = Array.isArray(deps) && deps.some((d) => {
      const dep = tasks.get(String(d))
      return dep && dep.status !== 'completed' && !found.has(String(dep.id))
    })
    if (waits) found.delete(id)
  }
  return found
}

/** Run id -> the newest run created after it (same source) that shares a coordinator handle with it. */
export function supersededBy(runs: unknown): Map<string, Json> {
  const list = rows(runs).filter((r) => r.id != null).map((r) => ({
    r,
    at: tMs(r.created_at),
    handles: new Set([r.coordinator_handle, ...(Array.isArray(r.coordinator_handles) ? r.coordinator_handles : [])]
      .filter((h): h is string => typeof h === 'string' && h !== ''))
  }))
  const out = new Map<string, Json>()
  for (const a of list) {
    if (a.at === null || !a.handles.size) continue
    let by: (typeof list)[number] | null = null
    for (const b of list) {
      if (b === a || b.at === null || b.at <= a.at) continue
      if ([...b.handles].some((h) => a.handles.has(h)) && (!by || b.at > by.at!)) by = b
    }
    if (by) out.set(String(a.r.id), by.r)
  }
  return out
}

/** Where a run stands, from its summary row alone. */
export function runState(r: Json, now: number, superseded?: Map<string, Json>): RunState {
  const counts: Json = r.task_counts && typeof r.task_counts === 'object' ? r.task_counts : {}
  const n = (k: string) => Number(counts[k]) || 0
  // Failed and blocked tasks still worth acting on; a board server without open_issues gives the plain counts.
  const open = r.open_issues && typeof r.open_issues === 'object' ? (r.open_issues as Json) : null
  const issue = (k: string) => (open ? Number(open[k]) || 0 : n(k))
  const total = Object.values(counts).reduce((a: number, v) => a + (Number(v) || 0), 0)
  const last = tMs(r.last_activity) ?? tMs(r.updated_at) ?? tMs(r.created_at)
  const quiet = last === null ? null : Math.max(0, (now - last) / 1000)
  const by = superseded?.get(String(r.id)) ?? null
  const closed = r.coordinator_open === false
  const legacy = String(r.id) === LEGACY_RUN_ID
  const out = (state: RunStateName): RunState => ({
    state, quiet_s: quiet, failed: issue('failed'), blocked: issue('blocked'), total,
    ...(state === 'ended' ? { open: total - n('completed'), superseded_by: by, closed } : {})
  })
  if ((Number(r.pending_gates) || 0) > 0) return out('gate')
  if ((Number(r.active_workers) || 0) > 0) return out('running')
  if (total > 0 && n('completed') === total) return out('done')
  if (by || closed || legacy) return out('ended')
  if (quiet === null || quiet > ABANDONED_AFTER_S) return out('abandoned')
  if (quiet > STALE_AFTER_S) return out('stale')
  if (issue('failed') || issue('blocked')) return out('attention')
  return out('idle')
}

/** The runs in the board's rail order: by state, then the most recent activity first. */
export function sortRuns(runs: unknown, now: number): { r: Json; s: RunState }[] {
  const superseded = supersededBy(runs)
  return rows(runs).map((r) => ({ r, s: runState(r, now, superseded) })).sort((a, b) =>
    RUN_STATES.indexOf(a.s.state) - RUN_STATES.indexOf(b.s.state) ||
    ((a.s.quiet_s ?? Infinity) === (b.s.quiet_s ?? Infinity) ? 0 : (a.s.quiet_s ?? Infinity) - (b.s.quiet_s ?? Infinity)) ||
    (String(b.r.id) > String(a.r.id) ? 1 : String(b.r.id) < String(a.r.id) ? -1 : 0))
}

/** The few words beside a run: what it waits on, or how long it has been quiet. */
export function stateText(r: Json, st: RunState): string {
  const ago = fmtShort(st.quiet_s)
  const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`
  switch (st.state) {
    case 'gate':
      return n(Number(r.pending_gates) || 0, 'gate open', 'gates open')
    case 'running':
      return n(Number(r.active_workers) || 0, 'worker', 'workers') + (st.quiet_s !== null && st.quiet_s > RUN_QUIET_NOTE_S ? ` · quiet ${ago}` : '')
    case 'attention':
      return [st.failed && `${st.failed} failed`, st.blocked && `${st.blocked} blocked`].filter(Boolean).join(' · ') + (ago ? ` · ${ago} ago` : '')
    case 'done':
      return ago ? `done ${ago} ago` : 'done'
    case 'ended': {
      const by = st.superseded_by ? String(st.superseded_by.objective || String(st.superseded_by.id).replace(/^[a-z]+_/, '').slice(-6)) : ''
      return `${st.open} open · ` + (by ? `superseded by ${by.length > 40 ? by.slice(0, 39) + '…' : by}` : st.closed ? 'coordinator closed' : 'legacy state')
    }
    default:
      return ago ? `quiet ${ago}` : 'no activity'
  }
}

/** 'claude/opus-5-5' from agent 'claude' and model 'claude-opus-5-5': the agent's name is not repeated. */
export function agentName(agent: string | null, model: string | null): string {
  const short = agent && model && model.startsWith(`${agent}-`) ? model.slice(agent.length + 1) : model
  return [agent, short].filter(Boolean).join('/')
}
