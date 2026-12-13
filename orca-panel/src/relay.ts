// The full board's transport inside Orca. Plugin frames have no network, so the board page
// (shared/static/index.html, a copy of orca_board/static/index.html) asks this worker for the
// board API instead of fetching it:
//
//   board.get          one GET of an allowlisted endpoint; large answers come back in chunks
//   board.get.chunk    the next chunk of such an answer
//   board.stream.open  follow /api/events; events are pushed to the asking frame as board.sse
//   board.stream.keep  keep-alive from the frame; a stream nobody keeps is closed
//   board.stream.close stop following
//
// Only the GET endpoints of docs/reference/api.md are reachable, only with their documented
// query parameters, and only on a loopback http or https board address. `source` (and
// /api/sources) address the sources of a board server started with --source; that server reads
// them itself, with the same list of endpoints and parameters (orca_board/sources.py FORWARD_GET,
// checked against this one by tests/test_sources.py). Answers are passed through as the
// server sent them: the server has already redacted them, and nothing here can turn that off.
// A redirect is never followed (fetch with redirect: 'error', here and in worker.ts): the address rules hold
// for every request the worker makes, not only for the first one of a chain.
//
// A `local` source (the default "This desktop") has no server: its address is `local`, and the worker
// passes a `fetch` that answers `local/api/...` itself from this desktop's orchestration.db (src/local/),
// with the same allowlist, chunking, streams and watchdog as for a board server, and its own redaction.

export const DEFAULT_BASE_URL = 'http://127.0.0.1:8510'
/** The address of the built-in local source (src/local/reader.ts LOCAL_ADDRESS). */
export const LOCAL = 'local'

/** Endpoint -> the query parameters it takes, and the pattern each value must match. */
const RUN = /^[A-Za-z0-9_.:-]{1,128}$/
const INT = /^[0-9]{1,9}$/
const LABEL = /^[A-Za-z0-9 _.-]{1,40}$/
export const GET_ENDPOINTS: Record<string, Record<string, RegExp>> = {
  '/api/health': { source: LABEL },
  '/api/snapshot': { run: RUN, messages: INT, source: LABEL },
  '/api/history': { run: RUN, source: LABEL },
  '/api/profiles': { run: RUN, window: INT, source: LABEL },
  '/api/sources': {}
}
export const EVENTS_PARAMS: Record<string, RegExp> = { run: RUN, since: INT, source: LABEL }

/** Characters per chunk: well under the 1 MiB answer cap even when JSON escaping doubles them. */
export const CHUNK_CHARS = 200_000
const CHUNK_TTL_MS = 60_000
export const REQUEST_TIMEOUT_MS = 20_000
/** A stream whose frame has not called board.stream.keep for this long is closed. */
export const STREAM_LEASE_MS = 45_000
/**
 * A stream that brings no byte for this long is ended with an error (the frame reconnects). The board
 * server sends `: ping` every 15 s, so this is three missed pings: a server that accepted the connection
 * but stopped answering (a suspended job, a hung process) is not shown as live.
 */
export const STREAM_SILENCE_MS = 45_000
/** How often open streams are checked for their lease and for silence. */
export const SWEEP_MS = 5_000
export const MAX_STREAMS = 8
/** Pushes are batched: at most one post per stream per FLUSH_MS, each under MAX_POST_CHARS. */
export const FLUSH_MS = 250
export const MAX_POST_CHARS = 200_000

export class RelayError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const refuse = (message: string) => new RelayError('invalid_params', message)

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]']
/** Where the person changes the sources, named in every error that is about an address. */
export const SETTINGS_PATH = 'Settings → Plugins → Podwatch → Board sources'
export const ADDRESS_RULE = 'use http://127.0.0.1:<port> (or localhost, [::1]) or https://<host name>, with no path'
/** The same for a Board sources entry, which may also be `local`. */
export const SOURCE_RULE = 'use local (this desktop\'s own Orca data), http://127.0.0.1:<port> (or localhost, [::1]) or https://<host name>, with no path'

/**
 * A board address the plugin may use, as its origin, or null. Allowed: loopback http on any port, or
 * https with a host name (not an IP address) and an optional port. Never a path, query, fragment or
 * credentials, and nothing else (plain http to another host, file:, ...).
 */
export function boardOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 256 || /[?#\s]/.test(text)) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.username || url.password || url.pathname !== '/') return null
  const host = url.hostname
  if (url.protocol === 'http:') return LOOPBACK.includes(host) ? url.origin : null
  if (url.protocol !== 'https:') return null
  const ip = host.startsWith('[') || /^[0-9.]+$/.test(host)
  if (ip || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)) return null
  return url.origin
}

/** One board server the plugin reads: from the "Board sources" setting, or pinned by an .orcaboard file. */
export interface BoardSource {
  id: string
  label: string
  /** The origin to read (`local` for the built-in local source), or null when the entry was refused (see `error`). */
  address: string | null
  /** `local`: read by the worker itself from this desktop's Orca data, no server. Absent: a board server. */
  kind?: 'local'
  /** Set when a `local` entry had to fall back to DEFAULT_BASE_URL: why (no node:sqlite in this Orca). */
  fallback?: string
  error?: string
}

/** The default Board sources: the built-in local source. */
export const DEFAULT_SOURCES = 'This desktop = local'
/** The default before the built-in local source (0.3.x). Still accepted as it is: a board server on this desktop. */
export const OLD_DEFAULT_SOURCES = 'This desktop = http://127.0.0.1:8510'
export const MAX_SOURCES = 8

/** Whether the built-in local source can run in this Orca (src/local/index.ts detectSqlite). */
export interface LocalAvailability {
  available: boolean
  /** Why not, when it is not. */
  reason?: string | null
}

/**
 * Parses the "Board sources" setting: one `label = address` per line (commas also separate entries).
 * The address `local` is the built-in local source; when this Orca cannot run it (`local.available` false),
 * it falls back to a board server at DEFAULT_BASE_URL, unless another entry already reads that address.
 * A line without a label is labelled by its host (`local`: "This desktop"); `#` starts a comment line.
 * Refused addresses stay in the list with an error, so the views can say what is wrong with which entry. The
 * address itself is never repeated, not even in part: it may hold a password or a token (and a line without a label
 * that has a `=` in its address splits there, so a label that looks like an address is not repeated either).
 * The setting itself is never rewritten.
 */
export function parseSources(text: unknown, local: LocalAvailability = { available: true }): BoardSource[] {
  const raw = typeof text === 'string' && text.trim() ? text : DEFAULT_SOURCES
  const entries = raw.split(/\r?\n|,/).map((e) => e.trim()).filter((e) => e && !e.startsWith('#'))
  const out: BoardSource[] = []
  const labels = new Set<string>()
  const parsed = entries.slice(0, MAX_SOURCES).map((entry) => {
    const eq = entry.indexOf('=')
    const value = (eq === -1 ? entry : entry.slice(eq + 1)).trim()
    const label = eq === -1 ? '' : entry.slice(0, eq).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40)
    return { value, label, isLocal: value.toLowerCase() === LOCAL }
  })
  const httpAddresses = new Set(parsed.filter((p) => !p.isLocal).map((p) => boardOrigin(p.value)).filter(Boolean))
  for (const [i, { value, label: given, isLocal }] of parsed.entries()) {
    let address: string | null
    let fallback: string | undefined
    if (isLocal && local.available) address = LOCAL
    else if (isLocal) {
      // No built-in reader here: read a board server on this desktop instead, as before the local source.
      if (httpAddresses.has(DEFAULT_BASE_URL)) continue
      address = DEFAULT_BASE_URL
      httpAddresses.add(DEFAULT_BASE_URL) // a second local entry is not a second copy of it
      fallback = local.reason || 'the built-in local source is not available in this Orca'
    } else address = boardOrigin(value)
    let label = address || !/[:/@?#]/.test(given) ? given : ''
    if (!label) label = isLocal ? 'This desktop' : address ? new URL(address).host : `Entry ${i + 1}`
    let unique = label
    for (let n = 2; labels.has(unique.toLowerCase()); n++) unique = `${label} (${n})`
    labels.add(unique.toLowerCase())
    const source: BoardSource = { id: `s${out.length + 1}`, label: unique, address }
    if (isLocal && local.available) source.kind = 'local'
    if (fallback) source.fallback = fallback
    if (!address) source.error = `address not allowed; ${SOURCE_RULE}. Change it in ${SETTINGS_PATH}.`
    out.push(source)
  }
  return out.length ? out : parseSources(DEFAULT_SOURCES, local)
}

/** Where a request goes: an .orcaboard file's own `baseUrl`, else the named source, else the first one. */
export interface Target {
  address: string
  label: string
  /** How to change this address, for error text. */
  fix: string
}

export function resolveTarget(input: { source?: unknown; baseUrl?: unknown } | undefined, sources: BoardSource[]): Target {
  const requested = input?.baseUrl
  if (requested !== undefined && requested !== null && requested !== '') {
    const address = boardOrigin(requested)
    if (!address) throw refuse(`baseUrl not allowed; ${ADDRESS_RULE}. Change it in this .orcaboard file.`)
    return { address, label: new URL(address).host, fix: 'change baseUrl in this .orcaboard file' }
  }
  const id = input?.source
  if (id !== undefined && typeof id !== 'string') throw refuse('source must be a source id')
  const source = id === undefined ? sources[0] : sources.find((s) => s.id === id)
  if (!source) throw refuse(`unknown source ${String(id).slice(0, 40)}; the Board sources setting changed, reload the view`)
  if (!source.address) throw refuse(`${source.label}: ${source.error}`)
  return { address: source.address, label: source.label, fix: `change it in ${SETTINGS_PATH}` }
}

/** Where the views send people when a board server does not answer. */
export const GUIDE_URL = 'https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/orca-panel.md#troubleshooting'
/** The one command that starts a board server on this computer (macOS, Linux and Windows). */
export const START_COMMAND = 'uvx orca-board'

/** Why a request to a board server failed: nothing listening, no answer in time, a redirect, or something else. */
export type FailureKind = 'refused' | 'timeout' | 'redirect' | 'other'

const errCode = (e: unknown): string => {
  const code = (e as { code?: unknown } | null | undefined)?.code
  return typeof code === 'string' ? code : ''
}

/**
 * Reads the cause of a failed fetch. Node's fetch (undici) rejects with TypeError("fetch failed") and puts
 * the socket error in `cause` (`cause.code` ECONNREFUSED; an AggregateError's `errors` when several
 * addresses were tried); a timeout rejects with a DOMException named TimeoutError. A redirect, which the
 * requests refuse (redirect: 'error'), rejects with cause Error("unexpected redirect").
 */
export function failureCause(err: unknown): { kind: FailureKind; detail: string } {
  if (typeof err === 'string') return { kind: /ECONNREFUSED/.test(err) ? 'refused' : 'other', detail: err }
  const e = err as { name?: unknown; message?: unknown; cause?: unknown } | null | undefined
  const message = typeof e?.message === 'string' ? e.message : String(err)
  const cause = e?.cause as { name?: unknown; message?: unknown; errors?: unknown } | undefined
  const codes = [errCode(e), errCode(cause), ...(Array.isArray(cause?.errors) ? cause!.errors.map(errCode) : [])].filter(Boolean)
  if (e?.name === 'TimeoutError' || cause?.name === 'TimeoutError') return { kind: 'timeout', detail: message }
  if (/unexpected redirect/i.test(`${message} ${typeof cause?.message === 'string' ? cause.message : ''}`)) return { kind: 'redirect', detail: message }
  if (codes.includes('ECONNREFUSED') || /ECONNREFUSED/.test(message)) return { kind: 'refused', detail: message }
  const code = codes[0]
  return { kind: 'other', detail: code && !message.includes(code) ? `${message}: ${code}` : message }
}

const isLoopback = (address: string): boolean => {
  try {
    return LOOPBACK.includes(new URL(address).hostname)
  } catch {
    return false
  }
}

/**
 * The error text when a source does not answer, keyed on the cause, and what to do about it: the address
 * tried, how to start the server or where to change the address, and the troubleshooting guide.
 */
export function unreachable(target: Target, err: unknown): string {
  const { kind, detail } = failureCause(err)
  const host = target.address.replace(/^https?:\/\//, '')
  if (kind === 'refused') {
    const start = isLoopback(target.address) ? `Start it with \`${START_COMMAND}\` in a terminal` : 'Start it on that machine'
    return `The Orca Board server is not running at ${host} (nothing accepts connections there). ${start}, or ${target.fix}. Help: ${GUIDE_URL}`
  }
  if (kind === 'timeout') {
    return `The board server at ${host} accepted the connection but did not answer for ${REQUEST_TIMEOUT_MS / 1000} s. ` +
      `It may be stopped (a closed terminal, a suspended job) or busy; restart it, or ${target.fix}. Help: ${GUIDE_URL}`
  }
  if (kind === 'redirect') {
    return `${host} answered with a redirect to another address, which Podwatch does not follow. ` +
      `Use the address the board server itself answers at (a login page or proxy in front of it redirects), or ${target.fix}. Help: ${GUIDE_URL}`
  }
  return `board server not reachable at ${target.address} (${detail}). Check that an Orca Board server runs there, or ${target.fix}. Help: ${GUIDE_URL}`
}

/** The error a stream ends with when it brought no byte for STREAM_SILENCE_MS. */
export function silent(target: Target): string {
  return `no data from the board server at ${target.address.replace(/^https?:\/\//, '')} for ${STREAM_SILENCE_MS / 1000} s ` +
    `(it pings every 15 s). It may be stopped or busy; reconnecting. Help: ${GUIDE_URL}`
}

/**
 * A timer that fires `onSilent` once when `touch()` was not called for `ms`. For event-stream readers
 * that see every byte: touch on each read. `timers` is injectable for tests.
 */
export function silenceWatch(ms: number, onSilent: () => void,
  timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } = globalThis): { touch(): void; stop(): void } {
  let handle: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  const arm = () => {
    if (stopped) return
    if (handle) timers.clearTimeout(handle)
    handle = timers.setTimeout(() => {
      handle = null
      if (!stopped) (stopped = true, onSilent())
    }, ms)
    ;(handle as { unref?: () => void } | null)?.unref?.()
  }
  arm()
  return {
    touch: arm,
    stop: () => {
      stopped = true
      if (handle) timers.clearTimeout(handle)
      handle = null
    }
  }
}

/** Builds the URL for an allowlisted request, or throws invalid_params. */
export function buildUrl(base: string, path: unknown, query: unknown, allow: Record<string, Record<string, RegExp>>): string {
  if (typeof path !== 'string' || !Object.prototype.hasOwnProperty.call(allow, path)) {
    throw refuse(`path not allowed: ${String(path).slice(0, 80)}`)
  }
  const params = allow[path]
  const search = new URLSearchParams()
  if (query !== undefined && query !== null) {
    if (typeof query !== 'object' || Array.isArray(query)) throw refuse('query must be an object')
    for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
      const pattern = Object.prototype.hasOwnProperty.call(params, key) ? params[key] : null
      if (!pattern) throw refuse(`query parameter not allowed on ${path}: ${key.slice(0, 40)}`)
      if (typeof value !== 'string' || !pattern.test(value)) throw refuse(`bad value for ${key}`)
      search.set(key, value)
    }
  }
  const q = search.toString()
  return `${base}${path}${q ? '?' + q : ''}`
}

/** One SSE event: its name (default "message") and its data lines joined by newlines. */
export interface SseEvent {
  event: string
  data: string
}

/**
 * Splits an SSE byte stream into complete events, as EventSource does: comments (": ping") and
 * blocks without data (such as "retry: 2000") are not events.
 */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const blocks = buffer.split(/\r?\n\r?\n/)
  const rest = blocks.pop() ?? ''
  const events: SseEvent[] = []
  for (const block of blocks) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line === '' || line.startsWith(':')) continue
      const colon = line.indexOf(':')
      const field = colon === -1 ? line : line.slice(0, colon)
      let value = colon === -1 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
    if (data.length) events.push({ event: event || 'message', data: data.join('\n') })
  }
  return { events, rest }
}

export interface GetAnswer {
  status: number
  text: string
  /** Set when the answer is longer than one chunk: fetch the rest with board.get.chunk. */
  more?: { id: string; chunks: number }
  error?: string
}

type FetchFn = typeof fetch
type Post = (event: string, payload: unknown, target: string | undefined) => void

interface Stream {
  id: string
  target: string | undefined
  where: Target
  abort: AbortController
  keptAt: number
  /** When the stream last brought a byte (or was opened). */
  heardAt: number
  queue: SseEvent[]
  timer: ReturnType<typeof setTimeout> | null
}

export interface RelayOptions {
  fetch?: FetchFn
  post: Post
  /** The board sources, as parsed from the "Board sources" setting. */
  sources: () => Promise<BoardSource[]>
  now?: () => number
  /** Whether the built-in local source can run here; board.sources tells the views (default: not known, false). */
  local?: LocalAvailability
}

/** The frame that asked: a request context's `panel` is its id, or an object carrying `id`. */
export function callerId(ctx: unknown): string | undefined {
  const panel = (ctx as { panel?: unknown } | undefined)?.panel
  if (typeof panel === 'string') return panel
  const id = (panel as { id?: unknown } | undefined)?.id
  return typeof id === 'string' ? id : undefined
}

export class Relay {
  private fetch: FetchFn
  private post: Post
  private sources: () => Promise<BoardSource[]>
  private now: () => number
  private localAvailable: boolean
  private chunks = new Map<string, { parts: string[]; expires: number }>()
  readonly streams = new Map<string, Stream>()
  private sweeper: ReturnType<typeof setInterval> | null = null
  private seq = 0

  constructor(opts: RelayOptions) {
    this.fetch = opts.fetch ?? ((...args) => fetch(...args))
    this.post = opts.post
    this.sources = opts.sources
    this.now = opts.now ?? Date.now
    this.localAvailable = opts.local?.available === true
  }

  /**
   * The sources as the views show them: label, address (or the reason it was refused), and whether this Orca
   * can run the built-in local source (the page then offers `This desktop = local` instead of starting a server).
   */
  async list(): Promise<{ sources: BoardSource[]; localAvailable: boolean }> {
    return { sources: await this.sources(), localAvailable: this.localAvailable }
  }

  async get(input: { path?: unknown; query?: unknown; source?: unknown; baseUrl?: unknown } | undefined): Promise<GetAnswer> {
    const where = resolveTarget(input, await this.sources())
    const url = buildUrl(where.address, input?.path, input?.query, GET_ENDPOINTS)
    let res: Response
    try {
      res = await this.fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    } catch (err) {
      return { status: 0, text: '', error: unreachable(where, err) }
    }
    const text = await res.text()
    if (text.length <= CHUNK_CHARS) return { status: res.status, text }
    const parts: string[] = []
    for (let i = 0; i < text.length; i += CHUNK_CHARS) parts.push(text.slice(i, i + CHUNK_CHARS))
    const id = `g${++this.seq}`
    this.dropExpiredChunks()
    this.chunks.set(id, { parts, expires: this.now() + CHUNK_TTL_MS })
    return { status: res.status, text: parts[0], more: { id, chunks: parts.length } }
  }

  chunk(input: { id?: unknown; index?: unknown } | undefined): { text: string } {
    const entry = typeof input?.id === 'string' ? this.chunks.get(input.id) : undefined
    const index = input?.index
    if (!entry || typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index >= entry.parts.length) {
      throw refuse('unknown or expired chunk')
    }
    const text = entry.parts[index]
    if (index === entry.parts.length - 1) this.chunks.delete(input!.id as string)
    return { text }
  }

  private dropExpiredChunks(): void {
    const now = this.now()
    for (const [id, entry] of this.chunks) if (entry.expires < now) this.chunks.delete(id)
  }

  /** Opens (or replaces) stream `stream` for the frame `target`. Returns once it is set up, not connected. */
  async open(input: { stream?: unknown; run?: unknown; since?: unknown; source?: unknown; boardSource?: unknown; baseUrl?: unknown } | undefined, target: string | undefined): Promise<{ stream: string }> {
    const id = input?.stream
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw refuse('stream id must be 1-64 letters, digits, _ or -')
    const query: Record<string, string> = {}
    if (input?.run !== undefined) query.run = input.run as string
    if (input?.since !== undefined && input.since !== null) query.since = String(input.since)
    // A source of the board server itself (orca-board --source), by its label.
    if (input?.boardSource !== undefined && input.boardSource !== null) query.source = input.boardSource as string
    const where = resolveTarget(input, await this.sources())
    const url = buildUrl(where.address, '/api/events', query, { '/api/events': EVENTS_PARAMS })
    this.close({ stream: id })
    if (this.streams.size >= MAX_STREAMS) this.closeOldest()
    const stream: Stream = { id, target, where, abort: new AbortController(), keptAt: this.now(), heardAt: this.now(), queue: [], timer: null }
    this.streams.set(id, stream)
    this.startSweeper()
    void this.pump(stream, url)
    return { stream: id }
  }

  keep(input: { stream?: unknown } | undefined): { alive: boolean } {
    const stream = typeof input?.stream === 'string' ? this.streams.get(input.stream) : undefined
    if (!stream) return { alive: false }
    stream.keptAt = this.now()
    return { alive: true }
  }

  close(input: { stream?: unknown } | undefined): { closed: boolean } {
    const stream = typeof input?.stream === 'string' ? this.streams.get(input.stream) : undefined
    if (!stream) return { closed: false }
    this.streams.delete(stream.id)
    stream.abort.abort()
    if (stream.timer) clearTimeout(stream.timer)
    if (this.streams.size === 0) this.stopSweeper()
    return { closed: true }
  }

  /** Ends every stream with an error, so the frames reconnect (for example after the sources changed). */
  failAll(message: string): void {
    for (const stream of [...this.streams.values()]) this.fail(stream, message)
  }

  stop(): void {
    for (const id of [...this.streams.keys()]) this.close({ stream: id })
    this.chunks.clear()
    this.stopSweeper()
  }

  /**
   * Closes streams whose frame stopped calling board.stream.keep (closed tab, reloaded frame), and ends
   * with an error the streams that brought no byte for STREAM_SILENCE_MS, so their frames reconnect.
   */
  sweep(): void {
    const now = this.now()
    for (const stream of [...this.streams.values()]) {
      if (now - stream.keptAt > STREAM_LEASE_MS) this.close({ stream: stream.id })
      else if (now - stream.heardAt >= STREAM_SILENCE_MS) this.fail(stream, silent(stream.where))
    }
  }

  private closeOldest(): void {
    let oldest: Stream | null = null
    for (const s of this.streams.values()) if (!oldest || s.keptAt < oldest.keptAt) oldest = s
    if (oldest) this.fail(oldest, 'too many open streams')
  }

  private startSweeper(): void {
    if (this.sweeper) return
    this.sweeper = setInterval(() => this.sweep(), SWEEP_MS)
    ;(this.sweeper as { unref?: () => void }).unref?.()
  }

  private stopSweeper(): void {
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
  }

  private async pump(stream: Stream, url: string): Promise<void> {
    try {
      const res = await this.fetch(url, { headers: { accept: 'text/event-stream' }, redirect: 'error', signal: stream.abort.signal })
      if (!res.ok || !res.body) throw Object.assign(new Error(`${stream.where.address} answered ${res.status}`), { answered: true })
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        stream.heardAt = this.now()
        buffer += decoder.decode(value, { stream: true })
        const { events, rest } = parseSse(buffer)
        buffer = rest
        if (events.length) this.enqueue(stream, events)
      }
      throw new Error('event stream ended')
    } catch (err) {
      if (stream.abort.signal.aborted || this.streams.get(stream.id) !== stream) return
      const e = err as Error & { answered?: boolean }
      this.fail(stream, e.answered || e.message === 'event stream ended' ? e.message : unreachable(stream.where, err))
    }
  }

  /** Ends a stream and tells its frame, which reconnects the way the board does after an EventSource error. */
  private fail(stream: Stream, message: string): void {
    this.flush(stream)
    this.close({ stream: stream.id })
    this.post('board.sse', { stream: stream.id, events: [], error: message }, stream.target)
  }

  private enqueue(stream: Stream, events: SseEvent[]): void {
    stream.queue.push(...events)
    if (!stream.timer) stream.timer = setTimeout(() => this.flush(stream), FLUSH_MS)
  }

  private flush(stream: Stream): void {
    if (stream.timer) clearTimeout(stream.timer)
    stream.timer = null
    while (stream.queue.length) {
      const batch: SseEvent[] = []
      let size = 0
      while (stream.queue.length && (batch.length === 0 || size + stream.queue[0].data.length < MAX_POST_CHARS)) {
        const ev = stream.queue.shift()!
        size += ev.data.length + ev.event.length
        batch.push(ev)
      }
      this.post('board.sse', { stream: stream.id, events: batch }, stream.target)
    }
  }
}
