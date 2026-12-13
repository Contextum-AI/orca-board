# What Podwatch reads, and where data goes

A reviewer's inventory of everything the plugin touches. The code it describes is in `src/` and `shared/`; the
tests that hold it true are `access.test.ts`, `hardening.test.ts`, `terminals.test.ts`, `watchers.test.ts`,
`relay.test.ts` and `local.test.ts` in the repository's `tests/plugin/` (they use a synthetic database, never a real one).

## 1. The one local file: `orchestration.db`

The worker (`src/worker.ts`) reads one database: `orchestration.db` in the folder that `ORCA_USER_DATA_PATH` names.
Orca sets that variable for every plugin worker to its own data folder. Only when it is not set does
`src/local/paths.ts` look for the file in the places Orca keeps it (the same order as `orca_board/paths.py`) and use
the first one that exists.

How it is opened (`src/local/reader.ts`):

- with `node:sqlite` (built into the Node that runs Orca's workers), `readOnly: true`, so SQLite refuses every write;
- then `PRAGMA query_only=1` on the connection;
- then only `SELECT` statements, from the files below, each request inside one `BEGIN ... COMMIT` read transaction.

The worker also registers one pure SQL function, `title_pattern`, which the profile queries group by. Besides the
database, it reads only its own folder: `shared/sql/*.sql` and `shared/redact.json`. It writes nothing to the
database. When `orchestration.db` is in WAL mode, SQLite itself also reads its `orchestration.db-wal` and
`orchestration.db-shm` files beside it, as for any reader (and can create them if they are missing and the folder
is writable: [SQLite's notes on read-only WAL databases](https://sqlite.org/wal.html#read_only_databases)).
Section 5 lists what the plugin keeps and logs. The `.orcaboard` editor reads the one file the user opens in it (`run`,
`source`, `baseUrl`) through Orca's editor API.

### The SQL files and what each reads

The queries are the files in `shared/sql/`, byte-for-byte copies of the Orca Board server's `orca_board/sql/`. The
reader adds only run, id and time filters, `ORDER BY` and a `LIMIT` around them (`src/local/board.ts`).

| File | Tables: columns read |
|---|---|
| `cursor.sql` | `messages`: sequence; `tasks`: created_at, completed_at; `dispatch_contexts`: created_at, dispatched_at, completed_at; `worker_dispatches`: updated_at; `worker_presence`: updated_at; `decision_gates`: created_at, resolved_at; `runs`: created_at, updated_at |
| `dispatches.sql` | `dispatch_contexts`: id, run_id, task_id, status, assignee_handle, creator_dispatch_id, retry_of_dispatch_id, depth, dispatched_at, completed_at, created_at; `worker_dispatches`: dispatch_id, state, stage, worktree_id, agent_terminal_handle, start_options, last_error, updated_at; `worker_dock_facts`: dispatch_id, model; `worker_presence`: dispatch_id, presence, updated_at |
| `gates.sql` | `decision_gates`: id, run_id, task_id, question, options, status, resolution, created_at, resolved_at |
| `messages.sql` | `messages`: id, run_id, sequence, type, priority, from_handle, to_handle, thread_id, subject, body, created_at; `message_dispatch_provenance`: message_id, dispatch_id, task_id |
| `norm_ts.sql` | none (formats a timestamp) |
| `now.sql` | none (the database clock) |
| `profile_dispatch_rows.sql` | `dispatch_contexts`: id, run_id, task_id, status, dispatched_at, completed_at, created_at; `worker_dispatches`: dispatch_id, state, start_options; `tasks`: id, task_title, display_name |
| `profile_fanout.sql` | `runs`: id; `tasks`: run_id, parent_id; `dispatch_contexts`: run_id, creator_dispatch_id, depth |
| `profile_group_stats.sql` | none (groups the rows of `profile_dispatch_rows.sql`) |
| `profile_heartbeat_count.sql` | `messages`: run_id, type |
| `profile_heartbeat_gaps.sql` | `messages`: run_id, sequence, type, from_handle, created_at |
| `profile_window.sql` | `runs`: id, created_at |
| `profile_window_runs.sql` | `runs`: id, created_at |
| `resolver_assignees.sql` | `dispatch_contexts`: id, run_id, assignee_handle, created_at |
| `resolver_coordinators.sql` | `run_coordinator_handles`: run_id, terminal_handle; `runs`: id, coordinator_handle |
| `resolver_terminals.sql` | `worker_dispatches`: dispatch_id, agent_terminal_handle, updated_at; `dispatch_contexts`: id, run_id |
| `run_exists.sql` | `runs`: id |
| `run_starters.sql` | `dispatch_contexts`: id, run_id, task_id, assignee_handle, created_at; `worker_dispatches`: dispatch_id, agent_terminal_handle |
| `run_starters_sessions.sql` | `dispatch_contexts`: id, run_id, task_id, created_at, assignee_orca_session_id (only when Orca has that column) |
| `run_summary.sql` | `runs`: id, objective, coordinator_handle, created_at, updated_at; `run_coordinator_handles`: run_id, terminal_handle, first_bound_at; `tasks`: id, run_id, task_title, display_name, status, created_at, completed_at; `dispatch_contexts`: id, run_id, task_id, created_at, dispatched_at, completed_at; `worker_dispatches`: dispatch_id, state, updated_at; `worker_presence`: dispatch_id, updated_at; `decision_gates`: run_id, task_id, status, created_at, resolved_at; `messages`: run_id, type, from_handle, subject, created_at |
| `seconds_between.sql` | none (subtracts two timestamps) |
| `stats_gates.sql` | `decision_gates`: run_id, status, created_at, resolved_at |
| `stats_message_types.sql` | `messages`: run_id, type |
| `stats_task_durations.sql` | `tasks`: run_id, status, created_at, completed_at |
| `stats_task_status.sql` | `tasks`: run_id, status |
| `stats_time.sql` | `runs`: id, created_at; `messages`: run_id, created_at; `tasks`: run_id, created_at, completed_at; `dispatch_contexts`: run_id, created_at, dispatched_at; `decision_gates`: run_id, created_at, resolved_at |
| `stats_workers.sql` | `dispatch_contexts`: id, run_id, creator_dispatch_id, retry_of_dispatch_id, dispatched_at, completed_at, created_at; `worker_dispatches`: dispatch_id, state, start_options |
| `table_columns.sql` | none: the column names of one of the tables below (`pragma_table_info`), never their rows |
| `tasks.sql` | `tasks`: id, run_id, parent_id, task_title, display_name, spec, status, deps, result, created_at, completed_at |

Of `worker_dispatches.start_options` (JSON) only `$.launch.effective.agent` and `$.launch.effective.model` are used.

In all, these ten tables and only these columns (`REQUIRED_COLUMNS` in `src/local/board.ts`), plus the optional
`dispatch_contexts.assignee_orca_session_id`, are the **data rows** the plugin reads; any other table or column is
never read. The table above lists the columns each file names; the reader's own filters and ordering also use the
implicit `rowid` of `tasks`, `dispatch_contexts` and `decision_gates` to order rows, and `json_each` to filter tasks
by a list of ids.

Besides rows, SQLite reads the schema (`sqlite_schema`) to run any query, and the reader reads **metadata**: the
column names of each of the ten tables (`table_columns.sql`, `pragma_table_info`), which lists every column of those
tables, extra ones included. It compares them with the list above and sends only the missing names on
(`/api/health` `missing`, and the 503 text), never the extra ones.

| Table | Columns |
|---|---|
| `runs` | id, objective, coordinator_handle, created_at, updated_at |
| `run_coordinator_handles` | run_id, terminal_handle, first_bound_at |
| `tasks` | id, run_id, parent_id, task_title, display_name, spec, status, deps, result, created_at, completed_at |
| `dispatch_contexts` | id, run_id, task_id, status, assignee_handle, creator_dispatch_id, retry_of_dispatch_id, depth, dispatched_at, completed_at, created_at |
| `worker_dispatches` | dispatch_id, state, stage, worktree_id, agent_terminal_handle, start_options, last_error, updated_at |
| `worker_dock_facts` | dispatch_id, model |
| `worker_presence` | dispatch_id, presence, updated_at |
| `decision_gates` | id, run_id, task_id, question, options, status, resolution, created_at, resolved_at |
| `messages` | id, run_id, sequence, type, priority, from_handle, to_handle, thread_id, subject, body, created_at |
| `message_dispatch_provenance` | message_id, dispatch_id, task_id |

## 2. What redaction strips before data reaches the page

The local reader's order (`src/local/redact.ts`):

1. It reads the rows.
2. It cuts two kinds of text to a length, and masks both before the cut:
   - **Message bodies** (cut to 4000 characters, `redactThenCap`) are masked in a bounded part only: the 4000 characters
     shown and at most 4096 more (`REDACT_MARGIN`), up to the last white space in those. Text after that is not looked
     at, and it is not shown either. A secret that the cut would split is masked when that part holds enough of it for
     its pattern to match; the limit of this is under "What it does not cover".
   - **Task titles** (cut to 80 characters for the profiles' patterns, `title_pattern`) are masked over their whole
     length, so there is no such limit.
3. It builds the JSON answer and passes every **string value** of it (message bodies and subjects, task specs and
   results, gate questions, everything) through the same patterns once more (`scrub`) before it leaves the worker.
   Error answers are included, also the one of an event stream that cannot open.

The patterns are those in `shared/redact.json`, in their order. There is no setting to turn this off. Each match
becomes `[redacted:<kind>]`:

- `private-key`: a PEM private key block (to the end of the text when its END line was cut off);
- `url-credentials`: the `user:password` in `scheme://user:password@host` (scheme and host stay);
- `anthropic-key`, `openai-key`, `github-token` (classic and fine-grained), `aws-access-key`, `slack-token`,
  `google-api-key`: those providers' key shapes;
- `jwt`: a JSON Web Token;
- `bearer-token`: the token after `Bearer` (16 characters or more);
- `aws-secret-key`: the 40-character value of `aws_secret_access_key = ...`;
- `secret`: the value of any `NAME=value` or `NAME: value` whose name contains TOKEN, SECRET, PASSWORD, PASSWD,
  API_KEY, ACCESS_KEY or PRIVATE_KEY, when the value is at least 8 characters and not only digits (so
  `max_tokens=200` stays readable).

What it does not cover:

- **Object keys.** Only values are scrubbed. A few keys come from data: the task-status and message-type counts are
  keyed by status and type, and the profiles group dispatches by agent name and by a pattern made from task titles
  (`title_pattern`). The patterns are made from masked titles; statuses, types and agent names are passed on as
  they are.
- **A secret that goes on for more than 4096 characters past the cut of a message body.** The patterns are slow on
  very long text, so only the bounded part of step 2 is searched. A secret that starts in the 4000 characters shown and
  whose pattern needs text beyond that part (a huge JSON Web Token, whose last section lies there) is not matched, and
  its start stays visible. A private key block is masked to the end of the part either way.
- **On a board server: a secret directly after a non-ASCII letter.** Every pattern but `private-key` and
  `aws-secret-key` has to start at a word boundary (`\b` in `shared/redact.json`). The plugin's JavaScript counts only
  ASCII letters, digits and `_` as word characters; the server's Python also counts other letters, such as `é` or `ß`.
  So a token, a `NAME=value` or a URL with a password that is glued to such a letter (`éghp_…`) is masked by the
  plugin's local reader but can be missed by a board server, whose answers the worker passes on as they are.
  `tests/test_redact_data.py` records the difference.
- **Shapes the patterns do not know.** Redaction masks the listed shapes only.

A board server redacts its answers itself with the same file (unless whoever runs it starts it with `--no-redact`);
the worker passes those answers on as they are.

## 3. Network destinations

The worker starts HTTP requests only at these addresses:

- The user's own **Board sources** setting (Settings → Plugins → Podwatch → Board sources), one `label = address`
  per line. `local` (the default, `This desktop = local`) is the database above: no network at all. Any other address
  must be loopback `http` (`127.0.0.1`, `localhost` or `[::1]`, any port) or `https` with a host name (no IP
  address), with no path, query or credentials (`boardOrigin` in `src/relay.ts`). Anything else is refused and shown
  as an error on that line, which names the rule and the line's label but never repeats the address: it may hold a
  password.
- A `.orcaboard` file the user opens may name its own `baseUrl`, under the same rules.
- `http://127.0.0.1:8510` (a board server on this computer) in place of a `local` line, when the built-in reader
  cannot run in this Orca: its worker runtime has no `node:sqlite`, or the reader fails to start (for example when
  its `shared/` files cannot be read, `src/local/index.ts` `createLocal`). The plugin log says why.

To those addresses it sends only `GET` requests for the documented endpoints, each with only its documented query
parameters: `/api/health`, `/api/snapshot`, `/api/history`, `/api/profiles` and `/api/sources` (`GET_ENDPOINTS` in
`src/relay.ts`), and the event stream `/api/events` with `run`, `since` and `source` (`EVENTS_PARAMS`).

A redirect is never followed: every `fetch` in `src/relay.ts` and `src/worker.ts` uses `redirect: 'error'`, so a
server at an allowed address cannot send a request on to another address or path. The request fails, and the source
in the run rail says that the address answered with a redirect.

Nothing else: no telemetry, no update check, no CDN (d3 is in `shared/static/vendor/`). The views have no network of
their own; they ask the worker. The setup card and the error messages name the troubleshooting guide on GitHub
(`docs/guides/orca-panel.md#troubleshooting`); on the card it is an external link the user may click, which the
plugin does not fetch.

Orca host API calls (these stay inside Orca; they are no network requests):

- **Show in Orca** (`src/jump.ts`), only when someone clicks it: `workspace.list`, `terminal.list`, `terminal.focus`
  and `workspace.open` (capabilities `workspace:read` and `workspace:write`). `host.has('terminal.focus')` decides
  whether the action is offered.
- **Is a run's coordinator still open** (`src/local/terminals.ts`), for the `coordinator_open` field that folds a run
  into Ended: `workspace.list`, then `terminal.list` for the workspaces with live terminals and for Orca's floating
  terminals (capability `workspace:read`, nothing else). It asks at most once every 30 s, and only while a view reads
  the `local` source: a full board with an open stream, or an open compact panel (`Watchers` in `src/worker.ts`). A view
  gives its stream or watch back when it closes; one that vanished without doing so loses it after 45 s (full board) or
  90 s (compact panel). Changing Board sources starts nothing while no panel is open. A listing that is under way when
  the last view closes may finish. One that takes longer than 10 s is given up: it makes no further call, its late
  answers are dropped, and no new listing starts while one of its calls is still open. Of the answers it keeps the terminal ids, in memory; names, paths and titles are dropped, and
  nothing of it goes to a board server.
- `settings:own` is for reading the Board sources setting and noticing when it changes.

## 4. When the database is missing, locked or unexpected

In every case below the plugin returns no data from the file and shows why:

| Case | What the plugin does | What the user sees |
|---|---|---|
| No `orchestration.db` yet (Orca has not run an orchestration) | Opens nothing and creates nothing; checks again on the next request | "No runs yet. They appear here as soon as an orchestration runs in Orca." Health says `db_exists: false`. |
| The file is locked by another process | Waits up to 5 s, then answers 503; that request returns no data, and the next request or poll tries again | The source in the run rail shows "orchestration.db is locked by another process (...); this request returned no data, the next one tries again". |
| A table or column the SQL reads is missing (a file that is not Orca's database, or Orca and Podwatch versions that do not match) | Inside every read transaction, before its first data query, compares the file's column names with the table above (`pragma_table_info`: names, no rows). If one is missing, every data endpoint answers 503 and no data query runs. Never cached: a migration on another connection while Podwatch keeps its connection open is caught by the next request, and the reader recovers on the first request after a repair. | "orchestration.db does not have the tables and columns Podwatch reads (missing: ...), so Podwatch read no data from it. Check that this is Orca's orchestration database and that the Orca and Podwatch versions are compatible." in the run rail and the compact panel; health lists the missing columns and the top bar shows "schema: N missing" (cleared once the board reads again). |
| Extra tables or columns | Nothing: they are never named in a query | Nothing |

The 503 is the answer of the data endpoints (`/api/snapshot`, `/api/history`, `/api/profiles`, and `/api/events`
when a stream is opened). Two endpoints are advisory and keep answering 200: `/api/health` reports the problem in
its body (`ok`, `schema_ok`, `missing`, `error`), and `/api/sources` lists the local source as `live` as long as
health answers. An event stream that is already open cannot change its status to 503: a poll that fails (locked, or
the schema no longer matches) sends nothing and is tried again a second later, and the stream keeps sending its
`: ping` every 15 s. The board learns of the problem on its next snapshot (after a reconnect or a run change), and
the compact panel reads its snapshot again when its stream of the local source reconnects after a failure.

What the schema check covers: it checks table and column **names**, not what kind of object carries them. The
guarantee that only the listed tables and columns are read holds for a genuine Orca schema, where these names are
ordinary tables. A file that someone built with views or tables of the same names would be queried like Orca's (the
queries also rely on the implicit `rowid` of `tasks`, `dispatch_contexts` and `decision_gates` for ordering). The
worker reads only the one file section 1 names, so such a file would have to be put there.

## 5. What the plugin keeps and logs

All of this is kept on this computer. The one part that goes out again is the compact panel's run choice, as
described below.

- **Board preferences, in the full board's local storage** (the frame's `localStorage`):
  `orca-board.showDone` (whether finished work is shown, `1` or `0`) and `orca-board.railOpen` (which folded groups
  of the run rail are open, a list of state names such as `done`).
- **The compact panel's run choice**, kept locally by Orca for the plugin (`atom('run', …, { persist: 'plugin' })`
  in `src/panel.tsx`): `active`, or `<source id>~<run id>`. When the chosen run is on a board server, the worker
  sends that run ID back to that source in its requests: `/api/snapshot?run=<run id>` and
  `/api/events?run=<run id>` (`fetchOverview`, `fetchSnapshot` and the `Watcher` in `src/worker.ts`). The other
  sources are asked for their newest run (`active`, and `all` for the stream).
- **The Show in Orca diagnostic line**, written to the plugin log (`orca plugin logs contextum-ai.board-panel`) on each
  click (`src/jump.ts`): the agent's kind, its terminal handles and worktree path as the view sent them, the
  terminals tried and Orca's answer, the number and host ids of the workspaces Orca listed, up to five workspaces
  whose path or id ends like the worktree, the matched workspaces (id, path, host id), and up to ten terminals per
  workspace looked at (id and title).
- **The database path**, in the local source's `/api/health` answer (`db`) to the plugin's own views.
