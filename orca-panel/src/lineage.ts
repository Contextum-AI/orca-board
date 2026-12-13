// Pure helpers for the panel: no JSX and no Orca imports, so plain Node can test them
// (node --test src/lineage.test.ts) as well as `orca plugin test`.
import { agentName, fmtShort, isRunning, RAIL_LABEL } from './logic.ts'
import type { BoardDispatch, BoardRun, BoardSnapshot, BoardSourceView, BoardTask, FocusRequest } from './protocol'

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export function statusTone(status: string | null | undefined): Tone {
  switch (status) {
    case 'completed':
    case 'succeeded':
    case 'done':
    case 'resolved':
      return 'success'
    case 'failed':
    case 'error':
    case 'abandoned':
      return 'danger'
    case 'blocked':
    case 'pending':
    case 'open':
      return 'warning'
    case 'dispatched':
    case 'running':
    case 'in_progress':
    case 'ready':
    case 'starting':
      return 'accent'
    default:
      return 'neutral'
  }
}

export interface TreeItem {
  key: string
  label: string
  description?: string
  icon?: string
  children?: TreeItem[]
}

/** Runs started from inside a worker, by that worker's dispatch id. */
type Started = Map<string, BoardRun[]>
const NONE: Started = new Map()

/** A run started from inside a worker: a leaf under that worker (the board draws it as a card there). */
function startedItem(r: BoardRun): TreeItem {
  return { key: `subrun:${r.id}`, label: `run: ${r.objective}`, description: `started here · ${r.stateText}`, icon: 'bot' }
}

/** A worker: agent and model, then its status, presence, run time and error. `since`: seconds since the snapshot. */
function workerItem(d: BoardDispatch, children: Map<string, BoardDispatch[]>, started: Started = NONE, since = 0): TreeItem {
  const subs = children.get(d.id) ?? []
  const live = workerLive(d)
  const ran = d.runSeconds === null ? '' : fmtShort(d.runSeconds + (live ? since : 0))
  const name = agentName(d.agent, d.model)
  const item: TreeItem = {
    key: `dispatch:${d.id}`,
    label: name ? `${name} worker` : 'worker',
    // Orca leaves worker_presence at 'working' after a dispatch settles: show presence only while the worker runs.
    description: [d.status, live && d.presence, ran, d.lastError].filter(Boolean).join(' · '),
    icon: d.status === 'failed' ? 'error' : 'agent'
  }
  const kids = foldDone(`dispatch:${d.id}`, subs.map((s) => ({ item: workerItem(s, children, started, since), folds: workerDone(s, children, started) ? { done: 1, left: 0 } : null })))
  const runs = (started.get(d.id) ?? []).map(startedItem)
  if (kids.length || runs.length) item.children = [...runs, ...kids]
  return item
}

/** A dispatch that finished cleanly, runs nothing below it and started no run: folded into its parent's "N done" item. */
function workerDone(d: BoardDispatch, children: Map<string, BoardDispatch[]>, started: Started = NONE): boolean {
  return !workerLive(d) && (d.status === 'completed' || d.state === 'succeeded') && !started.has(d.id) &&
    (children.get(d.id) ?? []).every((s) => workerDone(s, children, started))
}

const DONE_PREFIX = 'done:'

/** What a folded child adds to its parent's chip: finished work, and work left open. */
interface Folds { done: number; left: number }
interface Kid { item: TreeItem; folds: Folds | null }

/**
 * Folds finished children into one collapsed item at the end, as the board folds them into chips: "4 done",
 * "4 done · 2 left open" or "2 left open". Live, failed and open children stay in place.
 */
function foldDone(parentKey: string, kids: Kid[]): TreeItem[] {
  const open = kids.filter((k) => !k.folds).map((k) => k.item)
  const folded = kids.filter((k) => k.folds)
  if (!folded.length) return open
  const done = folded.reduce((n, k) => n + k.folds!.done, 0)
  const left = folded.reduce((n, k) => n + k.folds!.left, 0)
  const label = [done && `${done} done`, left && `${left} left open`].filter(Boolean).join(' · ')
  return [...open, { key: `${DONE_PREFIX}${parentKey}`, label, icon: 'check', children: folded.map((k) => k.item) }]
}

const TASK_ICON: Record<string, string> = { completed: 'check', failed: 'error' }

/**
 * Builds the lineage tree: coordinator → tasks (by parent) → workers (by creator) and gates. `since` is how many
 * seconds ago the snapshot was read, so the run time of a live worker goes on between two snapshots.
 */
export function lineage(snap: Extract<BoardSnapshot, { ok: true }>, since = 0): TreeItem[] {
  if (!snap.run) return []
  const taskIds = new Set(snap.tasks.map((t) => t.id))
  const subtasks = new Map<string, BoardTask[]>()
  const roots: BoardTask[] = []
  for (const t of snap.tasks) {
    if (t.parentId && taskIds.has(t.parentId)) {
      subtasks.set(t.parentId, [...(subtasks.get(t.parentId) ?? []), t])
    } else roots.push(t)
  }
  const dispatchIds = new Set(snap.dispatches.map((d) => d.id))
  const byCreator = new Map<string, BoardDispatch[]>()
  const byTask = new Map<string, BoardDispatch[]>()
  for (const d of snap.dispatches) {
    if (d.creatorDispatchId && dispatchIds.has(d.creatorDispatchId)) {
      byCreator.set(d.creatorDispatchId, [...(byCreator.get(d.creatorDispatchId) ?? []), d])
    } else byTask.set(d.taskId, [...(byTask.get(d.taskId) ?? []), d])
  }
  const started: Started = new Map()
  for (const r of snap.runs) {
    if (r.startedBy && r.startedBy.run === snap.run.id) started.set(r.startedBy.dispatch, [...(started.get(r.startedBy.dispatch) ?? []), r])
  }
  const gatesByTask = new Map<string, typeof snap.gates>()
  const runGates: typeof snap.gates = []
  for (const g of snap.gates) {
    if (g.taskId && taskIds.has(g.taskId)) gatesByTask.set(g.taskId, [...(gatesByTask.get(g.taskId) ?? []), g])
    else runGates.push(g)
  }
  const gateItem = (g: (typeof snap.gates)[number]): TreeItem => ({
    key: `gate:${g.id}`,
    label: `gate: ${g.question}`,
    description: g.resolution ? `${g.status} · ${g.resolution}` : g.status,
    icon: g.status === 'pending' ? 'warning' : 'flag'
  })
  /** Whether nothing runs, waits or was started as a run of its own in a worker's subtree. */
  const settled = (d: BoardDispatch): boolean =>
    !workerLive(d) && !started.has(d.id) && (byCreator.get(d.id) ?? []).every(settled)
  // Finished as the board counts it: completed (an earlier attempt may have failed) or left open, with nobody on
  // it, and everything under it finished too. A pending gate or a run started here keeps it in view.
  const taskDone = (t: BoardTask): boolean =>
    (t.status === 'completed' || t.left !== null) &&
    (byTask.get(t.id) ?? []).every(settled) &&
    (gatesByTask.get(t.id) ?? []).every((g) => g.status !== 'pending') &&
    (subtasks.get(t.id) ?? []).every(taskDone)
  /** The tasks of a finished subtree, as the board's chip counts them. */
  const taskFolds = (t: BoardTask): Folds =>
    (subtasks.get(t.id) ?? []).map(taskFolds)
      .reduce((a, b) => ({ done: a.done + b.done, left: a.left + b.left }), t.left ? { done: 0, left: 1 } : { done: 1, left: 0 })
  const taskKid = (t: BoardTask): Kid => ({ item: taskItem(t), folds: taskDone(t) ? taskFolds(t) : null })
  const taskItem = (t: BoardTask): TreeItem => {
    const kids = foldDone(`task:${t.id}`, [
      ...(byTask.get(t.id) ?? []).map((d): Kid => ({ item: workerItem(d, byCreator, started, since), folds: workerDone(d, byCreator, started) ? { done: 1, left: 0 } : null })),
      ...(gatesByTask.get(t.id) ?? []).map((g): Kid => ({ item: gateItem(g), folds: null })),
      ...(subtasks.get(t.id) ?? []).map(taskKid)
    ])
    const item: TreeItem = {
      key: `task:${t.id}`,
      label: t.title,
      description: t.left ? `${t.status} · ${t.left === 'redone' ? 'redone later' : 'left open'}` : t.status,
      icon: TASK_ICON[t.status] ?? 'blocks'
    }
    if (kids.length) item.children = kids
    return item
  }
  const r = snap.run
  // A run started from inside a worker of another run: that run first, as the board draws it left of the coordinator.
  const from: TreeItem[] = r.startedBy
    ? [{ key: `from:${r.startedBy.run}`, label: `started from: ${snap.runs.find((x) => x.id === r.startedBy!.run)?.objective ?? r.startedBy.run}`,
        description: `worker ${r.startedBy.dispatch}`, icon: 'bot' }]
    : []
  return [
    {
      key: `run:${r.id}`,
      label: r.objective,
      description: `coordinator · ${r.id}`,
      icon: 'bot',
      children: [...from, ...runGates.map(gateItem), ...foldDone(`run:${r.id}`, roots.map(taskKid))]
    }
  ]
}

export function collectKeys(items: TreeItem[]): string[] {
  const keys: string[] = []
  const walk = (list: TreeItem[]) => {
    for (const i of list) {
      // "N done" items start folded, like the board's done chips.
      if (i.children?.length && !i.key.slice(i.key.indexOf('/') + 1).startsWith(DONE_PREFIX)) {
        keys.push(i.key)
        walk(i.children)
      }
    }
  }
  walk(items)
  return keys
}

/** Prefixes every key of a tree, so trees from several sources can share one Tree control. */
export function prefixKeys(items: TreeItem[], prefix: string): TreeItem[] {
  return items.map((i) => ({ ...i, key: `${prefix}/${i.key}`, ...(i.children ? { children: prefixKeys(i.children, prefix) } : {}) }))
}

/**
 * The compact tree for several board sources: one top-level item per source (label, address, live or
 * unreachable), each holding that source's lineage tree.
 */
export function sourceTree(sources: BoardSourceView[], live: Record<string, boolean>, since = 0): TreeItem[] {
  return sources.map((src) => {
    const snap = src.snapshot
    if (!snap.ok) {
      return { key: `source:${src.id}`, label: src.label, description: `unreachable · ${src.address ?? 'address refused'}`, icon: 'error' }
    }
    const state = live[src.id] ? 'live' : 'idle'
    const item: TreeItem = {
      key: `source:${src.id}`,
      label: src.label,
      description: `${state} · ${src.address}${snap.run ? '' : ' · no runs yet'}`,
      icon: 'database'
    }
    const kids = prefixKeys(lineage(snap, since), src.id)
    if (kids.length) item.children = kids
    return item
  })
}

/** Whether a worker is running, by the board page's own rule (index.html isRunning). */
export const workerLive = (d: BoardDispatch): boolean => isRunning(d)

/** The run picker: each source's runs in the board's rail order, with the state each stands in. */
export function runOptions(sources: BoardSourceView[]): { value: string; label: string }[] {
  const ok = sources.flatMap((s) => (s.snapshot.ok ? [{ id: s.id, label: s.label, runs: s.snapshot.runs }] : []))
  return [
    { value: 'active', label: sources.length > 1 ? 'Newest run of each source' : 'Newest run' },
    ...ok.flatMap((s) => s.runs.map((r) => ({
      value: `${s.id}~${r.id}`,
      label: `${sources.length > 1 ? `${s.label} · ` : ''}${RAIL_LABEL[r.state]} · ${r.objective}`
    })))
  ]
}

const STATE_TONE: Record<BoardRun['state'], Tone> = {
  gate: 'warning', attention: 'danger', running: 'success', idle: 'neutral', stale: 'warning', abandoned: 'neutral', ended: 'neutral', done: 'success'
}

/**
 * The badges above the tree for one run: where it stands, then its tasks by status. Failed and blocked are the
 * run's open issues; tasks left open are counted apart, not as failures, as in the board's chips.
 */
export function runBadges(snap: Extract<BoardSnapshot, { ok: true }>): { key: string; text: string; tone: Tone }[] {
  const run = snap.run
  if (!run) return []
  const out: { key: string; text: string; tone: Tone }[] = [{ key: 'state', text: RAIL_LABEL[run.state], tone: STATE_TONE[run.state] }]
  const left = snap.tasks.filter((t) => t.left)
  for (const [status, count] of Object.entries(run.taskCounts)) {
    const n = status === 'failed' || status === 'blocked'
      ? run.openIssues[status]
      : count - left.filter((t) => t.status === status).length
    if (n > 0) out.push({ key: status, text: `${n} ${status}`, tone: statusTone(status) })
  }
  if (left.length) out.push({ key: 'left', text: `${left.length} left open`, tone: 'neutral' })
  out.push({ key: 'active', text: `${run.activeWorkers} active`, tone: 'accent' })
  if (run.pendingGates > 0) out.push({ key: 'gates', text: `${run.pendingGates} ${run.pendingGates === 1 ? 'gate' : 'gates'} open`, tone: 'warning' })
  return out
}

/**
 * "Show in Orca" for a compact tree item: the coordinator (the run item), a worker, or a task (its
 * current worker, else its latest). Null for anything else (a source, a gate, a task never dispatched).
 */
export function focusFor(sources: BoardSourceView[], key: string): FocusRequest | null {
  const slash = key.indexOf('/')
  if (slash <= 0) return null
  const src = sources.find((s) => s.id === key.slice(0, slash))
  const snap = src?.snapshot
  if (!src || !snap || !snap.ok || !snap.run) return null
  const rest = key.slice(slash + 1)
  const colon = rest.indexOf(':')
  const kind = rest.slice(0, colon)
  const id = rest.slice(colon + 1)
  const base = { source: src.id, run: snap.run.id }
  if (kind === 'run') {
    if (!snap.run.coordinatorHandles.length) return null
    return { ...base, kind: 'coordinator', handles: snap.run.coordinatorHandles, live: null }
  }
  let d: BoardDispatch | undefined
  if (kind === 'dispatch') d = snap.dispatches.find((x) => x.id === id)
  // A started run's coordinator is the worker's own terminal: show that worker.
  else if (kind === 'subrun') d = snap.dispatches.find((x) => x.id === snap.runs.find((r) => r.id === id)?.startedBy?.dispatch)
  else if (kind === 'task') {
    const mine = snap.dispatches.filter((x) => x.taskId === id)
    d = mine.find(workerLive) ?? mine[mine.length - 1]
  }
  if (!d || (!d.handles.length && !d.worktree)) return null
  const task = snap.tasks.find((t) => t.id === d!.taskId)
  return { ...base, kind: 'worker', handles: d.handles, worktree: d.worktree, title: task?.title ?? null, agent: d.agent, dispatch: d.id, live: workerLive(d) }
}
