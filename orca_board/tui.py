"""`orca-board --tui`: the board as a live table in the terminal.

One screen for every run that is still going: the runs, the workers that hold a task now, the decision
gates that wait on you, and the latest messages. It reads the same snapshots as /api/snapshot (and the
same redaction applies), redraws every `--interval` seconds and quits on Ctrl-C. Standard library only:
plain ANSI escapes, no curses, so it also runs in Windows Terminal. When stdout is not a terminal it
prints one frame without colour and exits, which makes `orca-board --tui | less` or a cron mail work.
"""

import os
import shutil
import sys
import time
from datetime import datetime, timezone

from . import board_sql

MAX_RUNS = 8            # live runs whose tasks and workers are read on each refresh
MESSAGES_PER_RUN = 30   # newest messages read per live run; the screen shows what fits
QUIET_TYPES = {"heartbeat"}

RESET, BOLD, DIM = "\x1b[0m", "\x1b[1m", "\x1b[2m"
RED, GREEN, YELLOW, BLUE, MAGENTA, CYAN = ("\x1b[31m", "\x1b[32m", "\x1b[33m", "\x1b[34m", "\x1b[35m",
                                           "\x1b[36m")
STATE_COLOUR = {"starting": CYAN, "ready": GREEN, "stopping": YELLOW}
TYPE_COLOUR = {"escalation": RED, "decision_gate": YELLOW, "question": MAGENTA, "worker_done": GREEN,
               "dispatch": BLUE, "status": ""}


# ------------------------------------------------------------------------------------------ time

def _parse(stamp):
    """'YYYY-MM-DD HH:MM:SS' or ISO 8601 with Z, as UTC seconds; None when missing or unreadable."""
    if not stamp:
        return None
    s = str(stamp).replace("T", " ").rstrip("Z")[:19]
    try:
        return datetime.strptime(s, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp()
    except ValueError:
        return None


def ago(stamp, now):
    """Seconds between `stamp` and `now` as 45s, 12m, 3h05m or 2d; '' when unknown."""
    t = _parse(stamp)
    if t is None or now is None:
        return ""
    s = max(0, int(now - t))
    if s < 60:
        return "%ds" % s
    if s < 3600:
        return "%dm" % (s // 60)
    if s < 86400:
        return "%dh%02dm" % (s // 3600, s % 3600 // 60)
    return "%dd" % (s // 86400)


# ------------------------------------------------------------------------------------------ data

def is_live(run):
    """A run still worth a line: a worker holds a task, a gate waits, or its coordinator is open."""
    return bool(run.get("active_workers") or run.get("pending_gates") or run.get("coordinator_open"))


def collect(fetch):
    """Read one frame. `fetch(run_param, n_messages)` returns a snapshot (server.snapshot or the demo's).

    Returns {"generated_at", "runs": every run summary, "live": [snapshot per live run, newest first]}.
    When no run is live, the active run (Orca's newest) is shown so the screen is never empty for no reason.
    """
    first = fetch("active", 0)
    runs = first.get("runs") or []
    live_ids = [r["id"] for r in runs if is_live(r)][:MAX_RUNS]
    if not live_ids and first.get("run"):
        live_ids = [first["run"]["id"]]
    live = []
    for rid in live_ids:
        try:
            live.append(fetch(rid, MESSAGES_PER_RUN))
        except Exception:  # a run deleted between the two reads: skip it this frame
            continue
    return {"generated_at": first.get("generated_at"), "runs": runs, "live": live}


# ------------------------------------------------------------------------------------------ render

def _agent(agent, model):
    """'claude/opus-4-7' from agent 'claude' and model 'claude-opus-4-7': the agent name is not repeated."""
    if agent and model and model.startswith(agent + "-"):
        model = model[len(agent) + 1:]
    return "/".join(x for x in (agent, model) if x) or "?"


def _short(run_id):
    return (run_id or "")[:12]


def _cut(text, width):
    text = " ".join(str(text or "").split())
    return text if len(text) <= width else text[:max(0, width - 1)] + "…"


class _Paint:
    def __init__(self, colour):
        self.colour = colour

    def __call__(self, code, text):
        return "%s%s%s" % (code, text, RESET) if (self.colour and code) else text


def _row(cells, widths):
    """Cells padded to `widths` (the last cell takes the rest); cells are (text, colour) or text."""
    out = []
    for i, cell in enumerate(cells):
        out.append(cell if i == len(cells) - 1 else cell + " " * max(0, widths[i] - _visible(cell)))
    return " ".join(out)


def _visible(text):
    """Length of `text` without ANSI escapes."""
    n, i = 0, 0
    while i < len(text):
        if text[i] == "\x1b":
            j = text.find("m", i)
            i = j + 1 if j >= 0 else len(text)
            continue
        n += 1
        i += 1
    return n


def render(frame, width=100, height=40, colour=False, source="", interval=None):
    """The frame as a list of lines, each at most `width` visible characters, at most `height` lines."""
    p = _Paint(colour)
    now = _parse(frame.get("generated_at"))
    runs, live = frame.get("runs") or [], frame.get("live") or []
    width = max(40, width)
    lines = []

    head = "Podwatch · %s · %s" % (source or "orca", (frame.get("generated_at") or "")[11:19] + " UTC")
    hint = "Ctrl-C quits" + (" · every %gs" % interval if interval else "")
    lines.append(p(BOLD, head) + " " * max(1, width - len(head) - len(hint)) + p(DIM, hint))

    workers, gates, messages = [], [], []
    for snap in live:
        rid = (snap.get("run") or {}).get("id")
        titles = {t["id"]: t.get("display_name") or t.get("title") or t["id"] for t in snap.get("tasks") or []}
        for d in snap.get("dispatches") or []:
            if d.get("state") in board_sql.ACTIVE_STATES:
                workers.append((rid, d, titles.get(d.get("task_id"), d.get("task_id") or "")))
        for g in snap.get("gates") or []:
            if g.get("status") == "pending":
                gates.append((rid, g))
        for m in snap.get("messages") or []:
            if m.get("type") not in QUIET_TYPES:
                messages.append((rid, m))

    live_ids = {(s.get("run") or {}).get("id") for s in live}
    ended = len([r for r in runs if r["id"] not in live_ids])
    lines.append("")
    lines.append(p(BOLD, "RUNS") + p(DIM, "  %d live · %d workers · %d gates waiting · %d ended or idle"
                                     % (len(live), len(workers), len(gates), ended)))
    for snap in live:
        r = snap.get("run") or {}
        c = r.get("task_counts") or {}
        total = sum(c.values())
        done, failed = c.get("completed", 0), c.get("failed", 0)
        mark = p(GREEN, "●") if r.get("active_workers") else p(DIM, "○")
        bits = ["%d/%d done" % (done, total)]
        if failed:
            bits.append(p(RED, "%d failed" % failed))
        bits.append("%d workers" % (r.get("active_workers") or 0))
        if r.get("pending_gates"):
            bits.append(p(YELLOW, "%d gates" % r["pending_gates"]))
        bits.append(p(DIM, "last %s ago" % (ago(r.get("last_activity"), now) or "?")))
        tail = " · ".join(bits)
        room = width - 2 - 13 - 2 - _visible(tail)
        lines.append(_row([mark, _short(r.get("id")), _cut(r.get("objective") or "", max(10, room)), tail],
                          [1, 12, max(10, room)]))
        if r.get("started_by"):
            lines.append(p(DIM, "    started by a worker of %s" % _short(r["started_by"].get("run_id"))))

    tail_lines = []
    if gates:
        tail_lines.append("")
        tail_lines.append(p(BOLD, "WAITING ON YOU"))
        for rid, g in sorted(gates, key=lambda x: x[1].get("created_at") or ""):
            w = ago(g.get("created_at"), now)
            tail_lines.append(_row([p(YELLOW, "◆"), _short(rid), p(DIM, "%6s" % w),
                                    _cut(g.get("question"), width - 30)], [1, 12, 6]))

    lines.append("")
    lines.append(p(BOLD, "WORKERS") + p(DIM, "  running now, longest first"))
    if not workers:
        lines.append(p(DIM, "  none"))
    workers.sort(key=lambda x: x[1].get("dispatched_at") or x[1].get("created_at") or "")
    for rid, d, title in workers:
        agent = _agent(d.get("agent"), d.get("model"))
        state = d.get("state") or ""
        flags = []
        if d.get("retry_of_dispatch_id"):
            flags.append(p(YELLOW, "retry"))
        if d.get("last_error"):
            flags.append(p(RED, "error"))
        flag = (" " + " ".join(flags)) if flags else ""
        fixed = [_short(rid), _cut(agent, 18), p(STATE_COLOUR.get(state, ""), state),
                 "%6s" % ago(d.get("dispatched_at") or d.get("created_at"), now)]
        room = width - (12 + 18 + 8 + 6 + 5) - _visible(flag)
        lines.append(_row(fixed + [_cut(title, max(10, room)) + flag], [12, 18, 8, 6]))

    msg_budget = height - len(lines) - len(tail_lines) - 3
    if msg_budget > 0 and messages:
        messages.sort(key=lambda x: (x[1].get("created_at") or "", x[1].get("sequence") or 0))
        shown = messages[-msg_budget:]
        tail_lines.append("")
        tail_lines.append(p(BOLD, "MESSAGES") + p(DIM, "  newest last, heartbeats hidden"))
        for rid, m in shown:
            kind = m.get("type") or ""
            who = "%s→%s" % ((m.get("from") or {}).get("kind") or "?", (m.get("to") or {}).get("kind") or "?")
            text = m.get("subject") or m.get("body") or ""
            if m.get("subject") and m.get("body"):
                text = "%s: %s" % (m["subject"], m["body"])
            tail_lines.append(_row([p(DIM, "%6s" % ago(m.get("created_at"), now)), _short(rid),
                                    p(TYPE_COLOUR.get(kind, ""), _cut(kind, 13)), _cut(who, 22),
                                    _cut(text, max(10, width - 59))], [6, 12, 13, 22]))

    lines.extend(tail_lines)
    if not live:
        lines.append("")
        lines.append(p(DIM, "No orchestration runs yet. Start one with `orca orchestration` and it shows here."))
    return [_clip(line, width) for line in lines[:height]]


def _clip(line, width):
    """Cut a line with ANSI escapes to `width` visible characters."""
    if _visible(line) <= width:
        return line
    out, n, i = [], 0, 0
    while i < len(line) and n < width - 1:
        if line[i] == "\x1b":
            j = line.find("m", i)
            j = len(line) - 1 if j < 0 else j
            out.append(line[i:j + 1])
            i = j + 1
            continue
        out.append(line[i])
        n += 1
        i += 1
    return "".join(out) + "…" + (RESET if "\x1b" in line else "")


# ------------------------------------------------------------------------------------------ loop

def use_colour(stream):
    return stream.isatty() and not os.environ.get("NO_COLOR") and os.environ.get("TERM") != "dumb"


def run(fetch, interval=2.0, source="", out=None, frames=None):
    """Draw frames until Ctrl-C. Not a terminal (or `frames` given): print that many frames and stop."""
    out = out or sys.stdout
    tty = out.isatty()
    if not tty and frames is None:
        frames = 1
    colour = use_colour(out)
    if tty:
        out.write("\x1b[?1049h\x1b[?25l")  # alternate screen, hide cursor
    try:
        n = 0
        while frames is None or n < frames:
            size = shutil.get_terminal_size((100, 40))
            try:
                frame = collect(fetch)
                lines = render(frame, size.columns, size.lines if tty else 10000, colour, source,
                               interval if tty else None)
            except Exception as exc:  # the database mid-write or gone: say so and keep trying
                lines = ["Podwatch · %s" % source, "", "cannot read: %s" % exc]
            if tty:
                out.write("\x1b[H" + "\x1b[K\n".join(lines) + "\x1b[K\x1b[J")
            else:
                out.write("\n".join(lines) + "\n")
            out.flush()
            n += 1
            if frames is not None and n >= frames:
                break
            time.sleep(interval)
    except KeyboardInterrupt:
        pass
    finally:
        if tty:
            out.write("\x1b[?25h\x1b[?1049l")
            out.flush()
    return 0
