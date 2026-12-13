"""All SQL for Orca Board. SELECT-only, read-only.

This is the one module that knows Orca's schema. The queries themselves live in ``orca_board/sql/*.sql``,
one per file, loaded once at import (``SQL``); this module adds the few clauses that vary per call (run,
since and id filters, ORDER BY) and shapes the rows. The plugin's Node reader runs the same files, so an
Orca upgrade that renames a column means fixing those files (and REQUIRED_COLUMNS) and nothing else.

Read-only is enforced three ways:
  1. the database is opened as ``file:///<absolute path>?mode=ro`` with ``uri=True`` (SQLite refuses writes),
  2. ``PRAGMA query_only=ON`` on every connection,
  3. every statement here is a SELECT (tests/test_board.py checks the source statically).

Timestamps: Orca stores two text formats, ``YYYY-MM-DD HH:MM:SS`` and ``YYYY-MM-DDTHH:MM:SS.sssZ``
(both UTC). Values in API objects are passed through as stored. Comparisons, cursors, ordering and
derived times (``last_activity``, history ``t``) use ``strftime('%Y-%m-%d %H:%M:%f', col)``, which
normalises both formats, so the derived values are ``YYYY-MM-DD HH:MM:SS`` (or with ``.fff``).
"""

import json
import os
import re
import sqlite3
from importlib.resources import files
from pathlib import Path, PurePath
from urllib.parse import quote

from . import redact

BODY_CAP = 4000
ACTIVE_STATES = ("starting", "ready", "stopping")

# Every column this module reads, checked against `pragma table_info` at startup and by /api/health.
REQUIRED_COLUMNS = {
    "runs": ["id", "objective", "coordinator_handle", "created_at", "updated_at"],
    "run_coordinator_handles": ["run_id", "terminal_handle", "first_bound_at"],
    "tasks": ["id", "run_id", "parent_id", "task_title", "display_name", "spec", "status", "deps",
              "result", "created_at", "completed_at"],
    "dispatch_contexts": ["id", "run_id", "task_id", "status", "assignee_handle", "creator_dispatch_id",
                          "retry_of_dispatch_id", "depth", "dispatched_at", "completed_at", "created_at"],
    "worker_dispatches": ["dispatch_id", "state", "stage", "worktree_id", "agent_terminal_handle",
                          "start_options", "last_error", "updated_at"],
    "worker_dock_facts": ["dispatch_id", "model"],
    "worker_presence": ["dispatch_id", "presence", "updated_at"],
    "decision_gates": ["id", "run_id", "task_id", "question", "options", "status", "resolution",
                       "created_at", "resolved_at"],
    "messages": ["id", "run_id", "sequence", "type", "priority", "from_handle", "to_handle", "thread_id",
                 "subject", "body", "created_at"],
    "message_dispatch_provenance": ["message_id", "dispatch_id", "task_id"],
}


# --------------------------------------------------------------------------------------------- queries

SQL_NAMES = (
    "now", "norm_ts", "table_columns", "run_summary", "tasks", "dispatches", "gates", "messages", "cursor",
    "resolver_terminals", "resolver_assignees", "resolver_coordinators", "run_starters", "run_starters_sessions",
    "stats_task_status", "stats_task_durations", "stats_workers", "stats_message_types", "stats_gates",
    "stats_time", "seconds_between", "run_exists",
    "profile_window", "profile_window_runs", "profile_dispatch_rows", "profile_group_stats", "profile_fanout",
    "profile_heartbeat_gaps", "profile_heartbeat_count",
)


def sql_text(raw):
    """The query in the text of one .sql file: the leading ``--`` header lines dropped, then stripped."""
    lines = raw.replace("\r\n", "\n").split("\n")
    while lines and lines[0].startswith("--"):
        lines.pop(0)
    return "\n".join(lines).strip()


def _load(name):
    return sql_text(files(__package__).joinpath("sql", name + ".sql").read_text(encoding="utf-8"))


SQL = {name: _load(name) for name in SQL_NAMES}

# The clauses appended to the queries above. Comparisons and ordering use the normalised timestamp
# (strftime, see the module docstring), the same expression the .sql files use.
ORDER_RUNS = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', r.created_at) DESC, r.id DESC"
ORDER_TASKS = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', t.created_at), t.rowid"
ORDER_DISPATCHES = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', dc.created_at), dc.rowid"
ORDER_GATES = " ORDER BY strftime('%Y-%m-%d %H:%M:%f', g.created_at), g.rowid"


# --------------------------------------------------------------------------------------------- connect

def sqlite_uri(path):
    """The read-only SQLite URI of `path`: ``file:`` plus the absolute path in POSIX form,
    percent-encoded, so spaces, non-ASCII, ``?``, ``#`` and ``%`` in a path are safe.

    `path` may be a string or a pathlib path; a PureWindowsPath gives the Windows form on any OS:
    ``C:\\Users\\Zoë A\\x.db`` -> ``file:///C:/Users/Zo%C3%AB%20A/x.db?mode=ro``, and a UNC path
    ``\\\\server\\share\\x.db`` -> ``file:////server/share/x.db?mode=ro`` (empty authority, which
    SQLite accepts)."""
    if isinstance(path, PurePath) and not isinstance(path, Path):
        p = path  # a pure path of another OS (tests); it is taken as given
    else:
        p = Path(os.path.expanduser(os.fspath(path))).absolute()
    posix = p.as_posix()
    if not posix.startswith("/"):
        posix = "/" + posix  # C:/x -> /C:/x
    return "file://" + quote(posix, safe="/:") + "?mode=ro"


class Connection(sqlite3.Connection):
    """A connection that knows whether text is masked before it is cut (`redacted`)."""
    redacted = True


def connect(path, redacted=True):
    """Open `path` read-only. Every caller (request, SSE client) gets its own connection.

    Message bodies and title patterns are cut to a length here, so their secrets are masked here too, before
    the cut; `redacted=False` (--no-redact) leaves them as they are. All other text is masked by the caller."""
    conn = sqlite3.connect(sqlite_uri(path), uri=True, timeout=5, check_same_thread=False, factory=Connection)
    conn.redacted = redacted
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only=ON")
    # A pure function the profile queries group by; it reads and writes nothing.
    # The titles the page compares the patterns with are masked, so the patterns are made from masked titles.
    conn.create_function("title_pattern", 1, (lambda t: title_pattern(redact.redact(t))) if redacted
                         else title_pattern, deterministic=True)
    return conn


def missing_columns(conn):
    """`table.column` names from REQUIRED_COLUMNS that the live schema lacks."""
    missing = []
    for table, cols in REQUIRED_COLUMNS.items():
        have = {r["name"] for r in conn.execute(SQL["table_columns"], (table,))}
        if not have:
            missing.append(table)
            continue
        missing.extend("{}.{}".format(table, c) for c in cols if c not in have)
    return missing


def now(conn):
    return conn.execute(SQL["now"]).fetchone()[0]


# --------------------------------------------------------------------------------------------- helpers

def _json(value):
    if value is None:
        return None
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return value


def _secs(ts):
    """'YYYY-MM-DD HH:MM:SS.fff' -> 'YYYY-MM-DD HH:MM:SS'."""
    return ts[:19] if ts else ts


def _run_filter(run_id, alias):
    if run_id is None:
        return "", ()
    return " AND {}.run_id = ?".format(alias), (run_id,)


# --------------------------------------------------------------------------------------------- runs

def _run(row, found=None):
    return {
        "id": row["id"],
        "objective": row["objective"],
        "coordinator_handle": row["coordinator_handle"],
        "coordinator_handles": _json(row["coordinator_handles"]) or [],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "task_counts": _json(row["task_counts"]) or {},
        "active_workers": row["active_workers"],
        "pending_gates": row["pending_gates"],
        "last_activity": _secs(row["last_activity"]),
        "open_issues": _json(row["open_issues"]) or {"failed": 0, "blocked": 0},
        "started_by": started_by(row, found) if found is not None else None,
    }


# Optional column: Orca versions without structured sessions lack it, and their runs have no session handles.
SESSION_COLUMN = ("dispatch_contexts", "assignee_orca_session_id")


def starters(conn):
    """Worker handle -> [(dispatch_id, run_id, task_id, at), ...] oldest first: who could have started a run."""
    out = {}
    names = ["run_starters"]
    table, column = SESSION_COLUMN
    if any(r["name"] == column for r in conn.execute(SQL["table_columns"], (table,))):
        names.append("run_starters_sessions")
    for name in names:
        for r in conn.execute(SQL[name]):
            out.setdefault(r["handle"], []).append((r["dispatch_id"], r["run_id"], r["task_id"], r["at"]))
    return out


def started_by(row, found):
    """The worker in another run whose terminal (or session) started this run: its first coordinator
    handle that is a worker's, and the newest dispatch with that handle created no later than the run (a
    terminal reused for a later dispatch did not start it). None for a run started by hand."""
    handles = _json(row["coordinator_handles"]) or []
    key = row["created_key"]
    for handle in list(handles) + [row["coordinator_handle"]]:
        rows = [s for s in found.get(handle, ()) if s[1] != row["id"] and (s[3] is None or key is None or s[3] <= key)] \
            if handle else []
        if rows:
            dispatch_id, run_id, task_id, _at = rows[-1]
            return {"run_id": run_id, "dispatch_id": dispatch_id, "task_id": task_id}
    return None


def runs(conn, found=None):
    """Every run, newest created_at first. `found`: starters(conn), when the caller already has it."""
    rows = conn.execute(SQL["run_summary"] + ORDER_RUNS).fetchall()
    found = starters(conn) if found is None else found
    return [_run(r, found) for r in rows]


def run(conn, run_id, found=None):
    row = conn.execute(SQL["run_summary"] + " WHERE r.id = ?", (run_id,)).fetchone()
    return _run(row, starters(conn) if found is None else found) if row else None


def active_run_id(conn):
    """The run with the newest last_activity (falls back to newest created_at)."""
    rows = runs(conn)
    if not rows:
        return None
    return max(rows, key=lambda r: (r["last_activity"] or "", r["created_at"] or ""))["id"]


# --------------------------------------------------------------------------------------------- tasks

def _task(row):
    deps = _json(row["deps"])
    return {
        "id": row["id"],
        "run_id": row["run_id"],
        "parent_id": row["parent_id"],
        "title": row["task_title"],
        "display_name": row["display_name"],
        "status": row["status"],
        "deps": deps if deps is not None else [],
        "spec": row["spec"],
        "result": row["result"],
        "created_at": row["created_at"],
        "completed_at": row["completed_at"],
    }


def tasks(conn, run_id=None, ids=None):
    """Tasks of a run (or all), oldest first; `ids` limits them to those task ids."""
    return [t for t, _ts in _tasks(conn, run_id, None, ids)]


def tasks_since(conn, run_id, since_ts):
    """(Task, change_ts) for tasks whose created_at/completed_at is at or past since_ts."""
    return _tasks(conn, run_id, since_ts, None)


def _tasks(conn, run_id, since_ts, ids):
    sql, args = SQL["tasks"], []
    f, a = _run_filter(run_id, "t")
    sql += f
    args += a
    if ids is not None:
        ids = list(ids)
        if not ids:
            return []
        sql += " AND t.id IN (SELECT value FROM json_each(?))"
        args.append(json.dumps(ids))
    if since_ts is not None:
        sql += " AND change_ts >= ?"
        args.append(since_ts)
    sql += ORDER_TASKS
    return [(_task(r), r["change_ts"]) for r in conn.execute(sql, args)]


# --------------------------------------------------------------------------------------------- dispatches

def _dispatch(row):
    return {
        "id": row["id"],
        "run_id": row["run_id"],
        "task_id": row["task_id"],
        "status": row["status"],
        "state": row["state"],
        "stage": row["stage"],
        "last_error": row["last_error"],
        "worktree_id": row["worktree_id"],
        "terminal_handle": row["agent_terminal_handle"],
        "assignee_handle": row["assignee_handle"],
        "creator_dispatch_id": row["creator_dispatch_id"],
        "retry_of_dispatch_id": row["retry_of_dispatch_id"],
        "depth": row["depth"],
        "agent": row["agent"],
        "model": row["model"],
        "presence": row["presence"],
        "presence_at": row["presence_at"],
        "dispatched_at": row["dispatched_at"],
        "completed_at": row["completed_at"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def dispatches(conn, run_id=None):
    """Dispatches of a run (or all), oldest first."""
    return [d for d, _ts in _dispatches(conn, run_id, None)]


def dispatches_since(conn, run_id, since_ts):
    """(Dispatch, change_ts) for dispatches whose context, worker or presence moved at/past since_ts."""
    return _dispatches(conn, run_id, since_ts)


def _dispatches(conn, run_id, since_ts):
    sql, args = SQL["dispatches"], []
    f, a = _run_filter(run_id, "dc")
    sql += f
    args += a
    if since_ts is not None:
        sql += " AND change_ts >= ?"
        args.append(since_ts)
    sql += ORDER_DISPATCHES
    return [(_dispatch(r), r["change_ts"]) for r in conn.execute(sql, args)]


# --------------------------------------------------------------------------------------------- gates

def _gate(row):
    options = _json(row["options"])
    return {
        "id": row["id"],
        "run_id": row["run_id"],
        "task_id": row["task_id"],
        "question": row["question"],
        "options": options if options is not None else [],
        "status": row["status"],
        "resolution": row["resolution"],
        "created_at": row["created_at"],
        "resolved_at": row["resolved_at"],
    }


def gates(conn, run_id=None):
    """Decision gates of a run (or all), oldest first."""
    return [g for g, _ts in _gates(conn, run_id, None)]


def gates_since(conn, run_id, since_ts):
    """(Gate, change_ts) for gates created or resolved at/past since_ts."""
    return _gates(conn, run_id, since_ts)


def _gates(conn, run_id, since_ts):
    sql, args = SQL["gates"], []
    f, a = _run_filter(run_id, "g")
    sql += f
    args += a
    if since_ts is not None:
        sql += " AND change_ts >= ?"
        args.append(since_ts)
    sql += ORDER_GATES
    return [(_gate(r), r["change_ts"]) for r in conn.execute(sql, args)]


# --------------------------------------------------------------------------------------------- handles

class Resolver:
    """Maps message handles to {"kind", "id"} per the Handles section of docs/API.md."""

    def __init__(self, conn):
        self.term_dispatch, self.term_run = {}, {}
        for r in conn.execute(SQL["resolver_terminals"]):
            self.term_dispatch[r[1]], self.term_run[r[1]] = r[0], r[2]
        self.assignee_dispatch, self.assignee_run = {}, {}
        for r in conn.execute(SQL["resolver_assignees"]):
            self.assignee_dispatch[r[1]], self.assignee_run[r[1]] = r[0], r[2]
        self.term_runs = {}
        for r in conn.execute(SQL["resolver_coordinators"]):
            self.term_runs.setdefault(r[1], set()).add(r[0])

    def resolve(self, handle, run_id=None):
        if handle and handle.startswith("run:"):
            return {"kind": "coordinator", "id": handle[4:]}
        if handle and handle.startswith("dispatch:"):
            return {"kind": "dispatch", "id": handle[9:]}
        if handle and handle.startswith("term_"):
            owners = self.term_runs.get(handle)
            # A run started from inside a worker has that worker's terminal as its coordinator: within its
            # own run, the terminal is the coordinator, not the other run's worker. A worker of this very run
            # stays the worker.
            mine = self.term_run.get(handle) if handle in self.term_dispatch else self.assignee_run.get(handle)
            if owners and run_id in owners and mine != run_id:
                return {"kind": "coordinator", "id": run_id}
            if handle in self.term_dispatch:
                return {"kind": "dispatch", "id": self.term_dispatch[handle]}
            if handle in self.assignee_dispatch:
                return {"kind": "dispatch", "id": self.assignee_dispatch[handle]}
            owners = self.term_runs.get(handle)
            if owners:
                # One terminal can coordinate several runs: prefer the message's own run.
                rid = run_id if run_id in owners else sorted(owners)[-1]
                return {"kind": "coordinator", "id": rid}
        return {"kind": "unknown", "id": handle}


# --------------------------------------------------------------------------------------------- messages

def _message(row, resolver, redacted=True):
    body = row["body"] or ""
    if redacted:
        body, cut = redact.redact_then_cap(body, BODY_CAP)
    else:
        body, cut = body[:BODY_CAP], len(body) > BODY_CAP
    return {
        "id": row["id"],
        "run_id": row["run_id"],
        "sequence": row["sequence"],
        "type": row["type"],
        "priority": row["priority"],
        "from_handle": row["from_handle"],
        "to_handle": row["to_handle"],
        "from": resolver.resolve(row["from_handle"], row["run_id"]),
        "to": resolver.resolve(row["to_handle"], row["run_id"]),
        "dispatch_id": row["prov_dispatch_id"],
        "task_id": row["prov_task_id"],
        "thread_id": row["thread_id"],
        "subject": row["subject"],
        "body": body,
        "body_truncated": cut,
        "created_at": row["created_at"],
    }


def messages(conn, run_id=None, after_seq=None, last_n=None, resolver=None):
    """Messages ordered by sequence (oldest first). last_n keeps only the newest N."""
    resolver = resolver or Resolver(conn)
    sql, args = SQL["messages"], []
    f, a = _run_filter(run_id, "m")
    sql += f
    args += a
    if after_seq is not None:
        sql += " AND m.sequence > ?"
        args.append(after_seq)
    if last_n is not None:
        sql = "SELECT * FROM (" + sql + " ORDER BY m.sequence DESC LIMIT ?) ORDER BY sequence"
        args.append(int(last_n))
    else:
        sql += " ORDER BY m.sequence"
    redacted = getattr(conn, "redacted", True)
    return [_message(r, resolver, redacted) for r in conn.execute(sql, args)]


# --------------------------------------------------------------------------------------------- cursor

def cursor(conn):
    """Current change cursors. Timestamps are normalised ('YYYY-MM-DD HH:MM:SS.fff'), '' when empty.
    'run_ts' is internal to the SSE loop; the API Cursor object carries the other four."""
    r = conn.execute(SQL["cursor"]).fetchone()
    return {
        "message_seq": r["message_seq"],
        "task_ts": r["task_ts"] or "",
        "dispatch_ts": max(r["dc_ts"] or "", r["wd_ts"] or "", r["wp_ts"] or ""),
        "gate_ts": r["gate_ts"] or "",
        "run_ts": r["run_ts"] or "",
    }


def norm_ts(conn, value):
    """Normalise one stored timestamp the same way the SQL above does."""
    if value is None:
        return None
    return conn.execute(SQL["norm_ts"], (value,)).fetchone()[0]


# --------------------------------------------------------------------------------------------- history

def history(conn, run_id):
    """Every event of one run in time order: (t, seq, kind, ref, data) sorted by t, then seq."""
    resolver = Resolver(conn)
    out = []

    def add(ts, kind, ref, data, seq=None):
        if ts is None:
            return
        t = norm_ts(conn, ts)
        if t is None:
            return
        out.append((t, seq, kind, ref, data))

    for t in tasks(conn, run_id):
        add(t["created_at"], "task_created", t["id"], t)
        add(t["completed_at"], "task_completed", t["id"], t)
    for d in dispatches(conn, run_id):
        add(d["dispatched_at"] or d["created_at"], "dispatch_started", d["id"], d)
        if d["updated_at"] and d["updated_at"] != (d["dispatched_at"] or d["created_at"]):
            add(d["updated_at"], "dispatch_updated", d["id"], d)
    for g in gates(conn, run_id):
        add(g["created_at"], "gate_created", g["id"], g)
        add(g["resolved_at"], "gate_resolved", g["id"], g)
    for m in messages(conn, run_id, resolver=resolver):
        add(m["created_at"], "message", m["id"], m, seq=m["sequence"])

    # Sorted by t (whole seconds, as emitted), then seq, so messages keep messages.sequence order;
    # the full-precision time breaks remaining ties.
    out.sort(key=lambda e: (_secs(e[0]), e[1] if e[1] is not None else -1, e[0]))
    return [{"t": _secs(t), "kind": kind, "seq": seq, "ref": ref, "data": data}
            for (t, seq, kind, ref, data) in out]


# --------------------------------------------------------------------------------------------- stats

def _median(values):
    vals = sorted(v for v in values if v is not None and v >= 0)
    if not vals:
        return None
    mid = len(vals) // 2
    return vals[mid] if len(vals) % 2 else (vals[mid - 1] + vals[mid]) // 2


def stats(conn, run_id):
    """Run totals for the stats strip (docs/API.md, Stats). Counts come from the whole run, not
    from the message window a snapshot carries. SELECT-only, like everything in this module."""
    one = lambda sql, args=(run_id,): conn.execute(sql, args).fetchone()
    pairs = lambda sql: {r[0]: r[1] for r in conn.execute(sql, (run_id,))}

    by_status = pairs(SQL["stats_task_status"])
    task_durs = [r[0] for r in conn.execute(SQL["stats_task_durations"], (run_id,))]

    workers = conn.execute(SQL["stats_workers"], (run_id,)).fetchall()
    by_state, by_agent = {}, {}
    for w in workers:
        st = w["state"] or "unknown"
        by_state[st] = by_state.get(st, 0) + 1
        ag = w["agent"] or "unknown"
        by_agent[ag] = by_agent.get(ag, 0) + 1

    by_type = pairs(SQL["stats_message_types"])
    gates = conn.execute(SQL["stats_gates"], (run_id,)).fetchall()

    t = one(SQL["stats_time"])
    if t is None:
        return None
    # seconds_between is julianday(?1) - julianday(?2), so the placeholders bind as (b, a).
    secs = lambda a, b: one(SQL["seconds_between"], (b, a))[0] if a and b else None

    total_tasks = sum(by_status.values())
    active = sum(by_state.get(s, 0) for s in ACTIVE_STATES)
    return {
        "tasks": {"total": total_tasks, "by_status": by_status,
                  "done": by_status.get("completed", 0), "failed": by_status.get("failed", 0)},
        "workers": {"total": len(workers), "active": active, "by_state": by_state, "by_agent": by_agent,
                    "retries": sum(1 for w in workers if w["retry_of_dispatch_id"]),
                    "spawned": sum(1 for w in workers if w["creator_dispatch_id"])},
        "messages": {"total": sum(by_type.values()), "by_type": by_type},
        "gates": {"total": len(gates), "pending": sum(1 for g in gates if g["status"] == "pending"),
                  "resolved": sum(1 for g in gates if g["status"] == "resolved"),
                  "median_resolve_s": _median([g["dur"] for g in gates if g["status"] == "resolved"])},
        "time": {"started_at": t["created_at"], "last_activity": _secs(t["last"]),
                 "elapsed_s": secs(t["created_at"], t["last"]),
                 "idle_s": secs(t["last"], t["now"]),
                 "first_dispatch_s": secs(t["created_at"], t["first_dispatch"]),
                 "median_task_s": _median(task_durs),
                 "median_worker_s": _median([w["dur"] for w in workers])},
    }


# --------------------------------------------------------------------------------------------- profiles
# Agent profiles, slowest task titles and the baselines the page's health flags compare with
# (docs/reference/api.md, Profiles). Percentiles are nearest-rank (the value at rank ceil(p/100 * n) of
# the sorted durations), computed in SQL with window functions, so they are real recorded durations.

_DIGITS = re.compile(r"[0-9]+")


def title_pattern(title):
    """A task title with its numbers taken out, so 'Probe #3' and 'Probe #12' count as one kind of
    task: lower case, each run of digits as '#', white space collapsed, at most 80 characters. The page
    has the same function (titlePattern in index.html); tests check that both agree."""
    if title is None:
        return None
    text = " ".join(_DIGITS.sub("#", str(title).lower()).split())[:80]
    return text or None


# The profile queries: profile_window (the CTE `win`) followed by one of the other profile_* files.
# profile_dispatch_rows has a {scope} and profile_group_stats a {key} placeholder, replaced as text.


def _profile_sql(*parts):
    return "\n".join(parts)


def _groups(conn, run_id, window, key, only_run=False):
    sql = _profile_sql(SQL["profile_window"] + ",",
                       SQL["profile_dispatch_rows"].replace("{scope}", " AND dc.run_id = ?" if only_run else ""),
                       SQL["profile_group_stats"].replace("{key}", key))
    args = [run_id, window] + ([run_id] if only_run else [])
    out = {}
    for r in conn.execute(sql, args):
        finished = r["finished"] or 0
        out[r["k"]] = {
            "dispatches": r["dispatches"], "finished": finished, "failed": r["failed"] or 0,
            "failure_rate": round((r["failed"] or 0) / finished, 3) if finished else None,
            "samples": r["samples"] or 0, "median_s": r["median_s"], "p95_s": r["p95_s"], "title": r["title"]}
    return out


def _nearest_rank(values, p):
    vals = sorted(v for v in values if v is not None)
    if not vals:
        return None
    return vals[max(0, -(-p * len(vals) // 100) - 1)]


def profiles(conn, run_id, window=20, min_samples=5, slowest=10):
    """Profiles of the `window` runs up to and including `run_id` (see sql/profile_window.sql): per agent and per task
    title pattern, and the numbers of `run_id` alone next to them. Also the run-level figures the
    health thresholds derive from: the widest fan-out and deepest worker of each earlier run, and the
    gaps between heartbeats. None when the run is unknown."""
    if conn.execute(SQL["run_exists"], (run_id,)).fetchone() is None:
        return None
    win = conn.execute(_profile_sql(SQL["profile_window"], SQL["profile_window_runs"]),
                       (run_id, window)).fetchall()
    ids = [r["id"] for r in win]

    agents_all = _groups(conn, run_id, window, "agent")
    agents_run = _groups(conn, run_id, window, "agent", only_run=True)
    agents = []
    for name, row in sorted(agents_all.items(), key=lambda kv: (-kv[1]["dispatches"], kv[0])):
        row = {k: v for k, v in row.items() if k != "title"}
        cur = agents_run.get(name)
        row.update(agent=name, run={k: v for k, v in cur.items() if k != "title"} if cur else None)
        agents.append(row)

    patterns = _groups(conn, run_id, window, "pattern")
    ranked = sorted(((k, v) for k, v in patterns.items() if v["p95_s"] is not None),
                    key=lambda kv: (-kv[1]["p95_s"], -kv[1]["samples"], kv[0]))
    slow = [dict(pattern=k, example=v["title"], dispatches=v["dispatches"], failed=v["failed"],
                 samples=v["samples"], median_s=v["median_s"], p95_s=v["p95_s"]) for k, v in ranked[:slowest]]

    # Fan-out of each earlier run: its widest parent (child tasks of one task, or of the coordinator;
    # workers started by one worker) and its deepest worker.
    fan = conn.execute(_profile_sql(SQL["profile_window"], SQL["profile_fanout"]),
                       (run_id, window, run_id)).fetchall()
    widths = [max(f["tasks_wide"] or 0, f["spawn_wide"] or 0) for f in fan]
    depths = [f["deepest"] or 0 for f in fan]

    # Gaps between consecutive heartbeats of one sender, in the window's runs.
    gaps = [r[0] for r in conn.execute(_profile_sql(SQL["profile_window"], SQL["profile_heartbeat_gaps"]),
                                       (run_id, window)) if r[0] is not None and r[0] >= 0]
    heartbeats = conn.execute(_profile_sql(SQL["profile_window"], SQL["profile_heartbeat_count"]),
                              (run_id, window)).fetchone()[0]

    return {
        "window": {"kind": "runs", "runs": window, "included": len(ids),
                   "from": win[0]["created_at"] if win else None, "to": win[-1]["created_at"] if win else None},
        "agents": agents,
        "slowest": slow,
        "baselines": {
            "agent": {k: {"samples": v["samples"], "p95_s": v["p95_s"]}
                      for k, v in agents_all.items() if v["samples"] >= min_samples},
            "pattern": {k: {"samples": v["samples"], "p95_s": v["p95_s"]}
                        for k, v in patterns.items() if v["samples"] >= min_samples},
        },
        "history": {
            "earlier_runs": len(fan),
            "fanout_p95": _nearest_rank(widths, 95), "depth_p95": _nearest_rank(depths, 95),
            "heartbeat_gaps": len(gaps), "heartbeat_p95_s": _nearest_rank(gaps, 95),
            "heartbeats": heartbeats,
        },
    }
