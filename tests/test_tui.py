"""`orca-board --tui`: the terminal view (orca_board/tui.py).

Checks that a frame is collected for every live run, that render() keeps to the width and height it is
given and shows workers, waiting gates and messages, that secrets are masked like the API does, and that a
real `python -m orca_board --tui` process prints one plain frame and exits when stdout is a pipe.
"""

import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from orca_board import demo, server, tui  # noqa: E402
from tests import fixture_db as F  # noqa: E402
from tests.support import server_env  # noqa: E402

ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


def _cli(*args, **env):
    return subprocess.run([sys.executable, "-m", "orca_board"] + list(args), cwd=ROOT,
                          env=server_env(ROOT, COLUMNS="100", **env), capture_output=True, text=True,
                          timeout=60)


class Helpers(unittest.TestCase):
    def test_ago(self):
        now = tui._parse("2026-12-07 10:00:00")
        self.assertEqual(tui.ago("2026-12-07 09:59:15", now), "45s")
        self.assertEqual(tui.ago("2026-12-07T09:48:00.123Z", now), "12m")
        self.assertEqual(tui.ago("2026-12-07 06:55:00", now), "3h05m")
        self.assertEqual(tui.ago("2026-12-05 09:00:00", now), "2d")
        self.assertEqual(tui.ago(None, now), "")
        self.assertEqual(tui.ago("garbage", now), "")

    def test_agent_name_not_repeated(self):
        self.assertEqual(tui._agent("claude", "claude-opus-5-5"), "claude/opus-5-5")
        self.assertEqual(tui._agent("codex", "gpt-5-codex"), "codex/gpt-5-codex")
        self.assertEqual(tui._agent("cursor", None), "cursor")
        self.assertEqual(tui._agent(None, None), "?")

    def test_clip_keeps_escapes_and_width(self):
        line = "\x1b[1m" + "x" * 50 + "\x1b[0m" + "y" * 50
        out = tui._clip(line, 30)
        self.assertEqual(tui._visible(out), 30)
        self.assertTrue(out.endswith("\x1b[0m"))


class DemoFrame(unittest.TestCase):
    def setUp(self):
        self.demo = demo.DemoRun("Demo")
        self.frame = tui.collect(lambda rp, n: self.demo.snapshot(rp, n))

    def test_collects_every_live_run(self):
        live = {s["run"]["id"] for s in self.frame["live"]}
        expected = {r["id"] for r in self.frame["runs"] if tui.is_live(r)}
        self.assertEqual(live, expected)
        self.assertGreaterEqual(len(live), 2)

    def test_render_shows_workers_gates_messages(self):
        text = "\n".join(tui.render(self.frame, 120, 200))
        self.assertIn("WORKERS", text)
        self.assertIn("WAITING ON YOU", text)
        self.assertIn("Install an existing plugin instead of building?", text)
        self.assertIn("MESSAGES", text)
        self.assertFalse([l for l in text.splitlines() if " heartbeat " in l])
        self.assertNotIn("\x1b", text)  # no colour unless asked

    def test_render_respects_size(self):
        for width, height in ((40, 10), (80, 24), (200, 60)):
            lines = tui.render(self.frame, width, height, colour=True)
            self.assertLessEqual(len(lines), height)
            for line in lines:
                self.assertLessEqual(tui._visible(line), width, line)

    def test_empty_database_says_so(self):
        empty = {"generated_at": None, "runs": [], "run": None, "tasks": [], "dispatches": [], "gates": [],
                 "messages": [], "stats": None}
        frame = tui.collect(lambda rp, n: empty)
        self.assertEqual(frame["live"], [])
        self.assertIn("No orchestration runs yet", "\n".join(tui.render(frame)))

    def test_run_prints_frames_to_a_pipe(self):
        out = io.StringIO()
        tui.run(lambda rp, n: self.demo.snapshot(rp, n), interval=0.01, out=out, frames=2)
        self.assertEqual(out.getvalue().count("Podwatch ·"), 2)
        self.assertIsNone(ANSI.search(out.getvalue()))

    def test_read_error_is_shown_not_raised(self):
        def broken(rp, n):
            raise OSError("database is locked")
        out = io.StringIO()
        self.assertEqual(tui.run(broken, out=out, frames=1), 0)
        self.assertIn("cannot read: database is locked", out.getvalue())


class Cli(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="orca-board-tui-")
        cls.db = F.build(os.path.join(cls.tmp, "orchestration.db"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_db_frame_matches_snapshot(self):
        proc = _cli("--tui", "--db", self.db, ORCA_BOARD_ORCA_CLI="")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("Podwatch ·", proc.stdout)
        self.assertIn("RUNS", proc.stdout)
        conn = server.board_sql.connect(self.db)
        try:
            active = server.snapshot(conn)["run"]
        finally:
            conn.close()
        self.assertIn(active["id"][:12], proc.stdout)

    def test_frame_is_redacted_unless_asked(self):
        token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        demo_run = demo.DemoRun("Demo")

        def leaky(rp, n):
            snap = demo_run.snapshot(rp, n)
            for g in snap["gates"]:
                g["question"] = "Use token %s?" % token
            return snap

        for no_redact, shown in ((False, False), (True, True)):
            args = server.build_parser().parse_args(["--tui"] + (["--no-redact"] if no_redact else []))
            out = io.StringIO()
            real_run = tui.run
            tui.run = lambda fetch, **kw: real_run(fetch, out=out, frames=1, interval=kw["interval"])
            try:
                self.assertEqual(server._tui(leaky, args, "test"), 0)
            finally:
                tui.run = real_run
            self.assertEqual(token in out.getvalue(), shown, out.getvalue())

    def test_demo_frame(self):
        proc = _cli("--demo", "--tui")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("demo data", proc.stdout)
        self.assertIn("WAITING ON YOU", proc.stdout)

    def test_interval_floor(self):
        proc = _cli("--demo", "--tui", "--interval", "0.1")
        self.assertEqual(proc.returncode, 2)
        self.assertIn("--interval", proc.stderr)


if __name__ == "__main__":
    unittest.main()
