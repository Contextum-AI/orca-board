"""`orca-board --tui`: the board in the terminal.

It shows what the browser board shows, with the same rules (orca_board/board_logic.py is a port of the
page's logic block):

- the run rail: every run, grouped and ordered by state (Needs you, Needs attention, Running, Quiet,
  Stale, then the folded Stale 12h+, Ended and Done groups, shown as counts until `a`);
- a task tree for each run that needs you, needs attention, runs or is quiet: the coordinator, the
  tasks under it (parent_id, else the task of the worker that started their worker), the worker of each
  task with agent, state and run time, retries, unmet dependencies, open gates and health flags;
  finished work folds into "N done" lines under its parent (`d` shows it);
- runs started from inside a worker, nested under that worker's task, and where a run came from;
- the health flags with their reasons, and the newest messages (heartbeats hidden).

Keys: q quit · d show done · a all runs · m messages · ↑↓ j k scroll · PgUp PgDn space · g G top/bottom.
Standard library only: ANSI escapes, no curses, so it also runs in Windows Terminal. When stdout is not
a terminal it prints the whole view once, without colour, and exits.
"""

import os
import shutil
import sys
import time

from . import board_logic as L

MAX_TREES = 12           # runs drawn as trees on each refresh
MAX_NESTING = 3          # runs started by runs, drawn inside each other at most this deep
MESSAGES_PER_RUN = 40    # newest messages read per drawn run (health flags use them too)
MESSAGES_SHOWN = 12
PROFILE_TTL = 60.0       # seconds a run's profile (baselines and thresholds) is reused
QUIET_TYPES = {"heartbeat"}
TREE_STATES = ("gate", "attention", "running", "idle")

RESET, BOLD, DIM, REV = "\x1b[0m", "\x1b[1m", "\x1b[2m", "\x1b[7m"
RED, GREEN, YELLOW, BLUE, MAGENTA, CYAN = ("\x1b[31m", "\x1b[32m", "\x1b[33m", "\x1b[34m", "\x1b[35m",
                                           "\x1b[36m")
STATE_COLOUR = {"gate": YELLOW, "attention": RED, "running": GREEN, "idle": CYAN, "stale": DIM,
                "abandoned": DIM, "ended": DIM, "done": DIM}
STATE_MARK = {"gate": "◆", "attention": "!", "running": "●", "idle": "○", "stale": "◌", "abandoned": "◌",
              "ended": "■", "done": "✓"}
FLAG_COLOUR = {"stalled": RED, "gate": YELLOW, "long": MAGENTA, "retries": YELLOW, "fanout": CYAN}
TYPE_COLOUR = {"escalation": RED, "decision_gate": YELLOW, "question": MAGENTA, "worker_done": GREEN,
               "dispatch": BLUE}
KEYS_HELP = "q quit · d done · a all runs · m messages · ↑↓ PgUp PgDn scroll"


# ------------------------------------------------------------------------------------------ data

class Reader:
    """Snapshots and profiles from one source: the database (server.snapshot / server.profiles) or the
    demo. `snapshot(run, n)` and `profiles(run)`; profiles are cached for PROFILE_TTL seconds."""

    def __init__(self, snapshot, profiles=None, scrub=None):
        self._snapshot, self._profiles, self._scrub = snapshot, profiles, scrub or (lambda x: x)
        self._cache = {}

    def snapshot(self, run, n):
        return self._scrub(self._snapshot(run, n))

    def profiles(self, run):
        if self._profiles is None:
            return None
        hit = self._cache.get(run)
        if hit and time.monotonic() - hit[0] < PROFILE_TTL:
            return hit[1]
        try:
            out = self._scrub(self._profiles(run))
        except Exception:  # no history for this run, or it went away: the page's defaults apply
            out = None
        self._cache[run] = (time.monotonic(), out)
        return out


def collect(reader, show_all=False):
    """One frame: the rail of every run and, for the runs drawn as trees, their snapshot and profile."""
    first = reader.snapshot("active", 0)
    runs = first.get("runs") or []
    now = L.t_ms(first.get("generated_at"))
    if now is None:
        now = time.time() * 1000.0
    sup = L.superseded_by(runs)
    rail = L.sort_runs(runs, now, sup)
    by_id = {r["id"]: r for r in runs}
    states = {r["id"]: st for r, st in rail}
    tree_states = TREE_STATES + (("stale",) if show_all else ())
    wanted = [r["id"] for r, st in rail if st["state"] in tree_states]
    if not wanted and first.get("run"):
        wanted = [first["run"]["id"]]

    def parent_drawn(rid, seen=()):
        sb = (by_id.get(rid) or {}).get("started_by") or {}
        p = sb.get("run_id")
        if not p or p in seen or p not in by_id:
            return False
        return p in wanted or parent_drawn(p, seen + (rid,))

    top = [rid for rid in wanted if not parent_drawn(rid)][:MAX_TREES]
    snaps, profiles = {}, {}

    def load(rid, depth):
        if rid in snaps or depth > MAX_NESTING:
            return
        try:
            snaps[rid] = reader.snapshot(rid, MESSAGES_PER_RUN)
        except Exception:  # deleted between the two reads: skip it this frame
            return
        profiles[rid] = reader.profiles(rid)
        for c in runs:
            if (c.get("started_by") or {}).get("run_id") == rid and states[c["id"]]["state"] in tree_states:
                load(c["id"], depth + 1)

    for rid in top:
        load(rid, 0)
    return {"generated_at": first.get("generated_at"), "now": now, "runs": runs, "rail": rail, "sup": sup,
            "top": top, "snaps": snaps, "profiles": profiles}


# ------------------------------------------------------------------------------------------ text

class Paint:
    def __init__(self, colour):
        self.colour = colour

    def __call__(self, code, text):
        return "%s%s%s" % (code, text, RESET) if (self.colour and code and text) else text


def visible(text):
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


def clip(line, width):
    """Cut a line with ANSI escapes to `width` visible characters."""
    if visible(line) <= width:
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


def one_line(text):
    return " ".join(str(text or "").split())


def cut(text, n):
    text = one_line(text)
    return text if len(text) <= n else text[:max(0, n - 1)] + "…"


def short_id(rid):
    """The page's shortId: the id without its kind prefix, last six characters."""
    s = str(rid or "")
    s = s.split("_", 1)[1] if "_" in s and s.split("_", 1)[0].isalpha() else s
    return s[-6:]


def agent_name(agent, model):
    """'claude/opus-5-5' from agent 'claude' and model 'claude-opus-5-5': the agent name is not repeated."""
    if agent and model and model.startswith(agent + "-"):
        model = model[len(agent) + 1:]
    return "/".join(x for x in (agent, model) if x) or "?"


def line_with_meta(left, meta, width):
    """`left` cut to leave room for `meta`, which is right-aligned."""
    room = width - visible(meta) - 2
    if room < 12:
        return clip(left + "  " + meta, width)
    left = clip(left, room)
    return left + " " * (width - visible(left) - visible(meta)) + meta


# ------------------------------------------------------------------------------------------ tree

TASK_MARK = {"completed": ("✓", GREEN), "failed": ("✗", RED), "blocked": ("■", RED), "ready": ("○", CYAN),
             "pending": ("○", DIM), "dispatched": ("◐", BLUE)}


def run_header(p, r, st, width, label=None):
    obj = r.get("objective") or "run …" + short_id(r.get("id"))
    c = r.get("task_counts") or {}
    total = sum(v or 0 for v in c.values())
    bits = ["%d/%d done" % (c.get("completed", 0), total)]
    # Failures still worth acting on (open issues, not the ones left open); attention's own text names them.
    if st.get("failed") and st["state"] != "attention":
        bits.append(p(RED, "%d failed" % st["failed"]))
    bits.append(p(STATE_COLOUR[st["state"]], L.state_text(r, st)))
    bits.append(p(DIM, short_id(r.get("id"))))
    left = p(STATE_COLOUR[st["state"]], STATE_MARK[st["state"]] + " " + (label or L.RAIL_LABEL[st["state"]])) \
        + "  " + p(BOLD, one_line(obj))
    return line_with_meta(left, " · ".join(bits), width)


def flag_tags(p, flags):
    seen, out = set(), []
    for f in flags:
        if f["kind"] in seen:
            continue
        seen.add(f["kind"])
        out.append(p(FLAG_COLOUR.get(f["kind"], ""), "⚑ " + f["label"]))
    return " ".join(out)


def draw_run(frame, rid, p, opts, width, indent, out, depth=0, flag_sink=None):
    """Append the tree of run `rid` to `out` (lines), with `indent` before every line."""
    snap = frame["snaps"].get(rid)
    if snap is None:
        return
    now, runs = frame["now"], {r["id"]: r for r in frame["runs"]}
    tasks = {t["id"]: t for t in snap.get("tasks") or []}
    dispatches = snap.get("dispatches") or []
    gates = snap.get("gates") or []
    by_task = L.disp_by_task(dispatches)
    parent_of, spawned = L.effective_parents(tasks, dispatches, by_task)
    ids = list(tasks)
    done = {i for i in ids if L.is_done(tasks[i], by_task.get(i))}
    left = L.left_open(tasks, by_task, gates, now)
    plan = L.focus_plan(ids, parent_of, done | set(left), not opts.get("show_done"))
    for c in plan["chips"]:
        c["left"] = sum(1 for m in c["members"] if m in left)
    gates_by = {}
    for g in gates:
        k = g.get("task_id") if g.get("task_id") in tasks else L.COORD
        gates_by.setdefault(k, []).append(g)
    flags = L.health_flags(tasks, dispatches, gates, snap.get("messages") or [], parent_of, now,
                           frame["profiles"].get(rid))
    if flag_sink is not None:
        flag_sink.extend((rid, f) for f in flags)
    flags_by = {}
    for f in flags:
        flags_by.setdefault(f["target"], []).append(f)

    # The rows under each parent, in the page's order: tasks, then runs started here, then the chip.
    kids = {L.COORD: []}
    for t in tasks.values():
        if t["id"] not in plan["hidden"]:
            par = parent_of.get(t["id"]) or L.COORD
            kids.setdefault(par, []).append(("task", t["id"], t.get("created_at") or ""))
    for c in plan["chips"]:
        if c["parent"] != L.COORD and c["parent"] in plan["hidden"]:
            continue
        kids.setdefault(c["parent"], []).append(("chip", c, ""))
    for c in sorted((r for r in frame["runs"] if (r.get("started_by") or {}).get("run_id") == rid),
                    key=lambda r: (r.get("created_at") or "", r["id"])):
        at = c["started_by"].get("task_id") if c["started_by"].get("task_id") in tasks else None
        while at and at in plan["hidden"]:
            at = parent_of.get(at)
        kids.setdefault(at or L.COORD, []).append(("subrun", c, c.get("created_at") or ""))
    rank = {"task": 0, "subrun": 1, "chip": 2}
    for k in kids:
        kids[k].sort(key=lambda x: (rank[x[0]], L.t_ms(x[2]) if L.t_ms(x[2]) is not None else -1e18,
                                    x[1] if isinstance(x[1], str) else x[1]["id"]))

    r = runs.get(rid) or snap.get("run") or {"id": rid}
    st = L.run_state(r, now, frame["sup"])
    pad = indent
    sb = r.get("started_by")
    if depth == 0:
        out.append(pad + run_header(p, r, st, width - visible(pad)))
        if sb and sb.get("run_id"):
            src = runs.get(sb["run_id"])
            out.append(pad + p(DIM, "  ↖ started from a worker of " + (
                cut(src.get("objective"), 50) if src and src.get("objective") else "run …" + short_id(sb["run_id"]))))
    coord = [p(BOLD, "coordinator")]
    stats = snap.get("stats") or {}
    w = (stats.get("workers") or {})
    if w.get("active"):
        coord.append("%d worker%s" % (w["active"], "" if w["active"] == 1 else "s"))
    if flags_by.get(L.COORD):
        coord.append(flag_tags(p, flags_by[L.COORD]))
    pend = [g for g in gates_by.get(L.COORD, []) if g.get("status") == "pending"]
    if pend:
        coord.append(p(YELLOW, "◆ " + cut(pend[0].get("question"), 60)))
    out.append(pad + "  " + "  ".join(coord))

    def task_line(tid, prefix, branch):
        t = tasks[tid]
        ds = by_task.get(tid) or []
        d = ds[-1] if ds else None
        span = L.task_span(t, ds, gates_by.get(tid, []), now)
        live = any(L.is_running(x) for x in ds)
        dim = tid in plan["dim"]
        if live:
            mark, col = "●", GREEN
        else:
            mark, col = TASK_MARK.get(t.get("status"), ("·", ""))
        title = t.get("display_name") or t.get("title") or tid
        left = prefix + branch + p(col, mark) + " " + (p(DIM, one_line(title)) if dim else one_line(title))
        meta = []
        if d:
            meta.append(agent_name(d.get("agent"), d.get("model")))
        if span["phase"] == "running":
            meta.append(p(GREEN, (d.get("state") if d else "running") + " " + L.fmt_short(span["run_s"])))
        elif span["phase"] == "waiting":
            word = "blocked" if t.get("status") == "blocked" else "waiting"
            meta.append(p(RED if word == "blocked" else DIM, word + " " + L.fmt_short(span["waiting_s"]))
                        if span["waiting_s"] is not None else p(DIM, t.get("status") or word))
        else:
            meta.append(p(RED if t.get("status") == "failed" else DIM,
                          (t.get("status") or "") + (" " + L.fmt_short(span["run_s"]) if span["run_s"] else "")))
        if tid in left:
            meta.append(p(DIM, "redone later" if left[tid] == "redone" else "left open"))
        if len(ds) > 1:
            meta.append(p(YELLOW, "×%d" % len(ds)))
        if tid in spawned:
            meta.append(p(DIM, "spawned"))
        unmet = [x for x in (t.get("deps") or []) if x in tasks and tasks[x].get("status") != "completed"]
        if unmet and span["phase"] != "done":
            names = [cut(tasks[x].get("display_name") or tasks[x].get("title") or x, 18) for x in unmet[:2]]
            meta.append(p(DIM, "after " + ", ".join(names) + (" +%d" % (len(unmet) - 2) if len(unmet) > 2 else "")))
        if d and d.get("last_error") and not live and t.get("status") != "completed":
            meta.append(p(RED, "error"))
        tags = flag_tags(p, flags_by.get(tid, []))
        if tags:
            meta.append(tags)
        pend = [g for g in gates_by.get(tid, []) if g.get("status") == "pending"]
        if pend:
            meta.append(p(YELLOW, "◆ gate %s" % L.fmt_short(L.secs(L.t_ms(pend[0].get("created_at")), now))))
        out.append(pad + line_with_meta(left, " · ".join(meta), width - visible(pad)))
        if pend:
            cont = prefix + ("   " if branch.startswith("└") else "│  ")
            for g in pend:
                out.append(pad + clip(cont + "  " + p(YELLOW, "◆ " + one_line(g.get("question"))), width - visible(pad)))

    def walk(parent, prefix):
        rows = kids.get(parent, [])
        for i, (kind, ref, _) in enumerate(rows):
            last = i == len(rows) - 1
            branch = "└─ " if last else "├─ "
            nxt = prefix + ("   " if last else "│  ")
            if kind == "task":
                task_line(ref, prefix, branch)
                walk(ref, nxt)
            elif kind == "chip":
                text = "▸ " + L.chip_title(ref)
                out.append(pad + clip(prefix + branch + p(DIM, text), width - visible(pad)))
            else:
                c = ref
                cst = L.run_state(c, now, frame["sup"])
                left = prefix + branch + p(STATE_COLOUR[cst["state"]], "⤷ " + STATE_MARK[cst["state"]]) + " " \
                    + p(BOLD, one_line(c.get("objective") or "run …" + short_id(c["id"])))
                meta = p(STATE_COLOUR[cst["state"]], L.state_text(c, cst)) + " · " + p(DIM, "run " + short_id(c["id"]))
                out.append(pad + line_with_meta(left, meta, width - visible(pad)))
                if c["id"] in frame["snaps"] and depth < MAX_NESTING:
                    draw_run(frame, c["id"], p, opts, width, pad + nxt + "   ", out, depth + 1, flag_sink)

    walk(L.COORD, "  ")


# ------------------------------------------------------------------------------------------ view

def render(frame, opts=None, width=100, colour=False):
    """The whole view as a list of lines, each at most `width` visible characters."""
    opts = opts or {}
    p = Paint(colour)
    width = max(50, width)
    now = frame["now"]
    out = []
    rail = frame["rail"]
    counts = {}
    for _, st in rail:
        counts[st["state"]] = counts.get(st["state"], 0) + 1

    # The rail: unfolded groups in full (only the runs not drawn as trees below), folded ones as counts.
    drawn = set(frame["snaps"])
    out.append(p(BOLD, "RUNS") + "  " + " · ".join(
        p(STATE_COLOUR[s], "%s %d" % (L.RAIL_LABEL[s], counts[s])) for s in L.RUN_STATES if counts.get(s)))
    for r, st in rail:
        if r["id"] in drawn:
            continue
        if st["state"] in L.RAIL_FOLDED and not opts.get("show_all"):
            continue
        if st["state"] in TREE_STATES:
            continue  # over MAX_TREES: still counted above
        out.append("  " + run_header(p, r, st, width - 2))
    if not opts.get("show_all") and any(counts.get(s) for s in L.RAIL_FOLDED):
        out.append(p(DIM, "  " + ", ".join("%d %s" % (counts[s], L.RAIL_LABEL[s].lower())
                                           for s in L.RAIL_FOLDED if counts.get(s)) + " folded · a shows them"))

    flags = []
    for rid in frame["top"]:
        out.append("")
        draw_run(frame, rid, p, opts, width, "", out, 0, flags)
    if not frame["runs"]:
        out.append("")
        out.append(p(DIM, "No orchestration runs yet. Start one with `orca orchestration` and it shows here."))

    if flags:
        out.append("")
        out.append(p(BOLD, "HEALTH") + p(DIM, "  most urgent first"))
        names = {}
        for s in frame["snaps"].values():
            for t in s.get("tasks") or []:
                names[t["id"]] = t.get("display_name") or t.get("title") or t["id"]
        for rid, f in sorted(flags, key=lambda x: L.HEALTH_ORDER.index(x[1]["kind"])):
            where = "coordinator" if f["target"] == L.COORD else names.get(f["target"], f["target"])
            out.append(clip("  " + p(FLAG_COLOUR.get(f["kind"], ""), "⚑ %-14s" % f["label"]) + " "
                            + cut(where, 34) + p(DIM, " · " + short_id(rid) + " · ") + one_line(f["reason"]), width))

    if opts.get("show_messages", True):
        msgs = []
        for rid, s in frame["snaps"].items():
            msgs.extend((rid, m) for m in s.get("messages") or [] if m.get("type") not in QUIET_TYPES)
        if msgs:
            msgs.sort(key=lambda x: (L.t_ms(x[1].get("created_at")) or 0, x[1].get("sequence") or 0))
            out.append("")
            out.append(p(BOLD, "MESSAGES") + p(DIM, "  newest last, heartbeats hidden"))
            for rid, m in msgs[-MESSAGES_SHOWN:]:
                kind = m.get("type") or ""
                who = "%s→%s" % ((m.get("from") or {}).get("kind") or "?", (m.get("to") or {}).get("kind") or "?")
                text = m.get("subject") or m.get("body") or ""
                if m.get("subject") and m.get("body"):
                    text = "%s: %s" % (m["subject"], m["body"])
                age = L.fmt_short(L.secs(L.t_ms(m.get("created_at")), now))
                out.append(clip("  %s %s %s %s %s" % (
                    p(DIM, "%6s" % age), p(DIM, short_id(rid)), p(TYPE_COLOUR.get(kind, ""), "%-13s" % cut(kind, 13)),
                    "%-22s" % cut(who, 22), one_line(text)), width))
    return [clip(line, width) for line in out]


def header(frame, source, width, p, interval=None, opts=None):
    opts = opts or {}
    modes = [m for m, on in (("done shown", opts.get("show_done")), ("all runs", opts.get("show_all"))) if on]
    head = "Podwatch · %s · %s UTC" % (source or "orca", (frame.get("generated_at") or "")[11:19])
    if modes:
        head += " · " + ", ".join(modes)
    hint = "every %gs" % interval if interval else ""
    return p(BOLD, head) + " " * max(1, width - len(head) - len(hint)) + p(DIM, hint)


# ------------------------------------------------------------------------------------------ keys

class Keys:
    """Single key presses from a terminal stdin, without echo. No-op when stdin is not a terminal."""

    def __init__(self, stream):
        self.stream, self.old, self.ok = stream, None, False
        try:
            self.fd = stream.fileno()
            self.ok = stream.isatty()
        except (AttributeError, ValueError, OSError):
            self.ok = False

    def __enter__(self):
        if self.ok and os.name != "nt":
            import termios
            import tty
            self.old = termios.tcgetattr(self.fd)
            tty.setcbreak(self.fd)
        return self

    def __exit__(self, *exc):
        if self.old is not None:
            import termios
            termios.tcsetattr(self.fd, termios.TCSADRAIN, self.old)

    def wait(self, timeout):
        """The next key ('up', 'down', 'pgup', 'pgdn' or a character), or None after `timeout` seconds."""
        if not self.ok:
            time.sleep(timeout)
            return None
        if os.name == "nt":
            import msvcrt
            end = time.monotonic() + timeout
            while time.monotonic() < end:
                if msvcrt.kbhit():
                    ch = msvcrt.getwch()
                    if ch in ("\x00", "\xe0"):
                        return {"H": "up", "P": "down", "I": "pgup", "Q": "pgdn"}.get(msvcrt.getwch())
                    return ch
                time.sleep(0.05)
            return None
        import select
        ready, _, _ = select.select([self.fd], [], [], timeout)
        if not ready:
            return None
        ch = os.read(self.fd, 1).decode("utf-8", "replace")
        if ch != "\x1b":
            return ch
        seq = ""
        while select.select([self.fd], [], [], 0.02)[0] and len(seq) < 4:
            seq += os.read(self.fd, 1).decode("utf-8", "replace")
        return {"[A": "up", "[B": "down", "[5~": "pgup", "[6~": "pgdn", "OA": "up", "OB": "down"}.get(seq, "esc")


# ------------------------------------------------------------------------------------------ loop

def use_colour(stream):
    return stream.isatty() and not os.environ.get("NO_COLOR") and os.environ.get("TERM") != "dumb"


def frame_lines(reader, opts, width, colour, source, interval):
    p = Paint(colour)
    try:
        frame = collect(reader, opts.get("show_all"))
        return header(frame, source, width, p, interval, opts), render(frame, opts, width, colour)
    except Exception as exc:  # the database mid-write or gone: say so and keep trying
        return "Podwatch · %s" % source, ["", "cannot read: %s" % exc]


def run(reader, interval=2.0, source="", out=None, frames=None, keys_in=None):
    """Draw until q or Ctrl-C. Not a terminal (or `frames` given): print that many views and stop."""
    out = out or sys.stdout
    tty = out.isatty()
    if not tty and frames is None:
        frames = 1
    colour = use_colour(out)
    opts = {"show_done": False, "show_all": False, "show_messages": True}
    if not tty:
        for n in range(frames):
            width = shutil.get_terminal_size((120, 40)).columns
            head, body = frame_lines(reader, opts, width, colour, source, None)
            out.write("\n".join([head, ""] + body) + "\n")
            out.flush()
            if n + 1 < frames:
                time.sleep(interval)
        return 0

    scroll, n = 0, 0
    out.write("\x1b[?1049h\x1b[?25l")  # alternate screen, hide cursor
    try:
        with Keys(keys_in or sys.stdin) as keys:
            body, head, due = [], "", 0.0
            while frames is None or n < frames:
                size = shutil.get_terminal_size((100, 40))
                if time.monotonic() >= due:
                    head, body = frame_lines(reader, opts, size.columns, colour, source, interval)
                    due = time.monotonic() + interval
                    n += 1
                view = max(1, size.lines - 2)
                scroll = max(0, min(scroll, len(body) - view))
                shown = body[scroll:scroll + view]
                more = len(body) - view
                foot = KEYS_HELP + ("  ·  lines %d-%d of %d" % (scroll + 1, scroll + len(shown), len(body))
                                    if more > 0 else "")
                screen = [head] + shown + [""] * (view - len(shown)) + [Paint(colour)(DIM, clip(foot, size.columns))]
                out.write("\x1b[H" + "\x1b[K\n".join(screen) + "\x1b[K")
                out.flush()
                if frames is not None and n >= frames:
                    break
                key = keys.wait(max(0.05, due - time.monotonic()))
                if key in ("q", "Q", "\x03"):
                    break
                if key in ("d", "a", "m"):
                    name = {"d": "show_done", "a": "show_all", "m": "show_messages"}[key]
                    opts[name] = not opts[name]
                    due = 0.0
                elif key in ("down", "j"):
                    scroll += 1
                elif key in ("up", "k"):
                    scroll -= 1
                elif key in ("pgdn", " "):
                    scroll += view - 1
                elif key == "pgup":
                    scroll -= view - 1
                elif key == "g":
                    scroll = 0
                elif key == "G":
                    scroll = len(body)
                elif key == "r":
                    due = 0.0
    except KeyboardInterrupt:
        pass
    finally:
        out.write("\x1b[?25h\x1b[?1049l")
        out.flush()
    return 0
