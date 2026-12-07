"""The board page's logic in Python, for `orca-board --tui`.

A line-for-line port of the `board-logic` block in orca_board/static/index.html: which task hangs under
which (effectiveParents), what counts as done and how focus folds finished work into "N done" chips
(focusPlan), run times (workerSpan, taskSpan), health flags (healthFlags) and the run rail's states and
order (runState, supersededBy, sortRuns). The terminal and the browser therefore agree on every rule;
tests/test_board_logic.py runs the page's own JavaScript on the same input and compares the results.

Times are milliseconds since the epoch, as in the page. Standard library only.
"""

import calendar
import math
import re
from datetime import datetime, timezone

from .board_sql import title_pattern

COORD = "__coord"
FINAL_STATES = ("succeeded", "failed", "stopped", "abandoned", "stop_unknown", "done")

DEFAULT_THRESHOLDS = {"stalled_s": 300, "gate_wait_s": 600, "retry_storm": 3, "fanout_children": 12,
                      "fanout_depth": 3, "long_running_min_samples": 5, "long_running_percentile": 95}
HEALTH_ORDER = ["stalled", "gate", "long", "retries", "fanout"]  # most urgent first
HEALTH_LABEL = {"stalled": "stalled", "long": "long-running", "retries": "retry storm", "fanout": "fan-out",
                "gate": "waiting on you"}
FROM_TEXT = {"configured": "set on the board server", "heartbeats": "3× the usual gap between heartbeats",
             "history": "95th percentile of earlier runs", "no-heartbeats": "this Orca sends no heartbeats",
             "default": "default"}

STALE_AFTER_S = 6 * 3600
ABANDONED_AFTER_S = 12 * 3600
RUN_STATES = ["gate", "attention", "running", "idle", "stale", "abandoned", "ended", "done"]
RAIL_FOLDED = ["abandoned", "ended", "done"]
LEGACY_RUN_ID = "run_legacy_local"
RUN_QUIET_NOTE_S = 15 * 60
RAIL_LABEL = {"gate": "Needs you", "attention": "Needs attention", "running": "Running", "idle": "Quiet",
              "stale": "Stale 6h+", "abandoned": "Stale 12h+", "ended": "Ended", "done": "Done"}


def _first(*values):
    """JavaScript's `a ?? b ?? c`: the first value that is not None."""
    for v in values:
        if v is not None:
            return v
    return None


def is_running(d):
    """Orca leaves worker_presence at 'working' after a dispatch settles, so presence only counts while
    the state is live."""
    return bool(d) and (d.get("state") in ("starting", "ready")
                        or (d.get("presence") == "working" and d.get("state") not in FINAL_STATES))


_TS = re.compile(r"^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?\s*(Z|z|[+-]\d\d:?\d\d)?$")


def t_ms(t):
    """'YYYY-MM-DD HH:MM:SS' (UTC) or ISO 8601 with Z or an offset, as whole epoch milliseconds, as the
    page's Date parsing gives them; None when missing or unreadable."""
    if not t:
        return None
    m = _TS.match(str(t).strip())
    if not m:
        return None
    y, mo, d, h, mi, sec, frac, zone = m.groups()
    try:
        base = datetime(int(y), int(mo), int(d), int(h), int(mi), int(sec or 0), tzinfo=timezone.utc)
    except ValueError:
        return None
    ms = calendar.timegm(base.timetuple()) * 1000 + (int((frac or "0")[:3].ljust(3, "0")))
    if zone and zone not in ("Z", "z"):
        sign = 1 if zone[0] == "+" else -1
        hh, mm = int(zone[1:3]), int(zone[-2:])
        ms -= sign * (hh * 60 + mm) * 60000
    return ms


def secs(a, b):
    return None if a is None or b is None else max(0.0, (b - a) / 1000.0)


def fmt_dur(s):
    if s is None or not math.isfinite(s) or s < 0:
        return "—"
    s = int(math.floor(s + 0.5))
    if s < 60:
        return "%ds" % s
    m = s // 60
    if m < 60:
        return "%dm %02ds" % (m, s % 60)
    h = m // 60
    if h < 48:
        return "%dh %02dm" % (h, m % 60)
    return "%dd %dh" % (h // 24, h % 24)


def fmt_short(s):
    """Short run time for a card: '45s', '12m', '3h 05m', '2d 4h'."""
    if s is None or not math.isfinite(s) or s < 0:
        return ""
    if s < 60:
        return "%ds" % int(math.floor(s + 0.5))
    if s < 3600:
        return "%dm" % int(s // 60)
    out = fmt_dur(s)
    return out.rsplit(" ", 1)[0] if out.endswith("s") and " " in out else out


def _items(v):
    return list(v.values()) if isinstance(v, dict) else list(v or [])


def _by_id(v):
    return v if isinstance(v, dict) else {x["id"]: x for x in (v or [])}


def worker_span(d, now):
    start = _first(t_ms(d.get("dispatched_at")), t_ms(d.get("created_at")))
    live = is_running(d)
    end = None if live else _first(t_ms(d.get("completed_at")), t_ms(d.get("updated_at")))
    return {"start": start, "end": end, "live": live,
            "run_s": None if start is None else secs(start, now if live else _first(end, now))}


def task_span(t, ds, gates, now):
    """`phase` is running (a worker is live), done (completed or failed) or waiting; see the page."""
    created = t_ms(t.get("created_at"))
    ws = sorted((w for w in (worker_span(d, now) for d in _items(ds)) if w["start"] is not None),
                key=lambda w: w["start"])
    live = any(w["live"] for w in ws)
    closed = t.get("status") in ("completed", "failed")
    last_end = max((now if w["live"] else _first(w["end"], w["start"])) for w in ws) if ws else None
    end = _first(t_ms(t.get("completed_at")), last_end) if closed and not live else None
    phase = "running" if live else "done" if closed else "waiting"
    first = ws[0]["start"] if ws else None
    out = {"phase": phase, "start": first, "end": end, "run_s": None, "wait_s": None, "waiting_s": None,
           "gate_s": None, "gates_open": 0}
    if first is not None:
        out["run_s"] = secs(first, now if live else _first(end, last_end, now))
        out["wait_s"] = secs(created, first)
    elif created is not None:
        out["wait_s"] = secs(created, _first(end, now))
    if phase == "waiting":
        out["waiting_s"] = secs(_first(last_end, created), now)
    g, anyg = 0.0, False
    for x in _items(gates):
        a = t_ms(x.get("created_at"))
        if a is None:
            continue
        is_open = x.get("status") == "pending"
        b = now if is_open else _first(t_ms(x.get("resolved_at")), a)
        g += max(0.0, b - a) / 1000.0
        anyg = True
        if is_open:
            out["gates_open"] += 1
    out["gate_s"] = g if anyg else None
    return out


def disp_by_task(dispatches):
    """task id -> its dispatches, oldest first (created_at, then id), as the page's buildLayout sorts them."""
    out = {}
    for d in _items(dispatches):
        out.setdefault(d.get("task_id"), []).append(d)
    for arr in out.values():
        arr.sort(key=lambda d: (t_ms(d.get("created_at")) if t_ms(d.get("created_at")) is not None
                                else -math.inf, str(d.get("id"))))
    return out


def effective_parents(tasks, dispatches, by_task):
    """The tree's parent of each task: parent_id, else the task of the worker that started this task's
    worker. Cycles are cut. `spawned` holds the tasks whose parent comes from a worker."""
    T, D = _by_id(tasks), _by_id(dispatches)
    parent_of, spawned = {}, set()
    for t in T.values():
        p = None
        pid = t.get("parent_id")
        if pid and pid != t["id"] and pid in T:
            p = pid
        else:
            for d in (by_task or {}).get(t["id"]) or []:
                c = D.get(d.get("creator_dispatch_id")) if d.get("creator_dispatch_id") else None
                if c and c.get("task_id") and c["task_id"] != t["id"] and c["task_id"] in T:
                    p = c["task_id"]
                    spawned.add(t["id"])
                    break
        parent_of[t["id"]] = p
    for tid in list(parent_of):
        seen = {tid}
        p = parent_of[tid]
        while p:
            if p in seen:
                parent_of[tid] = None
                spawned.discard(tid)
                break
            seen.add(p)
            p = parent_of.get(p)
    return parent_of, spawned


def is_done(t, ds):
    """Completed with no live worker. Failed is never done, so focus never hides a failed task."""
    return bool(t) and t.get("status") == "completed" and not any(is_running(d) for d in _items(ds))


LEFT_OPEN_AFTER_S = 6 * 3600


def title_key(t):
    """The title a redo is recognised by: lower-cased A-Z only and trimmed of spaces, as SQLite's lower() and trim()."""
    s = str((t and (t.get("title") or t.get("display_name"))) or "")
    return "".join(c.lower() if "A" <= c <= "Z" else c for c in s).strip(" ")


def left_open(tasks, by_task, gates, now):
    """Work Orca still lists as open that nobody is on any more: task id -> 'redone' or 'stale'. The page's
    leftOpen(): not completed, no live worker, no pending gate, and either a later task of the run with the same
    title completed, or nothing touched it for LEFT_OPEN_AFTER_S. A task whose dependency is still open (and not
    itself left open) stays."""
    T = _by_id(tasks)
    gates_of = {}
    for g in _items(gates):
        if g and g.get("task_id"):
            gates_of.setdefault(g["task_id"], []).append(g)
    done_after = {}
    for t in T.values():
        k = title_key(t)
        if t.get("status") == "completed" and k:
            done_after.setdefault(k, []).append((t["id"], t_ms(t.get("created_at"))))
    found = {}
    for t in T.values():
        if t.get("status") == "completed":
            continue
        ds = (by_task or {}).get(t["id"]) or []
        if any(is_running(d) for d in ds):
            continue
        gs = gates_of.get(t["id"], [])
        if any(g.get("status") == "pending" for g in gs):
            continue
        k, made = title_key(t), t_ms(t.get("created_at"))
        if k and made is not None and any(uid != t["id"] and at is not None and at > made
                                          for uid, at in done_after.get(k, [])):
            found[t["id"]] = "redone"
            continue
        touched = [made, t_ms(t.get("completed_at"))]
        for d in ds:
            touched += [t_ms(d.get(f)) for f in ("created_at", "dispatched_at", "completed_at", "updated_at", "presence_at")]
        for g in gs:
            touched += [t_ms(g.get("created_at")), t_ms(g.get("resolved_at"))]
        seen = [x for x in touched if x is not None]
        if seen and secs(max(seen), now) > LEFT_OPEN_AFTER_S:
            found[t["id"]] = "stale"
    for tid in list(found):
        deps = T[tid].get("deps")
        for d in deps if isinstance(deps, list) else []:
            u = T.get(str(d))
            if u and u.get("status") != "completed" and u["id"] not in found:
                del found[tid]
                break
    return found


def chip_title(chip):
    """A chip's words: '4 done', '4 done · 2 left open' or '2 left open'."""
    left = chip.get("left") or 0
    done = len(chip["members"]) - left
    return " · ".join(x for x in (done and "%d done" % done, left and "%d left open" % left) if x)


def focus_plan(ids, parent_of, done, focus, expanded=None):
    """Under each parent, the child subtrees that are done all through fold into one chip; see the page.
    Returns {hidden, dim, chips: [{id, parent, members, roots, expanded}], member_of}."""
    out = {"hidden": set(), "dim": set(), "chips": [], "member_of": {}}
    if not focus:
        return out
    kids = {COORD: []}
    for i in ids:
        kids.setdefault(i, [])
    for i in ids:
        p = parent_of.get(i)
        kids[p if p and p in kids else COORD].append(i)
    fin = {}

    def finished(i):
        if i in fin:
            return fin[i]
        fin[i] = False
        v = i in done and all([finished(k) for k in kids[i]])
        fin[i] = v
        return v

    def subtree(i, acc):
        acc.append(i)
        for k in kids[i]:
            subtree(k, acc)
        return acc

    for i in ids:
        if i in done:
            out["dim"].add(i)

    def visit(p):
        ks = kids.get(p) or []
        roots = [k for k in ks if finished(k)]
        folded = None
        if roots:
            members = []
            for r in roots:
                subtree(r, members)
            cid = "chip:" + p
            is_open = bool(expanded and cid in expanded)
            out["chips"].append({"id": cid, "parent": p, "members": members, "roots": roots, "expanded": is_open})
            if not is_open:
                folded = set(roots)
                for m in members:
                    out["hidden"].add(m)
                    out["member_of"][m] = cid
        for k in ks:
            if not folded or k not in folded:
                visit(k)

    visit(COORD)
    return out


def health_config(profile):
    p = profile if isinstance(profile, dict) else {}
    base = p.get("baselines") or {}
    return {"th": dict(DEFAULT_THRESHOLDS, **(p.get("thresholds") or {})),
            "from": dict(p.get("derived_from") or {}),
            "base": {"agent": base.get("agent") or {}, "pattern": base.get("pattern") or {}},
            "history": p.get("history") or {}}


def health_flags(tasks, dispatches, gates, messages, parent_of, now, profile=None):
    """Health flags at time `now` (ms), most urgent first. Each: {kind, label, target (task id or COORD),
    dispatch, reason, numbers}. The rules and wording are the page's healthFlags."""
    cfg = health_config(profile)
    th, frm, base, history = cfg["th"], cfg["from"], cfg["base"], cfg["history"]
    tasks = _by_id(tasks)
    flags = []

    def lim(key, fmt):
        return "%s (%s)" % (fmt(th[key]), FROM_TEXT.get(frm.get(key), "default"))

    def add(kind, target, dispatch, reason, numbers):
        flags.append({"kind": kind, "label": HEALTH_LABEL[kind], "target": target, "dispatch": dispatch,
                      "reason": reason, "numbers": numbers})

    def title(t):
        return (t.get("title") or t.get("display_name") or None) if t else None

    def iso(ms):
        return datetime.fromtimestamp(ms / 1000.0, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + \
            "%03dZ" % (int(ms) % 1000)

    last_sign = {}
    for m in _items(messages):
        if not m or not m.get("from") or m["from"].get("kind") != "dispatch":
            continue
        t = t_ms(m.get("created_at"))
        fid = m["from"].get("id")
        if t is not None and t <= now and t > _first(last_sign.get(fid), -math.inf):
            last_sign[fid] = t
    by_task = {}
    for d in _items(dispatches):
        by_task.setdefault(d.get("task_id"), []).append(d)
        if not is_running(d):
            continue
        target = d.get("task_id") if d.get("task_id") in tasks else COORD
        start = _first(t_ms(d.get("dispatched_at")), t_ms(d.get("created_at")))
        if d.get("presence") == "working" or d.get("presence") is None:
            seen = [x for x in (start, t_ms(d.get("updated_at")), t_ms(d.get("presence_at")), last_sign.get(d["id"]))
                    if x is not None and x <= now]
            last = max(seen) if seen else None
            quiet = secs(last, now)
            if quiet is not None and quiet > th["stalled_s"]:
                add("stalled", target, d["id"],
                    "No heartbeat, message or update for " + fmt_dur(quiet) + "; the limit is "
                    + lim("stalled_s", fmt_dur) + ".",
                    {"quiet_s": int(math.floor(quiet + 0.5)), "limit_s": th["stalled_s"],
                     "last_sign": None if last is None else iso(last)})
        ran = secs(start, now)
        pat = title_pattern(title(tasks.get(d.get("task_id"))))
        agent = d.get("agent") or "unknown"
        pb = base["pattern"].get(pat) if pat is not None else None
        ab = base["agent"].get(agent)

        def ok(b):
            return bool(b) and b.get("p95_s") is not None and (b.get("samples") or 0) >= th["long_running_min_samples"]
        b = pb if ok(pb) else ab if ok(ab) else None
        if b and ran is not None and ran > b["p95_s"]:
            by_pattern = b is pb
            what = ("the %s finished \"%s\" workers" % (b["samples"], pat) if by_pattern
                    else "the %s finished %s workers" % (b["samples"], agent))
            add("long", target, d["id"],
                "Running for " + fmt_dur(ran) + "; " + str(th["long_running_percentile"]) + "% of " + what
                + " in the last runs took " + fmt_dur(b["p95_s"]) + " or less.",
                {"running_s": int(math.floor(ran + 0.5)), "p95_s": b["p95_s"], "samples": b["samples"],
                 "compared_with": "title pattern" if by_pattern else "agent", "key": pat if by_pattern else agent})
        if d.get("depth") is not None and d["depth"] > th["fanout_depth"]:
            add("fanout", target, d["id"],
                "A worker at depth %s (workers starting workers); the limit is %s." % (
                    d["depth"], lim("fanout_depth", str)),
                {"depth": d["depth"], "limit": th["fanout_depth"]})
    for tid, ds in by_task.items():
        if tid not in tasks or len(ds) - 1 < th["retry_storm"]:
            continue
        add("retries", tid, None, "Dispatched %d times (%d retries); the limit is %s." % (
            len(ds), len(ds) - 1, lim("retry_storm", lambda n: "%s retr%s" % (n, "y" if n == 1 else "ies"))),
            {"dispatches": len(ds), "retries": len(ds) - 1, "limit": th["retry_storm"]})
    kids = {}
    for t in tasks.values():
        p = (parent_of or {}).get(t["id"]) or COORD
        kids[p] = kids.get(p, 0) + 1
    for p, n in kids.items():
        if n <= th["fanout_children"]:
            continue
        runs = (" over %s runs" % history["earlier_runs"]
                if frm.get("fanout_children") == "history" and history.get("earlier_runs") else "")
        add("fanout", p, None, "%d child tasks under one %s; the limit is %s%s." % (
            n, "coordinator" if p == COORD else "task", lim("fanout_children", str), runs),
            {"children": n, "limit": th["fanout_children"]})
    for g in _items(gates):
        if g.get("status") != "pending":
            continue
        opened = secs(t_ms(g.get("created_at")), now)
        if opened is None or opened <= th["gate_wait_s"]:
            continue
        q = str(g["question"]) if g.get("question") else ""
        add("gate", g["task_id"] if g.get("task_id") and g["task_id"] in tasks else COORD, None,
            "Waiting on you: the decision gate " + ('"' + (q[:79] + "…" if len(q) > 80 else q) + '" ' if q else "")
            + "has been open for " + fmt_dur(opened) + "; the limit is " + lim("gate_wait_s", fmt_dur) + ".",
            {"open_s": int(math.floor(opened + 0.5)), "limit_s": th["gate_wait_s"], "gate": g["id"]})
    return sorted(flags, key=lambda f: HEALTH_ORDER.index(f["kind"]))


def is_legacy_run(r):
    return bool(r) and str(r["raw_id"] if r.get("raw_id") is not None else r.get("id")) == LEGACY_RUN_ID


def superseded_by(runs):
    """run id -> the newest later run (same source) that shares a coordinator handle with it."""
    rows = []
    for r in runs or []:
        if not r or r.get("id") is None:
            continue
        hs = [r.get("coordinator_handle")] + list(r.get("coordinator_handles") or [])
        rows.append({"r": r, "t": t_ms(r.get("created_at")), "h": {h for h in hs if isinstance(h, str) and h}})
    out = {}
    for a in rows:
        if a["t"] is None or not a["h"]:
            continue
        by = None
        for b in rows:
            if b is a or b["t"] is None or b["t"] <= a["t"] or b["r"].get("source_id") != a["r"].get("source_id"):
                continue
            if b["h"] & a["h"] and (by is None or b["t"] > by["t"]):
                by = b
        if by:
            out[a["r"]["id"]] = by["r"]
    return out


def run_state(r, now, sup=None):
    """Where a run stands, from its summary row alone: gate, attention, running, idle, stale, abandoned,
    ended or done (the page's runState)."""
    r = r or {}
    counts = r.get("task_counts") if isinstance(r.get("task_counts"), dict) else {}

    def n(k):
        try:
            return float(counts.get(k) or 0)
        except (TypeError, ValueError):
            return 0

    oi = r.get("open_issues") if isinstance(r.get("open_issues"), dict) else None

    def issue(k):
        """Failed and blocked tasks still worth acting on (open_issues), else the plain task counts."""
        if oi is None:
            return n(k)
        try:
            return float(oi.get(k) or 0)
        except (TypeError, ValueError):
            return 0

    total = sum(n(k) for k in counts)
    last = _first(t_ms(r.get("last_activity")), t_ms(r.get("updated_at")), t_ms(r.get("created_at")))
    quiet_s = None if last is None else max(0.0, (now - last) / 1000.0)
    sup_by = (sup or {}).get(r.get("id"))
    closed = r.get("coordinator_open") is False

    def out(state):
        o = {"state": state, "quiet_s": quiet_s, "failed": int(issue("failed")), "blocked": int(issue("blocked")),
             "total": int(total)}
        if state == "ended":
            o.update(open=int(total - n("completed")), superseded_by=sup_by, closed=closed, legacy=is_legacy_run(r))
        return o

    if (r.get("pending_gates") or 0) > 0:
        return out("gate")
    if (r.get("active_workers") or 0) > 0:
        return out("running")
    if total > 0 and n("completed") == total:
        return out("done")
    if sup_by or closed or is_legacy_run(r):
        return out("ended")
    if quiet_s is None or quiet_s > ABANDONED_AFTER_S:
        return out("abandoned")
    if quiet_s > STALE_AFTER_S:
        return out("stale")
    if issue("failed") or issue("blocked"):
        return out("attention")
    return out("idle")


def sort_runs(runs, now, sup=None):
    """[(run, state)] in rail order: by state, then the most recently active first, then id descending."""
    sup = superseded_by(runs) if sup is None else sup
    rows = [(r, run_state(r, now, sup)) for r in runs]
    rows.sort(key=lambda x: str(x[0].get("id")), reverse=True)
    rows.sort(key=lambda x: (RUN_STATES.index(x[1]["state"]),
                             x[1]["quiet_s"] if x[1]["quiet_s"] is not None else math.inf))
    return rows


def state_text(r, st):
    """The few words beside a run in the rail: what it waits on, or how long it has been quiet."""
    ago = "" if st["quiet_s"] is None else fmt_short(st["quiet_s"])

    def n(v, one, many):
        return "%s %s" % (v, one if v == 1 else many)

    s = st["state"]
    if s == "gate":
        return n(int(r.get("pending_gates") or 0), "gate open", "gates open")
    if s == "running":
        return n(int(r.get("active_workers") or 0), "worker", "workers") + (
            " · quiet " + ago if st["quiet_s"] is not None and st["quiet_s"] > RUN_QUIET_NOTE_S else "")
    if s == "attention":
        parts = [x for x in (st["failed"] and "%d failed" % st["failed"], st["blocked"] and "%d blocked" % st["blocked"])
                 if x]
        return " · ".join(parts) + (" · " + ago + " ago" if ago else "")
    if s == "done":
        return "done " + ago + " ago" if ago else "done"
    if s == "ended":
        by = st.get("superseded_by")
        by = str(by.get("objective") or by.get("id")) if by else None
        return "%d open · %s" % (st["open"], ("superseded by " + (by[:39] + "…" if len(by) > 40 else by)) if by
                                 else "coordinator closed" if st["closed"] else "legacy state")
    return "quiet " + ago if ago else "no activity"
