# HTTP API reference (v1)

For people building on the board's data (a script, a panel, another UI). The board page and the Orca plugin use
exactly this API; inside Orca the page reaches it through the plugin's worker, which allows only the GET endpoints
below. The plugin's built-in local source answers the same endpoints itself, with the same JSON (held equal by the
golden answers in `tests/golden/`), from this desktop's database and without a server. A change to a field name
changes this file in the same commit, and both readers.

All endpoints are `GET` and return JSON (`application/json; charset=utf-8`), except `/api/events`, which returns SSE.
The server binds `127.0.0.1:${ORCA_BOARD_PORT:-8510}`. The database path is `${ORCA_BOARD_DB:-~/.orca/orchestration.db}`,
opened as `file:<path>?mode=ro` with `uri=True`. `/` (and `/index.html`) serves the page and `/vendor/d3.js` the
vendored d3; no other file is served. Text fields are redacted (secrets replaced by markers such as
`[redacted:github-token]`) unless the server runs with `--no-redact`; see [configuration](configuration.md#redaction).
Timestamps are passed through exactly as SQLite stores them (`YYYY-MM-DD HH:MM:SS` UTC text). Every JSON-text column
(`deps`, `options`, `start_options`) is parsed into a real JSON value, and the raw string is used when parsing fails.

### Request checks and errors

Every response carries security headers (CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`, `X-Frame-Options: DENY`) and none of
the CORS headers, so a page from another origin cannot read the API. `/api/*` responses are `Cache-Control:
no-store`. The checks run in this order:

| Status | When | Body |
|---|---|---|
| `421` | The `Host` header is not `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>` or a host added with `--allow-host` / `ORCA_BOARD_ALLOWED_HOSTS` (DNS-rebinding protection). | Plain text naming the refused host and the `--allow-host` flag that would admit it. |
| `414` | Path plus query string longer than 2048 bytes. | `{"error": "request target too long"}` |
| `400` | A path with `..`, `%`-encoding, a backslash or other characters outside `A-Z a-z 0-9 . _ / -`. | `{"error": "bad path"}` |
| `403` | An `/api/*` request whose `Origin` header is not one of the allowed hosts (`null` included). Requests without `Origin` (curl, scripts) pass. | Plain text naming the refused origin. |
| `404` | Any other path, or an unknown run id. | `{"error": "not found"}` or `{"error": "unknown run"}` |
| `400` | A non-integer `messages`, `since` or `window`. | `{"error": "... must be an integer"}` |
| `404` | A `source=` that names no source (see [sources](#sources-source-and-get-apisources)). | `{"error": "unknown source"}` |
| `400` | A request for a remote source with a parameter that is not documented for that endpoint, or a value that does not match its pattern. Nothing is sent to the source. | `{"error": "query parameter not allowed on ...: ..."}` or `{"error": "bad value for ..."}` |
| `502` / `504` | A remote source did not answer (`504`: it timed out), or answered something that is not an Orca Board answer (a redirect, `421`, not JSON). | `{"error": "<label>: not reachable (<short reason>)"}` and similar |
| `503` | `/api/events` while 16 streams are already open (`Retry-After: 10`), more than 8 relayed streams for one source, or a database error. | `{"error": ...}` |

## Handles (how messages map to nodes)

`messages.from_handle` and `messages.to_handle` take these forms:
- `run:<run_id>`: the coordinator of that run.
- `dispatch:<dispatch_id>`: one worker (`dispatch_contexts.id` = `worker_dispatches.dispatch_id`, `ctx_…`).
- `term_<uuid>`: a terminal. The server resolves it in this order: a coordinator handle of the message's own run
  (`run_coordinator_handles.terminal_handle` or `runs.coordinator_handle`) whose worker, if any, is in another run →
  that run's coordinator;
  `worker_dispatches.agent_terminal_handle`, then `dispatch_contexts.assignee_handle` → that dispatch; a coordinator
  handle of any other run → that coordinator. The first rule matters for a run started from inside a worker: its
  coordinator is that worker's terminal, which is the coordinator in its own run and the worker everywhere else.
- Anything else is `unknown`.

The server adds a resolved `from` and `to` object to every message: `{"kind": "coordinator"|"dispatch"|"unknown", "id": "<run_id or dispatch_id or raw handle>"}`.
When `message_dispatch_provenance` has a row for the message, its `dispatch_id` and `task_id` are added too.

## Runs started from a worker

A worker can start a run of its own, from its terminal (or, for a structured-session worker, its session). Orca
then records that terminal (`term_…`) or `orca_session_id:<id>` as the new run's coordinator handle. `started_by`
names that worker: the first of the run's coordinator handles (in `first_bound_at` order, then
`runs.coordinator_handle`) that is a worker's in another run, matched against `worker_dispatches.agent_terminal_handle`,
`dispatch_contexts.assignee_handle` and, when the column exists (newer Orca), `'orca_session_id:' ||
dispatch_contexts.assignee_orca_session_id`; the newest such dispatch created no later than the run wins (a terminal
reused for a later dispatch did not start it). A run started by hand has `null`.
Both readers run the same SQL (`run_starters.sql`, `run_starters_sessions.sql`). The link is within one database:
terminal and session ids are only unique inside one Orca, so a run on one Orca is never linked to a worker on another.

## Objects

```jsonc
Run      { "id", "objective", "coordinator_handle", "coordinator_handles": [str], "created_at", "updated_at",
           "task_counts": { "<status>": int }, "active_workers": int,   // worker_dispatches.state in (starting, ready, stopping)
           "pending_gates": int, "last_activity": str|null,              // max created_at over the run's messages/tasks/dispatches;
                                                                         // broadcasts left out (same sender and subject in 2+ other runs within 60 s)
           "open_issues": { "failed": int, "blocked": int },            // failed/blocked tasks not redone and touched in the last 6 h
           "started_by": { "run_id", "dispatch_id", "task_id": str|null } | null,  // see "Runs started from a worker"
           "coordinator_open": bool|null }  // a term_* coordinator handle is in Orca's live terminal list; null: unknown
Task     { "id", "run_id", "parent_id": str|null, "title": str|null, "display_name": str|null, "status",
           "deps": [task_id], "spec", "result": str|null, "created_at", "completed_at": str|null }
Dispatch { "id", "run_id", "task_id", "status",                  // dispatch_contexts.status
           "state", "stage", "last_error": str|null,              // worker_dispatches
           "worktree_id": str|null, "terminal_handle": str|null, "assignee_handle": str|null,
           "creator_dispatch_id": str|null, "retry_of_dispatch_id": str|null, "depth": int|null,
           "agent": str|null, "model": str|null,                  // start_options.launch.effective.*, then worker_dock_facts.model
           "presence": "working"|"resting"|"prompt"|"gone"|null,  // worker_presence
           "presence_at": str|null,                               // worker_presence.updated_at
           "dispatched_at", "completed_at", "created_at", "updated_at" }
Gate     { "id", "run_id", "task_id", "question", "options": [any], "status", "resolution": str|null, "created_at", "resolved_at": str|null }
Message  { "id", "run_id", "sequence": int, "type", "priority", "from_handle", "to_handle", "from": Ref, "to": Ref,
           "dispatch_id": str|null, "task_id": str|null, "thread_id": str|null,
           "subject", "body", "created_at" }                       // secrets masked, then body capped at 4000 chars, "body_truncated": true when cut
Cursor   { "message_seq": int, "task_ts": str, "dispatch_ts": str, "gate_ts": str }
Stats    { "tasks":    { "total": int, "by_status": {str: int}, "done": int, "failed": int },
           "workers":  { "total": int, "active": int, "by_state": {str: int}, "by_agent": {str: int},
                         "retries": int, "spawned": int },          // retry_of_dispatch_id / creator_dispatch_id set
           "messages": { "total": int, "by_type": {str: int} },
           "gates":    { "total": int, "pending": int, "resolved": int, "median_resolve_s": int|null },
           "time":     { "started_at": str, "last_activity": str|null, "elapsed_s": int|null,   // start -> last activity
                         "idle_s": int|null,                         // last activity -> now, at computation time
                         "first_dispatch_s": int|null, "median_task_s": int|null, "median_worker_s": int|null } }
           // Whole-run totals from aggregate SELECTs, independent of the snapshot's message window.
           // Durations are whole seconds; null when there is nothing to measure.
```

## `GET /api/snapshot?run=<run_id>|active&messages=<N>`

- `run` defaults to `active`: the run with the newest `last_activity`.
- `messages` defaults to 200 (max 2000): the last N messages of that run, oldest first.

```jsonc
{ "generated_at": str, "cursor": Cursor,
  "runs": [Run],                 // every run, newest created_at first
  "run": Run|null,               // the focused run
  "tasks": [Task], "dispatches": [Dispatch], "gates": [Gate], "messages": [Message],
  "stats": Stats|null }          // null when there is no run
```

An unknown run id returns 404 `{"error": "unknown run"}`.

## `GET /api/events?run=<run_id>|all&since=<message_seq>`

SSE. The server polls once a second and sends only what changed since the last poll: messages with `sequence` above the cursor,
plus tasks, dispatches, gates and runs whose timestamps moved past the cursor. `since` sets the starting message cursor; without it
the stream starts at the current maximum. Events:

```text
event: hello      data: {"cursor": Cursor}
event: message    data: Message
event: task       data: Task           (new or changed)
event: dispatch   data: Dispatch       (new or changed)
event: gate       data: Gate           (new or changed)
event: run        data: Run            (new run, or its counts changed)
event: stats      data: Stats          (only with run=<id>: sent when a row of that run changed and the
                                        totals moved; idle_s alone never triggers it)
: ping                                 (comment line every 15 s)
```

With `run=<id>`, only that run's rows are sent, except `run` events, which are always sent so the left rail stays current.

## `GET /api/history?run=<run_id>`

Every event of one run in time order, for the replay scrubber.

```jsonc
{ "run": Run, "events": [ { "t": str, "kind": "task_created"|"task_completed"|"dispatch_started"|"dispatch_updated"
                                          |"gate_created"|"gate_resolved"|"message",
                            "seq": int|null,     // messages.sequence for kind=message
                            "ref": str,          // task, dispatch, gate or message id
                            "data": Task|Dispatch|Gate|Message } ] }
```

Sorted by `t`, then by `seq` when present, so messages keep `messages.sequence` order.

## `GET /api/profiles?run=<run_id>|active&window=<N>`

Agent profiles, the slowest kinds of task, and the thresholds the page's health flags use, for one run. Read with
aggregate SELECTs on the read-only connection and cached for 30 s per run and window.

- `run` defaults to `active`.
- `window` is the number of runs to profile (default 20, or `--threshold window=N`; at most 200, larger values are
  clamped): the N runs created at or before `run`, `run` included. A run is compared with what came before it, never
  with later runs. This is a count of runs, not a time span.

```jsonc
{ "generated_at": str, "run": str,
  "window":  { "kind": "runs", "runs": int,             // the window asked for
               "included": int,                          // runs actually in it (fewer when the database is young)
               "from": str|null, "to": str|null },       // created_at of its oldest and newest run
  "agents": [ Profile & { "agent": str,                  // start_options.launch.effective.agent, "unknown" when unset
                          "run": Profile|null } ],       // the same numbers for `run` alone; most dispatches first
  "slowest": [ { "pattern": str, "example": str|null,    // a task title with digits as "#", and one real title
                 "dispatches": int, "failed": int, "samples": int,
                 "median_s": int|null, "p95_s": int|null } ],   // the 10 highest P95 first
  "baselines": { "agent":   { "<agent>":   { "samples": int, "p95_s": int } },
                 "pattern": { "<pattern>": { "samples": int, "p95_s": int } } },  // only with enough samples
  "history": { "earlier_runs": int,                      // runs in the window before `run`
               "fanout_p95": int|null,                   // P95 of each earlier run's widest fan-out
               "depth_p95": int|null,                    // P95 of each earlier run's deepest worker (dispatch_contexts.depth)
               "heartbeat_gaps": int, "heartbeat_p95_s": int|null,    // gaps between one sender's heartbeat messages
               "heartbeats": int },                      // heartbeat messages in the window; 0: this Orca sends none
  "thresholds": { "stalled_s": int, "gate_wait_s": int, "retry_storm": int, "fanout_children": int,
                  "fanout_depth": int, "long_running_min_samples": int, "long_running_percentile": 95,
                  "window_runs": int },
  "derived_from": { "<threshold>": "configured"|"history"|"heartbeats"|"no-heartbeats"|"default" } }
Profile { "dispatches": int,         // every dispatch of the agent in the window
          "finished": int,           // completed_at set, status completed/failed, or a settled worker state
          "failed": int,             // dispatch_contexts.status = 'failed' or worker_dispatches.state = 'failed'
          "failure_rate": float|null,   // failed / finished
          "samples": int,            // finished without failing: these give the durations
          "median_s": int|null, "p95_s": int|null }   // dispatch start (dispatched_at, else created_at) to completed_at
```

Percentiles are nearest-rank: the value at rank ceil(p/100 × n) of the sorted durations, so each one is a real
recorded duration. A widest fan-out is the larger of the most child tasks under one parent (`tasks.parent_id`, or
the coordinator for tasks without one) and the most workers started by one worker (`creator_dispatch_id`). How the
thresholds are chosen: [configuration](configuration.md#health-thresholds). The health flags themselves are worked
out by the page from the board state and these numbers, so they also follow the replay position.

An unknown run id returns 404 `{"error": "unknown run"}`.

## Sources: `source=` and `GET /api/sources`

A board started with `--source LABEL=URL` ([configuration](configuration.md#sources)) also answers for other board
servers. `/api/health`, `/api/snapshot`, `/api/history`, `/api/profiles` and `/api/events` take an extra parameter:

- `source=<label>`: the source to read, matched case-insensitively. Without it, or with the board's own label
  (`--label`, default `This machine`), the board answers from its own database exactly as before, so older clients
  keep working unchanged.
- For a remote source the server sends the same GET to that board server, with only the parameters documented above
  for that endpoint (`source` itself is not sent on), and returns its answer: same status, same JSON (redacted again
  on the way unless this board runs with `--no-redact`; redaction is never undone). `/api/events` is streamed through:
  only the event names listed above are passed on, and when the source's stream drops it is reopened from the last
  message seen (`since=`) after 1 s and 3 s. A source's new `hello` after a reopen tells the page to reload the
  snapshot. If the source stays away, the stream ends and the client reconnects as usual.
- Sources are not transitive: the remote board is asked for its own database, never for its sources.
- `/api/profiles` from a remote source carries that board's own thresholds (its `--threshold` settings and its
  history), so each source is judged against its own runs.

```jsonc
// GET /api/sources: this board's own database first, then each --source in the order given
{ "sources": [ { "label": "This machine", "kind": "local", "status": "live", "error": null, "address": null },
               { "label": "Remote", "kind": "remote",
                 "status": "live"|"reconnecting"|"unreachable",   // reconnecting: not reached yet, or retrying
                 "error": str|null,                               // short reason, e.g. "connection refused"
                 "address": "https://board.example.ts.net" } ] } // the source's origin (no path, no credentials)
```

The server checks each remote source in the background (every 30 s, every 10 s while it is unreachable), so the
status stays current without a client. After a failure, requests for that source are refused at once (`502`) for
5 seconds, so a down source never makes the page wait.

## `GET /api/health`

`{"ok": true, "db": "<path>", "read_only": true, "schema_ok": bool, "missing": [str]}`: `schema_ok` is false when a column the SQL
module needs is missing from the live schema, and `missing` names those columns. A server started with `--demo` adds
`"demo": true` (and `db` is `"(demo, synthetic data)"`); the page then shows its **demo data** badge.

The plugin's built-in local source adds `"db_exists": false` when `orchestration.db` does not exist yet (Orca has not
run an orchestration on this desktop). That is not an error there: `ok` and `schema_ok` stay true, `/api/snapshot`
answers an empty board (no runs), and the event stream delivers the runs once Orca creates the file.
