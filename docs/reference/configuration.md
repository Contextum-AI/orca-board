# Configuration reference

For anyone running the board with non-default settings. Command-line flags take precedence over environment variables.

## Command line

```text
orca-board [--port PORT] [--db PATH] [--demo] [--allow-host HOST]... [--no-redact]
           [--source LABEL=URL]... [--label LABEL]
           [--once [--run RUN_ID]] [--tui [--interval SECONDS]] [--version]
           [--print-systemd-unit | --print-launchd-plist | --print-windows-task]
```

From a clone, `python3 server.py` takes the same flags.

| Flag | Meaning |
|---|---|
| `--port PORT` | Port to listen on. Default `8510`. Example: `orca-board --port 8511`. |
| `--db PATH` | Orca database to read. Default: the first that exists of Orca's data folders for your OS, `~/.orca/orchestration.db` first; see [where the board looks](../guides/install.md#where-the-board-looks-for-orcas-database). |
| `--demo` | Serve a built-in synthetic run that keeps moving (tasks dispatch and finish, a failure and a retry, gates open and resolve, messages, health flags), to try the board without Orca. No database is looked for or opened, `ORCA_BOARD_DB` and `ORCA_BOARD_SOURCES` are ignored, and the page shows a **demo data** badge. The run starts over every ten minutes. Same port, Host check, CSP and redaction as usual; if a board already runs on 8510, add `--port 8519`. Cannot be combined with `--db`, `--source` or a `--print-…` flag (exit status `2`). With `--once`, prints a snapshot of the synthetic run. |
| `--once` | Print one snapshot of the active run as JSON (the `/api/snapshot` shape) and exit. |
| `--run RUN_ID` | With `--once`: the run to print instead of the active one. |
| `--tui` | Show the board in this terminal instead of serving it, with the page's rules (a port of its logic, tested against it): the run rail grouped and ordered by state (Stale 12h+, Ended and Done folded to counts), and for each run that needs you, needs attention, runs or is quiet, its task tree: the coordinator, tasks under their parent (or under the task whose worker started them), each task's worker with agent, state and run time, retries, unmet dependencies, open gates and health flags. Finished work and work left open (see [left open](#left-open)) fold into "N done · M left open" lines; runs started from a worker hang under that worker's task. Below the trees: the health flags with their reasons, and the newest messages (heartbeats hidden). Keys: `q` quit, `d` show done, `a` all runs, `m` messages, arrows, `j`/`k`, PgUp/PgDn, space, `g`/`G` to scroll. Redraws every `--interval` seconds. Reads this machine's database only (`--source` is ignored); `--threshold` applies as on the server. Redacts like the API unless `--no-redact`. Piped (`orca-board --tui \| less`), it prints the whole view once without colour and exits. `NO_COLOR` turns colour off. With `--demo`, shows the synthetic runs. |
| `--interval SECONDS` | With `--tui`: seconds between redraws. Default `2`, at least `0.5`. |
| `--allow-host HOST` | Also answer requests whose `Host` header is `HOST`. Repeatable. `name:port` allows that port only; a bare `name` allows any port. Use it when the browser reaches the board under another name or port, for example an SSH tunnel on local port 8511 (`--allow-host localhost:8511 --allow-host 127.0.0.1:8511`) or a VPN name. No schemes, paths or wildcards. See [host check](#host-check). |
| `--source LABEL=URL` | Also show another orca-board server, for example a remote Orca host's board: `--source "Remote=https://board.example.ts.net"`. Repeatable, at most 8. See [sources](#sources). |
| `--label LABEL` | The name of this board's own database next to its sources. Default `This machine`. |
| `--threshold NAME=VALUE` | A health threshold the page flags against, for example `--threshold stalled=10m --threshold retries=5`. Repeatable; several may share one flag, comma-separated. See [health thresholds](#health-thresholds). |
| `--no-redact` | Send secrets found in Orca data (tokens, keys, passwords) as they are, instead of masking them. Prints a warning at startup. See [redaction](#redaction). |
| `--version` | Print the version and exit. |
| `--print-systemd-unit` | Linux: print a systemd user unit for this install and exit. See [run as a service](../guides/run-as-a-service.md). |
| `--print-launchd-plist` | macOS: print a LaunchAgent plist for `~/Library/LaunchAgents` and exit. |
| `--print-windows-task` | Windows: print the cmd.exe commands that create a scheduled task starting the board at logon, and exit. |

The three printers only print: they write no file and register nothing. Only one can be given at a time.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `ORCA_BOARD_PORT` | `8510` | Port to listen on. |
| `ORCA_BOARD_DB` | Orca's data folder, see `--db` | Database to read. |
| `ORCA_BOARD_DEMO` | unset | `1` (or `true`, `yes`, `on`) does what `--demo` does. Ignored by the `--print-…` flags. |
| `ORCA_BOARD_LOG` | unset | `1` logs each request to stderr, and one line per event stream opened or closed with the number open (`event stream opened (3 of 16 open)`). |
| `ORCA_BOARD_ALLOWED_HOSTS` | unset | Comma-separated extra hosts, as for `--allow-host`; both are combined. Example: `ORCA_BOARD_ALLOWED_HOSTS=board.example,localhost:8511`. |
| `ORCA_BOARD_SOURCES` | unset | `LABEL=URL` entries separated by commas or new lines, as for `--source`; both are combined. Example: `ORCA_BOARD_SOURCES=Remote=https://board.example.ts.net`. |
| `ORCA_BOARD_LABEL` | `This machine` | As `--label`; the flag wins. |
| `ORCA_BOARD_ORCA_CLI` | see right | The Orca CLI the server runs, read-only, as `<cli> terminal list --json` (3 s timeout, cached for 30 s) to fill each run's `coordinator_open`: whether a coordinator terminal is still open. The run rail puts a run whose coordinator terminals are all closed under **Ended**. Unset: `~/.orca/cli/bin/orca` when it is executable, else `orca-ide` on `PATH`, else, on macOS and Windows only, `orca` on `PATH` (on Linux a bare `orca` can be the GNOME screen reader, so it is never run). Set it empty (`ORCA_BOARD_ORCA_CLI=`) to run nothing; `coordinator_open` is then `null`. A failure gives `null` and one line on stderr. |
| `ORCA_BOARD_THRESHOLDS` | unset | `NAME=VALUE` entries separated by commas, as for `--threshold`; a flag wins over the same name here. Example: `ORCA_BOARD_THRESHOLDS=stalled=10m,gate_wait=30m`. For a service, set it in the unit's environment. |

## Bind address

The server binds `127.0.0.1` only. There is no flag or variable to change this: the board has no authentication, so
listening on other interfaces would publish your runs. For access from another machine, see
[remote access](../guides/remote-access.md).

## Host check

The board answers only requests addressed to it by a loopback name with its own port: `Host: 127.0.0.1:<port>`,
`localhost:<port>` or `[::1]:<port>`. Any other `Host` gets `421 Misdirected Request` with a short plain-text note
that names the refused host and the flag to add, and no data (the first refusal of each host is also logged to
stderr). This stops DNS-rebinding attacks from web pages in your browser. Requests to `/api/*` that carry an `Origin` header must come
from one of the same hosts, or they get `403`. The board sends no CORS headers, so no other site can read the API.

If you reach the board through a tunnel on another local port, or through a proxy under another name, add that
host with `--allow-host` or `ORCA_BOARD_ALLOWED_HOSTS`. More: [security model](../explanation/security.md).

## Sources

`--source LABEL=URL` makes this board show another board server's runs next to its own: one board for several Orcas,
for example the desktop's Orca and a remote `orca serve` host. The page lists every source in the run rail, and the
API takes `source=<label>` ([API](api.md#sources-source-and-get-apisources)). The browser only ever talks to this
board; this board reads the source.

- **URL**: `http://127.0.0.1:<port>` (or `localhost`, `[::1]`) on any port, for a board on this machine or an SSH
  tunnel, or `https://<host name>[:port]` for a board behind a VPN name or a reverse proxy with a certificate. No
  path, query, fragment or user name, no IP address for `https`, and no plain `http` to another machine. The
  certificate is checked as usual (system trust store).
- **LABEL**: 1 to 40 letters, digits, spaces, `_`, `.` or `-`; unique (case-insensitive), and not the same as
  `--label`. A source may not point at this board's own port.
- The remote board must answer this board's requests: they carry `Host: <the URL's host>`, so a board reached by a
  VPN name needs `--allow-host <that name>` there, as it does for a browser ([host check](#host-check)). A board
  that refuses gives the error "refused the Host header (421)".
- Anything else is refused at startup with a one-line reason and exit status `2`.

```sh
orca-board --source "Remote=https://board.example.ts.net:8510"
orca-board --label Desktop --source "Build=https://build.example.ts.net" --source "Tunnel=http://127.0.0.1:8511"
```

## Health thresholds

The page shows health flags on cards, as a count in the stats strip and as a list in the side panel
([how they work](../explanation/architecture.md#the-live-loop)). The board only shows them; it never acts on them.
Each threshold is either set here, derived from the source's own history (`GET /api/profiles` returns both the value
and where it came from), or a default. In a browser on a board with `--source`, and in the Orca plugin, each source
is judged with its own server's thresholds; the plugin's built-in local source uses the defaults and the derived values
(it has no `--threshold`).

| Name | Unit | Default | Derived when not set | Flags |
|---|---|---|---|---|
| `stalled` | seconds, or `s`/`m`/`h`/`d` | 5 min | 3 × the P95 gap between one worker's heartbeat messages in the window, kept within 1 min and 1 h, once there are at least 5 gaps; 30 min when the window holds no heartbeat at all (some Orca versions send none, so a busy worker only looks quiet) | A live worker marked `working` with no heartbeat, message, status change or presence change for longer. |
| `gate_wait` | seconds, or `s`/`m`/`h`/`d` | 10 min | no | A decision gate pending for longer: shown as waiting on you. |
| `retries` | count | 3 | no | A task with this many retries or more (`retries` + 1 dispatches). |
| `fanout` | count | 12 | the P95 of each earlier run's widest fan-out, never below 5, once there are at least 5 earlier runs in the window | More child tasks than this under one task or the coordinator. |
| `depth` | count | 3 | the P95 of each earlier run's deepest worker, never below 2, with the same rule | A live worker deeper than this (workers starting workers). |
| `samples` | count | 5 | no | Long-running needs at least this many finished workers of the same kind; with fewer there is no flag. |
| `window` | runs | 20 | no | How many runs `/api/profiles` looks at: the runs up to and including the shown one. |

Long-running has no threshold of its own: a live worker is flagged when it has run longer than the P95 of the
finished workers whose task title has the same pattern (digits ignored, so `Probe #3` and `Probe #12` compare), or,
without enough of those, of the same agent. Values outside the allowed range, unknown names and a unit on a count
are refused at startup with exit status 2.


## Left open

Orca never closes a task whose worker stopped or failed, and coordinators often redo the work as a new task, so the
old task stays `failed`, `blocked`, `ready` or `pending` for good. The board (page, Orca plugin and `--tui`) treats a
task as **left open** when it is not completed, no worker of it is live and no decision gate of it is pending, and
either:

- **redone:** a later task of the same run with the same title (compared lower-cased A to Z and trimmed of spaces)
  completed, or
- **stale:** nothing touched it for 6 hours: not its creation or completion, its workers' dispatch, end, update or
  presence, nor a gate of it.

A task that waits on a dependency that is still open (and not itself left open) is kept. Left-open tasks fold with
finished work into the chip under their parent ("112 done · 14 left open"); **Show done** (`d` in `--tui`) brings both
back. A run's `open_issues` (in `/api/snapshot`) counts its failed and blocked tasks by the same rule, and the run rail
puts a run under **Needs attention** only for those, so failures nobody needs to act on any more do not hold a run
at the top. The rail's **last activity** leaves out broadcasts: a message whose sender sent the same subject into two
or more other runs within a minute.
## Redaction

On by default. Every text the API returns (task titles, specs and results, worker errors, gate questions and
resolutions, message subjects and bodies, run objectives) and the output of `--once` are scanned for secret-shaped
strings, and each match is replaced with a marker such as `[redacted:github-token]`. Recognised: GitHub tokens,
OpenAI and Anthropic keys, AWS access keys and secret keys, Slack tokens, Google API keys, JWTs, PEM private keys,
`Bearer` tokens, `user:password@` in URLs, and values of keys named like `*TOKEN*`, `*SECRET*`, `*PASSWORD*` or
`*API_KEY*`. It is pattern matching, so a secret without a recognisable shape is not caught. The database is never
changed. `--no-redact` turns it off. The patterns are in `orca_board/redact.json`.

Two limits: a message body is masked before it is cut to 4000 characters, over those and at most 4096 more, so a secret
that runs on past that can still be split; and most patterns start at a word boundary, where Python counts a letter such
as `é` as part of the word, so a secret directly after such a letter is missed.

## Limits

| Limit | Value | Over the limit |
|---|---|---|
| Concurrent `/api/events` streams | 16, relayed source streams included | `503` with `Retry-After: 10` |
| Relayed `/api/events` streams per source | 8 | `503` with `Retry-After: 10` |
| A source's answer | 4 s to connect, 15 s to answer, 32 MiB | `504` or `502` |
| Request path plus query string | 2048 bytes | `414` |
| `messages=` on `/api/snapshot` | 0 to 2000 | clamped |
| `window=` on `/api/profiles` | 1 to 200 runs | clamped |
| Idle connection, or a stream whose client stopped reading | 30 s | connection closed |

## Exit status

| Status | Meaning |
|---|---|
| `0` | Clean shutdown (Ctrl+C, or SIGTERM from a service manager), or `--once`, `--version` or a `--print-…` flag succeeded. |
| `1` | The database does not exist (without `--db`, the message lists every place the board looked) or cannot be read. |
| `2` | The port is already in use, the OS does not let the board use it (for example a port Windows reserved), or a flag or variable has an invalid value (such as a bad `--allow-host`, `--source`, `--label` or `--threshold`), or `--demo` was combined with `--db`, `--source` or a `--print-…` flag. |

## Startup checks

Before binding, the server checks that the port is free. It then compares the columns it needs (`REQUIRED_COLUMNS` in
`board_sql.py`) with the live schema and warns about any that are missing; `/api/health` reports the same.
