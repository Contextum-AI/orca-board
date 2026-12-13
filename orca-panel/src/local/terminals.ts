// Which coordinator terminals are still open: the `coordinator_open` field of a run summary, for the built-in
// local source. A port of orca_board/terminals.py, which asks Orca's CLI; the plugin's worker asks Orca's host
// API instead, with the access it already has (`workspace:read`): `workspace.list`, then `terminal.list` for each
// workspace that may have a terminal, plus Orca's floating terminals, which belong to no workspace.
//
//   true   a `term_*` coordinator handle of the run is live
//   false  the run has `term_*` handles and none of them is live
//   null   unknown: no host API, a listing failed or was incomplete, or the run has no `term_*` handle
//
// `false` folds a run into Ended, so it is said only when every listing answered in full. The reader is
// synchronous: it takes the last answer, and asking for it starts a refresh in the background when that answer is
// older than CACHE_MS. Nothing is asked while no view reads the local source (a closed compact panel gives up its
// watch, worker.ts Watchers; a closed board its stream, relay.ts). Only terminal ids are kept;
// titles, paths and names in Orca's answers are dropped.
import { uuidOf, type JumpHost } from '../jump.ts'

export const CACHE_MS = 30_000
/** A refresh that takes longer than this counts as failed, and makes no further host call. */
export const PROBE_TIMEOUT_MS = 10_000
/** Workspaces asked per refresh; with more, the listing counts as incomplete. */
export const MAX_WORKSPACES = 200
const PARALLEL = 4
/** The id Orca gives the floating terminals' workspace, which `workspace.list` leaves out. */
export const FLOATING = 'global-floating-terminal'

export interface LiveTerminals {
  /** The id of every live terminal, and the terminal uuid in it (Orca may list an id with a host prefix). */
  ids: ReadonlySet<string>
  /** Whether every terminal of this Orca is in `ids`; without that a missing handle says nothing. */
  complete: boolean
}

type Json = Record<string, any>

/** true, false or null for one run summary, given the live terminals (null: unknown). */
export function coordinatorOpen(run: Json, live: LiveTerminals | null): boolean | null {
  if (!live) return null
  const handles = [...(Array.isArray(run.coordinator_handles) ? run.coordinator_handles : []), run.coordinator_handle]
    .filter((h): h is string => typeof h === 'string' && h.startsWith('term_'))
  if (!handles.length) return null
  if (handles.some((h) => live.ids.has(h) || live.ids.has(uuidOf(h)))) return true
  return live.complete ? false : null
}

/**
 * Lists this Orca's terminals once. Throws when the workspaces cannot be listed. Once `scan.expired` is set
 * (nobody waits for the answer any more) it makes no further host call, and throws when the open ones have settled.
 */
export async function listTerminals(host: JumpHost, scan: { expired: boolean } = { expired: false }): Promise<LiveTerminals> {
  const late = () => new Error('the listing took too long')
  // includeStatus counts each workspace's live terminals, so empty ones are not asked; host API 1.3 to 1.6 lacks it.
  const listed = await host.call('workspace.list', { includeStatus: true }).catch(() => {
    if (scan.expired) throw late()
    return host.call('workspace.list', {})
  })
  if (scan.expired) throw late()
  if (!Array.isArray(listed?.workspaces)) throw new Error('no workspace list')
  const all = (listed.workspaces as Json[]).filter((w) => w && typeof w.id === 'string')
  const asked = all.filter((w) => w.status?.terminalCount !== 0).map((w) => w.id as string)
  // A window attached to another Orca runtime lists no workspace at all: that is not "every terminal is closed".
  let complete = listed.truncated !== true && all.length > 0 && asked.length <= MAX_WORKSPACES
  const queue = [FLOATING, ...asked.slice(0, MAX_WORKSPACES)]
  const ids = new Set<string>()
  const next = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined && !scan.expired; id = queue.shift()) {
      const answer = await host.call('terminal.list', { workspaceId: id }).catch(() => null)
      if (scan.expired) return
      if (!Array.isArray(answer?.terminals) || answer.truncated === true) complete = false
      for (const t of Array.isArray(answer?.terminals) ? answer.terminals : []) {
        if (typeof t?.id !== 'string' || !t.id) continue
        ids.add(t.id)
        if (uuidOf(t.id)) ids.add(uuidOf(t.id))
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, next))
  if (scan.expired) throw late()
  return { ids, complete }
}

const sameAnswer = (a: LiveTerminals | null, b: LiveTerminals | null): boolean =>
  a === b || (!!a && !!b && a.complete === b.complete && a.ids.size === b.ids.size && [...a.ids].every((id) => b.ids.has(id)))

/** The live terminals, cached for CACHE_MS. `live()` never waits and never throws. */
export class TerminalProbe {
  private host: JumpHost | null
  private now: () => number
  private timeoutMs: number
  private answer: LiveTerminals | null = null
  private askedAt: number | null = null
  /** The refresh under way, for tests. */
  pending: Promise<void> | null = null
  /** Whether host calls of the last refresh are still open, also after it timed out. */
  private unsettled = false

  constructor(host: JumpHost | null, opts: { now?: () => number; timeoutMs?: number } = {}) {
    const offers = (name: string) => {
      try {
        return host?.has?.(name) === true
      } catch {
        return false
      }
    }
    this.host = offers('workspace.list') && offers('terminal.list') ? host : null
    this.now = opts.now ?? Date.now
    this.timeoutMs = opts.timeoutMs ?? PROBE_TIMEOUT_MS
  }

  /** The last answer (null: unknown). The same object until the terminals change, so readers can compare it. */
  live(): LiveTerminals | null {
    // A refresh that timed out keeps the next one back until its open calls settle (at most PARALLEL of them), so
    // an Orca that answers slowly or never is not asked more and more. Until then the answer is "unknown".
    if (this.host && !this.pending && !this.unsettled && (this.askedAt === null || this.now() - this.askedAt >= CACHE_MS)) {
      this.pending = this.refresh(this.host).finally(() => {
        this.askedAt = this.now()
        this.pending = null
      })
    }
    return this.answer
  }

  private async refresh(host: JumpHost): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => done(null), this.timeoutMs)
      ;(timer as { unref?: () => void }).unref?.()
    })
    const scan = { expired: false }
    this.unsettled = true
    const listing = listTerminals(host, scan).catch(() => null).finally(() => {
      this.unsettled = false
    })
    const found = await Promise.race([listing, late])
    scan.expired = true // a late answer is dropped, and asks for nothing more
    clearTimeout(timer)
    if (!sameAnswer(found, this.answer)) this.answer = found
  }
}
