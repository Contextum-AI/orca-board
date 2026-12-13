// The built-in "This desktop" source: whether this Orca can run it, and the fetch that routes `local/...`
// URLs to it and everything else to the network.
//
// node:sqlite is compiled into the Node that Orca runs workers on (Electron's, Node 24), and Orca itself uses
// it. Plugin workers are an experimental surface, though, so it is looked up with process.getBuiltinModule
// and never imported statically: an Orca without it still loads the plugin, and the local source falls back
// to a board server at http://127.0.0.1:8510 (relay.ts parseSources), with the first-run card of the page.
import { LOCAL_ADDRESS, LocalReader, type LocalOptions } from './reader.ts'
import { TerminalProbe } from './terminals.ts'

export { LOCAL_ADDRESS, LocalReader, TerminalProbe }

/** Why the built-in reader cannot run here, or null when it can. */
export interface LocalSupport {
  sqlite: LocalOptions['sqlite'] | null
  reason: string | null
}

type GetBuiltin = (id: string) => unknown

/** Looks up node:sqlite. `getBuiltin` is injectable so tests can play an Orca without it. */
export function detectSqlite(getBuiltin: GetBuiltin | null | undefined = (process as { getBuiltinModule?: GetBuiltin }).getBuiltinModule?.bind(process)): LocalSupport {
  const node = `Node ${process.versions?.node ?? 'unknown'}`
  if (typeof getBuiltin !== 'function') return { sqlite: null, reason: `this Orca's worker runtime (${node}) has no process.getBuiltinModule` }
  let mod: unknown
  try {
    mod = getBuiltin('node:sqlite')
  } catch (err) {
    return { sqlite: null, reason: `node:sqlite failed to load in ${node}: ${(err as Error)?.message ?? err}` }
  }
  const DatabaseSync = (mod as { DatabaseSync?: unknown } | undefined)?.DatabaseSync
  if (typeof DatabaseSync !== 'function') return { sqlite: null, reason: `node:sqlite is not available in this Orca's worker runtime (${node})` }
  return { sqlite: mod as LocalOptions['sqlite'], reason: null }
}

/** A built-in reader, or why there is none (no node:sqlite, or the shared SQL files cannot be read). */
export function createLocal(support: LocalSupport = detectSqlite(), opts: Omit<LocalOptions, 'sqlite'> = {}): { reader: LocalReader | null; reason: string | null } {
  if (!support.sqlite) return { reader: null, reason: support.reason }
  try {
    return { reader: new LocalReader({ ...opts, sqlite: support.sqlite }), reason: null }
  } catch (err) {
    return { reader: null, reason: `the built-in reader cannot start: ${(err as Error)?.message ?? err}` }
  }
}

export const isLocalUrl = (input: unknown): boolean => typeof input === 'string' && input.startsWith(LOCAL_ADDRESS + '/')

/**
 * A fetch for the relay and the compact panel: `local/api/...` is answered by `reader`, anything else goes to
 * `net` (the global fetch). Without a reader a local URL answers 503; parseSources never makes one then.
 */
export function routingFetch(reader: LocalReader | null, net: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isLocalUrl(input)) return net(input, init)
    if (!reader) return new Response(JSON.stringify({ error: 'the built-in local source is not available in this Orca' }), { status: 503 })
    return reader.fetch(input as string, init)
  }) as typeof fetch
}
