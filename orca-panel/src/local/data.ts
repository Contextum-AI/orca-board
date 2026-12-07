// The data files the Python server and this reader share, read from the plugin folder (orca-panel/): the SQL
// in shared/sql/*.sql and the redaction patterns in shared/redact.json. They are byte-for-byte copies of
// orca_board/sql/ and orca_board/redact.json, written by dev/sync_plugin.py and checked by
// tests/test_plugin_folder.py, so a change to one of those files changes both readers, and the golden tests
// (tests/golden/, tests/plugin/local.test.ts) hold them equal.
import { readFileSync } from 'node:fs'

/** The plugin folder (orca-panel/), from this file's place in it: src/local/. */
export const PLUGIN_ROOT = new URL('../../', import.meta.url)

/** The query names, the same list as orca_board/board_sql.py SQL_NAMES (a test checks both and the folder). */
export const SQL_NAMES = [
  'now', 'norm_ts', 'table_columns', 'run_summary', 'tasks', 'dispatches', 'gates', 'messages', 'cursor',
  'resolver_terminals', 'resolver_assignees', 'resolver_coordinators', 'run_starters', 'run_starters_sessions',
  'stats_task_status', 'stats_task_durations', 'stats_workers', 'stats_message_types', 'stats_gates',
  'stats_time', 'seconds_between', 'run_exists',
  'profile_window', 'profile_window_runs', 'profile_dispatch_rows', 'profile_group_stats', 'profile_fanout',
  'profile_heartbeat_gaps', 'profile_heartbeat_count'
] as const

export type SqlName = (typeof SQL_NAMES)[number]

/** The query in the text of one .sql file: the leading `--` header lines dropped, then trimmed (board_sql.sql_text). */
export function sqlText(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  while (lines.length && lines[0].startsWith('--')) lines.shift()
  return lines.join('\n').trim()
}

export function loadSql(root: URL = PLUGIN_ROOT): Record<SqlName, string> {
  const out = {} as Record<SqlName, string>
  for (const name of SQL_NAMES) out[name] = sqlText(readFileSync(new URL(`shared/sql/${name}.sql`, root), 'utf8'))
  return out
}

export interface RedactData {
  marker: string
  patterns: { kind: string; pattern: string; flags: string; replacement?: string }[]
}

export function loadRedact(root: URL = PLUGIN_ROOT): RedactData {
  return JSON.parse(readFileSync(new URL('shared/redact.json', root), 'utf8')) as RedactData
}
