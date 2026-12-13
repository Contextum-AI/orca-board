// "Show in Orca": bring Orca to an agent the board shows (a worker or the coordinator), with its workspace
// shown and its terminal focused. The views ask the worker with `board.focusAgent`, since the host methods
// it needs (terminal.focus, workspace.open, workspace.list, terminal.list) are offered to workers only.
//
// What the board knows about an agent is its terminal handle (`terminal_handle` / `assignee_handle` of a
// dispatch, `coordinator_handle(s)` of a run), the worker's worktree (`worktree_id`, "<repo id>::<path>")
// and its task title. In order, focusAgent tries:
//   1. terminal.focus with each handle as it is;
//   2. the workspaces whose path is the worktree's (workspace.list), and in each one the terminal
//      (terminal.list) whose id is the handle, or carries the same terminal uuid (a host prefix), or
//      whose title names the task, then terminal.focus on it;
//   3. workspace.open on the first matched workspace;
//   4. else a message for the view: the terminal is closed, or the agent is not found in this Orca.
// For a run read from a board server (another Orca), workspaces on ssh: and runtime: hosts are tried
// first; for the local source, this machine's. Nothing here reads board data: the caller passes it.

/** The host methods focusAgent uses. terminal.focus is the one a view needs to offer the action at all. */
export const JUMP_METHODS = ['terminal.focus', 'terminal.list', 'workspace.list', 'workspace.open'] as const

export interface JumpHost {
  has?(name: string): boolean
  call(name: string, params: unknown): Promise<any>
}

/** The `orca.host` of a worker, or null on an Orca without the host API. */
export function jumpHost(orca: unknown): JumpHost | null {
  const host = (orca as { host?: JumpHost } | null)?.host
  return host && typeof host.call === 'function' ? host : null
}

const offers = (host: JumpHost | null, name: string): boolean => {
  if (!host) return false
  try {
    return typeof host.has === 'function' ? host.has(name) === true : false
  } catch {
    return false
  }
}

/** Whether this Orca lets the plugin's worker focus a terminal: the views show "Show in Orca" only then. */
export function canJump(host: JumpHost | null): boolean {
  return offers(host, 'terminal.focus')
}

export interface FocusInput {
  kind: 'worker' | 'coordinator'
  /** Terminal handles in the order to try (the local copy's first for a run on several sources). */
  handles: string[]
  /** The worker's worktree: its `worktree_id` ("<repo id>::<path>") or the path alone. */
  worktree: string | null
  /** The task's title, to recognise its terminal by title. */
  title: string | null
  /** The worker's agent (claude, codex, …), to recognise its terminal by title when the task title does not. */
  agent?: string | null
  /** The plugin source the run was read from; `remote` when it is a board server (another Orca). */
  remote: boolean
  /** Whether the board shows the agent as running; only changes the message when nothing is found. */
  live: boolean | null
}

export interface FocusAnswer {
  ok: boolean
  /** How far it got: the terminal focused, only its workspace shown, or nothing. */
  shown: 'terminal' | 'workspace' | 'none'
  message: string
}

const HANDLE = /^[A-Za-z0-9_.:@\/-]{1,200}$/
const MAX_HANDLES = 8
const MAX_PATH = 2048
const MAX_TITLE = 300

export class JumpError extends Error {
  code = 'invalid_params'
}

/** Checks what a view sent; anything off the shape is refused, never guessed at. */
export function readFocusInput(input: unknown): FocusInput {
  const i = (input ?? {}) as Record<string, unknown>
  if (i.kind !== 'worker' && i.kind !== 'coordinator') throw new JumpError('kind must be worker or coordinator')
  const raw = i.handles === undefined ? [] : i.handles
  if (!Array.isArray(raw) || raw.length > MAX_HANDLES) throw new JumpError(`handles must be a list of at most ${MAX_HANDLES}`)
  const handles: string[] = []
  for (const h of raw) {
    if (typeof h !== 'string' || !HANDLE.test(h)) throw new JumpError('a terminal handle has an unexpected shape')
    if (!handles.includes(h)) handles.push(h)
  }
  const text = (v: unknown, max: number, name: string): string | null => {
    if (v == null || v === '') return null
    if (typeof v !== 'string' || v.length > max || /[\u0000-\u001f\u007f]/.test(v)) throw new JumpError(`${name} has an unexpected shape`)
    return v
  }
  const worktree = text(i.worktree, MAX_PATH, 'worktree')
  const title = text(i.title, MAX_TITLE, 'title')
  const agent = text(i.agent, 40, 'agent')
  if (i.remote !== undefined && typeof i.remote !== 'boolean') throw new JumpError('remote must be true or false')
  if (i.live !== undefined && i.live !== null && typeof i.live !== 'boolean') throw new JumpError('live must be true or false')
  if (!handles.length && !worktree) throw new JumpError('nothing to find: no terminal handle and no worktree')
  return { kind: i.kind, handles, worktree, title, agent, remote: i.remote === true, live: typeof i.live === 'boolean' ? i.live : null }
}

/** The path part of a `worktree_id` ("<repo id>::<path>"), or the value itself. */
export function worktreePath(worktree: string | null): string | null {
  if (!worktree) return null
  const i = worktree.indexOf('::')
  const path = (i >= 0 ? worktree.slice(i + 2) : worktree).trim()
  return path || null
}

/**
 * A path as compared: the part after "::" when it is a workspace id ("<repo id>::<abs path>"), forward slashes,
 * no trailing slash, the drive letter in lower case, and a whole Windows path (drive letter or backslashes)
 * in lower case.
 */
export function normPath(p: string): string {
  let s = (worktreePath(p) ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:(\/|$)/.test(s) || p.includes('\\')) s = s.toLowerCase()
  return s
}

export function samePath(a: string, b: string): boolean {
  const x = normPath(a)
  return !!x && x === normPath(b)
}

/** The last segment of a path ("catalogue-api" of "/w/catalogue-api/"). */
export function lastSegment(p: string): string {
  return normPath(p).split('/').filter(Boolean).pop() ?? ''
}

/**
 * How well a workspace.list row matches the worker's worktree: 0 its id is the dispatch's `worktree_id`,
 * 1 its path (or the path in its id) is the worktree path, 2 its path ends with the worktree's absolute path
 * (a host prefix in front of it), or null for no match.
 */
export function rowMatch(row: { id: string; path: string }, worktree: string): 0 | 1 | 2 | null {
  if (row.id === worktree) return 0
  const want = normPath(worktree)
  if (!want) return null
  if (samePath(row.path, want) || (row.id.includes('::') && samePath(row.id, want))) return 1
  const got = normPath(row.path)
  if (want.startsWith('/') && want.split('/').length > 2 && got.length > want.length && got.endsWith(want)) return 2
  return null
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
/** The terminal uuid in a terminal id or handle (which may carry a host prefix), or ''. */
export const uuidOf = (s: string) => (UUID.exec(s)?.[0] ?? '').toLowerCase()

/** Whether a terminal id Orca lists is one of the handles: the same id, or the same terminal uuid. */
export function sameTerminal(id: string, handle: string): boolean {
  if (id === handle) return true
  const u = uuidOf(handle)
  return !!u && uuidOf(id) === u
}

const isRemoteHost = (hostId: unknown) => typeof hostId === 'string' && /^(ssh|runtime):/.test(hostId)

interface Workspace { id: string; path: string; hostId: string | null }

const codeOf = (err: unknown) => String((err as { code?: unknown })?.code ?? '')

/** Errors that mean the access is missing or not approved yet: said as such, not as "not found". */
const ACCESS = new Set(['capability_denied', 'consent_required'])
export const NEEDS_ACCESS = 'Podwatch needs its new access for this: approve it in Settings → Plugins → Podwatch'
export const DESKTOP_ONLY = 'Only the Orca desktop app can show a terminal'
export const CLOSED = "This agent's terminal is closed"
export const NOT_FOUND = 'Not found in this Orca'
export const NOT_CONNECTED = "This agent runs on an Orca this app isn't connected to"
/**
 * Plugin host calls reach the desktop app's own runtime only. A window attached as a whole to a remote Orca
 * runtime leaves that runtime with no workspaces (workspace.list is empty) and the board's handles unknown
 * (terminal_handle_stale): Orca's plugin API cannot reach the remote runtime's terminals (as of Orca 1.4.x).
 */
export const REMOTE_RUNTIME = "Orca can't show this agent from here: this window is attached to a remote Orca runtime, and Orca doesn't let plugins reach that runtime's terminals yet"

/**
 * Which of a workspace's terminals (as `terminal.list` gives them) is the agent's: one whose id is a handle or
 * carries the handle's terminal uuid; else, in the worker's own worktree, the only one whose title names the
 * task, else the only one whose title names the agent (claude, codex, …), else the only terminal there.
 */
export function pickTerminal(terms: { id: string; title?: string }[], input: Pick<FocusInput, 'handles' | 'title' | 'agent' | 'kind'>, inWorktree: boolean): { id: string | null; pick: string } {
  const byId = terms.find((t) => input.handles.some((handle) => sameTerminal(t.id, handle)))
  if (byId) return { id: byId.id, pick: 'handle' }
  if (!inWorktree) return { id: null, pick: '' }
  const only = (needle: string) => {
    const n = needle.trim().toLowerCase()
    if (n.length < 3) return null
    const hits = terms.filter((t) => typeof t.title === 'string' && t.title.toLowerCase().includes(n))
    return hits.length === 1 ? hits[0].id : null
  }
  const byTitle = input.title ? only(input.title) : null
  if (byTitle) return { id: byTitle, pick: 'task title' }
  const byAgent = input.agent ? only(input.agent) : null
  if (byAgent) return { id: byAgent, pick: 'agent title' }
  if (input.kind === 'worker' && terms.length === 1) return { id: terms[0].id, pick: 'only terminal' }
  return { id: null, pick: '' }
}

export const FINISHED = 'This agent has finished; its workspace and terminal are gone'
/** Workspaces whose terminals are searched for the handle when the board knows no worktree (the coordinator). */
export const SCAN_WORKSPACES = 30

/**
 * Brings Orca to the agent. Never throws for what the host answers: the answer says what happened. `log`
 * gets one line per call, "[podwatch] focusAgent {json}", with what was tried and what the host answered
 * (handles and their terminal.focus results, workspace.list counts, host ids and near matches, the
 * matched workspaces' terminals): what the owner's plugin log shows to tell why a jump missed.
 */
export async function focusAgent(host: JumpHost | null, input: FocusInput, log?: (line: string) => void): Promise<FocusAnswer> {
  const diag: Record<string, unknown> = {
    kind: input.kind, remote: input.remote, live: input.live, handles: input.handles, worktree: input.worktree, focus: [] as unknown[]
  }
  const done = (shown: FocusAnswer['shown'], message: string): FocusAnswer => {
    const answer = { ok: shown !== 'none', shown, message }
    diag.answer = message
    try {
      log?.(`[podwatch] focusAgent ${JSON.stringify(diag)}`)
    } catch {
      /* a log that fails never stops the jump */
    }
    return answer
  }
  const who = input.kind === 'coordinator' ? 'the coordinator' : 'this worker'
  if (!canJump(host)) return done('none', 'This Orca cannot show a terminal for a plugin; update Orca')
  const h = host as JumpHost
  let access = false
  let desktopOnly = false
  let movedNot = false
  const call = async (name: string, params: unknown, note?: (r: string) => void): Promise<any> => {
    try {
      return await h.call(name, params)
    } catch (err) {
      const code = codeOf(err)
      if (ACCESS.has(code)) access = true
      else if (code === 'not_permitted') desktopOnly = true
      note?.(`error:${code || 'unknown'}`)
      return null
    }
  }
  const focus = async (terminalId: string): Promise<boolean> => {
    let result = ''
    const r = await call('terminal.focus', { terminalId }, (e) => (result = e))
    if (r && r.focused === true) result = 'focused'
    else if (r && r.focused === false) (result = 'not_focused'), (movedNot = true)
    else if (!result) result = 'no_answer'
    ;(diag.focus as unknown[]).push({ id: terminalId, result })
    return result === 'focused'
  }

  // 1. The handles as the board has them.
  for (const handle of input.handles) {
    if (await focus(handle)) return done('terminal', `Showing ${who} in Orca`)
    if (access) return done('none', NEEDS_ACCESS)
  }

  // 2. The workspace of its worktree, and the terminal in it.
  const worktree = input.worktree
  let all: Workspace[] = []
  let matched: Workspace[] = []
  let listedOk = false
  if (offers(h, 'workspace.list')) {
    let listError = ''
    const listed = await call('workspace.list', {}, (e) => (listError = e))
    listedOk = Array.isArray(listed?.workspaces)
    all = (Array.isArray(listed?.workspaces) ? listed.workspaces : [])
      .filter((w: any) => w && typeof w.id === 'string' && typeof w.path === 'string')
      .map((w: any) => ({ id: w.id, path: w.path, hostId: typeof w.hostId === 'string' ? w.hostId : null }))
    const tail = worktree ? lastSegment(worktree) : ''
    diag.workspaces = {
      ...(listError ? { error: listError } : {}),
      total: all.length,
      truncated: listed?.truncated === true,
      hostIds: [...new Set(all.map((w) => w.hostId))],
      near: tail ? all.filter((w) => lastSegment(w.path) === tail || lastSegment(w.id) === tail).slice(0, 5) : []
    }
    if (worktree) {
      // A run from another Orca: its workspaces as this Orca reaches them (ssh:, runtime:) first.
      const side = (w: Workspace) => (isRemoteHost(w.hostId) === input.remote ? 0 : 1)
      matched = all
        .map((w) => ({ w, m: rowMatch(w, worktree) }))
        .filter((x) => x.m !== null)
        .sort((a, b) => a.m! - b.m! || side(a.w) - side(b.w))
        .map((x) => x.w)
      diag.matched = matched.map((w) => ({ id: w.id, path: w.path, hostId: w.hostId }))
    }
  } else diag.workspaces = { offered: false }
  if (access) return done('none', NEEDS_ACCESS)

  const terminalsSeen: unknown[] = []
  /**
   * The agent's terminal in one workspace, from the ids Orca itself lists there (a desktop attached to another
   * runtime knows that runtime's terminals by handles of its own): `pick` says why.
   */
  const findIn = async (ws: Workspace, inWorktree: boolean): Promise<string | null> => {
    const listed = await call('terminal.list', { workspaceId: ws.id })
    const terms: { id: string; title?: string }[] = (Array.isArray(listed?.terminals) ? listed.terminals : [])
      .filter((t: any) => t && typeof t.id === 'string')
    const seen: Record<string, unknown> = { workspace: ws.id, terminals: terms.slice(0, 10).map((t) => ({ id: t.id, title: t.title ?? null })) }
    if (terminalsSeen.length < 10) terminalsSeen.push(seen)
    const { id, pick } = pickTerminal(terms, input, inWorktree)
    if (id) seen.pick = pick
    return id
  }
  if (matched.length && offers(h, 'terminal.list')) {
    for (const ws of matched) {
      const id = await findIn(ws, true)
      // A handle already tried as it is would answer the same again.
      if (id && !input.handles.includes(id) && (await focus(id))) return (diag.terminals = terminalsSeen), done('terminal', `Showing ${who} in Orca`)
    }
  } else if (!worktree && input.handles.some((x) => uuidOf(x)) && all.length && offers(h, 'terminal.list')) {
    // No worktree (the coordinator): look for its terminal uuid in the workspaces, the kind of host that fits
    // the run's source first. Only by the uuid: a title or a single terminal says nothing outside its worktree.
    const side = (w: Workspace) => (isRemoteHost(w.hostId) === input.remote ? 0 : 1)
    const scan = [...all].sort((a, b) => side(a) - side(b)).slice(0, SCAN_WORKSPACES)
    diag.scanned = scan.length
    for (const ws of scan) {
      const id = await findIn(ws, false)
      if (id) {
        matched = [ws]
        if (!input.handles.includes(id) && (await focus(id))) return (diag.terminals = terminalsSeen), done('terminal', `Showing ${who} in Orca`)
        break
      }
    }
  }
  if (terminalsSeen.length) diag.terminals = terminalsSeen
  if (access) return done('none', NEEDS_ACCESS)

  // 3. Its workspace, without the terminal.
  if (matched.length && offers(h, 'workspace.open')) {
    const r = await call('workspace.open', { workspaceId: matched[0].id })
    if (r && r.opened === true) {
      return done('workspace', input.live === false ? "Opened its workspace; this agent's terminal is closed" : 'Opened its workspace; its terminal is not there any more')
    }
  }
  if (access) return done('none', NEEDS_ACCESS)

  // 4. Nothing to show.
  if (desktopOnly) return done('none', DESKTOP_ONLY)
  if (movedNot) return done('none', 'Orca did not move to the terminal; try again')
  // Finished, and nothing of it matched: its workspace and terminal are gone, wherever it ran.
  if (input.live === false) return done('none', FINISHED)
  // A run from a board server, the board's handles refused, and no workspace at all in this Orca's own
  // runtime: this window is attached to a remote runtime, which plugins cannot reach.
  const refused = (diag.focus as { result: string }[]).some((f) => f.result.startsWith('error:'))
  if (input.remote && refused && listedOk && all.length === 0) return done('none', REMOTE_RUNTIME)
  // A run read from a board server whose Orca this app does not reach (no workspace or terminal of it here).
  if (input.remote) return done('none', NOT_CONNECTED)
  return done('none', input.live ? NOT_FOUND : `${NOT_FOUND}; its terminal may be closed`)
}
