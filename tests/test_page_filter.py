"""The board page's filter field and single-key shortcuts (the `board-filter` block of index.html).

The block is run in Node on its own, the way tests/test_board_logic.py runs `board-logic`. Skipped when Node is
not installed; CI installs it for the plugin tests.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
PAGE = os.path.join(ROOT, "orca_board", "static", "index.html")
NODE = shutil.which("node")

NODE_SCRIPT = r"""
const fs = require('fs'), vm = require('vm');
const html = fs.readFileSync(process.argv[1], 'utf8');
const block = /\/\/ board-filter:begin\n([\s\S]*?)\/\/ board-filter:end/.exec(html)[1];
const ctx = vm.createContext({ Map, Set, WeakMap, String, Object, Array });
vm.runInContext(block + '\nthis.F = { filterTerms, filterMatches, shortcutOf };', ctx);
const F = ctx.F;
const { board, queries, keys } = JSON.parse(fs.readFileSync(0, 'utf8'));
const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
const b = { ...board, tasks: byId(board.tasks), dispatches: byId(board.dispatches), gates: byId(board.gates) };
process.stdout.write(JSON.stringify({
  found: queries.map((q) => [...F.filterMatches(F.filterTerms(q), b, '__coord')].sort()),
  keys: keys.map(([e, typing, inFilter]) => F.shortcutOf(e, typing, inFilter)),
}));
"""

BOARD = {
    "run": {"id": "run_a", "objective": "Ship the release"},
    "tasks": [
        {"id": "task_api", "title": "Build the API", "status": "completed", "spec": "Use SQLite", "result": "ok"},
        {"id": "task_ui", "title": "Draw the page", "status": "dispatched", "spec": None, "result": None},
        {"id": "task_doc", "title": None, "display_name": "Write docs", "status": "pending"},
    ],
    "dispatches": [
        {"id": "ctx_1", "task_id": "task_api", "agent": "claude", "model": "opus", "worktree_id": "r::/w/pickerel"},
        {"id": "ctx_2", "task_id": "task_ui", "agent": "codex", "model": "gpt", "last_error": "agent exited"},
        {"id": "ctx_gone", "task_id": "task_not_here", "agent": "claude"},
    ],
    "gates": [{"id": "g1", "task_id": "task_doc", "question": "Which licence?", "status": "pending"},
              {"id": "g2", "task_id": None, "question": "Merge now?", "status": "pending"}],
    "flags": [{"target": "task_ui", "label": "stalled 12m", "kind": "stalled", "reason": "no heartbeat"},
              {"target": "__coord", "label": "gate 2h", "kind": "gate", "reason": "waits for you"}],
    "messages": [
        {"id": "m1", "task_id": "task_api", "subject": "Halfway", "body": "Parser finished", "type": "status"},
        {"id": "m2", "task_id": None, "dispatch_id": "ctx_2", "subject": "Colours?", "body": "", "type": "question"},
        {"id": "m3", "task_id": None, "dispatch_id": None, "subject": "Broadcast", "body": "all hands", "type": "status"},
        {"id": "m4", "task_id": None, "subject": "handover note", "body": "", "type": "status",
         "from": {"kind": "dispatch", "id": "ctx_1"}, "to": {"kind": "dispatch", "id": "ctx_2"}},
    ],
    "subruns": [{"id": "run_b", "objective": "Nightly sweep"}],
}


def node(queries=(), keys=()):
    out = subprocess.run([NODE, "-e", NODE_SCRIPT, PAGE], input=json.dumps(
        {"board": BOARD, "queries": list(queries), "keys": list(keys)}), capture_output=True, text=True,
        encoding="utf-8", timeout=30)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


@unittest.skipUnless(NODE, "needs Node")
class FilterTests(unittest.TestCase):

    def check(self, cases):
        found = node(queries=cases)["found"]
        self.assertEqual(dict(zip(cases, found)), {q: sorted(want) for q, want in cases.items()})

    def test_tasks_agents_flags_gates_messages_and_runs(self):
        self.check({
            "build": ["task_api"], "SQLITE": ["task_api"], "docs": ["task_doc"], "pending": ["task_doc", "__coord"],
            "codex": ["task_ui"], "pickerel": ["task_api"], "exited": ["task_ui"],
            "stalled": ["task_ui"], "heartbeat": ["task_ui"], "waits for": ["__coord"],
            "licence": ["task_doc"], "merge": ["__coord"],
            "parser": ["task_api"], "colours": ["task_ui"], "hands": ["__coord"],
            "release": ["__coord"], "coordinator": ["__coord"], "nightly": ["subrun:run_b"],
            "nothing-like-this": [],
        })

    def test_a_message_counts_for_its_sender_and_receiver(self):
        self.check({"handover": ["task_api", "task_ui"]})

    def test_every_word_must_match_wherever_it_is_found(self):
        self.check({"codex stalled": ["task_ui"], "claude parser sqlite": ["task_api"], "claude stalled": [],
                    "  claude   ": ["task_api"]})

    def test_a_word_typed_twice_counts_once(self):
        self.check({"sqlite": ["task_api"], "sqlite sqlite": ["task_api"], "SQLite sqlite claude CLAUDE": ["task_api"],
                    "sqlite sqlite stalled": []})

    def test_a_worker_of_a_task_that_is_not_shown_matches_nothing(self):
        self.check({"ctx_gone": []})


@unittest.skipUnless(NODE, "needs Node")
class ShortcutTests(unittest.TestCase):

    def test_keys(self):
        cases = [
            ({"key": "/"}, False, "filter"), ({"key": "/", "shiftKey": True}, False, "filter"),
            ({"key": "d"}, False, "done"), ({"key": "f"}, False, "fit"), ({"key": "r"}, False, "replay"),
            ({"key": "D"}, False, "done"),  # Caps Lock
            ({"key": "Escape"}, False, "escape"),
            ({"key": "x"}, False, None), ({"key": "Enter"}, False, None), ({"key": "toString"}, False, None),
            ({"key": "d", "repeat": True}, False, None), ({"key": "D", "shiftKey": True}, False, None),
            ({"key": "d", "isComposing": True}, False, None), ({"key": "d", "defaultPrevented": True}, False, None),
        ]
        cases += [({"key": k}, True, None) for k in "/dfr"]
        cases += [({"key": k, mod: True}, False, None) for k in "/dfr" for mod in ("ctrlKey", "metaKey", "altKey")]
        got = node(keys=[[e, typing] for e, typing, _ in cases])["keys"]
        self.assertEqual(got, [want for _, _, want in cases])

    def test_escape_in_a_field_is_the_boards_only_in_the_filter(self):
        esc = {"key": "Escape"}
        got = node(keys=[[esc, False, False], [esc, True, True], [esc, True, False], [{"key": "d"}, True, True]])["keys"]
        self.assertEqual(got, ["escape", "escape", None, None])

    def test_the_page_tells_the_filter_from_other_fields(self):
        with open(PAGE, encoding="utf-8") as fh:
            html = fh.read()
        self.assertIn("shortcutOf(e, isTyping(e.target), e.target === field)", html)


class PageTests(unittest.TestCase):

    def test_the_field_and_the_hint_are_on_the_page(self):
        with open(PAGE, encoding="utf-8") as fh:
            html = fh.read()
        self.assertRegex(html, r'<input id="filter" type="search"[^>]*aria-label="')
        hint = re.search(r'<span class="keys"[^>]*>(.*?)</span>', html).group(1)
        self.assertEqual(re.findall(r"<kbd>(.*?)</kbd>", hint), ["/", "d", "f", "r", "Esc"])


if __name__ == "__main__":
    unittest.main()
