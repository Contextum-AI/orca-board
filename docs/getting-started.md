# Getting started

For a first-time user: in about ten minutes you run the board on synthetic data, learn what each part of it means,
and then point it at your own Orca.

## 1. Run the board on synthetic data

You need Python 3.9 or newer and nothing else, not even Orca:

```sh
uvx orca-board --demo     # or: pipx run orca-board --demo
```

Open <http://127.0.0.1:8510>. The real server serves the board on a built-in synthetic run that keeps moving, and never
looks for or opens an Orca database. A small **demo data** badge in the header says so. Within a minute you will see
every effect the board has; after ten minutes the run starts over.

If a board already runs on port 8510, pick another port: `uvx orca-board --demo --port 8519`.

In a clone of the repo, `python3 dev/mock_api.py` serves the same synthetic run on <http://127.0.0.1:8519>, without the
badge (it is what the screenshots are taken from).

![The board on --demo, with the demo data badge in the header](screenshots/demo-1440.png)

## 2. Read the board

**Left rail: runs.** Every orchestration run with its task counts, grouped by where it stands: **Needs you** (a decision
gate is open), **Needs attention** (nothing runs and a task failed or is blocked), **Running** (a worker is live; a
worker quiet for over 15 minutes says so), **Quiet** (open work, active in the last 6 hours), **Stale 6h+** (open work,
quiet for 6 to 12 hours), **Stale 12h+** (quiet for longer, most likely left behind), **Ended** (tasks were left
open, but the coordinator moved on to a newer run, its terminals are all closed, or it is Orca's legacy state) and
**Done** (every task completed). Within a group, the most recent activity comes first. Stale 12h+, Ended and Done fold
into their heading; click it to list them (the board remembers this). The board focuses the most recently
active run; click another to switch. The run stays in the URL (`?run=…`), so a link opens the same view.

**Stats strip.** Totals for the whole run: tasks done of total (and failed), active workers by agent, retries and
spawned sub-workers, messages by type, open gates, elapsed and idle time.

**The tree.** It reads left to right:

- The dark node on the left is the **coordinator**.
- Each card is a **task**, nested under its parent task. The coloured bar is its status: grey pending, indigo ready,
  blue dispatched, green completed, red failed, orange blocked.
- A **dashed arrow** is a dependency: the task at the arrow head waits for the one at the tail.
- The line inside a card is the **worker** on that task: agent, model and worktree, with a dot for its presence.
  `×N` means the task has been dispatched N times (retries).
- A worker that starts its own workers shows them as cards further right, joined to the task it serves.
- An amber **diamond** is an open decision gate on that task. It turns grey once someone resolves it.

**Motion.** A busy worker pulses. A task flashes green when it completes and shakes red when it fails. Each message
between coordinator and workers flies along the tree as a particle coloured by type: blue for a dispatch, green for a
`worker_done` report, amber for a question, escalation or gate, grey for a heartbeat, violet for anything else. The legend under the tree
repeats this.

**Side panel.** Click a card (or press Enter on it) for the task's spec, result, workers and its message thread.
Escape closes it.

**Filter.** Press `/` (or click the filter field at the lower left of the tree) and type: everything in the tree that does not match
is dimmed. It looks in task titles, specs, results and ids, in agents, models and worktrees, in the health flags and
in the messages of each task. Several words must all match. Escape clears it.

**Keys.** `/` filter, `d` show or hide done work, `f` fit the tree, `r` start the replay or go back to live. They do
nothing while you type in a field or hold Ctrl, Alt or Cmd.

**Ticker.** The newest events, one line each, under the replay bar.

**Replay.** Press Replay to play the focused run back from its start. Drag the scrubber to jump, pick a speed (1×, 10×,
60× by default, 300× or 1800×), and press Live to return.

## 3. Point it at your Orca

**In the Orca desktop app**, install the plugin: click **Open in Orca** on
[its directory page](https://orca.dev/plugins/Contextum-AI/orca-board) or search for **Podwatch** in **Settings →
Plugins**, install and approve it, and open it in the right sidebar. Details in the
[Orca plugin guide](guides/orca-panel.md).

**In a browser**, stop the demo (Ctrl+C) and start the board without `--demo`. It reads `~/.orca/orchestration.db`,
which Orca creates the first time you run an orchestration.

```sh
uvx orca-board          # or: python3 server.py in the clone
```

Open <http://127.0.0.1:8510>. Start an orchestration in Orca and watch the tree grow as the coordinator dispatches.

If the page says it cannot reach the API, or the tree stays empty, see [troubleshooting](guides/troubleshooting.md).

## Next

- Keep it running in the background: [run as a service](guides/run-as-a-service.md).
- Watch from your laptop while Orca runs on another machine: [remote access](guides/remote-access.md).
- See how it stays read-only: [architecture](explanation/architecture.md).
