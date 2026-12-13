// The compact panel against the board: src/logic.ts is a port of the page's board-logic block, so both run on the
// same rows here (shared/static/index.html, loaded like logic.test.ts does) and must agree. Then what the panel
// draws from it: left-open work folded, open issues instead of raw failures, the run picker in rail order, and
// each worker with its model and run time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import * as C from '../../orca-panel/src/logic.ts'
import { lineage, runBadges, runOptions, sourceTree } from '../../orca-panel/src/lineage.ts'
import { toSnapshot } from '../../orca-panel/src/worker.ts'

const html = readFileSync(new URL('../../orca-panel/shared/static/index.html', import.meta.url), 'utf8')
const cut = (re: RegExp, what: string) => re.exec(html)?.[0] ?? assert.fail(`${what} not found in index.html`)
const ctx = vm.createContext({ Map, Set, Math, Date, JSON, String, Object, Array, Number, isFinite, isNaN })
vm.runInContext([
  cut(/\/\/ board-logic:begin\n[\s\S]*?\/\/ board-logic:end/, 'board-logic'),
  cut(/const shortId = .*/, 'shortId'),
  cut(/const RUN_QUIET_NOTE_S = .*/, 'RUN_QUIET_NOTE_S'),
  cut(/const hrs = .*/, 'hrs'),
  cut(/const RAIL_LABEL = [\s\S]*?\};/, 'RAIL_LABEL'),
  cut(/function stateText\(r, st\) \{[\s\S]*?\n\}/, 'stateText'),
  'this.P = { isRunning, leftOpen, runState, sortRuns, supersededBy, workerSpan, fmtShort, tMs, RAIL_LABEL, stateText, RUN_STATES };'
].join('\n'), ctx)
const P = (ctx as any).P
const plain = (v: unknown) => JSON.parse(JSON.stringify(v))

const T0 = Date.parse('2026-12-13T10:00:00Z')
const H = 3600
/** `s` seconds before T0, in Orca's two formats by turns. */
const ago = (s: number, iso = false) => {
  const t = new Date(T0 - s * 1000).toISOString()
  return iso ? t : t.slice(0, 19).replace('T', ' ')
}

/** A small deterministic generator, so a failure names a case that can be run again. */
function random(seed: number) {
  let x = seed * 2654435761 % 4294967296 || 1
  const next = () => ((x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296)
  return { next, pick: <T>(list: T[]): T => list[Math.floor(next() * list.length)], chance: (p: number) => next() < p }
}

/** Synthetic rows of every shape the rules look at. */
function board(seed: number) {
  const r = random(seed)
  const time = () => r.pick([null, ago(r.next() * 14 * H, r.chance(0.5))])
  const tasks = Array.from({ length: 9 }, (_, i) => ({
    id: `t${i}`, title: r.pick(['Fix build', 'fix build ', 'Docs', null]), display_name: r.pick([null, 'Docs']),
    status: r.pick(['completed', 'failed', 'blocked', 'ready', 'pending', 'dispatched']),
    created_at: time(), completed_at: time(), deps: r.chance(0.4) ? [`t${Math.floor(r.next() * 9)}`] : []
  }))
  const dispatches = Array.from({ length: 8 }, (_, i) => ({
    id: `d${i}`, task_id: `t${Math.floor(r.next() * 9)}`, status: 'dispatched',
    state: r.pick([null, 'starting', 'ready', 'stopping', 'succeeded', 'failed', 'stopped']), presence: r.pick([null, 'working', 'idle']),
    created_at: time(), dispatched_at: time(), completed_at: time(), updated_at: time(), presence_at: time()
  }))
  const gates = Array.from({ length: 2 }, (_, i) => ({
    id: `g${i}`, task_id: r.pick([null, `t${Math.floor(r.next() * 9)}`]), status: r.pick(['pending', 'resolved']), created_at: time(), resolved_at: time()
  }))
  const runs = Array.from({ length: 8 }, (_, i) => ({
    id: r.chance(0.1) ? 'run_legacy_local' : `run_${i}`, objective: r.pick([null, `Run ${i}`, 'A long objective that goes on for more than forty characters']),
    coordinator_handle: r.pick([null, 'term_a', 'term_b', 'orca_session_id:x']), coordinator_handles: r.pick([[], ['term_a'], ['term_c', 'term_b']]),
    created_at: time(), updated_at: time(), last_activity: time(), pending_gates: r.pick([0, 0, 0, 1, 2]), active_workers: r.pick([0, 0, 1, 3]),
    task_counts: r.pick([{}, { completed: 3 }, { completed: 1, failed: 2 }, { blocked: 1, ready: 1 }]),
    open_issues: r.pick([undefined, { failed: 0, blocked: 0 }, { failed: 1, blocked: 0 }]), coordinator_open: r.pick([null, true, false])
  }))
  return { tasks, dispatches, gates, runs }
}

test('left open, run state and order, words and run times are the page\'s, on 400 synthetic boards', () => {
  assert.deepEqual(plain(P.RUN_STATES), [...C.RUN_STATES])
  assert.deepEqual(plain(P.RAIL_LABEL), C.RAIL_LABEL)
  const seen = new Set<string>()
  for (let seed = 1; seed <= 400; seed++) {
    const b = board(seed)
    const byTask = new Map<string, unknown[]>()
    for (const d of b.dispatches) byTask.set(d.task_id, [...(byTask.get(d.task_id) ?? []), d])
    const left = C.leftOpen(b.tasks, b.dispatches, b.gates, T0)
    assert.deepEqual([...left], [...P.leftOpen(b.tasks, byTask, b.gates, T0)].map((e: any) => [...e]), `leftOpen, board ${seed}`)
    const mine = C.sortRuns(b.runs, T0)
    const page = P.sortRuns(b.runs, T0)
    assert.deepEqual(mine.map(({ r, s }) => [r.id, s.state, s.quiet_s, s.failed, s.blocked, C.stateText(r, s)]),
      page.map(({ r, s }: any) => [r.id, s.state, s.quiet_s, s.failed, s.blocked, P.stateText(r, s)]), `sortRuns, board ${seed}`)
    for (const d of b.dispatches) {
      assert.equal(C.isRunning(d), P.isRunning(d))
      const page_s = P.workerSpan(d, T0).run_s
      assert.equal(C.workerSeconds(d, T0), page_s, `run time of ${d.id}, board ${seed}`)
      assert.equal(C.fmtShort(page_s), P.fmtShort(page_s))
    }
    for (const x of left.values()) seen.add(x)
    for (const { s } of mine) seen.add(s.state)
  }
  assert.deepEqual([...seen].sort(), [...C.RUN_STATES, 'redone', 'stale'].filter((x, i, all) => all.indexOf(x) === i).sort(), 'every case came up')
  for (const s of [0, 59.4, 59.6, 60, 3599.9, 3600, 48 * H, null, NaN, -1]) assert.equal(C.fmtShort(s), P.fmtShort(s), String(s))
})

const RAW = {
  generated_at: ago(0),
  runs: [
    { id: 'run_done', objective: 'Old and done', created_at: ago(9 * H), last_activity: ago(8 * H), task_counts: { completed: 2 } },
    { id: 'run_main', objective: 'Main run', created_at: ago(8 * H), last_activity: ago(60), active_workers: 1, coordinator_handles: ['term_m'],
      task_counts: { completed: 2, failed: 3, dispatched: 1, ready: 1 }, open_issues: { failed: 1, blocked: 0 } },
    { id: 'run_gate', objective: 'Waiting run', created_at: ago(7 * H), last_activity: ago(5 * H), pending_gates: 1, task_counts: { blocked: 1 } },
    { id: 'run_gone', objective: 'Left run', created_at: ago(6 * H), last_activity: ago(60), coordinator_open: false, task_counts: { failed: 1 } }
  ],
  tasks: [
    { id: 'ok1', title: 'Ship', status: 'completed', created_at: ago(3 * H) },
    { id: 'old1', title: 'Ship', status: 'failed', created_at: ago(7 * H) },
    { id: 'sub1', parent_id: 'old1', title: 'Detail', status: 'completed', created_at: ago(7 * H) },
    { id: 'old2', title: 'Never again', status: 'ready', created_at: ago(7 * H) },
    { id: 'bad1', title: 'Broke just now', status: 'failed', created_at: ago(1000) },
    { id: 'live1', title: 'Running', status: 'dispatched', created_at: ago(1000) }
  ],
  dispatches: [
    { id: 'w0', task_id: 'ok1', status: 'failed', state: 'failed', dispatched_at: ago(3 * H), completed_at: ago(3 * H - 60) },
    { id: 'w1', task_id: 'ok1', status: 'completed', state: 'succeeded', agent: 'codex', dispatched_at: ago(2 * H), completed_at: ago(2 * H - 600) },
    { id: 'w2', task_id: 'live1', status: 'dispatched', state: 'ready', presence: 'working', agent: 'claude', model: 'claude-opus-5-5', dispatched_at: ago(17 * 60) }
  ]
}
const snapshot = (run = 'run_main') => {
  const s = toSnapshot('local', { ...RAW, run: RAW.runs.find((r) => r.id === run) })
  return s.ok ? s : assert.fail('not ok')
}
const view = (id: string, label: string) => ({ id, label, address: 'local', snapshot: snapshot() })

test('left-open tasks fold with finished ones, counted as the board\'s chip counts them; open work stays', () => {
  const [root] = lineage(snapshot())
  assert.deepEqual(root.children!.map((c) => [c.key, c.label]), [['task:bad1', 'Broke just now'], ['task:live1', 'Running'], ['done:run:run_main', '2 done · 2 left open']])
  const folded = root.children![2].children!
  assert.deepEqual(folded.map((c) => [c.key, c.description]), [['task:ok1', 'completed'], ['task:old1', 'failed · redone later'], ['task:old2', 'ready · left open']],
    'a completed task folds although its first attempt failed')
})

test('a left-open task with a pending gate, a live worker below it or a run started in it stays in view', () => {
  const raw = {
    generated_at: ago(0),
    runs: [{ id: 'r', objective: 'R' }, { id: 'c', objective: 'C', started_by: { run_id: 'r', dispatch_id: 'w', task_id: 'b' } }], run: { id: 'r', objective: 'R' },
    tasks: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, status: 'failed', created_at: ago(9 * H), parent_id: id === 'd' ? 'c' : null })),
    dispatches: [{ id: 'w', task_id: 'b', status: 'failed', state: 'failed', dispatched_at: ago(9 * H), completed_at: ago(8 * H) },
      { id: 'x', task_id: 'd', status: 'dispatched', state: 'ready', dispatched_at: ago(9 * H) }],
    gates: [{ id: 'g', task_id: 'a', question: 'Go?', status: 'pending', created_at: ago(9 * H) }]
  }
  const s = toSnapshot('x', raw)
  if (!s.ok) throw new Error('not ok')
  assert.deepEqual(lineage(s)[0].children!.map((c) => c.key), ['task:a', 'task:b', 'task:c'])
})

test('the badges show where the run stands and its open issues, not every failure it ever had', () => {
  assert.deepEqual(runBadges(snapshot()).map((b) => b.text), ['Running', '2 completed', '1 failed', '1 dispatched', '2 left open', '1 active'])
  assert.deepEqual(runBadges(snapshot('run_gate')).map((b) => b.text).filter((t) => /gate|Needs/.test(t)), ['Needs you', '1 gate open'])
})

test('the run picker lists runs in the rail\'s order with their state, per source when there are several', () => {
  assert.deepEqual(runOptions([view('s1', 'Desktop')]), [
    { value: 'active', label: 'Newest run' },
    { value: 's1~run_gate', label: 'Needs you · Waiting run' },
    { value: 's1~run_main', label: 'Running · Main run' },
    { value: 's1~run_gone', label: 'Ended · Left run' },
    { value: 's1~run_done', label: 'Done · Old and done' }
  ])
  const down = { id: 's3', label: 'Down', address: null, snapshot: { ok: false as const, baseUrl: '', error: 'x' } }
  const two = runOptions([view('s1', 'Desktop'), view('s2', 'Remote'), down])
  assert.equal(two[0].label, 'Newest run of each source')
  assert.equal(two[1].label, 'Desktop · Needs you · Waiting run')
  assert.equal(two[5].value, 's2~run_gate')
  assert.equal(two.length, 9)
})

test('a worker shows agent, model and run time; a live one goes on between two snapshots', () => {
  const worker = (since: number) => sourceTree([view('s1', 'Desktop')], {}, since)[0].children![0].children![1].children![0]
  assert.deepEqual([worker(0).label, worker(0).description], ['claude/opus-5-5 worker', 'dispatched · working · 17m'])
  assert.equal(worker(180).description, 'dispatched · working · 20m')
  const settled = lineage(snapshot(), 7200)[0].children![2].children![0].children!
  assert.deepEqual(settled.map((c) => [c.label, c.description ?? c.children!.map((k) => k.description)]), [['worker', 'failed · 1m'], ['1 done', ['completed · 10m']]],
    'a settled worker keeps its run time')
})
