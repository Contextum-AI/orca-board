// The plugin's own worker: the only part of this plugin that reads board data. For a board server it reads
// the board's HTTP API (docs/reference/api.md); for the built-in local source ("This desktop = local", the
// default) it answers the same API itself from this desktop's orchestration.db, read-only (src/local/). No
// view has another data path to orchestration.db. Orca transpiles this file when it loads.
//
// Two kinds of view ask it for data:
// - the compact components panel (src/panel.tsx): board.snapshot / board.watch / board.unwatch, shaped here;
// - the full board page (shared/static/index.html, a copy of orca_board/static/index.html, as the
//   html panel and the .orcaboard editor): board.get / board.stream.*, relayed as the server sent them (src/relay.ts).
import type { OrcaWorkerApi } from 'orca/worker'
import type { BoardMessage, BoardOverview, BoardRun, BoardSnapshot, BoardSourceView } from './protocol'
import { callerId, DEFAULT_BASE_URL, LOCAL, parseSources, Relay, RelayError, silenceWatch, silent, STREAM_SILENCE_MS, unreachable, type BoardSource, type LocalAvailability, type Target } from './relay.ts'
import { createLocal, detectSqlite, routingFetch, TerminalProbe, type LocalReader, type LocalSupport } from './local/index.ts'
import { leftOpen, runState, sortRuns, stateText, supersededBy, tMs, workerSeconds, type RunState } from './logic.ts'
import { canJump, focusAgent, JumpError, jumpHost, readFocusInput, type FocusAnswer } from './jump.ts'

export { DEFAULT_BASE_URL }
/** The setting that lists the board servers ("Board sources"): one `label = address` per line. */
export const SOURCES_KEY = 'sources'
const MESSAGES = 12
const DEBOUNCE_MS = 400
const RETRY_MS = [1000, 2000, 5000, 10000, 30000]
/** A run picked in the compact panel: `<source id>~<run id>`; "active" means each source's newest run. */
export const RUN_SEP = '~'

type Json = Record<string, any>

/** The sources from the "Board sources" setting (its default when unset). `local` says whether the built-in
 * local source can run here; without it a `local` entry falls back to a board server at DEFAULT_BASE_URL. */
export async function readSources(orca: OrcaWorkerApi, local: LocalAvailability = { available: true }): Promise<BoardSource[]> {
  const settings = (orca as unknown as { settings?: { get(key: string): Promise<unknown> } }).settings
  let value: unknown
  try {
    value = settings ? await settings.get(SOURCES_KEY) : undefined
  } catch {
    value = undefined
  }
  return parseSources(value, local)
}

function refLabel(ref: Json | undefined, fallback: string): string {
  if (!ref) return fallback
  if (ref.kind === 'coordinator') return 'coordinator'
  if (ref.kind === 'dispatch') return String(ref.id)
  return 'unknown'
}

function clip(text: unknown, max: number): string {
  const s = typeof text === 'string' ? text : text == null ? '' : String(text)
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

/** The distinct non-empty strings of a list, in order. */
const strings = (list: unknown[]): string[] => [...new Set(list.filter((v): v is string => typeof v === 'string' && v !== ''))]

/** A run's coordinator terminals, the current one (`coordinator_handle`) first, then the newest bound. */
export function coordinatorHandles(r: Json): string[] {
  return strings([r.coordinator_handle, ...(Array.isArray(r.coordinator_handles) ? [...r.coordinator_handles].reverse() : [])])
}

/**
 * Shapes a /api/snapshot answer into what the panel draws: the runs in the board's rail order with their state,
 * the tasks nobody is on any more marked, each worker with its model and run time. Message bodies are dropped here.
 */
export function toSnapshot(base: string, data: Json): BoardSnapshot {
  // The source's own clock: run states and run times never depend on this machine's.
  const now = tMs(data.generated_at) ?? Date.now()
  const superseded = supersededBy(data.runs)
  const left = leftOpen(data.tasks, data.dispatches, data.gates, now)
  const run = (r: Json, st: RunState = runState(r, now, superseded)): BoardRun => ({
    id: String(r.id),
    objective: clip(r.objective || r.id, 200),
    activeWorkers: Number(r.active_workers) || 0,
    pendingGates: Number(r.pending_gates) || 0,
    lastActivity: r.last_activity ?? null,
    state: st.state,
    stateText: clip(stateText(r, st), 120),
    openIssues: { failed: st.failed, blocked: st.blocked },
    startedBy: r.started_by && r.started_by.run_id != null
      ? { run: String(r.started_by.run_id), dispatch: String(r.started_by.dispatch_id), task: r.started_by.task_id ?? null }
      : null
  })
  const messages: BoardMessage[] = (data.messages ?? []).slice(-MESSAGES).map((m: Json) => ({
    seq: Number(m.sequence),
    type: String(m.type ?? ''),
    subject: clip(m.subject, 160),
    from: refLabel(m.from, String(m.from_handle ?? '')),
    to: refLabel(m.to, String(m.to_handle ?? '')),
    at: String(m.created_at ?? '')
  }))
  return {
    ok: true,
    baseUrl: base,
    generatedAt: String(data.generated_at ?? ''),
    runs: sortRuns(data.runs, now).map(({ r, s }) => run(r, s)),
    run: data.run ? { ...run(data.run), taskCounts: data.run.task_counts ?? {}, coordinatorHandles: coordinatorHandles(data.run) } : null,
    tasks: (data.tasks ?? []).map((t: Json) => ({
      id: String(t.id),
      parentId: t.parent_id ?? null,
      title: clip(t.display_name || t.title || t.id, 200),
      status: String(t.status ?? ''),
      deps: Array.isArray(t.deps) ? t.deps.map(String) : [],
      left: left.get(String(t.id)) ?? null
    })),
    dispatches: (data.dispatches ?? []).map((d: Json) => ({
      id: String(d.id),
      taskId: String(d.task_id ?? ''),
      status: String(d.status ?? ''),
      state: d.state ?? null,
      presence: d.presence ?? null,
      agent: d.agent ?? null,
      model: typeof d.model === 'string' && d.model ? clip(d.model, 80) : null,
      runSeconds: workerSeconds(d, now),
      creatorDispatchId: d.creator_dispatch_id ?? null,
      lastError: d.last_error ? clip(d.last_error, 200) : null,
      handles: strings([d.terminal_handle, d.assignee_handle]),
      worktree: typeof d.worktree_id === 'string' ? d.worktree_id : null
    })),
    gates: (data.gates ?? []).map((g: Json) => ({
      id: String(g.id),
      taskId: g.task_id ?? null,
      question: clip(g.question, 200),
      status: String(g.status ?? ''),
      resolution: g.resolution ? clip(g.resolution, 200) : null
    })),
    messages
  }
}

export async function fetchSnapshot(where: Target, runId: string, fetchFn: typeof fetch = (...args) => fetch(...args)): Promise<BoardSnapshot> {
  const base = where.address
  const url = `${base}/api/snapshot?run=${encodeURIComponent(runId || 'active')}&messages=${MESSAGES}`
  try {
    const res = await fetchFn(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20_000) })
    if (res.status === 404) return { ok: false, baseUrl: base, error: `unknown run ${runId} at ${base}` }
    if (!res.ok) {
      // Only the built-in local source's own error text is shown (a locked or incompatible orchestration.db): it
      // is answered in this worker. A board server's error stays the status and where to change the address, at
      // once, without waiting for (or showing) the body it sends.
      const why = base === LOCAL ? await res.json().then((j: Json) => (typeof j?.error === 'string' ? j.error : ''), () => '') : ''
      return { ok: false, baseUrl: base, error: why ? `${base} answered ${res.status}: ${why}` : `${base} answered ${res.status}; ${where.fix}` }
    }
    return toSnapshot(base, (await res.json()) as Json)
  } catch (err) {
    return { ok: false, baseUrl: base, error: unreachable(where, err) }
  }
}

/** Splits a compact-panel run choice into its source id and run id. */
export function splitRun(choice: string): { source: string | null; run: string } {
  const i = choice.indexOf(RUN_SEP)
  return i > 0 ? { source: choice.slice(0, i), run: choice.slice(i + 1) } : { source: null, run: 'active' }
}

/** One snapshot per source for the compact panel; a source that fails only marks itself. */
export async function fetchOverview(sources: BoardSource[], choice: string, fetchFn?: typeof fetch): Promise<BoardOverview> {
  const picked = splitRun(choice || 'active')
  const views = await Promise.all(sources.map(async (source): Promise<BoardSourceView> => {
    const view = { id: source.id, label: source.label, address: source.address }
    if (!source.address) return { ...view, snapshot: { ok: false, baseUrl: '', error: `${source.label}: ${source.error}` } }
    const run = picked.source === source.id ? picked.run : 'active'
    const where = { address: source.address, label: source.label, fix: 'change it in Settings → Plugins → Podwatch → Board sources' }
    return { ...view, snapshot: await fetchSnapshot(where, run, fetchFn) }
  }))
  return { sources: views }
}

/** Splits an SSE byte stream into event names; data is not needed, a change means re-read. */
export function sseEventNames(buffer: string): { names: string[]; rest: string } {
  const blocks = buffer.split(/\r?\n\r?\n/)
  const rest = blocks.pop() ?? ''
  const names: string[] = []
  for (const block of blocks) {
    let name = 'message'
    let hasField = false
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(':') || line === '') continue
      hasField = true
      if (line.startsWith('event:')) name = line.slice(6).trim()
    }
    if (hasField) names.push(name)
  }
  return { names, rest }
}

const CHANGE_EVENTS = new Set(['message', 'task', 'dispatch', 'gate', 'run'])

/** What a Watcher uses from its surroundings; tests pass fakes. */
export interface WatcherDeps {
  fetch?: typeof fetch
  timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }
}

/** Follows one source's /api/events for the compact panel; a change makes the panel re-read the snapshot. */
export class Watcher {
  private abort: AbortController | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  run = ''
  private orca: OrcaWorkerApi
  private source: BoardSource
  private fetch: typeof fetch
  private timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }

  constructor(orca: OrcaWorkerApi, source: BoardSource, deps: WatcherDeps = {}) {
    this.orca = orca
    this.source = source
    this.fetch = deps.fetch ?? ((...args) => fetch(...args))
    this.timers = deps.timers ?? globalThis
  }

  watch(run: string): void {
    if (this.abort && this.run === run) return
    this.stop()
    this.run = run
    void this.connect(0)
  }

  private async connect(attempt: number): Promise<void> {
    const abort = new AbortController()
    this.abort = abort
    const url = `${this.source.address}/api/events?run=${encodeURIComponent(this.run === 'active' ? 'all' : this.run)}`
    const source = this.source.id
    const where = { address: this.source.address!, label: this.source.label, fix: 'change it in Settings → Plugins → Podwatch → Board sources' }
    // No byte for STREAM_SILENCE_MS (three missed pings): end the stream and reconnect, as after an error.
    let quiet = false
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
    const watch = silenceWatch(STREAM_SILENCE_MS, () => {
      quiet = true
      abort.abort()
      reader?.cancel().catch(() => {})
    }, this.timers)
    try {
      const res = await this.fetch(url, { headers: { accept: 'text/event-stream' }, redirect: 'error', signal: abort.signal })
      if (!res.ok || !res.body) throw Object.assign(new Error(`events answered ${res.status}`), { answered: true })
      this.orca.panels.post('board.stream', { source, connected: true, error: null })
      // The built-in local source connects again after a failure (a locked or incompatible orchestration.db that
      // was fixed): the panel's snapshot still holds the error, and a quiet database may send no change event for
      // a long time, so ask the panel to read it again now.
      if (attempt > 0 && this.source.kind === 'local') this.changed()
      attempt = 0
      reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        watch.touch()
        buffer += decoder.decode(value, { stream: true })
        const { names, rest } = sseEventNames(buffer)
        buffer = rest
        if (names.some((n) => CHANGE_EVENTS.has(n))) this.changed()
      }
      throw new Error('event stream ended')
    } catch (err) {
      if (this.abort !== abort || (abort.signal.aborted && !quiet)) return
      const e = err as Error & { answered?: boolean }
      const message = quiet ? silent(where) : e.answered || e.message === 'event stream ended' ? e.message : unreachable(where, err)
      this.orca.panels.post('board.stream', { source, connected: false, error: message })
      const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]
      this.retry = this.timers.setTimeout(() => void this.connect(attempt + 1), wait)
    } finally {
      watch.stop()
    }
  }

  private changed(): void {
    if (this.timer) return
    this.timer = this.timers.setTimeout(() => {
      this.timer = null
      this.orca.panels.post('board.changed', { source: this.source.id, run: this.run })
    }, DEBOUNCE_MS)
  }

  stop(): void {
    this.abort?.abort()
    this.abort = null
    if (this.timer) this.timers.clearTimeout(this.timer)
    if (this.retry) this.timers.clearTimeout(this.retry)
    this.timer = this.retry = null
  }
}

/** A compact panel that has not asked again for this long is gone (src/panel.tsx asks every 30 s). */
export const WATCH_LEASE_MS = 90_000

/** What Watchers uses from its surroundings; tests pass fakes. */
export interface WatchersDeps extends WatcherDeps {
  now?: () => number
}

/**
 * The compact panels' event watchers, one per source, so one unreachable source never stops the others. They run
 * only while a panel is there: each one is a viewer with a lease, renewed by asking again and given back when the
 * panel closes (unwatch). Without a viewer nothing is followed, so the local source is not polled and Orca's
 * terminals are not listed for it (src/local/terminals.ts).
 */
export class Watchers {
  private byId = new Map<string, Watcher>()
  private viewers = new Map<string, { run: string; until: number }>()
  private expiry: ReturnType<typeof setTimeout> | null = null
  /** Counts the changes of `viewers` and settings: a follow() overtaken by a later one does nothing. */
  private turn = 0
  private orca: OrcaWorkerApi
  private sources: () => Promise<BoardSource[]>
  private deps: WatchersDeps
  private timers: NonNullable<WatcherDeps['timers']>
  private now: () => number

  constructor(orca: OrcaWorkerApi, sources: () => Promise<BoardSource[]>, deps: WatchersDeps = {}) {
    this.orca = orca
    this.sources = sources
    this.deps = deps
    this.timers = deps.timers ?? globalThis
    this.now = deps.now ?? Date.now
  }

  /** `viewer` follows `run` from now on. False when it was not known: it is new, or its lease had run out. */
  async watch(viewer: string, run: string): Promise<boolean> {
    this.expire()
    const before = this.viewers.get(viewer)
    this.viewers.set(viewer, { run, until: this.now() + WATCH_LEASE_MS })
    this.arm()
    if (before?.run !== run) await this.follow()
    return !!before
  }

  unwatch(viewer: string): boolean {
    const known = this.viewers.delete(viewer)
    if (known) void this.follow()
    return known
  }

  /** The Board sources setting changed: follow the new sources, if anyone is there to see them. */
  async restart(): Promise<void> {
    this.expire()
    await this.follow()
  }

  stop(): void {
    this.viewers.clear()
    void this.follow()
  }

  private async follow(): Promise<void> {
    const turn = ++this.turn
    if (!this.viewers.size) {
      if (this.expiry) this.timers.clearTimeout(this.expiry)
      this.expiry = null
      for (const w of this.byId.values()) w.stop()
      this.byId.clear()
      return
    }
    const sources = (await this.sources()).filter((s) => s.address)
    if (turn !== this.turn) return
    const keep = new Set(sources.map((s) => `${s.id}|${s.address}`))
    for (const [key, w] of this.byId) if (!keep.has(key)) (w.stop(), this.byId.delete(key))
    const picked = [...this.viewers.values()].map((v) => splitRun(v.run))
    for (const source of sources) {
      const key = `${source.id}|${source.address}`
      let w = this.byId.get(key)
      if (!w) this.byId.set(key, (w = new Watcher(this.orca, source, this.deps)))
      // Panels that show different runs of a source share one stream of all its runs ("active").
      const runs = new Set(picked.map((p) => (p.source === source.id ? p.run : 'active')))
      w.watch(runs.size === 1 ? [...runs][0] : 'active')
    }
  }

  /** Drops the viewers whose lease ran out; with none left, follow() ends every stream. */
  private expire(): void {
    let gone = false
    for (const [id, v] of this.viewers) if (v.until <= this.now()) gone = this.viewers.delete(id) || gone
    if (gone) void this.follow()
  }

  private arm(): void {
    if (this.expiry) this.timers.clearTimeout(this.expiry)
    this.expiry = null
    if (!this.viewers.size) return
    const next = Math.min(...[...this.viewers.values()].map((v) => v.until))
    this.expiry = this.timers.setTimeout(() => {
      this.expiry = null
      this.expire()
      this.arm()
    }, Math.max(0, next - this.now()))
    ;(this.expiry as { unref?: () => void } | null)?.unref?.()
  }
}

let watchers: Watchers | null = null
let relay: Relay | null = null
let local: LocalReader | null = null

const ID = /^[A-Za-z0-9_.:-]{1,128}$/
const viewerId = (v: unknown): string => (typeof v === 'string' && ID.test(v) ? v : 'panel')

/**
 * The handles of the same agent in this desktop's own copy of a run (the built-in local source), for a run
 * drawn from a board server that this desktop also has: the local copy's terminal is the one this Orca knows.
 * Empty when there is no local source, no such run or no such agent.
 */
export async function localHandles(fetchFn: typeof fetch, sources: BoardSource[], run: string, kind: string, dispatch: string | null): Promise<string[]> {
  if (!sources.some((s) => s.kind === 'local' && s.address)) return []
  try {
    const res = await fetchFn(`local/api/snapshot?run=${encodeURIComponent(run)}&messages=0`, { headers: { accept: 'application/json' } })
    if (!res.ok) return []
    const j = (await res.json()) as Json
    if (kind === 'coordinator') {
      const r = j.run ?? {}
      return String(r.id) === run ? coordinatorHandles(r) : []
    }
    const d = (Array.isArray(j.dispatches) ? j.dispatches : []).find((x: Json) => x && x.id === dispatch)
    return d ? strings([d.terminal_handle, d.assignee_handle]) : []
  } catch {
    return []
  }
}

/**
 * board.focusAgent: what a view knows about an agent in, Orca shown at that agent out (src/jump.ts). The view
 * names the plugin source and the raw run id; for a board server source the local copy's handles go first.
 */
export async function handleFocus(orca: unknown, input: unknown, sources: BoardSource[], fetchFn: typeof fetch): Promise<FocusAnswer> {
  const i = (input ?? {}) as Record<string, unknown>
  const opt = (v: unknown, name: string): string | null => {
    if (v == null || v === '') return null
    if (typeof v !== 'string' || !ID.test(v)) throw new JumpError(`${name} has an unexpected shape`)
    return v
  }
  const sourceId = opt(i.source, 'source')
  const run = opt(i.run, 'run')
  const dispatch = opt(i.dispatch, 'dispatch')
  const source = sources.find((s) => s.id === sourceId)
  const remote = !source || source.kind !== 'local'
  const focus = readFocusInput({ ...i, remote })
  if (remote && run) {
    const mine = await localHandles(fetchFn, sources, run, focus.kind, dispatch)
    focus.handles = [...new Set([...mine, ...focus.handles])].slice(0, 8)
  }
  return focusAgent(jumpHost(orca), focus, (line) => focusLog(orca, line))
}

/**
 * The diagnostic line of each Show in Orca click, written once: with orca.log (which `orca plugin logs
 * contextum-ai.board-panel` prints) when this Orca has it, else console.log. Orca also captures a worker's
 * console output in the same log, so writing to both showed every line twice.
 */
export function focusLog(orca: unknown, line: string): void {
  const log = (orca as { log?: (message: string) => void } | null)?.log
  if (typeof log === 'function') log.call(orca, line)
  else console.log(line)
}

/** Runs a relay call, passing its RelayError code (invalid_params) through to the frame. */
async function guarded<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof RelayError || err instanceof JumpError) throw Object.assign(new Error(err.message), { code: err.code })
    throw err
  }
}

/** What activate() uses from its surroundings; tests pass a stand-in for an Orca without node:sqlite. */
export const deps: { support: () => LocalSupport } = { support: () => detectSqlite() }

export default function activate(orca: OrcaWorkerApi): void {
  // The built-in local source, when this Orca's worker runtime has node:sqlite (Node 24 in Orca's Electron).
  // Which coordinator terminals are open comes from Orca's own terminal list, asked at most twice a minute and
  // only while a view reads the local source (src/local/terminals.ts).
  const probe = new TerminalProbe(jumpHost(orca))
  const made = createLocal(deps.support(), { live: () => probe.live() })
  local = made.reader
  const availability: LocalAvailability = { available: !!made.reader, reason: made.reason }
  if (made.reason) {
    const log = (orca as unknown as { log?: (message: string) => void }).log
    log?.call(orca, `Podwatch: ${made.reason}; a "local" Board sources entry reads the Orca Board server at ${DEFAULT_BASE_URL} instead (start it with uvx orca-board)`)
  }
  const sources = () => readSources(orca, availability)
  const fetchFn = routingFetch(local)
  const w = (watchers = new Watchers(orca, sources, { fetch: fetchFn }))
  // "Show in Orca" is offered only where this Orca lets the worker focus a terminal (src/jump.ts).
  const jump = canJump(jumpHost(orca))
  orca.panels.handle('board.snapshot', async ({ run }) => ({ ...(await fetchOverview(await sources(), run, fetchFn)), jump }))
  orca.panels.handle('board.watch', async ({ viewer, run }) => ({ renewed: await w.watch(viewerId(viewer), run || 'active') }))
  orca.panels.handle('board.unwatch', ({ viewer }) => ({ known: w.unwatch(viewerId(viewer)) }))

  const r = (relay = new Relay({
    fetch: fetchFn,
    sources,
    local: availability,
    post: (event, payload, target) => {
      const post = orca.panels.post as (e: string, p: unknown, o?: { panel: string }) => void
      if (target) post(event, payload, { panel: target })
      else post(event, payload)
    }
  }))
  orca.panels.handle('board.sources', () => guarded(() => r.list()))
  orca.panels.handle('board.canJump', () => ({ jump }))
  orca.panels.handle('board.focusAgent', (input) => guarded(async () => handleFocus(orca, input, await sources(), fetchFn)))
  orca.panels.handle('board.get', (input) => guarded(() => r.get(input)))
  orca.panels.handle('board.get.chunk', (input) => guarded(() => r.chunk(input)))
  orca.panels.handle('board.stream.open', (input, ctx) => guarded(() => r.open(input, callerId(ctx))))
  orca.panels.handle('board.stream.keep', (input) => guarded(() => r.keep(input)))
  orca.panels.handle('board.stream.close', (input) => guarded(() => r.close(input)))

  // A changed "Board sources" setting: re-follow the sources for the panels that are open, and tell every view to start over.
  const settings = (orca as unknown as { settings?: { onDidChange?(fn: (e: { key?: string }) => void): unknown } }).settings
  settings?.onDidChange?.((e) => {
    if (e && e.key && e.key !== SOURCES_KEY) return
    r.failAll('the Board sources setting changed')
    void w.restart()
    orca.panels.post('board.sources.changed', {})
  })
}

export function deactivate(): void {
  watchers?.stop()
  watchers = null
  relay?.stop()
  relay = null
  local?.close()
  local = null
}
