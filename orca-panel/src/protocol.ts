// Podwatch's panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
// The worker is the only part that reads board data: from board servers (the Orca Board server, docs/reference/api.md)
// and, for the built-in local source, from this desktop's orchestration.db (src/local/). No view
// reaches the network or orchestration.db. The full board page (index.html) is plain
// JavaScript and calls the board.get / board.stream.* requests by name.
export {}

/** One run in the run picker. */
export interface BoardRun {
  id: string
  objective: string
  activeWorkers: number
  pendingGates: number
  lastActivity: string | null
  /** Where the run stands, by the board's own rule (src/logic.ts runState), and the few words the run rail shows for it. */
  state: 'gate' | 'attention' | 'running' | 'idle' | 'stale' | 'abandoned' | 'ended' | 'done'
  stateText: string
  /** Failed and blocked tasks still worth acting on (`open_issues`), without the ones left open. */
  openIssues: { failed: number; blocked: number }
  /** The worker in another run of the same source that started this run (docs/reference/api.md), or null. */
  startedBy: { run: string; dispatch: string; task: string | null } | null
}

export interface BoardTask {
  id: string
  parentId: string | null
  title: string
  status: string
  deps: string[]
  /** Nobody is on it any more (src/logic.ts leftOpen): redone by a later task, or untouched for six hours. */
  left: 'redone' | 'stale' | null
}

export interface BoardDispatch {
  id: string
  taskId: string
  status: string
  state: string | null
  presence: string | null
  agent: string | null
  model: string | null
  /** Seconds it ran, up to the snapshot's `generatedAt` while it is live. */
  runSeconds: number | null
  creatorDispatchId: string | null
  lastError: string | null
  /** The worker's terminal handles (`terminal_handle`, `assignee_handle`), for "Show in Orca". */
  handles: string[]
  /** `worktree_id` ("<repo id>::<path>"), for "Show in Orca". */
  worktree: string | null
}

export interface BoardGate {
  id: string
  taskId: string | null
  question: string
  status: string
  resolution: string | null
}

/** A message reduced to its routing and subject; bodies never leave the server. */
export interface BoardMessage {
  seq: number
  type: string
  subject: string
  from: string
  to: string
  at: string
}

export type BoardSnapshot =
  | {
      ok: true
      baseUrl: string
      generatedAt: string
      runs: BoardRun[]
      run: (BoardRun & { taskCounts: Record<string, number>; coordinatorHandles: string[] }) | null
      tasks: BoardTask[]
      dispatches: BoardDispatch[]
      gates: BoardGate[]
      messages: BoardMessage[]
    }
  | { ok: false; baseUrl: string; error: string }

/** One board server from the "Board sources" setting, with what it answered (or why it did not). */
export interface BoardSourceView {
  id: string
  label: string
  /** null when the setting's entry was refused; the snapshot's error says why. */
  address: string | null
  snapshot: BoardSnapshot
}

/** The compact panel's data: every source, each on its own, so one failure never hides the others. */
export interface BoardOverview {
  sources: BoardSourceView[]
  /** Whether this Orca lets the plugin focus a terminal: "Show in Orca" is offered only then. */
  jump?: boolean
}

/** What a view knows about the agent to show (src/jump.ts). */
export interface FocusRequest {
  kind: 'worker' | 'coordinator'
  /** Terminal handles, the most likely first. */
  handles: string[]
  /** The worker's `worktree_id` or worktree path. */
  worktree?: string | null
  /** Its task's title. */
  title?: string | null
  /** The worker's agent (claude, codex, …). */
  agent?: string | null
  /** The plugin source the run was read from, and the run's own (raw) id. */
  source?: string | null
  run?: string | null
  /** The dispatch shown, to find the same worker in this desktop's own copy of the run. */
  dispatch?: string | null
  /** Whether the board shows it as running. */
  live?: boolean | null
}

/** A source as the full board lists it (`board.sources`). */
export interface BoardSourceInfo {
  id: string
  label: string
  /** `local` for the built-in local source (read by the worker, no server). */
  address: string | null
  kind?: 'local'
  /** Why a `local` entry reads http://127.0.0.1:8510 instead (this Orca has no node:sqlite). */
  fallback?: string
  error?: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Every source's board from GET /api/snapshot. `run` is "<source id>~<run id>" or "active". */
    'board.snapshot': { input: { run: string }; output: BoardOverview }
    /**
     * Follows GET /api/events on every source for this panel (`viewer`, an id of its own) and posts board.changed
     * when something moves. A lease: asked again every 30 s, else it ends after 90 s (src/worker.ts Watchers).
     * `renewed` false: the panel was not being followed, so it may have missed changes.
     */
    'board.watch': { input: { viewer: string; run: string }; output: { renewed: boolean } }
    /** The panel closed. With the last one gone the worker follows nothing for the compact panel. */
    'board.unwatch': { input: { viewer: string }; output: { known: boolean } }
    /** Full board: one GET of an allowlisted endpoint (src/relay.ts), relayed as the server sent it. */
    /** The sources from the "Board sources" setting, refused entries included with their error. */
    'board.sources': { input: Record<string, never> | undefined; output: { sources: BoardSourceInfo[]; localAvailable?: boolean } }
    /** Whether this Orca lets the plugin focus a terminal: the views offer "Show in Orca" only then. */
    'board.canJump': { input: Record<string, never> | undefined; output: { jump: boolean } }
    /** "Show in Orca": focus the agent's terminal, or show its workspace, or say why not. */
    'board.focusAgent': { input: FocusRequest; output: { ok: boolean; shown: 'terminal' | 'workspace' | 'none'; message: string } }
    'board.get': {
      input: { path: string; query?: Record<string, string>; source?: string; baseUrl?: string }
      output: { status: number; text: string; more?: { id: string; chunks: number }; error?: string }
    }
    /** Full board: chunk `index` (1-based after the first) of a long board.get answer. */
    'board.get.chunk': { input: { id: string; index: number }; output: { text: string } }
    /** Full board: follow GET /api/events; events arrive as board.sse for this stream id. */
    'board.stream.open': {
      input: { stream: string; run?: string; since?: string; source?: string; boardSource?: string; baseUrl?: string }
      output: { stream: string }
    }
    'board.stream.keep': { input: { stream: string }; output: { alive: boolean } }
    'board.stream.close': { input: { stream: string }; output: { closed: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted (debounced) after the event stream reports a change for the watched run. */
    'board.changed': { source: string; run: string }
    /** Posted when a source's event stream drops or comes back. */
    'board.stream': { source: string; connected: boolean; error: string | null }
    /** The "Board sources" setting changed: views start over. */
    'board.sources.changed': Record<string, never>
    /** Full board: a batch of SSE events for one stream; `error` set means the stream ended. */
    'board.sse': { stream: string; events: { event: string; data: string }[]; error?: string }
  }
}
