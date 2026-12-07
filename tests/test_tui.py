"""`orca-board --tui`: the terminal view (orca_board/tui.py).

The rules (tree, folding, flags, run states) are board_logic's and are checked against the page in
test_board_logic.py. These tests check what the terminal makes of them: the rail and its folded groups,
the task tree with "N done" lines and `d` to show them, runs started by runs drawn inside their worker's
task, flags and their reasons, the width every line keeps to, redaction, and a real
`python -m orca_board --tui` process printing one plain view when stdout is a pipe.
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
                          env=server_env(ROOT, COLUMNS="120", **env), capture_output=True, text=True, encoding="utf-8",
                          timeout=60)


def demo_reader(run):
    return tui.Reader(run.snapshot, lambda rp: run.profiles(rp, 20, {}))


class Text(unittest.TestCase):
    def test_agent_name_not_repeated(self):
        self.assertEqual(tui.agent_name("claude", "claude-opus-5-5"), "claude/opus-5-5")
        self.assertEqual(tui.agent_name("codex", "gpt-5-codex"), "codex/gpt-5-codex")
        self.assertEqual(tui.agent_name("cursor", None), "cursor")
        self.assertEqual(tui.agent_name(None, None), "?")

    def test_clip_keeps_escapes_and_width(self):
        line = "\x1b[1m" + "x" * 50 + "\x1b[0m" + "y" * 50
        out = tui.clip(line, 30)
        self.assertEqual(tui.visible(out), 30)
        self.assertTrue(out.endswith("\x1b[0m"))

    def test_meta_is_right_aligned(self):
        line = tui.line_with_meta("├─ ● " + "t" * 200, "claude · ready 3m", 80)
        self.assertEqual(tui.visible(line), 80)
        self.assertTrue(line.endswith("claude · ready 3m"))

    def test_short_id(self):
        self.assertEqual(tui.short_id("run_36fcf4078af6"), "078af6")
        self.assertEqual(tui.short_id("abc"), "abc")


class DemoView(unittest.TestCase):
    def setUp(self):
        self.demo = demo.DemoRun("Demo")
        self.frame = tui.collect(demo_reader(self.demo))
        self.text = "\n".join(tui.render(self.frame, {}, 140))

    def test_rail_counts_and_folds(self):
        self.assertIn("RUNS", self.text)
        self.assertIn("Needs you 1", self.text)
        self.assertIn("folded · a shows them", self.text)
        shown = "\n".join(tui.render(self.frame, {"show_all": True}, 140))
        self.assertIn("Demo: finished docs sweep", shown)
        self.assertNotIn("Demo: finished docs sweep", self.text)

    def test_tree(self):
        self.assertIn("coordinator", self.text)
        self.assertIn("├─ ", self.text)
        self.assertIn("└─ ▸", self.text)  # a "N done" chip closes a level
        self.assertRegex(self.text, r"│  [├└]─ ● T2a SQL module")  # spawned by T2's worker: nested under T2
        self.assertIn("spawned", self.text)

    def test_done_folds_and_unfolds(self):
        self.assertNotIn("T1 evaluate existing tools", self.text.split("HEALTH")[0])
        shown = "\n".join(tui.render(self.frame, {"show_done": True}, 140))
        self.assertIn("T1 evaluate existing tools", shown.split("HEALTH")[0])
        self.assertNotIn("▸", shown.split("HEALTH")[0])

    def test_subrun_nested_under_its_worker(self):
        lines = self.text.splitlines()
        sub = [i for i, l in enumerate(lines) if "⤷" in l and "Demo: theme pass" in l]
        self.assertEqual(len(sub), 1)
        above = [l for l in lines[:sub[0]] if "T3 frontend" in l]
        self.assertTrue(above, "the started run hangs under T3's worker")
        self.assertIn("Apply the palette", lines[sub[0] + 2])  # its own tree follows, indented
        tops = [l for l in lines if l.startswith(("◆", "●", "!", "○")) and "theme pass" in l]
        self.assertEqual(tops, [], "a run drawn inside its parent is not drawn again at the top")

    def test_health(self):
        self.assertIn("HEALTH", self.text)
        for label in ("stalled", "waiting on you", "long-running", "retry storm", "fan-out"):
            self.assertIn("⚑ " + label, self.text)
        self.assertIn("the limit is 5m 00s (default)", self.text)

    def test_messages_toggle(self):
        self.assertIn("MESSAGES", self.text)
        self.assertFalse([l for l in self.text.splitlines() if " heartbeat " in l])
        off = "\n".join(tui.render(self.frame, {"show_messages": False}, 140))
        self.assertNotIn("MESSAGES", off)

    def test_width(self):
        for width in (50, 80, 200):
            for opts in ({}, {"show_done": True, "show_all": True}):
                for line in tui.render(self.frame, opts, width, colour=True):
                    self.assertLessEqual(tui.visible(line), width, line)

    def test_empty_database_says_so(self):
        empty = {"generated_at": "2026-12-07 10:00:00", "runs": [], "run": None, "tasks": [], "dispatches": [],
                 "gates": [], "messages": [], "stats": None}
        frame = tui.collect(tui.Reader(lambda rp, n: empty))
        self.assertIn("No orchestration runs yet", "\n".join(tui.render(frame)))

    def test_run_prints_to_a_pipe(self):
        out = io.StringIO()
        tui.run(demo_reader(self.demo), interval=0.01, out=out, frames=2)
        self.assertEqual(out.getvalue().count("Podwatch ·"), 2)
        self.assertIsNone(ANSI.search(out.getvalue()))

    def test_read_error_is_shown_not_raised(self):
        def broken(rp, n):
            raise OSError("database is locked")
        out = io.StringIO()
        self.assertEqual(tui.run(tui.Reader(broken), out=out, frames=1), 0)
        self.assertIn("cannot read: database is locked", out.getvalue())

    def test_profiles_cached(self):
        calls = []
        reader = tui.Reader(self.demo.snapshot, lambda rp: calls.append(rp) or {})
        tui.collect(reader)
        tui.collect(reader)
        self.assertEqual(len(calls), len(set(calls)))


@unittest.skipIf(os.name == "nt", "needs a POSIX pseudo-terminal")
class Interactive(unittest.TestCase):
    def test_keys_in_a_terminal(self):
        import fcntl
        import pty
        import select
        import struct
        import termios
        import time
        pid, fd = pty.fork()
        if pid == 0:  # the child: the board in a 120x30 terminal
            os.chdir(ROOT)
            os.environ.update(server_env(ROOT, TERM="xterm"))
            os.execvp(sys.executable, [sys.executable, "-m", "orca_board", "--demo", "--tui", "--interval", "1"])
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 120, 0, 0))
        buf = bytearray()

        def pump(seconds):
            end = time.time() + seconds
            while time.time() < end:
                if select.select([fd], [], [], 0.05)[0]:
                    try:
                        buf.extend(os.read(fd, 65536))
                    except OSError:
                        return

        try:
            pump(2.0)
            self.assertIn(b"Podwatch", bytes(buf))
            mark = len(buf)
            os.write(fd, b"d")
            pump(1.0)
            self.assertIn(b"done shown", bytes(buf[mark:]))
            mark = len(buf)
            os.write(fd, b"\x1b[6~")
            pump(0.6)
            self.assertIn(b"lines ", bytes(buf[mark:]))
            os.write(fd, b"q")
            pump(1.0)
        finally:
            _, status = os.waitpid(pid, 0)
            os.close(fd)
        self.assertEqual(os.WEXITSTATUS(status), 0)
        self.assertTrue(bytes(buf).rstrip().endswith(b"\x1b[?1049l"), "the screen is restored")


class Cli(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="orca-board-tui-")
        cls.db = F.build(os.path.join(cls.tmp, "orchestration.db"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_db_view(self):
        proc = _cli("--tui", "--db", self.db, ORCA_BOARD_ORCA_CLI="")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("Podwatch ·", proc.stdout)
        self.assertIn("RUNS", proc.stdout)
        self.assertIn("coordinator", proc.stdout)

    def test_view_is_redacted_unless_asked(self):
        token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        run = demo.DemoRun("Demo")

        def leaky(rp, n):
            snap = run.snapshot(rp, n)
            for g in snap["gates"]:
                g["question"] = "Use token %s?" % token
            return snap

        for no_redact, shown in ((False, False), (True, True)):
            args = server.build_parser().parse_args(["--tui"] + (["--no-redact"] if no_redact else []))
            out = io.StringIO()
            real_run = tui.run
            tui.run = lambda reader, **kw: real_run(reader, out=out, frames=1, interval=kw["interval"])
            try:
                self.assertEqual(server._tui(leaky, None, args, "test"), 0)
            finally:
                tui.run = real_run
            self.assertEqual(token in out.getvalue(), shown, out.getvalue())

    def test_demo_view(self):
        proc = _cli("--demo", "--tui")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("demo data", proc.stdout)
        self.assertIn("HEALTH", proc.stdout)

    def test_interval_floor(self):
        proc = _cli("--demo", "--tui", "--interval", "0.1")
        self.assertEqual(proc.returncode, 2)
        self.assertIn("--interval", proc.stderr)


if __name__ == "__main__":
    unittest.main()
