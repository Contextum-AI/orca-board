"""orca_board/board_logic.py against the page's own logic.

The terminal view must follow the same rules as the board page. These tests run the `board-logic` block
of orca_board/static/index.html in Node (the same way tests/plugin/logic.test.ts loads it) and the Python
port on the same snapshots, and compare: tree parents, spawned tasks, done tasks, the focus plan (folded
chips), run times of every task, health flags (kind, target, reason, numbers), run states and rail order.
Skipped when Node is not installed; CI installs it for the plugin tests.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from orca_board import board_logic as L  # noqa: E402
from orca_board import board_sql, demo, server  # noqa: E402
from tests import fixture_db as F  # noqa: E402

NODE = shutil.which("node")

NODE_SCRIPT = r"""
const fs = require('fs'), vm = require('vm');
const html = fs.readFileSync(process.argv[1], 'utf8');
const block = /\/\/ board-logic:begin\n([\s\S]*?)\/\/ board-logic:end/.exec(html)[1];
const ctx = vm.createContext({ Map, Set, Math, Date, JSON, String, Object, Array, Number, isFinite, isNaN });
vm.runInContext(block + '\nthis.L = { COORD, isDone, effectiveParents, focusPlan, healthFlags, taskSpan, runState, sortRuns, supersededBy };', ctx);
const L = ctx.L;
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = cases.map((c) => {
  const T = new Map(c.tasks.map((t) => [t.id, t]));
  const D = new Map(c.dispatches.map((d) => [d.id, d]));
  const byTask = new Map();
  for (const d of c.dispatches) { if (!byTask.has(d.task_id)) byTask.set(d.task_id, []); byTask.get(d.task_id).push(d); }
  const ts = (x) => { const v = x ? Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(x) ? x.replace(' ', 'T') : x.replace(' ', 'T') + 'Z') : NaN; return isNaN(v) ? -Infinity : v; };
  for (const a of byTask.values()) a.sort((x, y) => ts(x.created_at) - ts(y.created_at) || (String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0));
  const { parentOf, spawned } = L.effectiveParents(T, D, byTask);
  const ids = [...T.keys()];
  const done = new Set(ids.filter((id) => L.isDone(T.get(id), byTask.get(id))));
  const plan = L.focusPlan(ids, parentOf, done, true, new Set(c.expanded || []));
  const gatesBy = new Map();
  for (const g of c.gates) { const k = g.task_id && T.has(g.task_id) ? g.task_id : L.COORD; if (!gatesBy.has(k)) gatesBy.set(k, []); gatesBy.get(k).push(g); }
  const spans = {};
  for (const id of ids) spans[id] = L.taskSpan(T.get(id), byTask.get(id) || [], gatesBy.get(id) || [], c.now);
  const flags = L.healthFlags({ tasks: T, dispatches: D, gates: c.gates, messages: c.messages, parentOf, now: c.now, profile: c.profile });
  const sup = L.supersededBy(c.runs);
  const rail = L.sortRuns(c.runs, c.now, sup).map((x) => [x.r.id, Object.assign({}, x.s, x.s.superseded_by ? { superseded_by: x.s.superseded_by.id } : {})]);
  return {
    parentOf: Object.fromEntries(parentOf), spawned: [...spawned].sort(), done: [...done].sort(),
    plan: { hidden: [...plan.hidden].sort(), dim: [...plan.dim].sort(),
            chips: plan.chips.map((ch) => ({ id: ch.id, parent: ch.parent, members: ch.members, roots: ch.roots, expanded: ch.expanded })),
            memberOf: Object.fromEntries(plan.memberOf) },
    spans, flags, rail,
  };
});
process.stdout.write(JSON.stringify(out));
"""


def python_side(c):
    tasks = {t["id"]: t for t in c["tasks"]}
    by_task = L.disp_by_task(c["dispatches"])
    parent_of, spawned = L.effective_parents(tasks, c["dispatches"], by_task)
    ids = list(tasks)
    done = {i for i in ids if L.is_done(tasks[i], by_task.get(i))}
    plan = L.focus_plan(ids, parent_of, done, True, set(c.get("expanded") or []))
    gates_by = {}
    for g in c["gates"]:
        gates_by.setdefault(g.get("task_id") if g.get("task_id") in tasks else L.COORD, []).append(g)
    spans = {i: L.task_span(tasks[i], by_task.get(i) or [], gates_by.get(i) or [], c["now"]) for i in ids}
    flags = L.health_flags(tasks, c["dispatches"], c["gates"], c["messages"], parent_of, c["now"], c["profile"])
    sup = L.superseded_by(c["runs"])
    rail = []
    for r, st in L.sort_runs(c["runs"], c["now"], sup):
        st = dict(st)
        if st.get("superseded_by"):
            st["superseded_by"] = st["superseded_by"]["id"]
        rail.append([r["id"], st])
    return {
        "parentOf": parent_of, "spawned": sorted(spawned), "done": sorted(done),
        "plan": {"hidden": sorted(plan["hidden"]), "dim": sorted(plan["dim"]),
                 "chips": [{k: ch[k] for k in ("id", "parent", "members", "roots", "expanded")} for ch in plan["chips"]],
                 "memberOf": plan["member_of"]},
        "spans": spans, "flags": flags, "rail": rail,
    }


def case(snap, profile, now_offset_s=0, expanded=()):
    return {"tasks": snap["tasks"], "dispatches": snap["dispatches"], "gates": snap["gates"],
            "messages": snap["messages"], "runs": snap["runs"], "profile": profile,
            "now": L.t_ms(snap["generated_at"]) + now_offset_s * 1000, "expanded": list(expanded)}


def normal(v):
    """JSON round trip with numbers that are whole as ints, so 3 and 3.0 compare equal."""
    def fix(x):
        if isinstance(x, float) and x.is_integer():
            return int(x)
        if isinstance(x, dict):
            return {k: fix(y) for k, y in x.items()}
        if isinstance(x, list):
            return [fix(y) for y in x]
        return x
    return fix(json.loads(json.dumps(v)))


@unittest.skipUnless(NODE, "node is not installed")
class Parity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="orca-board-logic-")
        cls.db = F.build(os.path.join(cls.tmp, "orchestration.db"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def compare(self, cases):
        js = subprocess.run([NODE, "-e", NODE_SCRIPT, os.path.join(ROOT, "orca_board", "static", "index.html")],
                            input=json.dumps(cases), capture_output=True, text=True, timeout=60)
        self.assertEqual(js.returncode, 0, js.stderr)
        js_out = normal(json.loads(js.stdout))
        py_out = normal([python_side(c) for c in cases])
        for i, (a, b) in enumerate(zip(js_out, py_out)):
            for key in a:
                self.assertEqual(b[key], a[key], "case %d, %s differs" % (i, key))

    def test_demo_runs_over_time(self):
        run = demo.DemoRun("Demo")
        cases = []
        for tick in range(0, 240, 40):
            for _ in range(40):
                run.step()
            for r in run.snapshot("active", 0)["runs"]:
                snap = run.snapshot(r["id"], 200)
                prof = run.profiles(r["id"], 20, {})
                cases.append(case(snap, prof))
                cases.append(case(snap, prof, now_offset_s=3600, expanded=["chip:__coord"]))
                cases.append(case(snap, None, now_offset_s=600))
        self.compare(cases)

    def test_fixture_database(self):
        conn = board_sql.connect(self.db)
        try:
            cases = []
            for r in server.snapshot(conn, "active", 0)["runs"]:
                snap = server.snapshot(conn, r["id"], 500)
                try:
                    prof = server.profiles(conn, r["id"], 20, {})
                except server.NotFound:
                    prof = None
                cases.append(case(snap, prof))
                cases.append(case(snap, prof, now_offset_s=86400))
        finally:
            conn.close()
        self.assertTrue(cases)
        self.compare(cases)


class Units(unittest.TestCase):
    def test_t_ms_matches_date_parse(self):
        self.assertEqual(L.t_ms("2026-12-07 16:23:11"), 1796660591000)
        self.assertEqual(L.t_ms("2026-12-07T16:23:11.046Z"), 1796660591046)
        self.assertEqual(L.t_ms("2026-12-07T18:23:11+02:00"), 1796660591000)
        self.assertIsNone(L.t_ms("garbage"))
        self.assertIsNone(L.t_ms(None))

    def test_fmt(self):
        self.assertEqual(L.fmt_dur(45), "45s")
        self.assertEqual(L.fmt_dur(725), "12m 05s")
        self.assertEqual(L.fmt_dur(3 * 3600 + 300), "3h 05m")
        self.assertEqual(L.fmt_dur(50 * 3600), "2d 2h")
        self.assertEqual(L.fmt_short(725), "12m")
        self.assertEqual(L.fmt_short(3 * 3600 + 300), "3h 05m")
        self.assertEqual(L.fmt_short(None), "")


if __name__ == "__main__":
    unittest.main()
