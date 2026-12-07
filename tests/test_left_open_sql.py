"""sql/run_summary.sql: broadcasts do not count as activity, and open_issues follows the page's leftOpen().

Orca never closes a task whose worker stopped or failed, and a session may post the same note into every run.
These tests add such rows to the synthetic database and check the run summary both readers share (the
Python reader here; the plugin reads the same SQL file): open_issues counts only failed and blocked tasks
that are neither redone nor older than six hours, as board_logic.left_open decides for the same tasks, and
a message whose sender sent the same subject into two or more other runs within a minute is not activity.
"""

import os
import shutil
import sqlite3
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from orca_board import board_logic as L  # noqa: E402
from orca_board import board_sql, server  # noqa: E402
from tests import fixture_db as F  # noqa: E402

RUN = "run_b0b0b0b0b0b0"
OTHERS = ["run_b1b1b1b1b1b1", "run_b2b2b2b2b2b2"]


class LeftOpenSql(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="orca-board-left-")
        self.db = F.build(os.path.join(self.tmp, "orchestration.db"))
        w = sqlite3.connect(self.db)
        ago = lambda hours: "datetime('now', '-%d minutes')" % int(hours * 60)  # noqa: E731
        for rid in [RUN] + OTHERS:
            w.execute("INSERT INTO runs (id, objective, created_at, updated_at) VALUES (?, 'x', %s, %s)"
                      % (ago(48), ago(48)), (rid,))
        rows = [  # id, status, title, created (hours ago)
            ("t_old_failed", "failed", "Old failure", 30),
            ("t_new_failed", "failed", "New failure", 1),
            ("t_redone", "blocked", "Review PR #1", 2),
            ("t_redo", "completed", "review pr #1", 1.5),
            ("t_new_blocked", "blocked", "Blocked now", 3),
            ("t_old_worked", "failed", "Old, worked on", 30),
        ]
        for tid, status, title, hours in rows:
            w.execute("INSERT INTO tasks (id, run_id, task_title, status, created_at) VALUES (?, ?, ?, ?, %s)"
                      % ago(hours), (tid, RUN, title, status))
        # A worker of an old task that ended an hour ago keeps it open.
        w.execute("INSERT INTO dispatch_contexts (id, run_id, task_id, status, created_at, completed_at)"
                  " VALUES ('ctx_b1', ?, 't_old_worked', 'failed', %s, %s)" % (ago(30), ago(1)), (RUN,))
        w.execute("INSERT INTO worker_dispatches (dispatch_id, state, updated_at) VALUES ('ctx_b1', 'failed', %s)"
                  % ago(1))
        # The run's own last message, 5 hours ago; then a broadcast into all three runs 10 minutes ago.
        w.execute("INSERT INTO messages (id, run_id, sequence, type, from_handle, to_handle, subject, created_at)"
                  " VALUES ('msg_b0', ?, 9001, 'status', 'term_own', 'run:x', 'Own news', %s)" % ago(5), (RUN,))
        for i, rid in enumerate([RUN] + OTHERS):
            w.execute("INSERT INTO messages (id, run_id, sequence, type, from_handle, to_handle, subject, created_at)"
                      " VALUES (?, ?, ?, 'status', 'orca_session_id:bcast', 'run:x', 'Owner rule: be kind',"
                      " datetime('now', '-10 minutes', '+%d seconds'))" % (i * 20), ("msg_bc%d" % i, rid, 9100 + i))
        w.commit()
        w.close()
        self.conn = board_sql.connect(self.db)

    def tearDown(self):
        self.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def summary(self, rid):
        return board_sql.run(self.conn, rid)

    def test_open_issues(self):
        self.assertEqual(self.summary(RUN)["open_issues"], {"failed": 2, "blocked": 1})
        # Older runs of the fixture: every failed or blocked task there is from 2025, so none is open.
        for r in board_sql.runs(self.conn):
            if r["id"] not in [RUN] + OTHERS:
                self.assertEqual(r["open_issues"], {"failed": 0, "blocked": 0}, r["id"])

    def test_open_issues_agree_with_left_open(self):
        snap = server.snapshot(self.conn, RUN, 0)
        now = L.t_ms(snap["generated_at"])
        left = L.left_open(snap["tasks"], L.disp_by_task(snap["dispatches"]), snap["gates"], now)
        still = {"failed": 0, "blocked": 0}
        for t in snap["tasks"]:
            if t["status"] in still and t["id"] not in left:
                still[t["status"]] += 1
        self.assertEqual(snap["run"]["open_issues"], still)
        self.assertEqual(left, {"t_old_failed": "stale", "t_redone": "redone"})

    def test_run_state_uses_open_issues(self):
        r = self.summary(RUN)
        now = L.t_ms(board_sql.now(self.conn))
        self.assertEqual(L.run_state(r, now)["state"], "attention")
        self.assertEqual(L.run_state(r, now)["failed"], 2)

    def test_broadcast_is_not_activity(self):
        # The newest real activity is the task made an hour ago; the broadcast ten minutes ago does not count.
        r = self.summary(RUN)
        lo, hi = self.conn.execute("SELECT strftime('%Y-%m-%d %H:%M:%S', 'now', '-61 minutes'),"
                                   " strftime('%Y-%m-%d %H:%M:%S', 'now', '-59 minutes')").fetchone()
        self.assertTrue(lo <= r["last_activity"] <= hi, (lo, r["last_activity"], hi))

    def test_two_runs_is_not_a_broadcast(self):
        self.conn.close()
        w = sqlite3.connect(self.db)
        w.execute("DELETE FROM messages WHERE id = 'msg_bc2'")
        w.commit()
        w.close()
        self.conn = board_sql.connect(self.db)
        r = self.summary(RUN)
        recent = self.conn.execute("SELECT strftime('%Y-%m-%d %H:%M:%S', 'now', '-11 minutes')").fetchone()[0]
        self.assertGreater(r["last_activity"], recent)


if __name__ == "__main__":
    unittest.main()
