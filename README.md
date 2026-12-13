# Podwatch (Orca Board)

> In Orca's plugin directory this is **Podwatch**: Orca keeps names that start with "Orca" for its own plugins.
> The Python package, the `orca-board` command and this repository keep the name Orca Board.

**See every Orca orchestration run live, as one tree of coordinators, workers, tasks, messages and decision gates, without ever writing to Orca.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/Contextum-AI/orca-board/blob/main/LICENSE)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue.svg)](https://www.python.org/)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://github.com/Contextum-AI/orca-board/blob/main/docs/explanation/architecture.md)
[![CI](https://github.com/Contextum-AI/orca-board/actions/workflows/ci.yml/badge.svg)](https://github.com/Contextum-AI/orca-board/actions/workflows/ci.yml)

![Podwatch on synthetic data: a live run with health flags and run times; Show done unfolds the finished tasks and folds them again](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/demo.gif)

When an [Orca](https://github.com/stablyai/orca) coordinator fans work out to a dozen agents, the terminal tells you
little about who is doing what. Orca Board shows the whole run at a glance: which task each worker holds, what they
report back, what failed and where a human decision is waiting. It runs inside the Orca desktop app or in any browser.

## What you see

- **Focus on active work.** Live tasks stand out; finished work folds into small "N done" chips under its parent,
  and so does work nobody is on any more: tasks Orca still lists as failed, blocked or ready that were redone later or
  untouched for six hours ("112 done · 14 left open"). Click a chip to see those tasks, or press **Show done** to bring
  everything back.
- **Run times.** Each live worker shows how long it has been running, and the stats strip shows elapsed and idle time.
- **Health flags.** Small flags mark work that is stalled, long-running, retried, too wide or waiting on you, with a
  list one click away. [Thresholds](https://github.com/Contextum-AI/orca-board/blob/main/docs/reference/configuration.md#health-thresholds) come from your own run history or from settings.
- **Agent profiles.** Failure rates and run times per agent over recent runs.
- **The task tree.** Tasks nest under the coordinator, with dependency edges, workers and sub-workers, retry counts,
  message particles coloured by type and amber diamonds for open decision gates.
- **Runs started by runs.** When a worker starts a run of its own (an orchestrator inside a worker, or a bot that
  orchestrates), the new run hangs under that worker's task as a card, and the new run shows where it came from.
  Click either to move between them.
- **Replay.** Play any run back from its start at 1× to 1800×, or drag the scrubber.
- **Live updates.** New tasks, messages and results appear within about a second. Dark mode, keyboard navigation and
  reduced motion are built in.

| The board (focus view) | Inside Orca's sidebar |
|---|---|
| ![The board: active tasks with health flags and run times, finished work folded into "N done" chips](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/screenshots/board-1440.png) | ![The board in a narrow sidebar with two sources](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/screenshots/board-sources-sidebar-420.png) |

More: [side panel](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/screenshots/board-panel-1440.png),
[replay](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/screenshots/board-replay-1440.png),
[dark mode](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/screenshots/board-dark-1440.png),
[several sources](https://raw.githubusercontent.com/Contextum-AI/orca-board/main/docs/screenshots/board-sources-1440.png).

## Install

Pick the path that matches how you run Orca.

### 1. Orca desktop app: install the plugin, done

Open [Podwatch in Orca's plugin directory](https://orca.dev/plugins/Contextum-AI/orca-board) and click **Open in
Orca**, or search for **Podwatch** in **Settings → Plugins**. Install it, approve it, and open **Podwatch** in the right
sidebar: your runs are there. From a terminal: `orca plugin install contextum-ai.board-panel` (`orca-ide` on Linux). If
your Orca does not find it, [add this repository's Git URL as a
catalog](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/orca-panel.md#fallback-this-repositorys-git-url).
The plugin reads this desktop's Orca data itself, read-only, so there is no Python, no server and no port to
set up. It also adds a compact panel and a `.orcaboard` file type that opens the board as a tab, and **Show in
Orca** on workers and the coordinator takes you to that agent's terminal.
[Orca plugin guide](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/orca-panel.md).

### 2. Browser or headless Orca: `uvx orca-board`

For Orca without the desktop app (`orca serve`, remote runtimes), or to use the board in a browser, run the board
server on the machine where Orca runs. You need Python 3.9 or newer (the macOS Command Line Tools Python works) and
an Orca that has run at least one orchestration.

```sh
uvx orca-board            # or: pipx run orca-board
```

Then open <http://127.0.0.1:8510>. To keep it installed, use `uv tool install orca-board` or `pipx install orca-board`
and run `orca-board`. To keep it running in the background, `orca-board --print-systemd-unit`,
`--print-launchd-plist` or `--print-windows-task` prints a ready service definition
([examples](https://github.com/Contextum-AI/orca-board/blob/main/examples/service/)).
Guides: [install per OS](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/install.md) ·
[run as a service](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/run-as-a-service.md) ·
[remote access](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/remote-access.md).

Try it without Orca: `uvx orca-board --demo`. It serves a synthetic live run with a **demo data** badge on the same
address; see [getting started](https://github.com/Contextum-AI/orca-board/blob/main/docs/getting-started.md).

### In a terminal: `orca-board --tui`

On the machine where Orca runs, `orca-board --tui` (or `uvx orca-board --tui`) draws the board in the terminal with
the same rules as the page: the runs grouped by state, a task tree per active run with each worker's agent, state
and run time, finished work folded into "N done", runs started by runs nested under their worker, the health flags
with their reasons and the newest messages. `d` shows finished work, `a` all runs, arrows scroll, `q` quits. It reads
the database directly, so no board server needs to run, and it works over SSH. `uvx orca-board --demo --tui` shows
it on synthetic data.

### 3. One board for several Orcas

Each Orca keeps its own database. Run a board server next to each remote Orca, reachable over HTTPS on your VPN or
reverse proxy (start it with `--allow-host board.example.ts.net`), and add it as a source:

```sh
orca-board --label Desktop --source "Remote=https://board.example.ts.net"
```

The run rail then has a section per source, each with a live / reconnecting / unreachable dot, and a run that two
Orcas both hold is listed once. In the Orca plugin, add the same address to **Board sources** next to
`This desktop = local`. Guides: [sources](https://github.com/Contextum-AI/orca-board/blob/main/docs/reference/configuration.md#sources) ·
[Board sources](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/orca-panel.md#board-sources) ·
[a worked example](https://github.com/Contextum-AI/orca-board/blob/main/examples/remote-server.md).

> [!WARNING]
> The board server has no authentication and listens on `127.0.0.1` only. To reach it from another machine, use an
> SSH tunnel, a private VPN or a reverse proxy: see [remote access](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/remote-access.md).

Ready-made settings for all three paths (`.orcaboard` files, Board sources, thresholds, services) are in
[`examples/`](https://github.com/Contextum-AI/orca-board/blob/main/examples/).

## How it works

- Orca keeps its runs in a SQLite file, `orchestration.db`. The board opens it **read-only** (plus `PRAGMA query_only`)
  and only runs `SELECT`s, so it cannot change Orca's state. The server also runs Orca's read-only
  `terminal list` command (cached, `ORCA_BOARD_ORCA_CLI`) to see whether a run's coordinator is still open; the
  plugin asks Orca's plugin API for the same.
- The server polls the database about once a second and pushes changes to the page over Server-Sent Events. It uses
  the Python standard library only.
- Inside Orca, the plugin's worker reads this desktop's database itself with the **same SQL files** and redaction
  rules as the server, held to the same golden answers in CI; other Orcas come in through their board servers.
- Secrets that show up in Orca data (tokens, keys, passwords) are masked before they reach the page.

Details: [architecture and the read-only guarantee](https://github.com/Contextum-AI/orca-board/blob/main/docs/explanation/architecture.md) ·
[security model](https://github.com/Contextum-AI/orca-board/blob/main/docs/explanation/security.md).

## Updating

- **Server**: `uvx orca-board@latest` (uvx caches the version it ran first), `uv tool upgrade orca-board`,
  `pipx upgrade orca-board` or `pip install -U orca-board`, then restart it (or its service).
- **Plugin**: Orca updates a catalog install by itself, 12 hours after a release is listed; to update now, run
  `orca plugin update contextum-ai.board-panel` in a terminal on the desktop (on Linux, where `orca` can be the GNOME
  screen reader, use `orca-ide`). Installed from the Git URL (0.4.4 or earlier)? That install cannot update to
  0.4.5, because the plugin moved into `orca-panel/`: install Podwatch again as above; your
  Board sources stay ([details](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/orca-panel.md#update)).
- **From 0.3**: the plugin keeps your saved Board sources. If it says `This desktop = http://127.0.0.1:8510`, change it
  to `This desktop = local` to use the built-in reader (the setup card suggests it when that server has never
  answered), and stop the local server if nothing else needs it.

Changes per release: [CHANGELOG.md](https://github.com/Contextum-AI/orca-board/blob/main/CHANGELOG.md). Tested with
Orca 1.4.274; `/api/health` reports schema drift on other versions.

## Documentation

- [Getting started](https://github.com/Contextum-AI/orca-board/blob/main/docs/getting-started.md): run the mock, learn to read the board, then point it at your Orca.
- Guides: [install](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/install.md) ·
  [inside Orca](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/orca-panel.md) ·
  [run as a service](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/run-as-a-service.md) ·
  [remote access](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/remote-access.md) ·
  [troubleshooting](https://github.com/Contextum-AI/orca-board/blob/main/docs/guides/troubleshooting.md)
- Reference: [configuration](https://github.com/Contextum-AI/orca-board/blob/main/docs/reference/configuration.md) ·
  [HTTP API](https://github.com/Contextum-AI/orca-board/blob/main/docs/reference/api.md) ·
  [data map](https://github.com/Contextum-AI/orca-board/blob/main/docs/reference/data-map.md)
- [Examples](https://github.com/Contextum-AI/orca-board/blob/main/examples/)

## Security

The board is read-only by design, binds to `127.0.0.1`, checks the `Host` header, sends a strict Content-Security-Policy
and masks secrets. The plugin's built-in reader opens no port at all. Report vulnerabilities privately as described
in [SECURITY.md](https://github.com/Contextum-AI/orca-board/blob/main/SECURITY.md).

## Contributing

Bug reports, ideas and pull requests are welcome; read [CONTRIBUTING.md](https://github.com/Contextum-AI/orca-board/blob/main/CONTRIBUTING.md)
first. The one hard rule: the board stays read-only. Questions go to [SUPPORT.md](https://github.com/Contextum-AI/orca-board/blob/main/SUPPORT.md).
This project follows a [code of conduct](https://github.com/Contextum-AI/orca-board/blob/main/CODE_OF_CONDUCT.md).

```sh
python3 -m unittest -v                        # the Python suite; needs no Orca install
node --test 'tests/plugin/**/*.test.ts'    # the Orca plugin (Node 24)
```

## License

[MIT](https://github.com/Contextum-AI/orca-board/blob/main/LICENSE) © 2026 Contextum AI & Data Solutions GmbH. Includes
[d3](https://d3js.org) v7, the seven modules the board uses, bundled readable by `dev/d3/build.mjs` (ISC, [orca_board/static/vendor/LICENSE-d3](https://github.com/Contextum-AI/orca-board/blob/main/orca_board/static/vendor/LICENSE-d3)).

Orca Board is an independent project. It is not affiliated with or endorsed by the Orca project.
