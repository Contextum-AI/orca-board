// `orca plugin test orca-panel` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const snapshot = {
  ok: true,
  baseUrl: 'http://127.0.0.1:8519',
  generatedAt: '2026-11-29 10:00:00',
  runs: [{ id: 'run_a', objective: 'Synthetic run', activeWorkers: 1, pendingGates: 1, lastActivity: null }],
  run: { id: 'run_a', objective: 'Synthetic run', activeWorkers: 1, pendingGates: 1, lastActivity: null, taskCounts: { dispatched: 1 } },
  tasks: [{ id: 'task_1', parentId: null, title: 'Build it', status: 'dispatched', deps: [] }],
  dispatches: [{ id: 'ctx_1', taskId: 'task_1', status: 'dispatched', state: 'ready', presence: 'working', agent: 'claude', creatorDispatchId: null, lastError: null }],
  gates: [{ id: 'gate_1', taskId: 'task_1', question: 'Ship it?', status: 'pending', resolution: null }],
  messages: [{ seq: 3, type: 'status', subject: 'hello', from: 'ctx_1', to: 'coordinator', at: '' }]
}

const overview = {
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
      'board.watch': ({ run }) => ({ watching: run })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '1 gate open' }))
  assert.ok(view.find({ text: 'Remote: board server not reachable' }))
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
      'board.watch': ({ run }) => ({ watching: run })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Retry' }))
  assert.ok(view.find({ text: 'Change the addresses in Settings → Plugins → Podwatch → Board sources.' }))
  await view.unmount()
})
