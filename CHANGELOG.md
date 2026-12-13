# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.8] - 2026-12-13

Podwatch installs from Orca's plugin directory in one click. The board gets a filter and keys, and a terminal view; work nobody is on any more folds away, in the compact panel too. Redirects are never followed, and secrets are masked before text is cut. No new access is asked for.

- docs: install Podwatch from its page in Orca's plugin directory, <https://orca.dev/plugins/Contextum-AI/orca-board>
  (**Open in Orca**), from **Settings → Plugins** or with `orca plugin install contextum-ai.board-panel`. This
  repository's Git URL as a catalog is the fallback.
- board: a filter field at the lower left of the tree (`/`) dims everything that does not match, over tasks (title,
  id, status, spec, result), agents (agent, model, worktree, errors), health flags, gates, messages and started runs.
  Every word must match; a chip stays bright, with a count, when a task folded into it matches. Keys: `d` Show done,
  `f` Fit, `r` Replay and back to live, Escape clears the filter; the hint is next to the field. They do nothing
  while you type or with Ctrl, Alt or Cmd held, and Escape in another field, a list or the replay slider stays that control's own.
- plugin: the worker follows no redirect from a board server (`redirect: 'error'` on every request and stream), so
  the Board sources address rules hold for every request it makes; the source then says that the address redirects. The
  server's `--source` never followed one; tests now cover every redirect status there too.
- plugin and server: secrets are masked before a message body is cut to 4000 characters, before a task title is cut to
  a profile pattern, and (server) before a source's error line is cut. The cut could leave the start of a token
  that no pattern recognised any more. A body is searched up to 4096 characters past the cut, so a secret that runs
  on beyond that can still be split (`orca-panel/ACCESS.md`, section 2). The plugin also masks the error of an event
  stream that cannot open.
- plugin and server: the error about a refused board address (Board sources, an `.orcaboard` file's `baseUrl`,
  `--source`) names the rule and the entry and no longer repeats the address, which may hold a password. The run rail
  shows a file's `baseUrl` only once it is accepted.
- plugin: `ACCESS.md` is held to SQLite's own account of the columns each query reads, and a database that another
  process really holds locked is tested.
- plugin, Podwatch (compact): the same rules as the full board. Work left open folds with finished work ("4 done · 2
  left open"), the badge counts only failed and blocked tasks that still need someone (`open_issues`), the run picker
  lists runs by state in the run rail's order, and workers show their model and run time.
- plugin: the built-in local source fills `coordinator_open`, so a run whose coordinator terminal is closed folds
  under Ended as it does with a board server. It asks Orca for its workspaces and their terminals
  (`workspace:read`, which Podwatch already has) at most every 30 s while a view reads this desktop's runs, and
  keeps only terminal ids. The worker follows the sources for the compact panel only while one is open: closing the
  last one stops it, or a 90 s lease when it vanished without saying so. A listing that takes longer than 10 s is
  given up and asks for nothing more.
- server: `orca-board --tui` draws the board in the terminal: the run rail in the page's order, a task tree per
  active run (workers with agent, state and run time, retries, unmet dependencies, open gates, health flags),
  finished work folded into "N done" lines (`d` shows it), runs started by runs nested under their worker, the flags
  with their reasons and the newest messages. Keys to scroll and toggle; one plain view when piped. Standard
  library only, redacted like the API, works with `--demo`.
- board, plugin and `--tui`: work nobody is on any more folds away. Orca never closes a task whose worker stopped or
  failed, and coordinators often redo work as a new task, so such tasks stayed failed, blocked or ready for good and
  kept old runs under Needs attention. A task is now **left open** when it has no live worker and no pending gate and
  either a later task with the same title completed or nothing touched it for six hours (`leftOpen` in the page's
  logic); it folds with finished work into the chip ("112 done · 14 left open"). Runs carry `open_issues` (failed and
  blocked tasks by the same rule, from `sql/run_summary.sql`), and only those put a run under Needs attention.
- board, plugin and `--tui`: a run's last activity leaves out broadcasts (the same subject from one sender into two
  or more other runs within a minute), so a note posted into every run no longer makes old runs look active.
- board, plugin and `--tui`: when the profile window holds no heartbeat at all (some Orca versions send none), the
  stalled threshold is 30 minutes instead of 5 (`derived_from: "no-heartbeats"`, `history.heartbeats` in
  `/api/profiles`); `--threshold stalled=...` still wins.
- server: `orca_board/board_logic.py` is the page's board-logic block in Python (tree parents, focus folding, run
  times, health flags, run states and order); `tests/test_board_logic.py` runs the page's JavaScript in Node on the
  same snapshots and requires the same results.

## [0.4.7] - 2026-12-07

The plugin folder reads as plain source for the plugin directory's review, with no change to what Podwatch does or the access it asks for.

- plugin: `orca-panel/ACCESS.md`, linked from the plugin README, lists what the worker reads and where data goes:
  the one file it opens (`orchestration.db` in the folder `ORCA_USER_DATA_PATH` names; `node:sqlite` read-only,
  `PRAGMA query_only`, SELECT only), each SQL file in `shared/sql/` with the tables and columns it reads, what
  `redact.json` strips, the network destinations (the addresses in Board sources only) and the host calls behind
  Show in Orca. `tests/plugin/access.test.ts` holds it to the code on the synthetic fixture: one file, only the listed
  tables (an extra table of credential-looking rows never reaches an answer), message bodies redacted.
- plugin: a database without a table or column the SQL reads gets one clear answer, "orchestration.db does not have
  the tables and columns Podwatch reads (missing: …), so Podwatch read no data from it", from every data endpoint,
  checked in every read transaction before any data query (it used to run the queries until SQLite failed on one).
  A locked file says so. The compact panel shows the local source's own error and re-reads after its stream
  reconnects; the board clears its schema badge once the schema is back.
- plugin: `shared/static/vendor/d3.js` is formatted source: `dev/d3/build.mjs` turns every kind of minification off
  by name and lays the bundle out with Prettier 3.10.1 (pinned), 6276 lines, the longest 147 characters (was 1012).
  The build gives the same file from any folder.
- plugin: `redact.json` has one pattern per line (same content).
- plugin: inside `orca-panel/` the plugin is Podwatch and the server it talks to is "the Orca Board server" or "a
  board server" (README, log lines, error messages, the page's setup card). The package, the `orca-board` command,
  the plugin id and the catalog key keep their names.
- plugin: 65 files, 1.08 MB (was 64 files, 1.04 MB).

## [0.4.6] - 2026-12-01

Runs started from inside a worker are drawn under that worker, and link back to the run they came from.

- board: lineage across runs. A worker can start a run of its own (an orchestrator or a bot in its terminal, or a
  structured session); Orca records that terminal or session as the new run's coordinator. Run summaries from both
  readers now carry `started_by` (`{run_id, dispatch_id, task_id}` or null), from the new `run_starters.sql` and,
  on Orca versions with structured sessions, `run_starters_sessions.sql`. The board draws a started run as a dashed
  card under the starting worker's task and the parent run as a dashed card left of a started run's coordinator,
  both clickable; the coordinator's side panel gets a Lineage section, a task's panel lists the runs its workers
  started, and the run rail marks started runs with ↳ and their parent with "+N sub-runs". The compact panel puts a
  started run under its worker (a finished worker that started a run no longer folds away) and starts a started
  run's tree with "started from: …". Links stay within one source: terminal ids are unique only inside one Orca.
- board: a message from a terminal that coordinates the message's own run now resolves to that run's coordinator
  first. A started run's coordinator is the other run's worker terminal, so its messages showed as that worker's.
- demo: the mock has a third run, a theme pass started from inside the T3 frontend worker. The test fixture has a
  fourth, `run_c1c1c1c1c1c1`, started by worker D3.

## [0.4.5] - 2026-12-01

Show in Orca: jump from the board to an agent's terminal. Updating asks once for the new workspace access. The compact panel stops showing finished workers as working. The run rail folds runs that are over into an Ended group. The plugin is now the `orca-panel/` folder (62 files, 1.0 MB, was the whole repository: 160 files, 5.8 MB), so it installs from a catalog, no longer from the Git URL.

- plugin: the plugin folder is `orca-panel/`, no longer the repository root. Orca's plugin directory held 0.4.4 for a
  maintainer's review for size, with the whole repository counted as the plugin: the Python server, tests, docs, the
  demo GIF and screenshots. The manifest moved to `orca-panel/orca-plugin.json`, the listing images to
  `orca-panel/assets/` (re-saved with 256 colours, 1.2 MB to 0.4 MB; the icon is unchanged), and the plain-Node tests
  to `tests/plugin/`, outside the plugin. The board page, d3, the SQL and the redaction patterns the plugin shares
  with the server are byte-for-byte copies in `orca-panel/shared/`, written by `dev/sync_plugin.py`;
  `tests/test_plugin_folder.py` fails when a copy is stale, when the manifest names a file the folder lacks, when
  its version is not the package's, or when the folder passes 1.5 MB or 80 files.
- board: d3 is a readable bundle of the seven d3 v7 modules the page uses (`vendor/d3.js`, 162 KB), in place of
  the minified d3 7.9.0 build (`vendor/d3.min.js`, 280 KB on one line, with colour tables the board never used).
  Orca's plugin directory holds code that looks minified or packed for a person to read; this is the one file in
  the plugin that did. `dev/d3/build.mjs` builds it with esbuild from exact module versions (`dev/d3/package.json`
  and its lock file) and records its sha256 in `VENDOR.json`; a test checks the hash and that no line passes 2,000
  characters. The server now serves `/vendor/d3.js`; `/vendor/d3.min.js` is a 404.
- plugin: install from a catalog. Orca installs a plugin in a subfolder only from a catalog, so a Git URL install
  (**Add plugin → From a Git URL…**, `orca plugin install Contextum-AI/orca-board`) stops at 0.4.4. Install Podwatch
  from Orca's plugin directory once it is listed, or add this repository as a catalog (**Settings → Plugins → ⋯ →
  Catalog sources…**, `https://github.com/Contextum-AI/orca-board.git`, ref `main`; or `orca plugin catalog add
  Contextum-AI/orca-board`) and install `contextum-ai.board-panel` from it; `orca-catalog.json` pins each release to
  its commit and file hash. A catalog install updates itself. An existing Git install keeps its Board sources when
  the catalog install replaces it, and asks for approval once more.
- board: a new folded **Ended** group in the run rail, between Stale 12h+ and Done, for runs that left tasks open
  but are over: their coordinator moved on to a newer run (a later run of the same source shares a coordinator
  handle, so waves 0 to 4 of one coordinator end when it starts wave 5), its terminals are all closed, or it is
  Orca's legacy state (`run_legacy_local`). The rail says why: "3 open · superseded by …" or "3 open · coordinator
  closed". Runs with every task completed stay Done; a gate or a live worker still wins. Run summaries from the
  Python server carry `coordinator_open` (true, false, or null when unknown), from Orca's read-only
  `terminal list --json`, cached for 30 s (`ORCA_BOARD_ORCA_CLI`; never a bare `orca` on Linux). The plugin's local
  reader sends null.
- plugin: the compact panel no longer shows finished workers as working. Orca leaves a worker's presence at
  `working` after its dispatch settles; the panel now shows presence only while the worker runs (the board's own
  rule), and folds finished tasks and workers into a collapsed "N done" item under their parent, as the board folds
  them into "N done" chips. Failed workers, open tasks and pending gates stay in view.
- docs: re-shot `docs/demo.gif`, nine screenshots in `docs/screenshots/` and `docs/assets/social-preview.png` from the
  mock, same sizes, so they show the Podwatch header and the run rail grouped by state. The GIF presses Fit after
  Show done so the unfolded tree stays in view. `show-in-orca-1440.png` already showed Podwatch.
- plugin: **Show in Orca** jumps from the board to an agent's terminal. In the full board (sidebar panel and
  `.orcaboard` tabs) the side panel has a Show in Orca button for a task's current worker, for each of its workers and
  for the coordinator, and clicking a card's worker line (the coordinator card's run line) does the same; in the
  compact panel, click the coordinator, a task or a worker. Orca shows the agent's workspace and focuses its terminal,
  or opens the workspace when the terminal is gone, or says the terminal is closed or the agent is not in this Orca.
  The plugin's worker does it (`board.focusAgent`: `terminal.focus`, then `workspace.list` and `terminal.list` by the
  worker's worktree path, then `workspace.open`), with the terminal handles and worktree the board already reads (no
  new SQL). For a run on a board server it tries SSH and remote-runtime workspaces first, and for a run this desktop
  also has, this desktop's own handle first. Shown only inside the Orca desktop app when Orca offers
  `terminal.focus`; never in a browser.
- plugin: Show in Orca writes one diagnostic line per click to the plugin log (`orca plugin logs
  contextum-ai.board-panel`): the terminal ids tried and Orca's answer to each, what `workspace.list` returned (count,
  host ids, near rows), the matched workspaces and their terminals. A workspace matches the worker also by its id
  (the dispatch's `worktree_id`), by the path inside a `<repo id>::<path>` id, or by a path that ends with the
  worktree's behind a host prefix, across this machine's, `ssh:` and `runtime:` workspaces; the coordinator's terminal
  is looked for in up to 30 workspaces. In the matched workspace the terminal comes from Orca's own `terminal.list`
  ids (by the board's terminal id, else the task or agent title, else the only terminal), so a desktop attached to
  another machine's Orca runtime, which answers `terminal_handle_stale` for that runtime's handles, still reaches the
  agent (or opens its workspace). Messages: "This agent has finished; its workspace and terminal are gone" and "This
  agent runs on an Orca this app isn't connected to". The guide has a table of what works in which setup.
- plugin: Show in Orca works on the Orca desktop with this machine's workspaces, with SSH workspaces, and with
  remote-host projects added to the desktop's own Orca. It does not work in a desktop window attached as a whole to a
  remote Orca runtime: Orca's plugin API reaches only the desktop app's own runtime (a limit as of Orca 1.4.x), and
  the message says so ("Orca can't show this agent from here: this window is attached to a remote Orca runtime, …").
  Not in the browser or Orca's web client. The diagnostic line is written once per click (it was written twice).
- plugin: new access, asked for once on update: `workspace:read` and `workspace:write` ("Read your projects and
  workspaces …" and "Open and rename your workspaces, … focus their terminals …" in Orca's approval list). Podwatch
  uses them only for Show in Orca. See [the Orca guide](docs/guides/orca-panel.md#show-in-orca).

## [0.4.4] - 2026-11-30

The plugin is listed as Podwatch, and the repository moved to the Contextum-AI organization.

- plugin: listed as **Podwatch**. Orca's plugin directory keeps display names starting with "Orca" for its own
  plugins and refused "Orca Board". The plugin, its panels, the `.orcaboard` editor and the page header are now
  Podwatch; hints say Settings → Plugins → Podwatch → Board sources. The package, the `orca-board` command, the
  repository and the plugin id `board-panel` keep their names. Cover and screenshots re-shot.
- The repository is now [Contextum-AI/orca-board](https://github.com/Contextum-AI/orca-board) (GitHub redirects the
  old ClemenceChee URLs). The plugin installs as `contextum-ai.board-panel`; a plugin installed from the old Git URL
  keeps `clemencechee.board-panel` until it is removed and installed again from the new URL. The macOS LaunchAgent
  label stays `io.github.clemencechee.orca-board`, so installed services keep working.

## [0.4.3] - 2026-11-30

- chore: Author shown as Contextum AI & Data Solutions GmbH, in Orca (plugin `author.name`) and on PyPI (`pyproject.toml` `authors`).

## [0.4.2] - 2026-11-30

- plugin: an icon (`icon` in `orca-plugin.json`, `docs/plugin/icon.png`, 512×512), shown beside the plugin name and
  on `.orcaboard` tabs.

## [0.4.1] - 2026-11-29

The run rail says which runs need you, and the plugin has a page in Orca's plugin directory.

- feat: the run rail groups runs by where they stand: Needs you (open gate), Needs attention (failed or blocked, nothing
  running), Running, Quiet, Stale 6h+ (open work, quiet 6 to 12 hours), Stale 12h+ and Done, newest activity first. Each run says why
  in a few words ("1 gate open", "2 failed · 40m ago", "1 worker · quiet 57m", "done 3h ago"). Stale 12h+ and Done fold
  into their heading and the choice is remembered. Logic in `runState`/`sortRuns`, tested in `orca-panel/test/logic.test.ts`.
- plugin: a cover and four screenshots for the plugin page in Orca's directory (`cover` and `screenshots` in
  `orca-plugin.json`, images in `docs/plugin/`, shot from the synthetic mock run).

## [0.4.0] - 2026-11-29

On the desktop you now install only the Orca plugin: no Python, no server. Anyone can try the board without Orca.

- The plugin reads this desktop's Orca database itself. Board sources defaults to `This desktop = local`; board
  servers for remote Orcas work as before and merge with the local runs.
- `uvx orca-board --demo` serves a synthetic run that keeps moving, so you can see the board without Orca.
- A new README with three install paths, and `examples/` with ready-made `.orcaboard` files, Board sources
  settings, health thresholds and a remote-server walkthrough.
- The server and the plugin share the same SQL files, redaction patterns and golden answers.

### Updating from 0.3

1. Board server (only for remote Orcas, or a server on this desktop on purpose): update with the tool you installed
   it with, then restart it: `uvx orca-board@latest`, `uv tool upgrade orca-board`, `pipx upgrade orca-board` or
   `pip install -U orca-board`.
2. Plugin: in a terminal that talks to your desktop Orca, run `orca plugin update clemencechee.board-panel` (on
   Linux the command is `orca-ide`).
3. A Board sources setting saved with 0.3 (`This desktop = http://127.0.0.1:8510`) is kept as it is; switch it to
   `This desktop = local` to stop needing the server on this desktop.

### Changed

- docs: README refresh, examples/. The README leads with what you see and three install paths (the Orca plugin,
  `uvx orca-board`, one board for several Orcas), how it works and how to update; Orca's own menu wording
  "Add plugin → From a Git URL…" in the README and guides. New `examples/`: `.orcaboard` files, Board sources
  settings, health thresholds, a remote-server walkthrough and the service printers' output (regenerate with
  `python3 dev/make_examples.py`), checked by `tests/test_examples.py` and `orca-panel/test/examples.test.ts`.
- feat(plugin): built-in local source, no server needed on the desktop. The plugin's worker reads this desktop's
  `orchestration.db` itself (`node:sqlite`, read-only plus `query_only`, one read transaction per snapshot and per
  poll) from the folder Orca names in `ORCA_USER_DATA_PATH`, with the server's own SQL files, redaction patterns and
  change feed, held to the same golden answers. Board sources now defaults to `This desktop = local`; an existing
  `This desktop = http://127.0.0.1:8510` setting is kept as it is, and board servers (remote Orcas, or this desktop on
  purpose) work as before, merged by run id with the local runs. Before any orchestration the board says "No runs
  yet" instead of an error; the setup card is now only for a board server on this computer that never answered, and
  for a saved http line (such as the 0.3 default) it adds "Or switch Board sources to This desktop = local (no server
  needed)" when this Orca can run the built-in reader. On
  an Orca whose workers lack `node:sqlite`, `local` falls back to `http://127.0.0.1:8510` and the plugin log says why.
  No new plugin capability. The Node tests run on Linux, macOS and Windows.
- feat: `orca-board --demo` (or `ORCA_BOARD_DEMO=1`) serves a built-in synthetic run that keeps moving, so `uvx
  orca-board --demo` shows the board without Orca. It reads no database, refuses `--db` and `--source`, shows a "demo
  data" badge and starts over every ten minutes. The generator moved from `dev/mock_api.py` into the package
  (`orca_board/demo.py`); the mock is now a thin wrapper that runs the real server on it, and its dispatches and
  messages gained the `presence_at` and `body_truncated` fields of the real API.
- refactor: the SQL moved to `orca_board/sql/*.sql` (one query per file) and the redaction patterns to `orca_board/redact.json`, so the plugin's planned local reader can use the same files; golden API answers in `tests/golden/` (regenerate with `python3 dev/make_goldens.py`). No change in behaviour.

## [0.3.1] - 2026-11-29

Fresh installs work on older Pythons and say what is wrong when the board cannot be reached.

- Python 3.9+ is supported, including the Python that comes with the macOS Command Line Tools.
- A 45 s stream watchdog in the plugin and the browser page reconnects a silent event stream instead of showing
  stale "live" data.
- Error messages name the cause (nothing running, no answer, other) and what to do.
- A first-run setup card shows how to start the board server instead of a red error.
- Neutral mock agent name and a larger demo GIF.

### Changed

- Python 3.9 is the minimum (was 3.11), so the Python that comes with the macOS Command Line Tools runs the board;
  CI tests 3.9 and 3.14 on Linux, macOS and Windows and 3.10 to 3.13 on Linux.
- docs: neutral mock agent name, larger demo GIF
- plugin: a relayed event stream with no data for 45 s ends and reconnects instead of showing stale "live" data (also the compact panel and the board page in a browser); "not reachable" errors now say the cause (nothing running, no answer in 20 s, other) and what to do; a fresh install shows how to start the board server instead of a red error; `ORCA_BOARD_LOG=1` also logs event streams opened and closed with the count. Troubleshooting table in the plugin guide.

## [0.3.0] - 2026-11-29

Focus on the work that is still running: finished work folds away, and live run times, health flags and agent
profiles show where a run is slow or stuck.

- Finished work folds away by default: finished subtrees collapse into "N done" chips, a failed task is never folded,
  and **Show done** draws everything. The same in a browser and in the Orca plugin, live and in replay.
- Live run times on worker lines, in the side panel (start, end, run, waiting and gate time) and in the stats strip
  (median and longest).
- Health flags, shown and never acted on: stalled, long-running, retry storm, fan-out and waiting on a decision
  gate, each with its reason and numbers. Thresholds via `--threshold NAME=VALUE` / `ORCA_BOARD_THRESHOLDS`,
  otherwise derived from the source's history or defaults.
- Agent profiles and bottlenecks: `GET /api/profiles` gives per-agent dispatches, failure rate and median / P95 run
  time over recent runs, and the slowest task title patterns; opened from the Workers tile.

### Added

- Focus on active work, on by default: under each parent, finished subtrees fold into one "N done" chip, with their
  lineage and dependency lines; a click shows them dimmed. Active, pending, blocked and failed tasks stay at full
  strength, a failed task is never folded, and the path to active work is kept (dimmed). **Show done** (bottom right
  of the board, remembered per viewer) draws everything. The same in a browser and in the Orca plugin, live and in
  replay, with smooth re-layout.
- Run times: live workers show a short run time ("12m") on their worker line; the side panel shows a task's start,
  end, run time, waiting time and time on decision gates, and each worker's run time; the stats strip shows the
  median and longest task run time.
- Health flags, shown and never acted on: stalled, long-running, retry storm, fan-out and waiting on you, as small
  pills on cards, a Health tile in the stats strip and a Health list in the side panel, each with its reason and
  numbers. Thresholds via `--threshold NAME=VALUE` / `ORCA_BOARD_THRESHOLDS`, otherwise derived from the source's
  history (heartbeat gaps, earlier runs' fan-out) or defaults.
- Agent profiles: `GET /api/profiles?run=&window=` (per agent: dispatches, failure rate, median and P95 run time over
  the last N runs, next to this run's; slowest task title patterns by P95), opened from the Workers tile. Allowed
  through `--source` and the plugin's relay.
- `presence_at` (`worker_presence.updated_at`) on Dispatch objects.
- The mock (`dev/mock_api.py`) has a wide fan-out with finished children, one example of each health flag, and
  answers `/api/sources` and `/api/profiles`.

## [0.2.0] - 2026-11-29

The full board inside Orca, installable from the repository's Git URL, and one board for several Orcas.

- The Orca plugin shows the full board as a right-sidebar panel and as a tab for `.orcaboard` files, next to the
  compact panel, and installs from the Git URL `https://github.com/ClemenceChee/orca-board` (manifest now at the
  repository root).
- The plugin's **Board sources** setting shows several board servers at once, grouped by source in the run rail.
- `orca-board --source LABEL=URL` and `--label` give one board for several Orcas; runs that several sources share
  are merged by run id and shown with a badge per source.
- The Windows desktop app's database location, `%APPDATA%\orca`, is confirmed on a real install.
- The replay text now says 1× to 1800× (60× by default); the mock uses neutral wording and the screenshots, demo
  and social preview are re-shot from it.

### Added

- The full board inside Orca: the Orca plugin now shows the board page itself (task tree, dependency edges, message
  particles, gate diamonds, stats strip, run rail, side panel, ticker, replay) as a right-sidebar panel and as a
  main-area tab for `.orcaboard` files, next to the compact panel (now titled "Orca Board (compact)"). The frames load
  the same `orca_board/static/index.html` and `vendor/d3.min.js` the server serves; only the transport differs.
- The plugin's worker relays the board API to the frames (`orca-panel/src/relay.ts`): only the documented GET
  endpoints and their query parameters, only on the configured board addresses, answers passed through as the server sent
  them, and `/api/events` pushed to the frame with reconnect.
- `.orcaboard` files: a small JSON config (`run`, `source`, `baseUrl`); an empty file means every source. Examples
  in `orca-panel/board.orcaboard` and `orca-panel/mock.orcaboard`.
- Several board sources at once: the plugin setting **Board sources** lists board servers as `label = address`
  lines (default `This desktop = http://127.0.0.1:8510`), for example the desktop's own board plus a remote host's.
  Inside Orca the run rail groups runs by source with a live / reconnecting / unreachable dot, a run is drawn,
  followed and replayed from its own source, and an unreachable source shows its address and keeps being retried
  without affecting the others. The compact panel has one section per source; an `.orcaboard` file can pin a
  `source` by label. Browser mode is unchanged: one server, no source UI.
- Board addresses may be loopback `http` on any port or `https` with a host name (no path, query or credentials),
  so a board published on a private VPN or behind a reverse proxy works without a port forward. Errors name the
  address tried and Settings → Plugins → Orca Board → Board sources.
- `dev/orca_frame_sim.mjs`: tries the plugin's full-board views in a browser with a stand-in `window.orca`, over
  two board sources; `dev/mock_api.py --name` tells two mocks apart.
- One board for several Orcas: `orca-board --source LABEL=URL` (repeatable, or `ORCA_BOARD_SOURCES`) adds other
  board servers, for example a remote `orca serve` host's board on a VPN name, next to this board's own database
  (named by `--label` / `ORCA_BOARD_LABEL`, default `This machine`). Source URLs follow the plugin's address rules
  (loopback `http` or `https` with a host name, no path); anything else stops startup with exit status `2`.
- `GET /api/sources` and a `source=<label>` parameter on `/api/health`, `/api/snapshot`, `/api/history` and
  `/api/events`. For a remote source the server sends only the documented GET endpoints and parameters on and passes
  the answer back (redacted again unless `--no-redact`); `/api/events` is streamed through and reopened from the last
  message after a short drop. Without `source`, every endpoint answers as before.
- In a browser, a board with sources shows the same grouped run rail as the plugin (labels, status dots, the error
  of an unreachable source, which keeps being retried), and routes every call for a run to its source; the page
  still talks to its own server only (`connect-src 'self'`). With one source the page is unchanged.
- In the plugin, a board server that has sources is expanded into them, and a source the plugin already lists under
  the same address is not listed twice. The relay allowlist adds `/api/sources` and `source=`.
- `--print-systemd-unit`, `--print-launchd-plist` and `--print-windows-task` carry `--source` and `--label`.
- Runs with the same id on several sources (a desktop Orca that works through a remote runtime keeps copies of the
  remote's runs) are listed once, under **On several sources**, with a badge per source; drawn from the copy with the
  newest activity on a reachable source (tie: the local one), switchable from the badges in the rail and next to the
  run title. Each source's section header shows its label, status and run count, and the selected run's source shows
  next to its title, also in the narrow Orca sidebar.
- `dev/mock_api.py --shared-runs`: two mocks share the live run's id, to try the merge; a mock with a `--name` now
  has run ids of its own otherwise.

### Changed

- The plugin installs from the repository's Git URL: its manifest moved from `orca-panel/orca-plugin.json` to
  `orca-plugin.json` at the repository root, and its id is now `board-panel` (ids starting `orca-` install only from
  Orca's official catalog). It needs Orca 1.4.248 or newer and asks for `settings:own` (its Board sources setting),
  no longer `storage:own`. The Python package is unchanged.
- The board page loads d3 by a relative path (`vendor/d3.min.js`) and reaches the API through a small transport
  adapter; in a browser it uses `fetch` and `EventSource` exactly as before. The server's CSP and Host checks are
  unchanged.
- Inside an Orca frame the page follows Orca's theme colours and fonts, and in a narrow sidebar the run rail and
  stats become scrolling strips. A browser window keeps the layout it had.
- The Windows desktop app's database location, `%APPDATA%\orca\orchestration.db`, is confirmed on a real install
  (found without `--db`); docs and README say so. macOS stays unconfirmed.
- `docs/guides/orca-panel.md` rewritten: install from the Git URL or a folder, the `--approve <fingerprint>` flow, the
  three views, SSH-remote workspaces, and the browser route for Orca headless users.
- README and getting-started: the replay scrubber offers 1× to 1800× (60× by default), not "up to 60×".
- Synthetic mock (`dev/mock_api.py`): the T1 task, its result, the G1 gate and its message use neutral wording
  ("T1 evaluate existing tools") instead of naming other projects.
- Re-shot `docs/demo.gif`, the six `docs/screenshots/*.png` and `docs/assets/social-preview.png` from the updated
  mock, at the same sizes and themes. The new replay screenshot has no overlapping cards.

## [0.1.0] - 2026-11-29

First public release.

### Added

- Read-only server (`server.py`, Python standard library only) on `127.0.0.1:8510`, with `/api/snapshot`,
  `/api/events` (Server-Sent Events), `/api/history` and `/api/health`.
- All SQL in `board_sql.py`: SELECT-only, connections opened with `mode=ro` and `PRAGMA query_only=ON`, and a
  `REQUIRED_COLUMNS` schema check reported by `/api/health` (`schema_ok`, `missing`).
- Board page (`index.html`, d3 7.9.0 vendored): a left-to-right task tree by `parent_id` with dependency edges,
  worker badges (agent, model, presence, retries), worker-spawned workers, pulses, completion flashes and failure
  shakes, message particles by type, decision-gate diamonds, a side panel, an event ticker, a replay scrubber, dark
  mode and reduced-motion support.
- Live stats strip for the focused run: tasks, workers, messages, gates and timing.
- Synthetic mock server (`dev/mock_api.py`, port 8519) for development and screenshots.
- Test suite: `python3 -m unittest -v`, with an optional live smoke test on a copy of the real database
  (`ORCA_BOARD_TEST_LIVE=1`).
- Experimental Orca sidebar plugin (`orca-panel/`) that reads the board's API.
- Hardened systemd user unit.
- Documentation, licence (MIT) and community files.

[Unreleased]: https://github.com/Contextum-AI/orca-board/compare/v0.4.8...HEAD
[0.4.8]: https://github.com/Contextum-AI/orca-board/compare/v0.4.7...v0.4.8
[0.4.7]: https://github.com/Contextum-AI/orca-board/compare/v0.4.6...v0.4.7
[0.4.6]: https://github.com/Contextum-AI/orca-board/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/Contextum-AI/orca-board/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/Contextum-AI/orca-board/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/ClemenceChee/orca-board/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/ClemenceChee/orca-board/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/ClemenceChee/orca-board/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/ClemenceChee/orca-board/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/ClemenceChee/orca-board/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/ClemenceChee/orca-board/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/ClemenceChee/orca-board/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ClemenceChee/orca-board/releases/tag/v0.1.0
