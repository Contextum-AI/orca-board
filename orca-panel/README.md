# Podwatch (experimental)

Podwatch is the Orca plugin of [Orca Board](../README.md): plugin id `board-panel`, display name Podwatch. It draws
the live task tree of Orca orchestration runs, read from this desktop's own Orca and from Orca Board servers. This
folder is the plugin folder, the only part of the repository Orca installs: its manifest is
[`orca-plugin.json`](orca-plugin.json). The full-board views load the board page from `shared/static/index.html`, a
byte-for-byte copy of [`../orca_board/static/index.html`](../orca_board/static/index.html). `shared/` also holds d3,
the SQL and the redaction patterns; `python3 ../dev/sync_plugin.py` writes the copies after a change to the
originals, and `tests/test_plugin_folder.py` fails while one is stale. The plain-Node tests are in
[`../tests/plugin/`](../tests/plugin/), so they are not installed.

What the plugin reads, where data goes, and what it does when the database is missing or unexpected:
[ACCESS.md](ACCESS.md).

Install it from [Orca's plugin directory](https://orca.dev/plugins/Contextum-AI/orca-board) (**Open in Orca**) or with
`orca plugin install contextum-ai.board-panel`. User guide: [docs/guides/orca-panel.md](../docs/guides/orca-panel.md).

## What it contributes

| Contribution | Entry | What it is |
|---|---|---|
| Panel **Podwatch** (`board`, html) | `shared/static/index.html` | The full board in the right sidebar |
| Panel **Podwatch (compact)** (`compact`, components) | `src/panel.tsx` | A compact tree drawn with Orca's own controls |
| Custom editor **Podwatch** (`.orcaboard`, isolated frame) | `editor/index.html` | The full board as a main-area tab; the file holds `{"run", "baseUrl"}` |
| Worker (`main`) | `src/worker.ts` | The only part that reads board data: this desktop's database (built-in local source) and board servers |
| Setting **Board sources** (`sources`, multiline string) | | Where to read runs from, one `label = address` per line; default `This desktop = local` |

Access requested: `trusted-worker` execution (the worker reads this desktop's `orchestration.db` read-only and makes
HTTP requests to the board servers; the full list is in [ACCESS.md](ACCESS.md)), `settings:own` (it reads Board sources), and `workspace:read` plus
`workspace:write` for Show in Orca (`src/jump.ts`: `workspace.list`, `terminal.list`, `terminal.focus`,
`workspace.open`, called when someone clicks the action). `workspace:read` also tells whether a run's coordinator
terminal is still open (`src/local/terminals.ts`: `workspace.list` and `terminal.list`, at most every 30 s while a view
that is open reads the local source). Nothing else: reading Orca's own data folder needs no capability of its own.

## How it is built

- **`src/worker.ts`** answers both kinds of view and reads the Board sources setting. For the compact panel it reads
  `/api/snapshot` of every source on its own, follows each source's `/api/events` and posts `board.changed`, shaping
  a small snapshot without message bodies. It follows the streams only for panels that are open: each has a lease that it
  renews every 30 s and gives back when it closes (`tests/plugin/watchers.test.ts`). For the full board it hands the
  requests to `src/relay.ts`. When the setting changes it ends the open streams and posts `board.sources.changed`, and the views start over.
- **`src/local/`** is the built-in local source: `paths.ts` finds `orchestration.db` (`ORCA_USER_DATA_PATH`, which
  Orca sets for every worker, else the `orca_board/paths.py` order), `data.ts` loads the shared SQL
  and redaction patterns from `shared/` (copies of `orca_board/sql/*.sql` and `orca_board/redact.json`), `board.ts` ports
  `orca_board/board_sql.py` row for row, and `reader.ts` answers the API endpoints and the event stream (a port of the
  server's change feed: 1 s polls in one read transaction each, `: ping` every 15 s) as a `fetch` for `local/api/...`
  URLs. `redact.ts` masks secrets, message bodies before they are cut to 4000 characters. `terminals.ts` asks Orca which
  terminals are live, for `coordinator_open`. `index.ts` feature-detects `node:sqlite` (`process.getBuiltinModule`) and builds the routing `fetch` the
  relay and the compact panel use. `tests/plugin/local.test.ts` checks it against `tests/golden/`.
- **`src/relay.ts`** holds the address rules (`boardOrigin`: loopback `http` on any port, or `https` with a host
  name, no path, query or credentials), parses the setting (`parseSources`) and is the full board's transport.
  `board.sources` lists the sources. `board.get` makes one GET of an allowlisted endpoint (`/api/health`,
  `/api/snapshot`, `/api/history`, each with only its documented query parameters) on the source the request names
  (or an `.orcaboard` file's `baseUrl`, under the same rules) and returns the answer as the server sent it, in chunks past 200,000 characters (a request answer is
  capped at 1 MiB). `board.stream.open` follows `/api/events` and pushes the events to the frame that asked as
  `board.sse` batches (posts are capped at 200 per 10 s per plugin); `board.stream.keep` is the frame's keep-alive
  and `board.stream.close` ends it. When the stream fails, the frame gets an error and reconnects the way the page
  does after an `EventSource` error: it reloads the snapshot and opens a new stream. Redirects are never followed
  (`redirect: 'error'`, here and in `worker.ts`).
- **The page adapter** is the `boardTransport()` block in `index.html`. Without `window.orca` it returns the
  browser's own `fetch` and `EventSource`, so the served page behaves as before: one server, no source UI. With
  `window.orca` it routes the same calls through the worker for every source: run ids become
  `<source id>~<run id>`, "active" asks every source and opens the newest activity, a run is drawn, followed and
  replayed from its own source, the other sources' run lists stay current by polling, and each source has a status
  (live, reconnecting, unreachable) that the run rail shows. It also reads the `.orcaboard` file (`run`, `source`,
  `baseUrl`) and adds the `orca-frame` and `in-orca` classes (sidebar layout, Orca's theme colours).
- **`editor/`** is the `.orcaboard` editor. Orca gives the editor API only to the declared editor entry, so the
  entry cannot be the board page itself: `editor/boot.js` fetches `shared/static/index.html` from the plugin
  folder and mounts it into the editor frame.
- **`src/panel.tsx`**, **`src/lineage.ts`** and **`src/protocol.ts`** are the compact panel, its tree and the typed
  request/event contract. **`src/logic.ts`** ports the page's rules (the `board-logic` block of `index.html`: left-open
  tasks, run state and order, worker run time); `tests/plugin/compact.test.ts` holds it to the page's own code.
- **`src/jump.ts`** is Show in Orca: `board.focusAgent` takes what a view knows about an agent (terminal handles,
  worktree, task title) and tries `terminal.focus`, then the workspace with the worktree's path and its terminal,
  then `workspace.open`; `board.canJump` tells the views whether to offer it (`orca.host.has('terminal.focus')`).
  The worker and page tests are `tests/plugin/jump.test.ts` and `tests/plugin/jump-page.test.ts`.

Board sources defaults to `This desktop = local`, the built-in local source (address `local`). The 0.3 default,
`This desktop = http://127.0.0.1:8510`, is still read as it is from an existing setting, and a `local` entry falls
back to that address when this Orca's worker runtime has no `node:sqlite`. A `.orcaboard` file's `source` pins the tab
to one of the sources and its `baseUrl` to a board server of its own.

## Requirements

Loading the plugin needs the Orca desktop app (1.4.248 or newer) and your approval of a trusted-worker plugin. A
headless Orca host has no plugin service, so `plugin dev load` fails there with "Plugin service is not available on
this runtime"; `plugin check`, `plugin test` and `plugin shot` need Orca's plugin runtime files, which a headless host
lacks.

## Develop and check

Run from the repository root:

```sh
node --test 'tests/plugin/**/*.test.ts'     # plain-Node tests: local reader vs tests/golden, relay, page adapter, compact tree
python3 dev/sync_plugin.py --check            # orca-panel/shared/ matches orca_board/
orca-ide plugin validate orca-panel
orca-ide plugin inspect orca-panel
orca-ide plugin check orca-panel               # needs the desktop app; scenarios in src/panel.check.ts
orca-ide plugin test orca-panel                # needs the desktop app; src/panel.test.tsx and src/worker.test.ts
orca-ide plugin dev load orca-panel            # prints the fingerprint, then:
orca-ide plugin dev load orca-panel --approve <fingerprint>
python3 dev/mock_api.py --name Desktop & python3 dev/mock_api.py --port 8520 --name Remote &
node dev/orca_frame_sim.mjs                    # the full-board views over two sources, stand-in window.orca
python3 tests/fixture_db.py /tmp/fx/orchestration.db
ORCA_USER_DATA_PATH=/tmp/fx node dev/orca_frame_sim.mjs --sources "This desktop = local, Remote = http://127.0.0.1:8520"
```

`orca-ide` is Orca's command-line interface. Tested with Orca 1.4.274.
