"""Tests for the Orca Board server.

    python3 -m unittest -v                          # against a synthetic database (tests/fixture_db.py)
    ORCA_BOARD_TEST_LIVE=1 python3 -m unittest -v   # also smoke-test a copy of ~/.orca/orchestration.db

By default every test runs against a synthetic orchestration.db built in a temp dir, so the suite
needs neither Orca nor anybody's real data. The tests may write to that file (to drive the SSE feed).

With ORCA_BOARD_TEST_LIVE=1, LiveSmokeTests also copies the live database with the sqlite3 backup API
from a read-only connection into a temp dir, checks the schema and the snapshot shape on the copy,
asserts nothing about its content, and checks that the live file's mtime and size did not change.
"""

import ast
import contextlib
import http.client
import io
import json
import os
import queue
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
from urllib.parse import quote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PKG = os.path.join(ROOT, "orca_board")
STATIC = os.path.join(PKG, "static")
sys.path.insert(0, ROOT)

import orca_board  # noqa: E402
from orca_board import board_sql, server  # noqa: E402
from tests import fixture_db as F  # noqa: E402
from tests.support import server_env, wait_until_serving  # noqa: E402

LIVE_ENV = "ORCA_BOARD_TEST_LIVE"
# Every Python file of the package plus the root shim: SELECT-only, no process calls.
SOURCES = ["server.py"] + ["orca_board/" + n for n in sorted(os.listdir(PKG)) if n.endswith(".py")]
LIVE_DB = os.path.expanduser("~/.orca/orchestration.db")

STATE = {}

# How long an SSE test waits for an event. The server polls once a second, so events arrive within
# ~1 s locally; shared CI runners (macOS, Windows) can be much slower, so the default is generous.
SSE_WAIT = float(os.environ.get("ORCA_BOARD_TEST_SSE_WAIT") or 10)
# systemd units are Linux-only; on Windows the unit text escapes backslashed paths, so the tests
# that compare it with literal paths do not apply there.
SKIP_SYSTEMD = unittest.skipIf(sys.platform == "win32", "systemd units are Linux-only")
# Text from a child process: always UTF-8 (the CLI writes UTF-8; Windows pipes default to cp1252).
TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}

RUN_KEYS = {"id", "objective", "coordinator_handle", "coordinator_handles", "created_at", "updated_at",
            "task_counts", "active_workers", "pending_gates", "last_activity", "open_issues", "started_by",
            "coordinator_open"}
TASK_KEYS = {"id", "run_id", "parent_id", "title", "display_name", "status", "deps", "spec", "result",
             "created_at", "completed_at"}
DISPATCH_KEYS = {"id", "run_id", "task_id", "status", "state", "stage", "last_error", "worktree_id",
                 "terminal_handle", "assignee_handle", "creator_dispatch_id", "retry_of_dispatch_id",
                 "depth", "agent", "model", "presence", "presence_at", "dispatched_at", "completed_at", "created_at",
                 "updated_at"}
GATE_KEYS = {"id", "run_id", "task_id", "question", "options", "status", "resolution", "created_at",
             "resolved_at"}
MESSAGE_KEYS = {"id", "run_id", "sequence", "type", "priority", "from_handle", "to_handle", "from", "to",
                "dispatch_id", "task_id", "thread_id", "subject", "body", "body_truncated", "created_at"}
CURSOR_KEYS = {"message_seq", "task_ts", "dispatch_ts", "gate_ts"}
SNAPSHOT_KEYS = {"generated_at", "cursor", "runs", "run", "tasks", "dispatches", "gates", "messages", "stats"}
STATS_KEYS = {"tasks", "workers", "messages", "gates", "time"}
HISTORY_KINDS = {"task_created", "task_completed", "dispatch_started", "dispatch_updated",
                 "gate_created", "gate_resolved", "message"}


def _stat(path):
    st = os.stat(path)
    return (st.st_mtime_ns, st.st_size)


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _serve(db):
    httpd = server.BoardServer(("127.0.0.1", _free_port()), db)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    STATE.setdefault("servers", []).append(httpd)
    return httpd.server_address[1]


def setUpModule():
    # Two copies of the fixture: "copy" stays pristine for the exact-value tests, "sse" is written to.
    tmp = tempfile.mkdtemp(prefix="orca-board-test-")
    db = F.build(os.path.join(tmp, "orchestration.db"))
    sse = F.build(os.path.join(tmp, "sse.db"))
    STATE.update(tmp=tmp, copy=db, sse=sse)
    os.environ["ORCA_BOARD_DB"] = db
    STATE.update(port=_serve(server.db_path()), sse_port=_serve(sse))


def tearDownModule():
    for httpd in STATE.get("servers", []):
        httpd.shutdown()
        httpd.server_close()
    if STATE.get("tmp"):
        shutil.rmtree(STATE["tmp"], ignore_errors=True)


def get(path, port=None):
    conn = http.client.HTTPConnection("127.0.0.1", port or STATE["port"], timeout=10)
    try:
        conn.request("GET", path)
        resp = conn.getresponse()
        body = resp.read()
        return resp.status, resp.getheader("Content-Type"), body
    finally:
        conn.close()


def get_json(path, port=None):
    status, ctype, body = get(path, port)
    return status, ctype, json.loads(body.decode("utf-8"))


def copy_rows(sql, args=(), db=None):
    conn = sqlite3.connect(db or STATE["copy"])
    try:
        return conn.execute(sql, args).fetchall()
    finally:
        conn.close()


def write_copy(db, sql, args=()):
    """Write into a test database (a temp file, never a live database)."""
    conn = sqlite3.connect(db)
    try:
        conn.execute(sql, args)
        conn.commit()
    finally:
        conn.close()


def next_seq(db):
    return copy_rows("SELECT coalesce(max(sequence), 0) + 1 FROM messages", db=db)[0][0]


def check_shape(tc, snap):
    """The snapshot shape of docs/API.md; content-free, so it also holds for a live database."""
    tc.assertEqual(set(snap), SNAPSHOT_KEYS)
    tc.assertEqual(set(snap["cursor"]), CURSOR_KEYS)
    tc.assertIsInstance(snap["cursor"]["message_seq"], int)
    for r in snap["runs"]:
        tc.assertEqual(set(r), RUN_KEYS)
        tc.assertIsInstance(r["coordinator_handles"], list)
        tc.assertIsInstance(r["task_counts"], dict)
        tc.assertIsInstance(r["active_workers"], int)
        tc.assertIsInstance(r["pending_gates"], int)
        tc.assertIn(r["coordinator_open"], (True, False, None))
    if snap["run"] is None:
        tc.assertIsNone(snap["stats"])
        return
    tc.assertEqual(set(snap["run"]), RUN_KEYS)
    tc.assertEqual(set(snap["stats"]), STATS_KEYS)
    for t in snap["tasks"]:
        tc.assertEqual(set(t), TASK_KEYS)
        tc.assertIsInstance(t["deps"], list)
        tc.assertEqual(t["run_id"], snap["run"]["id"])
    for d in snap["dispatches"]:
        tc.assertEqual(set(d), DISPATCH_KEYS)
        tc.assertIn(d["presence"], ("working", "resting", "prompt", "gone", None))
    for g in snap["gates"]:
        tc.assertEqual(set(g), GATE_KEYS)
        tc.assertIsInstance(g["options"], list)
    seqs = []
    for m in snap["messages"]:
        tc.assertEqual(set(m), MESSAGE_KEYS)
        for ref in (m["from"], m["to"]):
            tc.assertEqual(set(ref), {"kind", "id"})
            tc.assertIn(ref["kind"], ("coordinator", "dispatch", "unknown"))
        tc.assertLessEqual(len(m["body"]), board_sql.BODY_CAP)
        seqs.append(m["sequence"])
    tc.assertEqual(seqs, sorted(seqs))


class SnapshotTests(unittest.TestCase):

    def test_active_snapshot(self):
        status, ctype, snap = get_json("/api/snapshot")
        self.assertEqual(status, 200)
        self.assertTrue((ctype or "").startswith("application/json"))
        check_shape(self, snap)
        # Every run, newest created_at first; the empty run is the newest but has no activity.
        self.assertEqual([r["id"] for r in snap["runs"]], [F.RUN_EMPTY, F.RUN_CHILD, F.RUN_ACTIVE, F.RUN_DONE])
        # A run started from inside a worker names that worker; the others were started by hand.
        started = {r["id"]: r["started_by"] for r in snap["runs"]}
        self.assertEqual(started[F.RUN_CHILD], {"run_id": F.RUN_ACTIVE, "dispatch_id": F.D3, "task_id": F.T_UI})
        self.assertEqual([started[i] for i in (F.RUN_EMPTY, F.RUN_ACTIVE, F.RUN_DONE)], [None, None, None])
        # The focused run is the one with the newest last_activity, not the newest created_at.
        self.assertEqual(snap["run"]["id"], F.RUN_ACTIVE)
        self.assertEqual(snap["run"]["objective"], "Synthetic: build a widget catalogue")
        self.assertEqual(snap["run"]["last_activity"], "2025-06-01 09:58:00")
        self.assertEqual(snap["run"]["active_workers"], 2)
        self.assertEqual(snap["run"]["pending_gates"], 1)
        self.assertEqual(snap["run"]["task_counts"], F.EXPECTED_STATS_ACTIVE["tasks"]["by_status"])
        # Coordinator handles in first_bound_at order.
        self.assertEqual(snap["run"]["coordinator_handles"], [F.TERM_COORD_A, F.TERM_COORD_A2])
        empty = next(r for r in snap["runs"] if r["id"] == F.RUN_EMPTY)
        self.assertEqual((empty["task_counts"], empty["last_activity"]), ({}, None))
        self.assertEqual([t["id"] for t in snap["tasks"]],
                         [F.T_ROOT, F.T_API, F.T_UI, F.T_CSS, F.T_DOCS, F.T_LOAD, F.T_NOTES])
        self.assertEqual([d["id"] for d in snap["dispatches"]], [F.D1, F.D2, F.D3, F.D4, F.D5])
        self.assertEqual([m["sequence"] for m in snap["messages"]], F.ACTIVE_MESSAGE_SEQS)

    def test_task_tree_and_deps(self):
        _, _, snap = get_json("/api/snapshot?run=%s" % F.RUN_ACTIVE)
        tasks = {t["id"]: t for t in snap["tasks"]}
        self.assertEqual(tasks[F.T_CSS]["parent_id"], F.T_UI)
        self.assertEqual(tasks[F.T_UI]["parent_id"], F.T_ROOT)
        self.assertIsNone(tasks[F.T_ROOT]["parent_id"])
        self.assertEqual(tasks[F.T_DOCS]["deps"], [F.T_API, F.T_UI])
        self.assertEqual(tasks[F.T_LOAD]["deps"], [])  # NULL deps -> []
        self.assertIsNone(tasks[F.T_NOTES]["title"])
        self.assertEqual(tasks[F.T_NOTES]["display_name"], "Release notes")
        # Both stored timestamp formats are passed through as stored.
        self.assertEqual(tasks[F.T_API]["completed_at"], "2025-06-01T09:40:00.000Z")
        self.assertEqual(tasks[F.T_DOCS]["completed_at"], "2025-06-01 09:50:00")

    def test_dispatch_lineage_agent_model_presence(self):
        _, _, snap = get_json("/api/snapshot?run=%s" % F.RUN_ACTIVE)
        d = {x["id"]: x for x in snap["dispatches"]}
        self.assertEqual(d[F.D4]["creator_dispatch_id"], F.D3)
        self.assertEqual(d[F.D4]["depth"], 2)
        self.assertEqual(d[F.D3]["retry_of_dispatch_id"], F.D2)
        self.assertEqual(d[F.D2]["last_error"], "agent exited (code 1) before worker_done")
        self.assertEqual({k: v["state"] for k, v in d.items()},
                         {F.D1: "succeeded", F.D2: "failed", F.D3: "ready", F.D4: "ready", F.D5: "succeeded"})
        self.assertEqual({k: v["agent"] for k, v in d.items()},
                         {F.D1: "claude", F.D2: "codex", F.D3: "claude", F.D4: None, F.D5: "claude"})
        # model: start_options first, then worker_dock_facts; NULL when Orca recorded none.
        self.assertEqual({k: v["model"] for k, v in d.items()},
                         {F.D1: None, F.D2: None, F.D3: "synthetic-model-1", F.D4: None, F.D5: None})
        # Presence is passed through even when stale ('working' on a settled dispatch).
        self.assertEqual((d[F.D1]["state"], d[F.D1]["presence"]), ("succeeded", "working"))
        self.assertIsNone(d[F.D5]["presence"])

    def test_gates(self):
        _, _, snap = get_json("/api/snapshot?run=%s" % F.RUN_ACTIVE)
        g = {x["id"]: x for x in snap["gates"]}
        self.assertEqual(g[F.G_RESOLVED]["options"], ["Yes", "No", "Later"])
        self.assertEqual((g[F.G_RESOLVED]["status"], g[F.G_RESOLVED]["resolution"]), ("resolved", "No"))
        self.assertEqual((g[F.G_PENDING]["status"], g[F.G_PENDING]["resolved_at"]), ("pending", None))

    def test_messages_handles_provenance_and_payloads(self):
        _, _, snap = get_json("/api/snapshot?run=%s" % F.RUN_ACTIVE)
        m = {x["sequence"]: x for x in snap["messages"]}
        coord = {"kind": "coordinator", "id": F.RUN_ACTIVE}
        disp = lambda i: {"kind": "dispatch", "id": i}
        self.assertEqual((m[6]["from"], m[6]["to"]), (coord, disp(F.D1)))             # run: / dispatch:
        self.assertEqual(m[7]["from"], disp(F.D1))                                     # worker terminal
        self.assertEqual(m[9]["to"], coord)                                            # runs.coordinator_handle
        self.assertEqual(m[10]["from"], coord)                                         # 2nd coordinator handle
        self.assertEqual(m[11]["from"], disp(F.D2))                                    # assignee_handle only
        self.assertEqual(m[5]["to"], {"kind": "unknown", "id": "owner"})
        self.assertEqual(m[18]["from"], {"kind": "unknown", "id": F.TERM_STRAY})
        self.assertEqual((m[13]["dispatch_id"], m[13]["task_id"]), (F.D4, F.T_CSS))   # provenance
        self.assertIsNone(m[17]["dispatch_id"])
        self.assertEqual(m[9]["thread_id"], "thr_pagination")
        self.assertEqual(m[5]["priority"], "high")
        # Long bodies are capped; HTML/script payloads are passed through as data for the page to escape.
        self.assertTrue(m[10]["body_truncated"])
        self.assertEqual(m[10]["body"], F.LONG_BODY[:board_sql.BODY_CAP])
        self.assertFalse(m[14]["body_truncated"])
        self.assertEqual(m[14]["body"], F.SCRIPT_BODY)
        spec = next(t["spec"] for t in snap["tasks"] if t["id"] == F.T_DOCS)
        self.assertEqual(spec, F.SCRIPT_SPEC)

    def test_shared_coordinator_terminal_prefers_message_run(self):
        _, _, snap = get_json("/api/snapshot?run=%s" % F.RUN_DONE)
        m = {x["sequence"]: x for x in snap["messages"]}
        self.assertEqual(m[2]["to"], {"kind": "coordinator", "id": F.RUN_DONE})
        self.assertEqual(m[3]["from"], {"kind": "coordinator", "id": F.RUN_DONE})

    def test_empty_run_snapshot(self):
        status, _, snap = get_json("/api/snapshot?run=%s" % F.RUN_EMPTY)
        self.assertEqual(status, 200)
        check_shape(self, snap)
        self.assertEqual(snap["run"]["id"], F.RUN_EMPTY)
        for k in ("tasks", "dispatches", "gates", "messages"):
            self.assertEqual(snap[k], [], k)
        self.assertEqual(snap["stats"]["tasks"]["total"], 0)
        self.assertIsNone(snap["stats"]["time"]["elapsed_s"])

    def test_explicit_run_snapshot(self):
        status, _, snap = get_json("/api/snapshot?run=%s&messages=5" % F.RUN_ACTIVE)
        self.assertEqual(status, 200)
        check_shape(self, snap)
        self.assertEqual(snap["run"]["id"], F.RUN_ACTIVE)
        self.assertEqual(len(snap["tasks"]), 7)
        self.assertEqual([m["sequence"] for m in snap["messages"]], F.ACTIVE_MESSAGE_SEQS[-5:])

    def test_stats_match_the_fixture(self):
        _, _, snap = get_json("/api/snapshot?run=%s&messages=1" % F.RUN_ACTIVE)
        st = snap["stats"]
        self.assertEqual(set(st), STATS_KEYS)
        idle = st["time"].pop("idle_s")
        # Totals come from the whole run, not the message window of the snapshot (messages=1 here).
        self.assertEqual(len(snap["messages"]), 1)
        self.assertEqual(st, F.EXPECTED_STATS_ACTIVE)
        self.assertGreater(idle, 0)
        _, _, done = get_json("/api/snapshot?run=%s" % F.RUN_DONE)
        self.assertEqual(done["stats"]["workers"]["by_agent"], {"codex": 1, "claude": 1})

    def test_unknown_run_404(self):
        for path in ("/api/snapshot?run=run_does_not_exist", "/api/history?run=run_does_not_exist",
                     "/api/events?run=run_does_not_exist"):
            status, _, body = get_json(path)
            self.assertEqual(status, 404, path)
            self.assertEqual(body, {"error": "unknown run"})

    def test_bad_messages_param_400(self):
        status, _, _ = get_json("/api/snapshot?messages=lots")
        self.assertEqual(status, 400)

    def test_once_prints_snapshot(self):
        out = subprocess.run([sys.executable, os.path.join(ROOT, "server.py"), "--once"],
                             env=dict(os.environ, ORCA_BOARD_DB=STATE["copy"]),
                             capture_output=True, timeout=30, **TEXT)
        self.assertEqual(out.returncode, 0, out.stderr)
        snap = json.loads(out.stdout)
        check_shape(self, snap)
        self.assertEqual(snap["run"]["id"], F.RUN_ACTIVE)


class HistoryTests(unittest.TestCase):

    def test_history_sorted_and_seq_order(self):
        for run_id in (F.RUN_ACTIVE, F.RUN_DONE):
            status, _, hist = get_json("/api/history?run=%s" % run_id)
            self.assertEqual(status, 200)
            self.assertEqual(set(hist), {"run", "events"})
            self.assertEqual(hist["run"]["id"], run_id)
            events = hist["events"]
            self.assertTrue(events)
            for e in events:
                self.assertEqual(set(e), {"t", "kind", "seq", "ref", "data"})
                self.assertIn(e["kind"], HISTORY_KINDS)
                self.assertEqual(e["seq"] is not None, e["kind"] == "message")
                self.assertRegex(e["t"], r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$")  # both formats normalised
            keys = [(e["t"], e["seq"] if e["seq"] is not None else -1) for e in events]
            self.assertEqual(keys, sorted(keys))
            msg_seqs = [e["seq"] for e in events if e["kind"] == "message"]
            expect = [r[0] for r in copy_rows("SELECT sequence FROM messages WHERE run_id = ?"
                                              " ORDER BY sequence", (run_id,))]
            self.assertEqual(msg_seqs, expect)

    def test_history_of_active_run_covers_every_kind(self):
        _, _, hist = get_json("/api/history")
        self.assertEqual(hist["run"]["id"], F.RUN_ACTIVE)
        self.assertEqual({e["kind"] for e in hist["events"]}, HISTORY_KINDS)
        first = hist["events"][0]
        self.assertEqual((first["t"], first["kind"], first["ref"]), ("2025-06-01 09:01:00", "task_created", F.T_ROOT))
        gate = next(e for e in hist["events"] if e["kind"] == "gate_resolved")
        self.assertEqual(gate["t"], "2025-06-01 09:07:30")

    def test_history_of_empty_run(self):
        status, _, hist = get_json("/api/history?run=%s" % F.RUN_EMPTY)
        self.assertEqual(status, 200)
        self.assertEqual(hist["events"], [])


class HealthTests(unittest.TestCase):

    def test_health_schema_ok(self):
        status, _, h = get_json("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(h, {"ok": True, "db": STATE["copy"], "read_only": True, "schema_ok": True,
                             "missing": []})

    def test_missing_column_reported(self):
        conn = board_sql.connect(STATE["copy"])
        saved = dict(board_sql.REQUIRED_COLUMNS)
        try:
            board_sql.REQUIRED_COLUMNS["tasks"] = saved["tasks"] + ["no_such_column"]
            self.assertEqual(board_sql.missing_columns(conn), ["tasks.no_such_column"])
        finally:
            board_sql.REQUIRED_COLUMNS.clear()
            board_sql.REQUIRED_COLUMNS.update(saved)
            conn.close()

    def test_fixture_has_exactly_the_required_columns(self):
        conn = board_sql.connect(STATE["copy"])
        try:
            for table, cols in board_sql.REQUIRED_COLUMNS.items():
                have = [r["name"] for r in conn.execute("SELECT name FROM pragma_table_info(?)", (table,))]
                self.assertEqual(sorted(have), sorted(cols), table)
        finally:
            conn.close()


class StaticTests(unittest.TestCase):

    def test_index_and_vendor(self):
        status, _, _ = get("/vendor/../server.py")
        self.assertEqual(status, 400)
        status, _, _ = get("/vendor/no-such-file.js")
        self.assertEqual(status, 404)
        status, _, _ = get("/")
        self.assertEqual(status, 200 if os.path.exists(os.path.join(STATIC, "index.html")) else 404)


class ReadOnlyTests(unittest.TestCase):

    def test_write_through_board_connection_raises(self):
        conn = board_sql.connect(STATE["copy"])
        try:
            self.assertEqual(conn.execute("PRAGMA query_only").fetchone()[0], 1)
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute("INSERT INTO runs (id, objective) VALUES ('run_guard', 'x')")
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute("UPDATE tasks SET status = status")
            # Even with query_only switched off again, mode=ro still refuses writes.
            conn.execute("PRAGMA query_only=OFF")
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute("DELETE FROM messages")
        finally:
            conn.close()

    def test_no_write_sql_in_source(self):
        upper = re.compile(r"\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE|ATTACH)\b")
        stmt = re.compile(r"\b(insert\s+(or\s+\w+\s+)?into|update\s+\w+\s+set|delete\s+from|"
                          r"create\s+(table|index|view|trigger|temp)|drop\s+(table|index|view|trigger)|"
                          r"alter\s+table|replace\s+into|attach\s+(database\s+)?['\"?:]|vacuum)\b",
                          re.IGNORECASE)
        for name in SOURCES:
            with open(os.path.join(ROOT, name), encoding="utf-8") as fh:
                src = fh.read()
            self.assertIsNone(upper.search(src), "%s contains write SQL keyword" % name)
            for node in ast.walk(ast.parse(src)):
                if isinstance(node, ast.Constant) and isinstance(node.value, str):
                    self.assertIsNone(stmt.search(node.value),
                                      "%s has a write statement: %r" % (name, node.value[:80]))

    def test_server_has_no_sql_or_subprocess(self):
        for name in SOURCES:
            with open(os.path.join(ROOT, name), encoding="utf-8") as fh:
                src = fh.read()
            self.assertNotRegex(src, r"\bos\.system\(|\bPopen\(|shell\s*=\s*True", name)
            # The one child process: Orca's read-only `terminal list` (terminals.py), an argument list, no shell.
            if name != "orca_board/terminals.py":
                self.assertNotRegex(src, r"\bimport subprocess\b", name)
            if name != "orca_board/board_sql.py":  # all SQL lives in board_sql.py
                self.assertNotRegex(src, r"\.execute\(", name)


class PortBusyTests(unittest.TestCase):

    def test_port_busy_exits_nonzero(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen(1)
            port = s.getsockname()[1]
            out = subprocess.run([sys.executable, os.path.join(ROOT, "server.py")],
                                 env=dict(os.environ, ORCA_BOARD_DB=STATE["copy"],
                                          ORCA_BOARD_PORT=str(port)),
                                 capture_output=True, timeout=30, **TEXT)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("already in use", out.stderr)


class SSETests(unittest.TestCase):
    """Runs against its own server and fixture copy ("sse"), because these tests insert rows."""

    def _open_stream(self, path):
        conn = http.client.HTTPConnection("127.0.0.1", STATE["sse_port"], timeout=SSE_WAIT + 20)
        conn.request("GET", path)
        resp = conn.getresponse()
        self.assertEqual(resp.status, 200)
        self.assertTrue((resp.getheader("Content-Type") or "").startswith("text/event-stream"))
        events = queue.Queue()

        def reader():
            name, data = None, []
            try:
                for raw in resp:
                    line = raw.decode("utf-8").rstrip("\r\n")
                    if line.startswith("event: "):
                        name = line[7:]
                    elif line.startswith("data: "):
                        data.append(line[6:])
                    elif line == "" and name:
                        events.put((name, json.loads("\n".join(data))))
                        name, data = None, []
            except (OSError, ValueError, http.client.HTTPException):
                pass
            events.put(None)

        threading.Thread(target=reader, daemon=True).start()
        return conn, events

    def _wait_for(self, events, want, deadline):
        got = {}
        while time.monotonic() < deadline and not want <= set(got):
            try:
                item = events.get(timeout=max(0.05, deadline - time.monotonic()))
            except queue.Empty:
                break
            if item is None:
                break
            name, data = item
            got.setdefault(name, []).append(data)
        return got

    def test_message_and_task_events(self):
        conn, events = self._open_stream("/api/events?run=all")
        try:
            hello = events.get(timeout=SSE_WAIT)
            self.assertEqual(hello[0], "hello")
            self.assertEqual(set(hello[1]["cursor"]), CURSOR_KEYS)

            db = STATE["sse"]
            write_copy(db, "INSERT INTO tasks (id, run_id, spec, status, task_title)"
                       " VALUES ('task_sse_test', ?, 'synthetic test task', 'ready', 'SSE test')",
                       (F.RUN_ACTIVE,))
            write_copy(db, "INSERT INTO messages (id, run_id, sequence, from_handle, to_handle, subject, body,"
                       " type) VALUES ('msg_sse_test', ?, ?, 'dispatch:ctx_sse_test', ?, 'synthetic', 'test body',"
                       " 'status')", (F.RUN_ACTIVE, next_seq(db), "run:" + F.RUN_ACTIVE))
            sent = time.monotonic()
            got = self._wait_for(events, {"message", "task"}, sent + SSE_WAIT)
            self.assertIn("message", got, "no message event in %g s (got %s)" % (SSE_WAIT, list(got)))
            self.assertIn("task", got, "no task event within %g s (got %s)" % (SSE_WAIT, list(got)))
            msg = next(m for m in got["message"] if m["id"] == "msg_sse_test")
            self.assertEqual(set(msg), MESSAGE_KEYS)
            self.assertEqual(msg["from"], {"kind": "dispatch", "id": "ctx_sse_test"})
            self.assertEqual(msg["to"], {"kind": "coordinator", "id": F.RUN_ACTIVE})
            task = next(t for t in got["task"] if t["id"] == "task_sse_test")
            self.assertEqual(set(task), TASK_KEYS)
            # Counts of the run changed, so a run event follows.
            got_run = (got.get("run")
                       or self._wait_for(events, {"run"}, time.monotonic() + SSE_WAIT).get("run"))
            self.assertTrue(got_run and any(r["id"] == F.RUN_ACTIVE for r in got_run))
        finally:
            conn.close()

    def test_stats_event_follows_a_change(self):
        _, _, snap = get_json("/api/snapshot?run=%s&messages=1" % F.RUN_ACTIVE, STATE["sse_port"])
        before = snap["stats"]["messages"]["total"]
        beats = snap["stats"]["messages"]["by_type"].get("heartbeat", 0)
        conn, events = self._open_stream("/api/events?run=%s" % F.RUN_ACTIVE)
        try:
            self.assertEqual(events.get(timeout=SSE_WAIT)[0], "hello")
            db = STATE["sse"]
            write_copy(db, "INSERT INTO messages (id, run_id, sequence, from_handle, to_handle, subject, body,"
                       " type) VALUES ('msg_stats_test', ?, ?, 'dispatch:ctx_stats_test', ?, 'synthetic', '',"
                       " 'heartbeat')", (F.RUN_ACTIVE, next_seq(db), "run:" + F.RUN_ACTIVE))
            got = self._wait_for(events, {"stats"}, time.monotonic() + SSE_WAIT)
            self.assertIn("stats", got, "no stats event within %g s (got %s)" % (SSE_WAIT, list(got)))
            st = got["stats"][-1]
            self.assertEqual(set(st), STATS_KEYS)
            self.assertEqual(st["messages"]["total"], before + 1)
            self.assertEqual(st["messages"]["by_type"]["heartbeat"], beats + 1)
        finally:
            conn.close()

    def test_run_filter_and_since(self):
        conn, events = self._open_stream("/api/events?run=%s&since=0" % F.RUN_DONE)
        try:
            got, deadline = {}, time.monotonic() + SSE_WAIT
            while len(got.get("message", [])) < 4 and time.monotonic() < deadline:
                for k, v in self._wait_for(events, {"message"}, deadline).items():
                    got.setdefault(k, []).extend(v)
            self.assertIn("message", got)
            self.assertTrue(all(m["run_id"] == F.RUN_DONE for m in got["message"]))
            self.assertEqual([m["sequence"] for m in got["message"]][:4], [1, 2, 3, 4])
        finally:
            conn.close()

    def test_stream_open_and_close_are_logged_with_the_count(self):
        count = server.StreamCount(16)
        err = io.StringIO()
        with mock.patch.dict(os.environ, {"ORCA_BOARD_LOG": "1"}), contextlib.redirect_stderr(err):
            self.assertEqual(count.change(1, "127.0.0.1", "opened"), 1)
            self.assertEqual(count.change(1, "127.0.0.1", "opened, source Remote"), 2)
            self.assertEqual(count.change(-1, "127.0.0.1", "closed"), 1)
        self.assertEqual(err.getvalue().splitlines(), [
            "127.0.0.1 - event stream opened (1 of 16 open)",
            "127.0.0.1 - event stream opened, source Remote (2 of 16 open)",
            "127.0.0.1 - event stream closed (1 of 16 open)",
        ])
        quiet = io.StringIO()
        env = {k: v for k, v in os.environ.items() if k != "ORCA_BOARD_LOG"}
        with mock.patch.dict(os.environ, env, clear=True), contextlib.redirect_stderr(quiet):
            self.assertEqual(count.change(-1, "127.0.0.1", "closed"), 0)
        self.assertEqual(quiet.getvalue(), "", "quiet without ORCA_BOARD_LOG")
        # A real stream through the server is counted while it is open (it is counted down when the server
        # notices the client left, which can take until the next ping).
        sse_server = next(h for h in STATE["servers"] if h.server_address[1] == STATE["sse_port"])
        conn, events = self._open_stream("/api/events?run=all")
        try:
            self.assertEqual(events.get(timeout=SSE_WAIT)[0], "hello")
            self.assertGreaterEqual(sse_server.stream_count.open, 1)
        finally:
            conn.close()


def _run_cli(args, cwd=None, env=None, module=True):
    """Run `python -m orca_board ARGS` (or the root server.py) in a subprocess."""
    cmd = [sys.executable] + (["-m", "orca_board"] if module else [os.path.join(ROOT, "server.py")])
    full_env = dict(os.environ, PYTHONPATH=ROOT)
    full_env.pop("ORCA_BOARD_DB", None)
    full_env.update(env or {})
    return subprocess.run(cmd + list(args), cwd=cwd or ROOT, env=full_env,
                          capture_output=True, timeout=30, **TEXT)


class CLITests(unittest.TestCase):
    """The `orca-board` command line, run as `python -m orca_board` from an unrelated directory."""

    def setUp(self):
        self.cwd = tempfile.mkdtemp(prefix="orca-board-cwd-")
        self.addCleanup(shutil.rmtree, self.cwd, True)

    def test_version(self):
        out = _run_cli(["--version"], cwd=self.cwd)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(out.stdout.strip(), "orca-board " + orca_board.__version__)
        self.assertRegex(orca_board.__version__, r"^\d+\.\d+\.\d+")

    def test_module_once_with_db_flag(self):
        # --db wins over ORCA_BOARD_DB, and nothing is read from the working directory.
        out = _run_cli(["--once", "--db", STATE["copy"]], cwd=self.cwd,
                       env={"ORCA_BOARD_DB": os.path.join(self.cwd, "absent.db")})
        self.assertEqual(out.returncode, 0, out.stderr)
        snap = json.loads(out.stdout)
        check_shape(self, snap)
        self.assertEqual(snap["run"]["id"], F.RUN_ACTIVE)

    def test_shim_once_from_other_directory(self):
        out = _run_cli(["--once", "--db", STATE["copy"]], cwd=self.cwd, module=False)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(json.loads(out.stdout)["run"]["id"], F.RUN_ACTIVE)

    def test_missing_db(self):
        out = _run_cli(["--once", "--db", os.path.join(self.cwd, "absent.db")], cwd=self.cwd)
        self.assertEqual(out.returncode, 1)
        self.assertIn("database not found", out.stderr)

    def test_unreadable_db(self):
        bad = os.path.join(self.cwd, "not-a-db.db")
        with open(bad, "wb") as fh:
            fh.write(b"this is not an sqlite database" * 100)
        out = _run_cli(["--once", "--db", bad], cwd=self.cwd)
        self.assertEqual(out.returncode, 1)
        self.assertIn("cannot read database", out.stderr)
        self.assertNotIn("Traceback", out.stderr)

    @SKIP_SYSTEMD
    def test_print_systemd_unit(self):
        out = _run_cli(["--print-systemd-unit", "--port", "8517", "--db", STATE["copy"]], cwd=self.cwd)
        self.assertEqual(out.returncode, 0, out.stderr)
        unit = out.stdout
        exec_lines = [ln for ln in unit.splitlines() if ln.startswith("ExecStart=")]
        self.assertEqual(len(exec_lines), 1, unit)
        self.assertIn(sys.executable, exec_lines[0])
        self.assertTrue(exec_lines[0].endswith(" -m orca_board"), exec_lines[0])
        for line in ("[Unit]", "[Service]", "[Install]", "WantedBy=default.target",
                     "ProtectSystem=strict", "ProtectHome=read-only", "NoNewPrivileges=yes",
                     "PrivateTmp=yes", "MemoryMax=256M", "Restart=on-failure",
                     "Environment=ORCA_BOARD_PORT=8517"):
            self.assertIn(line, unit.splitlines())
        self.assertTrue(any(ln.startswith("ReadWritePaths=") for ln in unit.splitlines()))
        self.assertTrue(any(ln.startswith("Environment=ORCA_BOARD_DB=") for ln in unit.splitlines()))

    @SKIP_SYSTEMD
    def test_systemd_unit_for_console_script(self):
        # Started as the installed `orca-board` script: ExecStart is that script's absolute path.
        saved = sys.argv[:]
        try:
            sys.argv = ["/opt/tools/bin/orca-board"]
            unit = server.units.systemd_unit(8510, os.path.expanduser("~/.orca/orchestration.db"))
        finally:
            sys.argv = saved
        self.assertIn("ExecStart=/opt/tools/bin/orca-board", unit.splitlines())
        self.assertIn("ReadWritePaths=%h/.orca", unit.splitlines())
        self.assertIn("Environment=ORCA_BOARD_DB=%h/.orca/orchestration.db", unit.splitlines())

    @SKIP_SYSTEMD
    def test_repo_unit_matches_printed_hardening(self):
        with open(os.path.join(ROOT, "systemd", "orca-board.service"), encoding="utf-8") as fh:
            repo = [ln for ln in fh.read().splitlines() if ln and not ln.startswith("#")]
        printed = server.units.systemd_unit(8510, os.path.expanduser("~/.orca/orchestration.db"))
        printed = [ln for ln in printed.splitlines() if ln and not ln.startswith("#")]
        self.assertIn("ExecStart=%h/.local/bin/orca-board", repo)
        strip = [ln for ln in repo if not ln.startswith("ExecStart=")]
        self.assertEqual(strip, [ln for ln in printed if not ln.startswith("ExecStart=")])

    def test_static_served_from_other_directory(self):
        port = _free_port()
        proc = subprocess.Popen([sys.executable, "-m", "orca_board", "--port", str(port),
                                 "--db", STATE["copy"]], cwd=self.cwd,
                                env=server_env(ROOT),
                                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            wait_until_serving(proc, port)
            status, ctype, body = get("/", port)
            self.assertEqual(status, 200)
            self.assertIn("text/html", ctype)
            with open(os.path.join(STATIC, "index.html"), "rb") as fh:
                self.assertEqual(body, fh.read())
            status, ctype, body = get("/vendor/d3.js", port)
            self.assertEqual(status, 200)
            self.assertGreater(len(body), 1000)
            status, _, _ = get("/vendor/../server.py", port)
            self.assertEqual(status, 400)
        finally:
            proc.terminate()
            proc.wait(timeout=10)
            proc.stderr.close()


@unittest.skipUnless(os.environ.get(LIVE_ENV) == "1",
                     "live smoke test is opt-in: set %s=1 to check a backup copy of ~/.orca/orchestration.db"
                     % LIVE_ENV)
class LiveSmokeTests(unittest.TestCase):
    """Opt-in smoke test against a backup-API copy of the live database. Asserts shape, never content."""

    @classmethod
    def setUpClass(cls):
        if not os.path.exists(LIVE_DB):
            raise unittest.SkipTest("%s=1 but no database at %s" % (LIVE_ENV, LIVE_DB))
        cls.before = _stat(LIVE_DB)
        cls.tmp = tempfile.mkdtemp(prefix="orca-board-live-")
        cls.copy = os.path.join(cls.tmp, "orchestration.db")
        src = sqlite3.connect("file:" + quote(LIVE_DB) + "?mode=ro", uri=True)
        dst = sqlite3.connect(cls.copy)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_1_schema_ok(self):
        h = server.health(self.copy)
        self.assertTrue(h["ok"], h)
        self.assertTrue(h["schema_ok"], "live schema is missing %s" % h["missing"])

    def test_2_snapshot_shape(self):
        conn = board_sql.connect(self.copy)
        try:
            check_shape(self, server.snapshot(conn))
        finally:
            conn.close()

    def test_3_live_db_unchanged(self):
        after = _stat(LIVE_DB)
        sys.stderr.write("live DB (mtime_ns, size) before=%s after=%s ... " % (self.before, after))
        self.assertEqual(after, self.before, "live database changed during the test run")


if __name__ == "__main__":
    unittest.main()
