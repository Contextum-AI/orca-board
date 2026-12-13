// `orca plugin test orca-panel` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { BoardOverview, BoardRun, BoardSnapshot } from './protocol'

const run: BoardRun = {
  id: 'run_a', objective: 'Synthetic run', activeWorkers: 1, pendingGates: 1, lastActivity: null,
  state: 'gate', stateText: '1 gate open', openIssues: { failed: 1, blocked: 0 }, startedBy: null
}
const snapshot: BoardSnapshot = {
  ok: true,
  baseUrl: 'http://127.0.0.1:8519',
  generatedAt: '2026-11-29 10:00:00',
  runs: [run],
  run: { ...run, taskCounts: { dispatched: 1, failed: 2 }, coordinatorHandles: [] },
  tasks: [
    { id: 'task_1', parentId: null, title: 'Build it', status: 'dispatched', deps: [], left: null },
    { id: 'task_2', parentId: null, title: 'Old try', status: 'failed', deps: [], left: 'redone' }
  ],
  dispatches: [{ id: 'ctx_1', taskId: 'task_1', status: 'dispatched', state: 'ready', presence: 'working', agent: 'claude', model: 'claude-opus-5-5',
    runSeconds: 1020, creatorDispatchId: null, lastError: null, handles: [], worktree: null }],
  gates: [{ id: 'gate_1', taskId: 'task_1', question: 'Ship it?', status: 'pending', resolution: null }],
  messages: [{ seq: 3, type: 'status', subject: 'hello', from: 'ctx_1', to: 'coordinator', at: '' }]
}

const overview: BoardOverview = {
  sources: [
    { id: 's1', label: 'Desktop', address: 'http://127.0.0.1:8519', snapshot },
    { id: 's2', label: 'Remote', address: 'https://board.example.ts.net', snapshot: { ok: false, baseUrl: 'https://board.example.ts.net', error: 'board server not reachable at https://board.example.ts.net (fetch failed). Check that an Orca Board server runs there, or change it in Settings → Plugins → Podwatch → Board sources.' } }
  ]
}

test('draws each source, the run lineage and messages, marks an unreachable source, and re-reads on board.changed', async () => {
  let reads = 0
  const host = mockHost({
    requests: {
      'board.snapshot': () => (reads++, overview),
      'board.watch': () => ({ renewed: true }),
      'board.unwatch': () => ({ known: true })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '1 gate open' }))
  assert.ok(view.find({ text: '1 failed' }), 'the open issues, not every failed task')
  assert.ok(view.find({ text: '1 left open' }))
  assert.ok(view.summary().some((line) => line.includes('Remote: board server not reachable')))
  const drawn = JSON.stringify(view.tree())
  for (const text of ['claude/opus-5-5 worker', 'dispatched · working · 17m', 'Desktop · Needs you · Synthetic run']) assert.ok(drawn.includes(text), text)
  await view.post('board.changed', { source: 's1', run: 'active' })
  assert.equal(reads >= 2, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows the address and where to change it when every source is down', async () => {
  const host = mockHost({
    requests: {
      'board.snapshot': () => ({ sources: [{ id: 's1', label: 'This desktop', address: 'http://127.0.0.1:9', snapshot: { ok: false, baseUrl: 'http://127.0.0.1:9', error: 'board server not reachable at http://127.0.0.1:9' } }] }),
      'board.watch': () => ({ renewed: true }),
      'board.unwatch': () => ({ known: true })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Retry' }))
  assert.ok(view.find({ text: 'Change the addresses in Settings → Plugins → Podwatch → Board sources.' }))
  await view.unmount()
})

test('watches under an id of its own and gives the watch back when it closes', async () => {
  const asked: [string, string][] = []
  const host = mockHost({
    requests: {
      'board.snapshot': () => overview,
      'board.watch': ({ viewer }) => (asked.push(['watch', viewer]), { renewed: false }),
      'board.unwatch': ({ viewer }) => (asked.push(['unwatch', viewer]), { known: true })
    }
  })
  for (let i = 0; i < 2; i++) {
    const view = await mount(panel, { host })
    await view.unmount()
  }
  await new Promise((ok) => setTimeout(ok, 5))
  assert.deepEqual(asked.map(([what]) => what), ['watch', 'unwatch', 'watch', 'unwatch'])
  assert.equal(asked[0][1], asked[1][1])
  assert.equal(asked[2][1], asked[3][1])
  assert.notEqual(asked[0][1], asked[2][1])
})
