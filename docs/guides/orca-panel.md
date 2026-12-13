# Orca Board inside Orca (experimental)

The same board, two ways in. Pick the one that fits how you run Orca:

| You use | Open the board | You need |
|---|---|---|
| **The Orca desktop app** (Windows, macOS, Linux), local or with workspaces on an SSH host | Inside Orca: a right-sidebar panel, or a main-area tab from a `.orcaboard` file, showing this desktop's runs and any board servers you add | This plugin. Nothing else for this desktop's runs; a board server only for another Orca (an SSH host, a remote runtime) |
| **Orca headless only** (`orca serve` on a server, no desktop app) | A system browser at the board's address | Only the board server; reach it over an SSH tunnel, a private VPN or a proxy ([remote access](remote-access.md)) |

Both show the same page, `orca_board/static/index.html`, with every feature: the task tree, dependency edges,
message particles, gate diamonds, the stats strip, the run rail, the side panel, the ticker and the replay
scrubber, live. Inside Orca the plugin's frames load a byte copy of that file from the plugin folder
(`orca-panel/shared/static/index.html`, written by `dev/sync_plugin.py`); only the way it reaches
the data differs: the plugin reads this desktop's Orca itself, and any other Orca through its board server.

> [!NOTE]
> Experimental. The plugin depends on Orca's plugin API (Orca 1.4.248 or newer), which may still change.

## What the plugin adds

The plugin installs as `board-panel` and is listed as **Podwatch** (its name in Orca's plugin directory; Orca keeps
names starting with "Orca" for its own plugins). It adds:

- **Podwatch**, a right-sidebar panel with the full board.
- **Podwatch (compact)**, a right-sidebar panel with a compact tree drawn with Orca's own controls: one section
  per board source, each with the coordinator, tasks, workers (agent, model and run time), gates, counts and the newest
  message subjects. It follows the full board's rules: the run picker lists runs by state, work left open folds with
  finished work, and the badge counts only failed and blocked tasks that still need someone. Handy when the sidebar is
  narrow.
- **An editor for `.orcaboard` files**: open such a file and the full board fills a main-area tab.
- **A setting, Board sources** (Settings → Plugins → Podwatch): where the board reads runs from. The default,
  `This desktop = local`, is this desktop's own Orca, read by the plugin itself. See [Board sources](#board-sources).
- **Show in Orca**: jump from a worker or the coordinator on the board to its terminal in Orca. See
  [Show in Orca](#show-in-orca).

## Requirements

- **Nothing to run for this desktop's runs.** The plugin's worker reads this desktop's `orchestration.db` itself,
  read-only, from the data folder Orca tells it (`ORCA_USER_DATA_PATH`); no Python, no server, no port. It uses
  `node:sqlite`, which is built into the Node that current Orca runs plugin workers on (Node 24). On an older Orca
  without it, the plugin falls back to a board server at `http://127.0.0.1:8510` and says so (see
  [troubleshooting](#first-run-start-the-orca-board-server-on-this-computer)).
- **A board server only for another Orca**: an Orca on an SSH host, a remote runtime, or headless `orca serve` keeps
  its own database, which this desktop cannot read. Run `orca-board` there and add it to Board sources
  ([when you still want a server](#when-you-still-want-a-board-server)).
- **The Orca desktop app.** Plugin frames and their worker run only in the desktop app. Orca's browser client
  (`orca serve` opened in a web browser) cannot run them: there, frames get no access to the plugin's own files and no
  connections, and the `.orcaboard` editor opens as plain text with "This editor needs the Orca desktop app". If you
  only use Orca that way, open the board's own address in your browser instead (see the table above).
- **Your approval of a full-access ("trusted-worker") plugin.** The plugin's worker reads this desktop's Orca
  database file (read-only) and makes HTTP requests to the board servers you list, which needs that execution mode;
  reading the file needs no extra capability. Orca lists what the plugin asks for before you approve:

  ```text
  Runs its own code in a separate Node.js process on the Orca host, with your user account’s access to that machine.
    - Read and change the plugin's own settings
    - Read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, and get notified when they change
    - Open and rename your workspaces, hide projects from the sidebar or show them again, focus their terminals, open their files in Orca, and run its built-in commands
    adds panels: Podwatch
    adds panels: Podwatch (compact)
    adds customEditors: Podwatch
  ```

  The two workspace lines are Orca's wording for the `workspace:read` and `workspace:write` capabilities, which
  [Show in Orca](#show-in-orca) needs (new in 0.4.5). When you click that action, Podwatch lists workspaces and their
  terminals to find the agent, focuses its terminal or shows its workspace. Since 0.4.8 it also uses `workspace:read`
  to see whether a run's coordinator terminal is still open, at most every 30 s while a view reads this desktop's runs
  (an open panel or tab; it stops when the last one closes, or within 90 s if it vanished without saying so); a run
  whose coordinator is closed folds under **Ended**. It never renames, hides, opens files or runs commands, though
  Orca's wording names everything those capabilities allow. Nothing else: no storage, agents, terminal input or output.

## Install

The plugin is the `orca-panel/` folder of the repository, not the whole repository (see
[the plugin folder](#the-plugin-folder)). Install it from Orca's plugin directory, which lists it as **Podwatch**.

These commands use `orca`, Orca's CLI on macOS and Windows and inside Orca's own terminals. On Linux, where `orca`
can be the GNOME screen reader, use `orca-ide` instead ([Orca's install docs](https://orca.dev/docs/install)).

### From Orca's plugin directory

**One click:** on [Podwatch's directory page](https://orca.dev/plugins/Contextum-AI/orca-board), click **Open in Orca**.
Orca opens on the plugin, ready to install. The button's address is
`orca://plugins/contextum-ai.board-panel?catalog=community`.

**In Orca:** **Settings → Plugins**, search for **Podwatch** and install it.

**From a terminal:**

```sh
orca plugin install contextum-ai.board-panel
```

Orca then asks you to approve the plugin (on the command line it prints `approval_required` and the command to
re-run with `--approve <fingerprint>`). It shows the publisher `contextum-ai` and this repository.

### Fallback: this repository's Git URL

Use this when your Orca does not show the community directory, or cannot reach it. The repository's root holds
`orca-catalog.json`, a catalog with Podwatch's released versions, each pinned to its commit and file hash. Add it
once, then install:

In Orca: **Settings → Plugins → ⋯ → Catalog sources…**, add `https://github.com/Contextum-AI/orca-board.git` with ref
`main`, then search for **Podwatch** in **Settings → Plugins**. From a terminal:

```sh
orca plugin catalog add Contextum-AI/orca-board            # prints approval_required and the --approve command
orca plugin install contextum-ai.board-panel
```

The approval is the same as above.

**Add plugin → From a Git URL…** with `https://github.com/Contextum-AI/orca-board` no longer works from 0.4.5 on: a
Git URL install reads `orca-plugin.json` at the repository's root, and from 0.4.5 it is in `orca-panel/`. Such an
install takes the newest version tag, so it fails once `v0.4.5` is out; `#v0.4.4` still installs 0.4.4.

### Update

A catalog install updates itself (**Update plugins automatically**, on by default): Orca checks at startup and every
6 hours, and installs a new release once it has been listed for 12 hours. To update now:

```sh
orca plugin update contextum-ai.board-panel    # or: orca plugin update --all
```

An update that asks for no new access keeps its approval; one that does shows **Update needs review** and keeps the
running version. Coming from 0.3, also see [updating from 0.3](#updating-from-03).

**Installed from the Git URL (0.4.4 or earlier)?** That install cannot update to 0.4.5. Install Podwatch from the
directory as above (or run `orca plugin install contextum-ai.board-panel`). It replaces the
Git install under the same name, so your Board sources stay; approve it once more, because the plugin now comes from
another folder of the repository.

### From a local folder

From a clone of the repository:

```sh
orca-ide plugin validate orca-panel
orca-ide plugin dev load orca-panel
```

`dev load` fails with `approval_required` and prints what the plugin would be granted plus the exact command to
re-run, with the fingerprint filled in:

```sh
orca-ide plugin dev load orca-panel --approve <fingerprint>
```

The fingerprint is bound to this plugin, its version, its files and its access; a change asks for a new one. The
folder loads as `local.board-panel`. In Orca you can do the same with **Settings → Plugins → Development folders…**.
A folder counts every file in it except `.git/`, `.orca/` and `node_modules/`.
`orca-ide plugin install ./orca-panel` copies the folder instead of watching it.

`orca-ide` is Orca's command-line interface as it installs on Linux (`orca` on macOS and Windows).

### The plugin folder

`orca-panel/` holds the manifest (`orca-plugin.json`), the worker and compact panel (`src/`), the `.orcaboard`
editor (`editor/`), the listing images (`assets/`) and, in `shared/`, the files the plugin shares with the board
server: the board page and d3 (`shared/static/`), the SQL (`shared/sql/`) and the redaction patterns
(`shared/redact.json`). Those are byte-for-byte copies of `orca_board/static/`, `orca_board/sql/` and
`orca_board/redact.json`, which stay the files to edit: after changing one, run `python3 dev/sync_plugin.py` and
commit both. `tests/test_plugin_folder.py` fails when a copy is stale, and keeps the folder under 1.5 MB and 80
files (0.4.8: 68 files, 1.13 MB). Before 0.4.5 the whole repository was the plugin (160 files, 5.8 MB), which put
it into the plugin directory's review for size.

## Board sources

Where the board reads runs from. List the sources in **Settings → Plugins → Podwatch → Board sources**, one per
line as `label = address`:

```text
This desktop = local
Build server = https://board.example.ts.net
```

The default is the single line `This desktop = local`: this desktop's own Orca, read by the plugin itself. Commas
also separate entries, so labels cannot contain `,` or `=`; a line without a label is labelled by its host (`local`:
**This desktop**), and a line starting with `#` is ignored. At most 8 sources.

An address must be one of:

- **`local`**: this desktop's Orca, read by the plugin's worker from Orca's own data folder. No server.
- **loopback `http`** on any port, a board server on this computer: `http://127.0.0.1:<port>`,
  `http://localhost:<port>` or `http://[::1]:<port>`;
- **`https` with a host name** (not an IP address), with an optional port, a board server elsewhere:
  `https://board.example.ts.net`, `https://board.example.com:8443`.

No path, query or credentials. Anything else (plain `http` to another machine, an IP address over `https`,
`file:`, ...) is refused, and the views show which entry was refused and why. Whatever the source, the plugin only
asks it for the board's documented GET endpoints.

Examples:

| Board sources | What you get |
|---|---|
| `This desktop = local` (the default) | This desktop's runs. Nothing to install or start |
| `This desktop = local`<br>`Build server = https://board.example.ts.net` | This desktop's runs and an SSH host's, each under its label |
| `This desktop = http://127.0.0.1:8510` | A board server on this computer instead of the built-in reader (the default in 0.3.x); the server must be running |
| `Demo = http://127.0.0.1:8519` | The synthetic demo run (`uvx orca-board --demo --port 8519`, or `python3 dev/mock_api.py` in a clone) |

Every view lists the sources with a status dot: **live**, **reconnecting** or **unreachable**. An unreachable source
shows the address it tried and where to change it, and keeps being retried; the other sources carry on. Change the
setting and the open views start over with the new list.

A board server must accept the address you reach it by: for anything other than `127.0.0.1:<port>`,
`localhost:<port>` or `[::1]:<port>` with its own port, start it with `--allow-host <host[:port]>` (or set
`ORCA_BOARD_ALLOWED_HOSTS`); otherwise it answers `421` ([remote access](remote-access.md)).

### Updating from 0.3

The plugin never rewrites your setting. If Board sources holds the 0.3 default, `This desktop = http://127.0.0.1:8510`
(or another `http://127.0.0.1:<port>` line), the plugin keeps reading that board server, as before. When that is
the only source and nothing has ever answered there, the setup card (or the empty board) adds one line: **Or switch Board sources to This desktop = local
(no server needed): Settings → Plugins → Podwatch → Board sources.** It appears only when this Orca can run the
built-in reader, never for a remote `https` source or after a fallback. To switch, open **Settings → Plugins → Orca
Board → Board sources** and change the line to `This desktop = local` (or clear the setting to get the default); stop
the server if nothing else needs it. Other lines, such as remote boards, stay as they are.

### When you still want a board server

- **Another Orca**: an SSH host, a remote runtime or a headless `orca serve` has its own database. Run `orca-board`
  there and add its address ([below](#desktop-orca-with-workspaces-on-an-ssh-host)).
- **A browser**: the board in a system browser, or for someone without the plugin, needs the server
  (`uvx orca-board`, then <http://127.0.0.1:8510>).
- **An older Orca** whose plugin workers lack `node:sqlite`: the plugin then reads `http://127.0.0.1:8510`.
- **Your own thresholds**: the built-in reader uses the default and history-derived health thresholds; the server's
  `--threshold` settings apply to the server's answers only.

## Use it

### In the right sidebar

Open the right sidebar and pick **Podwatch** (the full board) or **Podwatch (compact)**. The full board opens the
most recently active run across all sources. Its run rail lists the runs of every source under the source's label
and status; pick a run and the board draws it, follows it live and replays it from that source. The stats strip and
the side panel belong to the selected run. In a narrow sidebar the runs and the stats become scrolling strips, so the
tree keeps the room; drag and scroll to pan and zoom, and press **Fit** to fit it. Finished work, and work left open (redone later or untouched for six hours), folds into "N done · M left open" chips by default
(**Show done** at the bottom right brings it back), and the Health and Workers tiles open the health list and the
agent profiles of the selected run's own source. Press `/` to filter the tree; `d`, `f` and `r` are Show done, Fit and
Replay ([all keys](../getting-started.md)).

### As a tab: `.orcaboard` files

Create a file named `board.orcaboard` (any name ending in `.orcaboard`) in any workspace and open it. The full board
opens as a main-area tab. The repository has an example at [`orca-panel/board.orcaboard`](../../orca-panel/board.orcaboard).

The file holds a small JSON config. An empty file means the defaults: every board source, newest run first.

```json
{"run": "active", "source": "Build server"}
```

| Key | Default | Meaning |
|---|---|---|
| `run` | `"active"` | The run to open: a run id (looked up on every source), or `active` for the most recently active run |
| `source` | all sources | Pin the tab to one source of the Board sources setting, by its label (case does not matter) |
| `baseUrl` | none | Pin the tab to a server of its own, not in the setting. Same address rules as the setting, such as `http://127.0.0.1:8519` for the synthetic mock ([example](../../orca-panel/mock.orcaboard)) |

Edit and save the file and the tab restarts with the new settings. A file named only `.orcaboard` does not open in
the editor; give it a name.

### Runs started from a worker

A worker can start a run of its own: an orchestrator running inside a worker's terminal, or a bot that orchestrates
from there. Orca records that terminal (or, for a structured session, its session) as the new run's coordinator,
and the board uses that to show the whole lineage:

- **In the run that started it**, the new run is a dashed card under the task of the worker that started it, with
  its state, task count and short id. Click it to open that run.
- **In the started run**, the run it came from is a dashed card left of the coordinator. Click it to go back. The
  coordinator's side panel has a **Lineage** section with both directions, and a task's side panel lists the runs
  its workers started.
- **In the run rail**, a started run has a ↳ before its objective, and the run that started runs shows
  "+N sub-runs".
- **In the compact panel**, the started run is an item under the worker, and a started run's tree begins with
  "started from: …". Clicking a started run shows its coordinator, which is the worker's own terminal.

The link is drawn within one source. Terminal and session ids are unique only inside one Orca, so a run on the
remote host is never linked to a worker on the desktop. Add every Orca your agents run on as a Board source
(next sections) to see each one's lineage.

### Show in Orca

Inside Orca, the board can take you to an agent: Orca shows the agent's workspace and focuses its terminal.

- **Full board** (the Podwatch panel and `.orcaboard` tabs): the side panel of a task has a **Show in Orca** button
  for its current worker (else its latest), each worker card in it has one, and so does the coordinator's panel.
  Clicking the worker line at the bottom of a task card, or the run line of the coordinator card, does the same.
- **Compact panel**: click the coordinator (the run), a task or a worker in the tree.

A short message says what happened: the terminal was shown; only its workspace was opened (the terminal is closed or
not there any more); "This agent has finished; its workspace and terminal are gone"; "This agent runs on an Orca
this app isn't connected to" (a run from a board server whose workspaces this desktop does not reach); "Orca can't
show this agent from here: …" (a window attached to a remote Orca runtime, see the table below); or "Not found in
this Orca".

How it finds the agent, with what the board already knows (the terminal handles of the dispatch or the run's
coordinator, the worker's worktree and its task title): first the terminal as the board names it; then the
workspace of the worker's worktree, among all of Orca's workspaces (this machine's, `ssh:` and `runtime:` hosts): one
whose id is the dispatch's `worktree_id`, or whose path, or the path in its `<repo id>::<path>` id, is the
worktree's, or ends with it behind a host prefix. The kind of host that fits the run's source goes first (`local` for
the built-in local source, `ssh:` and `runtime:` for a board server). In that workspace it takes the agent's terminal
from the ids Orca itself lists there (`terminal.list`): the one carrying the board's terminal id, else the only one
whose title names the task, else the only one whose title names the agent (claude, codex, …), else the only terminal
in the worker's workspace. Then that workspace without the terminal. For the coordinator, which has no worktree on
the board, up to 30 workspaces are searched for a terminal with its terminal id.

For a run this desktop also has (the same run id on both sources), the handle from this desktop's own copy goes
first.

What works where:

| Setup | Show in Orca |
|---|---|
| Orca desktop, this machine's workspaces (Board sources `local`) | Works: the board's terminal handle is this Orca's own, so the terminal is focused directly |
| Orca desktop with SSH workspaces (`ssh:` hosts managed by the desktop's own Orca) | Works: the handle usually works directly; if not, the `ssh:` workspace with the worktree's path, and its terminal from `terminal.list` |
| Projects on a remote host added to the desktop's own Orca (`runtime:` or `ssh:` rows in its workspace list) | Works: the workspace with the worktree's path, then the agent's terminal by the id Orca lists there (task or agent title, or the only terminal there); else that workspace is opened |
| A desktop window attached as a whole to a remote Orca runtime | **Does not work** (an Orca plugin API limit, as of Orca 1.4.x): plugin calls reach only the desktop app's own runtime, which then has no workspaces, and the remote runtime's terminals are out of reach. The message says so: "Orca can't show this agent from here: this window is attached to a remote Orca runtime, and Orca doesn't let plugins reach that runtime's terminals yet" |
| The browser, Orca's web client or `orca serve` in a browser | **Not available**: plugins do not run there, and the plain board page has no button |
| A board server whose Orca this desktop is not connected to | Nothing matches: "This agent runs on an Orca this app isn't connected to", or for a finished agent "This agent has finished; its workspace and terminal are gone" |

The action shows only where it can work: inside the Orca desktop app, on an Orca that offers plugins
`terminal.focus` (host API 1.7, Orca 1.4.259 or newer). An older Orca, the browser client and the plain browser page
show no button. It needs the workspace access above; an update from 0.4.4 asks for it once (`approval_required`
from `orca plugin update`, or the approval prompt when you add the plugin again).

When a jump misses, the plugin log has one line per click, so you can see what Orca answered:

```sh
orca plugin logs contextum-ai.board-panel
```

```text
[podwatch] focusAgent {"kind":"worker","remote":true,"live":true,"handles":["term_…"],"worktree":"<repo id>::/path/to/worktree","focus":[{"id":"term_…","result":"error:action_failed"}],"workspaces":{"total":42,"truncated":false,"hostIds":["local","ssh:…"],"near":[{"id":"…","path":"…","hostId":"…"}]},"matched":[…],"terminals":[{"workspace":"…","terminals":[{"id":"…","title":"…"}]}],"answer":"…"}
```

`focus` lists each terminal id tried and Orca's answer (`focused`, `not_focused`, or `error:<code>`, such as
`error:terminal_handle_stale`; an error moves on to the next step); `workspaces`
counts what `workspace.list` returned, the host ids in it, and up to five rows whose path ends like the worktree's;
`matched` is the workspaces taken as the worker's; `terminals` lists up to ten terminals of the workspaces searched
and `pick`, why one was taken (`handle`, `task title`, `agent title`, `only terminal`); for the coordinator, which has
no worktree on the board, `scanned` says how many workspaces were searched for its terminal. The line holds paths and terminal ids, never message text or secrets.

![The side panel of a running task with Show in Orca, after a click](../screenshots/show-in-orca-1440.png)

## Desktop Orca with workspaces on an SSH host

A common setup: the Orca desktop app on your laptop or desktop, the workspaces on an SSH host (a Linux server running
headless `orca serve`), and the board running on that host next to Orca's database.

The plugin's worker always runs on the **desktop machine**, even when the workspace is on the SSH host, so the board
address in **Board sources** must be one the desktop can reach.

**Recommended: the board's address on your private VPN or reverse proxy, over HTTPS.**

1. On the SSH host, run the board and let it accept the name you will use:
   `orca-board --allow-host board.example.ts.net` (or `ORCA_BOARD_ALLOWED_HOSTS=board.example.ts.net`; a bare name
   allows any port).
2. Put HTTPS in front of it on that host, bound to the VPN only: for example your VPN's HTTPS serve feature (Tailscale
   Serve publishes a local port as `https://<machine>.<tailnet>.ts.net`), or a reverse proxy you already run with a
   certificate. The proxy must not buffer the event stream; see [remote access](remote-access.md#private-vpn).
3. In Orca, set **Settings → Plugins → Podwatch → Board sources** to that address, for example
   `Build server = https://board.example.ts.net`.

The address stays the same whatever Orca does with ports, and it works for every workspace on that host. Keep the
board off the public internet: it has no authentication ([remote access](remote-access.md)).

**Alternative: a Ports-tab forward.** In Orca, open the workspace's **Ports** tab and forward the host's port `8510`
to the desktop. Orca picks the local port; it may not be `8510` (for example when something on the desktop already
uses it). Use whatever local port it shows:

- set Board sources to `http://127.0.0.1:<local port>`, for example `Build server = http://127.0.0.1:8511`;
- start the board on the host with `--allow-host 127.0.0.1:<local port>`, because the requests then carry that
  `Host` header and the board refuses unknown hosts (DNS-rebinding protection).

A forward only exists while Orca keeps it open, and the local port can change, so prefer the VPN or proxy address.
Any SSH tunnel works the same way: `ssh -N -L 8511:127.0.0.1:8510 user@host`.

Without the desktop app (Orca headless only), skip the plugin and open the board in a browser through a tunnel or
VPN: see [remote access](remote-access.md).

## Several sources: this desktop and a remote host

Some people use the Orca desktop app for local workspaces **and** an Orca server on an SSH host. Each Orca has its own
`orchestration.db`, so each needs its own board server, and the plugin shows both:

1. **On the desktop**, nothing: the plugin reads the desktop's Orca itself (`This desktop = local`).
2. **On the remote host**, run its board and reach it by its VPN or proxy name over HTTPS, as described above.
3. Set Board sources to both:

   ```text
   This desktop = local
   Build server = https://board.example.ts.net
   ```

The run rail then lists the runs of both, each under its label; one being down never hides the other. Runs both
databases have are merged by run id (below), the built-in source included.

**If you also use the board in a browser, a desktop board server can read the remote one.** Start the desktop board
with the remote as a source, `orca-board --source "Remote=https://board.example.ts.net"`
([sources](../reference/configuration.md#sources)), and set Board sources to `This desktop = http://127.0.0.1:8510`.
The plugin asks each board server for its sources (`/api/sources`) and lists them all: the run rail shows **This
machine** and **Remote**, the same as a browser on <http://127.0.0.1:8510>, and the remote address is set in one
place for both. How the two mechanisms combine:

- A board server with sources becomes one entry per source. With a single Board sources entry, the entries keep the
  server's labels; with several, they are named `<Board sources label> · <server label>`.
- A source the server lists under an address Board sources already has (the same origin) is shown once, under the
  Board sources entry.
- Sources are not transitive: a remote board's own sources are not followed.
- **Copies of the same run are merged.** A desktop Orca that works through a remote runtime (an SSH host) may keep
  its own copy of the runs that run there, so the desktop's database and the remote board list the same run ids.
  The board lists such a run once, in an **On several sources** section of the run rail, with a badge per source
  that has it (for example `This desktop · Build server`). It is drawn from the copy with the newest activity on a
  source that answers (on a tie, the one listed first, the desktop's own); click a badge, in the rail or next to the
  run's title, to switch to the other copy. Runs only one source has stay in that source's section, whose header
  shows its label, status and run count. The same applies to a browser on the desktop's board.

  ![Run rail with a section per source and a run on two sources, listed once with a badge per source](../screenshots/board-sources-1440.png)
- The compact panel shows each Board sources entry's own database only; use the full board for a server's sources.
- The built-in `local` source has no sources of its own: `/api/sources` lists just this desktop.

Watch for a port clash: when the desktop board holds local `8510`, a Ports-tab forward of the remote `8510` lands on
another local port (and the remote board needs `--allow-host 127.0.0.1:<that port>`). The VPN or proxy name avoids
this, so prefer it for the remote source.

## How it works, and what it can reach

- Plugin frames have no network at all: they load only the plugin's own files. The board page notices it runs in a
  frame (`window.orca` is defined there) and sends its requests to the plugin's worker with
  `orca.plugin.request('board.get', …)`; the worker pushes the live event stream back to the frame. In a browser,
  where `window.orca` does not exist, the page uses `fetch` and `EventSource` exactly as before.
- **The built-in local source** (`orca-panel/src/local/`) answers the same endpoints inside the worker, with the same
  JSON as the server: it runs copies of the server's own SQL files (`orca_board/sql/*.sql`) and redaction patterns
  (`orca_board/redact.json`), kept in the plugin folder's `shared/`, and CI holds both readers to the same golden answers
  (`tests/golden/`). It opens `<ORCA_USER_DATA_PATH>/orchestration.db` with `node:sqlite` read-only plus
  `PRAGMA query_only`, reads each answer and each poll of the live stream in one read transaction, polls for
  changes once a second and pings every 15 s like the server, and redacts every string (always on; there is no
  `--no-redact` here). It opens no port, so there is no HTTP surface for that source at all. Without the file
  (Orca has not run an orchestration yet) it answers "no runs yet", and the runs appear once Orca creates it.
- **macOS privacy**: `~/Library/Application Support/orca` is Orca's own data folder, not a location macOS protects
  (Desktop, Documents, Downloads, iCloud Drive, Mail and other apps' containers are), and the worker is Orca's own
  child process, so reading it needs no Full Disk Access or other permission prompt.
- The worker (`orca-panel/src/relay.ts`) reaches only the board's documented GET endpoints (`/api/health`,
  `/api/snapshot`, `/api/history`, `/api/profiles`, `/api/sources`, and `/api/events` as a stream), only with their documented query
  parameters (including `source=<label>` for a board server's own sources), and
  only on the addresses in Board sources (or an `.orcaboard` file's `baseUrl`), under the address rules above. It is
  not a general proxy. Every request names its source; inside the page, run ids are kept apart per source, so two
  boards may even have runs with the same id.
- What you see from a board server is what it sends: the server redacts secrets in text fields (unless it runs with
  `--no-redact`), and the plugin passes its answers through unchanged.
- The worker follows no redirects: a board address that answers with one is shown as an error, so a request never
  leaves the addresses you listed.
- The compact panel uses the same worker but shapes a smaller snapshot per source and drops message bodies.
- For an `https` source the worker uses Node's certificate store; Orca passes `NODE_EXTRA_CA_CERTS` and the related
  TLS settings through when its own environment sets them, for a private certificate authority.

## Troubleshooting

### No runs yet

With the built-in source there is nothing to start. Until Orca has run an orchestration on this desktop there is no
`orchestration.db`, and the board says **No runs yet** (the compact panel: "No runs yet"); the first run appears by
itself once Orca creates the file. If it stays empty while Orca runs orchestrations, check `orca plugin logs
board-panel` and that Board sources says `local`.

### First run: "Start the Orca Board server on this computer"

This card is only for a board server on this computer that has never answered: Board sources reads
`http://127.0.0.1:8510` (a setting saved with 0.3.x, or your choice), or this Orca cannot run the built-in reader and
`local` fell back to that address. The card says which. Start a board server in a terminal on the same computer:

```sh
uvx orca-board
```

The same command works on macOS, Linux and Windows; it needs [uv](https://docs.astral.sh/uv/getting-started/installation/)
(`pipx run orca-board` works too, see [install](install.md)). Keep the terminal open, or run the board as a
[service](run-as-a-service.md) so it survives closing the terminal and restarts at logon. The board connects by
itself as soon as the server answers; the card does not come back once the source has answered. When this Orca can
run the built-in reader (not in the fallback case), the card also offers it: switch Board sources to
`This desktop = local` and no server is needed ([updating from 0.3](#updating-from-03)).

### Error messages

The views show these messages under the source in the run rail, on the empty board, and in the compact panel's
callout. The ones about a server that does not answer end with a link to this section.

| Message starts with | Cause | Fix |
|---|---|---|
| `The Orca Board server is not running at 127.0.0.1:8510 (nothing accepts connections there)` | Nothing listens at that address (connection refused): the board server was never started, or it exited, for example because the terminal it ran in was closed | Start it: `uvx orca-board`, or run it as a [service](run-as-a-service.md). If it runs on another port, change the address in **Board sources** |
| `The Orca Board server is not running at <host> … Start it on that machine` | The same for a remote `https` source: the host answers, but nothing accepts the connection | Start the board on that host, and check the proxy or VPN serve in front of it |
| `The board server at … accepted the connection but did not answer for 20 s` | A process holds the port but does not answer: the job is suspended (`Ctrl+Z`, a stopped process), the process hangs, or the database stays locked for a long time | Bring the job back (`fg`) or restart the board. If it keeps happening, run it with `ORCA_BOARD_LOG=1` and check its output |
| `no data from the board server at … for 45 s` | An open live stream stopped bringing data. The server pings every 15 s, so three missed pings mean it stopped or the connection broke (a suspended job, a laptop that slept, a dropped tunnel) | Nothing to do if it recovers: the board reconnects by itself and catches up. If it repeats, see the line above |
| `board server not reachable at … (fetch failed: ENOTFOUND)` | The host name does not resolve | Check the address in **Board sources** and that the VPN is up |
| `board server not reachable at … (<other detail>)` | Any other network error, such as a certificate the desktop does not trust | The detail names it. For a private certificate authority see [How it works](#how-it-works-and-what-it-can-reach) |
| `<host> answered with a redirect to another address, which Podwatch does not follow` | Something in front of the board (a login page, a proxy that moves `http` to `https` or adds a path) sends the request elsewhere | Put the address the board itself answers at in **Board sources**; see [remote access](remote-access.md) |
| `address not allowed` | The Board sources entry breaks the [address rules](#board-sources) | Fix the entry in **Board sources** (`local`, loopback `http` or `https` with a host name) |
| `This Orca cannot read its runs itself (node:sqlite …)` (setup card), `Podwatch: node:sqlite is not available …` (plugin log) | This Orca's plugin workers run on a Node without `node:sqlite`, so `local` reads `http://127.0.0.1:8510` instead | Update Orca, or start a board server: `uvx orca-board` |
| `… answered 503: orchestration.db is locked by another process` (built-in source) | Another process held a write lock on `orchestration.db` for longer than 5 s. The request returned no data | Usually passes on the next poll |
| `… answered 503: orchestration.db does not have the tables and columns Podwatch reads (missing: …)` (built-in source) | The file is not Orca's orchestration database, or Orca and Podwatch disagree about the schema (one is older than the other). Podwatch ran no data query on it | Check the file in Orca's data folder; otherwise update the older one: Podwatch (`orca plugin update contextum-ai.board-panel`) or Orca. [ACCESS.md](../../orca-panel/ACCESS.md) lists the tables and columns Podwatch reads |
| `… answered 503` with `database: …` (built-in source) | SQLite could not read `orchestration.db` for another reason, for example a damaged file | Usually passes on the next poll. If it stays, check the file Orca's data folder holds and `orca plugin logs board-panel` |
| `… answered 421` | The board server refuses the `Host` the plugin uses | Start it with `--allow-host <host[:port]>` ([remote access](remote-access.md)) |
| `… answered 503` / `too many event streams` | The server holds its maximum of 16 event streams | Close unused board tabs; with `ORCA_BOARD_LOG=1` the server logs each stream opened and closed with the number open |

In a browser (no plugin) the board page checks a quiet live stream the same way: after 45 s without an event it asks
`/api/health`, and if that does not answer within 10 s it reconnects, so a stopped server does not keep showing
"live".

## Develop and check

```sh
node --test 'tests/plugin/**/*.test.ts'    # local reader vs tests/golden, relay allowlist and SSE relay, page adapter, compact tree
orca-ide plugin validate orca-panel
orca-ide plugin inspect orca-panel             # access requested and content hash
python3 dev/sync_plugin.py --check              # orca-panel/shared/ matches orca_board/
python3 dev/mock_api.py --name Desktop &                 # board source 1, synthetic, on 127.0.0.1:8519
python3 dev/mock_api.py --port 8520 --name Remote &     # board source 2, on 127.0.0.1:8520
node dev/orca_frame_sim.mjs                             # the full-board views, stand-in window.orca, on :8522
python3 tests/fixture_db.py /tmp/fx/orchestration.db    # the built-in local source over the synthetic fixture:
ORCA_USER_DATA_PATH=/tmp/fx node dev/orca_frame_sim.mjs --sources "This desktop = local, Remote = http://127.0.0.1:8520"
```

`dev/orca_frame_sim.mjs` serves the plugin folder, puts a stand-in `window.orca` into each page and answers it with
the plugin's real relay reading the two mocks (`--sources "A = …, B = …"` to change them), so the panel and the `.orcaboard` tab can be tried in any browser. It is
not Orca: the real check is loading the plugin in the desktop app. `orca-ide plugin check`, `plugin test`,
`plugin shot` and `plugin dev load` need the desktop app; a headless Orca host answers "Plugin service is not
available on this runtime". More detail: [orca-panel/README.md](../../orca-panel/README.md).
