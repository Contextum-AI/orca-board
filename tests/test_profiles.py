"""Agent profiles and health thresholds: the SQL of board_sql.profiles() on the synthetic fixture, the
title patterns (shared with the page), thresholds.parse()/derive(), GET /api/profiles and --threshold."""

import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from orca_board import board_sql, server, thresholds  # noqa: E402
from tests import fixture_db as F  # noqa: E402

TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}
STATE = {}


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def setUpModule():
    tmp = tempfile.mkdtemp(prefix="orca-board-profiles-")
    STATE["tmp"] = tmp
    STATE["db"] = F.build(os.path.join(tmp, "orchestration.db"))
    # A second copy with more history: heartbeats and five more finished runs (written here, by the test).
    STATE["rich"] = F.build(os.path.join(tmp, "rich.db"))
    conn = sqlite3.connect(STATE["rich"])
    with conn:
        seq = conn.execute("SELECT max(sequence) FROM messages").fetchone()[0]
        for i, t in enumerate(["09:00:00", "09:00:30", "09:01:00", "09:01:40", "09:02:10", "09:02:40"]):
            seq += 1
            conn.execute("INSERT INTO messages (id, run_id, sequence, type, from_handle, to_handle, created_at)"
                         " VALUES (?, ?, ?, 'heartbeat', ?, 'run:x', ?)",
                         ("hb%d" % i, F.RUN_ACTIVE, seq, "dispatch:" + F.D3, "2025-06-01 " + t))
        for r in range(5):
            rid = "run_hist%d" % r
            conn.execute("INSERT INTO runs VALUES (?, 'history', NULL, ?, ?)",
                         (rid, "2025-05-0%d 08:00:00" % (r + 1), "2025-05-0%d 09:00:00" % (r + 1)))
            for k in range(3 + r):  # run r has 3 + r tasks under the coordinator
                conn.execute("INSERT INTO tasks (id, run_id, task_title, status, created_at) VALUES (?, ?, ?,"
                             " 'completed', ?)", ("task_h%d_%d" % (r, k), rid, "Hist %d" % k,
                                                  "2025-05-0%d 08:01:00" % (r + 1)))
    conn.close()
    httpd = server.BoardServer(("127.0.0.1", _free_port()), STATE["db"],
                               health_thresholds={"gate_wait_s": 900})
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    STATE["httpd"] = httpd


def tearDownModule():
    STATE["httpd"].shutdown()
    STATE["httpd"].server_close()
    shutil.rmtree(STATE["tmp"], ignore_errors=True)


def profiles(conn, run_id, window, **kw):
    out = board_sql.profiles(conn, run_id, window, **kw)
    assert out is not None
    return out


def get(path):
    port = STATE["httpd"].server_address[1]
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path), timeout=10) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode("utf-8"))


class TitlePatternTests(unittest.TestCase):

    def test_shared_vectors(self):
        """tests/title_patterns.json holds the vectors the page's titlePattern is tested with too."""
        with open(os.path.join(ROOT, "tests", "title_patterns.json"), encoding="utf-8") as fh:
            for title, want in json.load(fh):
                self.assertEqual(board_sql.title_pattern(title), want, title)

    def test_registered_on_the_connection(self):
        conn = board_sql.connect(STATE["db"])
        try:
            self.assertEqual(conn.execute("SELECT title_pattern('Probe #12')").fetchone()[0], "probe ##")
        finally:
            conn.close()


class ProfilesSqlTests(unittest.TestCase):

    def setUp(self):
        self.conn = board_sql.connect(STATE["db"])

    def tearDown(self):
        self.conn.close()

    def test_agents_over_the_window_and_this_run(self):
        p = profiles(self.conn, F.RUN_ACTIVE, 20, min_samples=1)
        self.assertEqual(p["window"], {"kind": "runs", "runs": 20, "included": 2, "from": "2025-05-20 08:00:00",
                                       "to": "2025-06-01 09:00:00"})
        agents = {a["agent"]: a for a in p["agents"]}
        self.assertEqual([a["agent"] for a in p["agents"]], ["claude", "codex", "unknown"])
        claude = agents["claude"]
        # claude finished DF2 (1440 s), D1 (1795 s, from dispatched_at), D5 (540 s); D3 still runs.
        self.assertEqual({k: claude[k] for k in ("dispatches", "finished", "failed", "samples", "median_s", "p95_s")},
                         {"dispatches": 4, "finished": 3, "failed": 0, "samples": 3, "median_s": 1440, "p95_s": 1795})
        self.assertEqual(claude["failure_rate"], 0.0)
        self.assertEqual({k: claude["run"][k] for k in ("dispatches", "samples", "median_s", "p95_s")},
                         {"dispatches": 3, "samples": 2, "median_s": 540, "p95_s": 1795})
        codex = agents["codex"]
        self.assertEqual((codex["dispatches"], codex["finished"], codex["failed"], codex["failure_rate"]), (2, 2, 1, 0.5))
        self.assertEqual((codex["median_s"], codex["p95_s"]), (1020, 1020), "the failed D2 has no duration")
        self.assertEqual((codex["run"]["failure_rate"], codex["run"]["samples"]), (1.0, 0))
        self.assertEqual((agents["unknown"]["finished"], agents["unknown"]["failure_rate"]), (0, None))

    def test_slowest_patterns_and_baselines(self):
        p = profiles(self.conn, F.RUN_ACTIVE, 20, min_samples=1)
        self.assertEqual([(s["pattern"], s["p95_s"]) for s in p["slowest"]],
                         [("catalogue api", 1795), ("fix links", 1440), ("audit links", 1020), ("catalogue docs", 540)])
        self.assertEqual(p["slowest"][0]["example"], "Catalogue API")
        self.assertEqual(p["baselines"]["agent"]["claude"], {"samples": 3, "p95_s": 1795})
        # With the default of 5 samples there is not enough history for any baseline.
        p5 = profiles(self.conn, F.RUN_ACTIVE, 20)
        self.assertEqual(p5["baselines"], {"agent": {}, "pattern": {}})

    def test_window_is_the_runs_up_to_this_one(self):
        old = profiles(self.conn, F.RUN_DONE, 20, min_samples=1)
        self.assertEqual(old["window"]["included"], 1, "a later run is not part of an earlier run's history")
        self.assertEqual([a["agent"] for a in old["agents"]], ["claude", "codex"])
        one = profiles(self.conn, F.RUN_ACTIVE, 1, min_samples=1)
        self.assertEqual(one["window"]["included"], 1)
        self.assertEqual({a["agent"]: a["dispatches"] for a in one["agents"]}, {"claude": 3, "codex": 1, "unknown": 1})
        self.assertEqual(one["history"]["earlier_runs"], 0)
        empty = profiles(self.conn, F.RUN_EMPTY, 20)
        self.assertEqual(empty["window"]["included"], 4)  # RUN_DONE, RUN_ACTIVE, RUN_CHILD and itself

    def test_unknown_run(self):
        self.assertIsNone(board_sql.profiles(self.conn, "run_nope", 20))

    def test_history_figures(self):
        p = profiles(self.conn, F.RUN_ACTIVE, 20)
        # RUN_DONE: two root tasks, no spawns, depth 1; no heartbeat pairs from one sender, two heartbeats.
        self.assertEqual(p["history"], {"earlier_runs": 1, "fanout_p95": 2, "depth_p95": 1,
                                        "heartbeat_gaps": 0, "heartbeat_p95_s": None, "heartbeats": 2})

    def test_history_with_heartbeats_and_more_runs(self):
        conn = board_sql.connect(STATE["rich"])
        try:
            h = profiles(conn, F.RUN_ACTIVE, 20)["history"]
        finally:
            conn.close()
        # Gaps 30, 30, 40, 30, 30 s. The fixture's own heartbeat from D3 (09:55) has a lower sequence than
        # these, so its gap to 09:00:00 is negative and left out.
        self.assertEqual((h["heartbeat_gaps"], h["heartbeat_p95_s"]), (5, 40))
        # Earlier runs: RUN_DONE (widest 2) and run_hist0..4 (3..7 tasks).
        self.assertEqual((h["earlier_runs"], h["fanout_p95"]), (6, 7))

    def test_select_only(self):
        """The connection stays read-only with the function registered."""
        with self.assertRaises(sqlite3.OperationalError):
            self.conn.execute("DELETE FROM runs")


class ThresholdTests(unittest.TestCase):

    def test_parse(self):
        self.assertEqual(thresholds.parse(["stalled=5m, retries=4", "gate_wait=90", "fanout=20,depth=3"]),
                         {"stalled_s": 300, "retry_storm": 4, "gate_wait_s": 90, "fanout_children": 20, "fanout_depth": 3})
        self.assertEqual(thresholds.parse(["gate-wait=1h", "gate_wait=2h"]), {"gate_wait_s": 7200}, "later wins")
        self.assertEqual(thresholds.parse(["", None, " , "]), {})
        self.assertEqual(thresholds.parse(["window=50", "samples=8"]), {"window_runs": 50, "long_running_min_samples": 8})
        for bad in ["stalled", "nope=3", "retries=3m", "stalled=-5", "stalled=5x", "retries=0", "window=201",
                    "stalled=10", "fanout=1e3"]:
            with self.assertRaises(ValueError, msg=bad):
                thresholds.parse([bad])

    def test_derive_defaults(self):
        th, src = thresholds.derive({}, {})
        self.assertEqual({k: th[k] for k in ("stalled_s", "gate_wait_s", "retry_storm", "fanout_children",
                                             "fanout_depth", "long_running_min_samples", "long_running_percentile")},
                         {"stalled_s": 300, "gate_wait_s": 600, "retry_storm": 3, "fanout_children": 12,
                          "fanout_depth": 3, "long_running_min_samples": 5, "long_running_percentile": 95})
        self.assertEqual(set(src.values()), {"default"})

    def test_derive_from_history(self):
        hist = {"heartbeat_gaps": 5, "heartbeat_p95_s": 40, "earlier_runs": 5, "fanout_p95": 30, "depth_p95": 1}
        th, src = thresholds.derive({}, hist)
        self.assertEqual((th["stalled_s"], src["stalled_s"]), (120, "heartbeats"))
        self.assertEqual((th["fanout_children"], src["fanout_children"]), (30, "history"))
        self.assertEqual((th["fanout_depth"], src["fanout_depth"]), (2, "history"), "never below the floor")
        # Too few heartbeat gaps or earlier runs: the defaults.
        th, src = thresholds.derive({}, dict(hist, heartbeat_gaps=4, earlier_runs=4))
        self.assertEqual((th["stalled_s"], th["fanout_children"]), (300, 12))
        # Heartbeats every 5 s: the 1-minute floor; every hour: the 1-hour ceiling.
        self.assertEqual(thresholds.derive({}, dict(hist, heartbeat_p95_s=5))[0]["stalled_s"], 60)
        self.assertEqual(thresholds.derive({}, dict(hist, heartbeat_p95_s=3600))[0]["stalled_s"], 3600)
        self.assertEqual(thresholds.derive({}, dict(hist, fanout_p95=2))[0]["fanout_children"], 5)

    def test_configured_wins(self):
        hist = {"heartbeat_gaps": 50, "heartbeat_p95_s": 40, "earlier_runs": 50, "fanout_p95": 30, "depth_p95": 4}
        th, src = thresholds.derive({"stalled_s": 600, "fanout_children": 8}, hist)
        self.assertEqual((th["stalled_s"], src["stalled_s"]), (600, "configured"))
        self.assertEqual((th["fanout_children"], src["fanout_children"]), (8, "configured"))
        self.assertEqual(src["fanout_depth"], "history")


class EndpointTests(unittest.TestCase):

    def test_profiles(self):
        status, body = get("/api/profiles?run=%s" % F.RUN_ACTIVE)
        self.assertEqual(status, 200)
        self.assertEqual(set(body), {"generated_at", "run", "window", "agents", "slowest", "baselines", "history",
                                     "thresholds", "derived_from"})
        self.assertEqual(body["run"], F.RUN_ACTIVE)
        self.assertEqual(body["window"]["runs"], 20)
        self.assertEqual((body["thresholds"]["gate_wait_s"], body["derived_from"]["gate_wait_s"]), (900, "configured"))
        self.assertEqual(body["derived_from"]["stalled_s"], "default")

    def test_active_window_and_errors(self):
        status, body = get("/api/profiles?window=1")
        self.assertEqual((status, body["window"]["runs"], body["window"]["included"]), (200, 1, 1))
        self.assertEqual(get("/api/profiles?run=run_nope")[0], 404)
        self.assertEqual(get("/api/profiles?run=%s&window=x" % F.RUN_ACTIVE)[0], 400)
        status, body = get("/api/profiles?run=%s&window=9999" % F.RUN_ACTIVE)
        self.assertEqual((status, body["window"]["runs"]), (200, 200), "clamped to 200 runs")

    def test_cached_for_a_while(self):
        a = get("/api/profiles?run=%s&window=7" % F.RUN_DONE)[1]
        b = get("/api/profiles?run=%s&window=7" % F.RUN_DONE)[1]
        self.assertEqual(a["generated_at"], b["generated_at"])
        self.assertIn((F.RUN_DONE, 7), STATE["httpd"].profile_cache)

    def test_listed_with_the_source_endpoints(self):
        self.assertIn("/api/profiles", server.API_PATHS)


class CliTests(unittest.TestCase):

    def test_bad_threshold_exits_2(self):
        for argv, env in [(["--threshold", "stalled=soon"], {}), ([], {thresholds.ENV: "nope=1"})]:
            out = subprocess.run([sys.executable, os.path.join(ROOT, "server.py"), "--once"] + argv,
                                 env=dict(os.environ, ORCA_BOARD_DB=STATE["db"], **env),
                                 capture_output=True, timeout=30, **TEXT)
            self.assertEqual(out.returncode, 2, out.stderr)
            self.assertIn("threshold", out.stderr)

    def test_good_threshold_runs(self):
        out = subprocess.run([sys.executable, os.path.join(ROOT, "server.py"), "--once", "--threshold", "stalled=2m"],
                             env=dict(os.environ, ORCA_BOARD_DB=STATE["db"], **{thresholds.ENV: "retries=5"}),
                             capture_output=True, timeout=30, **TEXT)
        self.assertEqual(out.returncode, 0, out.stderr)


if __name__ == "__main__":
    unittest.main()
