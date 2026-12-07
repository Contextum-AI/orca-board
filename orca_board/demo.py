"""Synthetic Orca run for `orca-board --demo` and the development mock (dev/mock_api.py).

Standard library only. It never opens a database: every run, task, worker, gate and message is made up
here, in the shapes of docs/reference/api.md, and the board server serves them through its usual HTTP
API, event stream, CSP, Host check and redaction.

Timeline after start (so every board effect can be seen):
  every ~3 s    heartbeat / status messages from the working workers
  t = 8 s       the spawned SQL worker finishes (completion flash, worker_done)
  t = 10 s      the backend worker spawns a second sub-worker for the tests task
  t = 20 s      the pending decision gate resolves (diamond settles)
  every 12 s    a "smoke probe" task is re-dispatched, then alternately
                fails (shake, escalation) or completes (flash, worker_done)
  every 50 s    a new decision gate opens on the frontend task, resolves 20 s later
  every 10 min  the demo starts over (`cycle`), so the run never grows without end

Health flags it shows from the start (see profiles() for the synthetic baselines):
  stalled       "T5 index the docs search": working, silent for ~9 min
  long-running  "T3 frontend" (claude): past the P95 of 600 s of earlier claude workers
  retry storm   "Flaky e2e suite": 4 dispatches (3 retries); the smoke probe becomes one too
  fan-out       "T6 lint every package": 14 child tasks, above the 9 of earlier runs
  gate waiting  "Merge the lint fixes without review?": open for ~14 min, never resolves
"""

import hashlib
import threading
import time
from datetime import datetime, timedelta, timezone

from . import thresholds

CYCLE_SECONDS = 600  # the demo starts over after this many ticks (one tick a second)
TICK_SECONDS = 1.0

FIXED_R1 = "run_7f3c9a1e2b40"
FIXED_R2 = "run_2a9d0c55e111"
FIXED_COORD = {FIXED_R1: "term_00c0ffee-0000-4000-8000-00000000c001",
               FIXED_R2: "term_00c0ffee-0000-4000-8000-00000000c002"}


class UnknownRun(LookupError):
    """A `run=` that names no run of the demo."""


def run_ids(name, shared):
    """(live run id, earlier run id, {run id: coordinator terminal}) for a demo called `name`. The
    default mock ("Mock") keeps the fixed ids. Any other name gets ids of its own, so two sources have
    different runs; with `shared` the live run keeps the fixed id (one run kept by two sources)."""
    if name == "Mock" and not shared:
        return FIXED_R1, FIXED_R2, dict(FIXED_COORD)
    own = lambda n: "run_" + hashlib.sha256(("%s/%d" % (name, n)).encode("utf-8")).hexdigest()[:12]  # noqa: E731
    r1 = FIXED_R1 if shared else own(1)
    r2 = own(2)
    return r1, r2, {r1: FIXED_COORD[FIXED_R1], r2: FIXED_COORD[FIXED_R2]}


def sub_run_id(name):
    """The id of the demo's run started from inside a worker of the live run (one per demo name)."""
    return "run_" + hashlib.sha256(("%s/sub" % name).encode("utf-8")).hexdigest()[:12]


def ts(offset_s=0.0):
    """SQLite-style UTC text timestamp, offset in seconds from now."""
    d = datetime.now(timezone.utc) + timedelta(seconds=offset_s)
    return d.strftime("%Y-%m-%d %H:%M:%S")


def iso(offset_s=0.0):
    """The second format Orca stores (worker_dispatches.updated_at, *.completed_at)."""
    d = datetime.now(timezone.utc) + timedelta(seconds=offset_s)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + "%03dZ" % (d.microsecond // 1000)


def norm(t):
    """Normalise either stored format to 'YYYY-MM-DD HH:MM:SS' (cursor, last_activity, history t)."""
    return t[:19].replace("T", " ") if t else t


def term_for(dispatch_id):
    """A stable, made-up terminal handle for a dispatch (the same in every process)."""
    n = int(hashlib.sha256(dispatch_id.encode("utf-8")).hexdigest()[:12], 16)
    return "term_%08x-0000-4000-8000-%012x" % (n % (16 ** 8), n)


def _dt(t):
    return datetime.strptime(norm(t)[:19], "%Y-%m-%d %H:%M:%S") if t else None


def _gap(a, b):
    a, b = _dt(a), _dt(b)
    return int((b - a).total_seconds()) if a and b else None


def _median(vals):
    vals = sorted(v for v in vals if v is not None and v >= 0)
    if not vals:
        return None
    m = len(vals) // 2
    return vals[m] if len(vals) % 2 else (vals[m - 1] + vals[m]) // 2


def _rank(vals, p):
    vals = sorted(v for v in vals if v is not None)
    return vals[max(0, -(-p * len(vals) // 100) - 1)] if vals else None


def _public(gate):
    return {k: v for k, v in gate.items() if not k.startswith("_")}


# Synthetic history of earlier runs for /api/profiles: per agent (dispatches, failed, samples, median, P95)
# and per task title pattern (samples, median, P95, failed). The current run's numbers are computed.
HISTORY_AGENTS = {"claude": (182, 3, 170, 260, 600), "codex": (64, 7, 52, 340, 1500),
                  "cursor": (41, 6, 33, 120, 420), "opencode": (9, 0, 9, 610, 980)}
HISTORY_PATTERNS = [("t# frontend: board page and animations", 6, 1500, 2400, 1),
                    ("t# backend: server.py and sql module", 6, 1260, 2100, 0),
                    ("flaky e#e suite", 11, 85, 160, 5), ("t# index the docs search", 5, 300, 420, 0),
                    ("lint package", 120, 110, 240, 4), ("smoke probe (mock loop)", 60, 6, 9, 3)]
HISTORY_RUNS = {"earlier_runs": 19, "fanout_p95": 9, "depth_p95": 2, "heartbeat_gaps": 0, "heartbeat_p95_s": None,
                "heartbeats": 7}


class DemoRun:
    """The synthetic state (two runs) and the simulation that moves it. Thread-safe: every read and the
    simulation step hold `lock`. Call step() once a second, or start() a thread that does."""

    def __init__(self, name="Demo", shared=False, cycle=CYCLE_SECONDS, marker=True):
        self.name = (name or "Demo")[:40]
        self.shared = shared
        self.cycle = cycle  # 0: never start over
        self.marker = marker  # /api/health says `demo: true`, and the page shows its "demo data" badge
        self.r1, self.r2, self.coord_term = run_ids(self.name, shared)
        self.r3 = sub_run_id(self.name)
        self.lock = threading.Condition()
        self.seq = 0  # message sequence; it keeps rising across restarts, like Orca's
        self.generation = 0
        with self.lock:
            self.reset()

    # ------------------------------------------------------------ state

    def reset(self):
        """Start the demo over: fresh timestamps, the seeded state, an empty event log. Caller holds lock."""
        self.runs, self.tasks, self.dispatches, self.gates, self.messages = {}, {}, {}, {}, []
        self.log = []  # (run_id, event, payload) in emit order; feeds read it by index
        self.workers = ["ctx_b2c2d1", "ctx_f3e4d2", "ctx_5q1md1"]  # live workers that send heartbeats
        self.started = time.time()
        self.tick = 0
        self.probe_n = 0
        self.gate_n = 1
        self.generation += 1
        self._seed()

    def run_obj(self, rid):
        r = self.runs[rid]
        counts = {}
        for t in self.tasks.values():
            if t["run_id"] == rid:
                counts[t["status"]] = counts.get(t["status"], 0) + 1
        active = sum(1 for d in self.dispatches.values()
                     if d["run_id"] == rid and d["state"] in ("starting", "ready", "stopping"))
        pending = sum(1 for g in self.gates.values() if g["run_id"] == rid and g["status"] == "pending")
        stamps = [norm(m["created_at"]) for m in self.messages if m["run_id"] == rid]
        stamps += [norm(t["created_at"]) for t in self.tasks.values() if t["run_id"] == rid]
        stamps += [norm(d["created_at"]) for d in self.dispatches.values() if d["run_id"] == rid]
        out = dict(r)
        out["started_by"] = self.started_by(r)
        # The demo's coordinators never close: coordinator_open stays True, so the demo is deterministic.
        # open_issues as sql/run_summary.sql counts them: failed or blocked and not redone by a later completed
        # task of the same title. The demo's tasks are all minutes old, so the 6-hour rule never drops one.
        def key(t):
            return (t.get("task_title") or t.get("title") or t.get("display_name") or "").lower().strip(" ")
        mine = [t for t in self.tasks.values() if t["run_id"] == rid]
        issues = {"failed": 0, "blocked": 0}
        for t in mine:
            if t["status"] in issues and not (key(t) and any(
                    u is not t and u["status"] == "completed" and key(u) == key(t)
                    and norm(u["created_at"]) > norm(t["created_at"]) for u in mine)):
                issues[t["status"]] += 1
        out.update(task_counts=counts, active_workers=active, pending_gates=pending,
                   last_activity=max(stamps) if stamps else None, coordinator_open=True, open_issues=issues)
        return out

    def started_by(self, r):
        """board_sql.started_by over the demo's dispatches: the worker whose terminal started run `r`."""
        for handle in list(r.get("coordinator_handles") or []) + [r.get("coordinator_handle")]:
            found = [d for d in self.dispatches.values()
                     if handle and d["run_id"] != r["id"] and handle in (d["terminal_handle"], d["assignee_handle"])
                     and d["created_at"] <= r["created_at"]]
            if found:
                d = max(found, key=lambda x: (x["created_at"], x["id"]))
                return {"run_id": d["run_id"], "dispatch_id": d["id"], "task_id": d["task_id"]}
        return None

    def add_task(self, tid, rid, title, status, parent=None, deps=(), spec="", result=None,
                 created=0.0, completed=None):
        self.tasks[tid] = {
            "id": tid, "run_id": rid, "parent_id": parent, "title": title,
            "display_name": title, "status": status, "deps": list(deps),
            "spec": spec or ("Synthetic spec for %s.\n\nAcceptance:\n- renders\n- <script>alert(1)</script> stays text"
                             % title),
            "result": result, "created_at": ts(created),
            "completed_at": iso(completed) if completed is not None else None,
        }
        return self.tasks[tid]

    def add_dispatch(self, did, rid, tid, state, agent, model, worktree, created=0.0, creator=None,
                     retry_of=None, presence=None, status=None, last_error=None, completed=None,
                     stage=None, depth=None):
        self.dispatches[did] = {
            "id": did, "run_id": rid, "task_id": tid,
            "status": status or ("completed" if state == "done" else "failed" if state == "stopped" else "dispatched"),
            "state": state, "stage": stage or ("done" if state == "done" else "working"),
            "last_error": last_error, "worktree_id": worktree,
            "terminal_handle": term_for(did), "assignee_handle": term_for(did),
            "creator_dispatch_id": creator, "retry_of_dispatch_id": retry_of,
            "depth": depth if depth is not None else (2 if creator else 1),
            "agent": agent, "model": model, "presence": presence,
            "presence_at": iso(completed if completed is not None else created) if presence else None,
            "dispatched_at": ts(created), "completed_at": iso(completed) if completed is not None else None,
            "created_at": ts(created), "updated_at": iso(completed if completed is not None else created),
        }
        return self.dispatches[did]

    def add_gate(self, gid, rid, tid, question, options, created=0.0, resolution=None, resolved=None, sticky=False):
        self.gates[gid] = {
            "id": gid, "run_id": rid, "task_id": tid, "question": question, "options": options,
            "status": "resolved" if resolution else "pending", "resolution": resolution,
            "created_at": ts(created), "resolved_at": ts(resolved) if resolved is not None else None,
        }
        if sticky:
            self.gates[gid]["_sticky"] = True  # the simulation never resolves it
        return self.gates[gid]

    def ref(self, handle, rid=None):
        if handle.startswith("run:"):
            return {"kind": "coordinator", "id": handle[4:]}
        if handle.startswith("dispatch:"):
            return {"kind": "dispatch", "id": handle[9:]}
        run = self.runs.get(rid) if rid else None
        if run and handle in [run.get("coordinator_handle")] + list(run.get("coordinator_handles") or []):
            return {"kind": "coordinator", "id": rid}  # board_sql.Resolver: in its own run, a coordinator
        for d in self.dispatches.values():
            if handle in (d["terminal_handle"], d["assignee_handle"]):
                return {"kind": "dispatch", "id": d["id"]}
        for r, h in self.coord_term.items():
            if handle == h:
                return {"kind": "coordinator", "id": r}
        return {"kind": "unknown", "id": handle}

    def add_message(self, rid, mtype, frm, to, subject, body="", task_id=None, dispatch_id=None,
                    created=0.0, priority="normal"):
        self.seq += 1
        fr, tr = self.ref(frm, rid), self.ref(to, rid)
        if dispatch_id is None:
            for r in (fr, tr):
                if r["kind"] == "dispatch":
                    dispatch_id = r["id"]
                    break
        if task_id is None and dispatch_id in self.dispatches:
            task_id = self.dispatches[dispatch_id]["task_id"]
        m = {
            "id": "msg_%06d" % self.seq, "run_id": rid, "sequence": self.seq, "type": mtype,
            "priority": priority, "from_handle": frm, "to_handle": to, "from": fr, "to": tr,
            "dispatch_id": dispatch_id, "task_id": task_id, "thread_id": None,
            "subject": subject, "body": body, "body_truncated": False, "created_at": ts(created),
        }
        self.messages.append(m)
        return m

    def cursor(self):
        return {
            "message_seq": self.seq,
            "task_ts": max([norm(t["completed_at"] or t["created_at"]) for t in self.tasks.values()] or [""]),
            "dispatch_ts": max([norm(d["updated_at"]) for d in self.dispatches.values()] or [""]),
            "gate_ts": max([g["resolved_at"] or g["created_at"] for g in self.gates.values()] or [""]),
        }

    def stats(self, rid):
        """A Stats object (docs/reference/api.md) computed from the synthetic state."""
        tasks = [t for t in self.tasks.values() if t["run_id"] == rid]
        disp = [d for d in self.dispatches.values() if d["run_id"] == rid]
        gates = [g for g in self.gates.values() if g["run_id"] == rid]
        msgs = [m for m in self.messages if m["run_id"] == rid]
        count = lambda xs, k: {v: sum(1 for x in xs if x.get(k) == v) for v in {x.get(k) or "unknown" for x in xs}}  # noqa: E731
        stamps = [norm(x) for x in [m["created_at"] for m in msgs] + [t["created_at"] for t in tasks]
                  + [t["completed_at"] for t in tasks] + [d["created_at"] for d in disp] if x]
        last = max(stamps) if stamps else None
        started = self.runs[rid]["created_at"]
        first = min((norm(d["created_at"]) for d in disp), default=None)
        by_status = count(tasks, "status")
        return {
            "tasks": {"total": len(tasks), "by_status": by_status,
                      "done": by_status.get("completed", 0), "failed": by_status.get("failed", 0)},
            "workers": {"total": len(disp),
                        "active": sum(1 for d in disp if d["state"] in ("starting", "ready", "stopping")),
                        "by_state": count(disp, "state"), "by_agent": count(disp, "agent"),
                        "retries": sum(1 for d in disp if d.get("retry_of_dispatch_id")),
                        "spawned": sum(1 for d in disp if d.get("creator_dispatch_id"))},
            "messages": {"total": len(msgs), "by_type": count(msgs, "type")},
            "gates": {"total": len(gates), "pending": sum(1 for g in gates if g["status"] == "pending"),
                      "resolved": sum(1 for g in gates if g["status"] == "resolved"),
                      "median_resolve_s": _median([_gap(g["created_at"], g["resolved_at"]) for g in gates
                                                   if g["status"] == "resolved"])},
            "time": {"started_at": started, "last_activity": last[:19] if last else None,
                     "elapsed_s": _gap(started, last), "idle_s": _gap(last, ts()),
                     "first_dispatch_s": _gap(started, first),
                     "median_task_s": _median([_gap(t["created_at"], t["completed_at"]) for t in tasks
                                               if t["status"] == "completed"]),
                     "median_worker_s": _median([_gap(d.get("dispatched_at") or d["created_at"], d.get("completed_at"))
                                                 for d in disp])},
        }

    def emit(self, rid, event, payload):
        """Log an event for the feeds. A copy: the object itself moves on with the simulation."""
        self.log.append((rid, event, dict(payload)))
        if event not in ("run", "stats") and rid in self.runs:
            self.log.append((rid, "stats", self.stats(rid)))

    # ------------------------------------------------------------ seed data

    def _seed(self):
        R1, R2, COORD = self.r1, self.r2, self.coord_term
        name = self.name
        add_task, add_dispatch, add_gate, add_message = self.add_task, self.add_dispatch, self.add_gate, self.add_message
        self.runs[R2] = {"id": R2, "objective": name + ": finished docs sweep", "coordinator_handle": COORD[R2],
                         "coordinator_handles": [COORD[R2]], "created_at": ts(-86400), "updated_at": ts(-84000)}
        add_task("task_d0c5a1", R2, "Sweep README links", "completed", created=-86300, completed=-85500,
                 result="12 links checked, 2 fixed.")
        add_task("task_d0c5a2", R2, "Spell-check docs/", "completed", deps=["task_d0c5a1"], created=-86200,
                 completed=-84100, result="No issues.")
        add_dispatch("ctx_d0c501", R2, "task_d0c5a1", "done", "claude", "haiku-5.5", "orca-board/docs-links",
                     created=-86250, completed=-85500)
        add_dispatch("ctx_d0c502", R2, "task_d0c5a2", "done", "codex", "gpt-5-codex", "orca-board/docs-spell",
                     created=-85400, completed=-84100)
        c2 = "run:" + R2
        add_message(R2, "dispatch", c2, "dispatch:ctx_d0c501", "Sweep links", created=-86250)
        add_message(R2, "worker_done", "dispatch:ctx_d0c501", c2, "Links fixed", "12 links checked.", created=-85500)
        add_message(R2, "dispatch", c2, "dispatch:ctx_d0c502", "Spell-check", created=-85400)
        add_message(R2, "heartbeat", "dispatch:ctx_d0c502", c2, "alive", created=-85000)
        add_message(R2, "worker_done", "dispatch:ctx_d0c502", c2, "Spell-check clean", created=-84100)

        self.runs[R1] = {"id": R1, "objective": ("Shared" if self.shared else name) + ": build a live board",
                         "coordinator_handle": COORD[R1], "coordinator_handles": [COORD[R1], "run:" + R1],
                         "created_at": ts(-1500), "updated_at": ts(-5)}
        add_task("task_e7a101", R1, "T1 evaluate existing tools", "completed",
                 created=-1480, completed=-1100,
                 result="The existing tools cover 3 of 14 board elements: no lineage, no messages, no replay. Build Phase 1.")
        add_task("task_b2c202", R1, "T2 backend: server.py and SQL module", "dispatched",
                 deps=["task_e7a101"], created=-1090)
        add_task("task_5q1m03", R1, "T2a SQL module and schema check", "dispatched", created=-700)
        add_task("task_f3e404", R1, "T3 frontend: board page and animations", "dispatched",
                 deps=["task_e7a101"], created=-1085)
        add_task("task_7e5706", R1, "T2b tests against a DB copy", "ready", parent="task_b2c202",
                 deps=["task_5q1m03"], created=-650)
        add_task("task_r4v105", R1, "T4 review and QA", "pending", deps=["task_b2c202", "task_f3e404"],
                 created=-1080)
        add_task("task_9b0b07", R1, "Smoke probe (mock loop)", "pending", created=-60)

        add_dispatch("ctx_e7a1d1", R1, "task_e7a101", "done", "claude", "opus-5.5", "orca-board/t1-evaluate",
                     created=-1470, completed=-1100, presence="gone")
        add_dispatch("ctx_b2c2d1", R1, "task_b2c202", "ready", "codex", None, "orca-board/t2-backend",
                     created=-1080, presence="working")
        add_dispatch("ctx_5q1md1", R1, "task_5q1m03", "ready", "claude", "sonnet-5.5", "orca-board/t2a-sql",
                     created=-690, creator="ctx_b2c2d1", presence="working")
        add_dispatch("ctx_f3e4d1", R1, "task_f3e404", "stopped", "claude", "opus-5.5", "orca-board/t3-frontend",
                     created=-1075, completed=-900, presence="gone",
                     last_error="agent exited (code 1) before worker_done")
        add_dispatch("ctx_f3e4d2", R1, "task_f3e404", "ready", "claude", "opus-5.5", "orca-board/t3-frontend",
                     created=-890, retry_of="ctx_f3e4d1", presence="working")

        add_gate("gate_g1a001", R1, "task_e7a101", "Install an existing plugin instead of building?",
                 ["Install with --approve", "Skip it, build Phase 1", "Ask again after T2"], created=-1095)

        c = "run:" + R1
        add_message(R1, "dispatch", c, "dispatch:ctx_e7a1d1", "T1 evaluate", "Read the existing tools; report coverage.",
                    created=-1470)
        add_message(R1, "status", COORD[R1], "dispatch:ctx_e7a1d1", "ack", created=-1460)
        add_message(R1, "worker_done", term_for("ctx_e7a1d1"), c, "T1 done: build Phase 1",
                    "Report in docs/T1.md. <b>this must render as text</b>", created=-1100)
        add_message(R1, "decision_gate", c, "owner", "G1: install an existing plugin?", created=-1095, priority="high")
        add_message(R1, "dispatch", c, "dispatch:ctx_b2c2d1", "T2 backend", created=-1080)
        add_message(R1, "dispatch", c, "dispatch:ctx_f3e4d1", "T3 frontend", created=-1075)
        add_message(R1, "escalation", "dispatch:ctx_f3e4d1", c, "Worker crashed", "agent exited (code 1)", created=-900)
        add_message(R1, "dispatch", c, "dispatch:ctx_f3e4d2", "T3 frontend (retry)", created=-890)
        add_message(R1, "dispatch", "dispatch:ctx_b2c2d1", "dispatch:ctx_5q1md1", "T2a SQL module", created=-690)
        add_message(R1, "question", "dispatch:ctx_5q1md1", "dispatch:ctx_b2c2d1", "Is worker_presence optional?",
                    "Older schemas lack it.", created=-400)
        add_message(R1, "status", "dispatch:ctx_b2c2d1", "dispatch:ctx_5q1md1", "Yes, treat as null", created=-380)
        for i, d in enumerate(("ctx_b2c2d1", "ctx_f3e4d2", "ctx_5q1md1")):
            add_message(R1, "heartbeat", "dispatch:" + d, c, "alive", created=-30 + i * 5)

        # Finished work under T1, so "Dim done" folds a subtree into a chip.
        for i, (title, start, end) in enumerate((("T1a read the plugin docs", -1460, -1300),
                                                 ("T1b compare features", -1450, -1180))):
            tid, did = "task_e7a1c%d" % i, "ctx_e7a1c%d" % i
            add_task(tid, R1, title, "completed", parent="task_e7a101", created=start - 5, completed=end,
                     result="Notes in docs/T1.md.")
            add_dispatch(did, R1, tid, "done", "claude", "haiku-5.5", "orca-board/t1-notes-%d" % i, created=start,
                         completed=end, presence="gone", creator="ctx_e7a1d1")

        # Health flags, each visible from the start (see the module docstring).
        add_task("task_s7a105", R1, "T5 index the docs search", "dispatched", deps=["task_e7a101"], created=-1000)
        add_dispatch("ctx_s7a1d1", R1, "task_s7a105", "ready", "codex", "gpt-5-codex", "orca-board/t5-search",
                     created=-990, presence="working")
        self.dispatches["ctx_s7a1d1"]["updated_at"] = iso(-540)  # silent since: no heartbeat, no message
        add_message(R1, "dispatch", c, "dispatch:ctx_s7a1d1", "T5 index the docs search", created=-990)

        add_task("task_e2e106", R1, "Flaky e2e suite", "dispatched", created=-1200)
        prev = None
        for i, (start, end) in enumerate(((-1190, -1100), (-1090, -1010), (-1000, -930), (-920, None))):
            did = "ctx_e2e1d%d" % i
            if end is None:
                add_dispatch(did, R1, "task_e2e106", "ready", "cursor", None, "orca-board/e2e", created=start,
                             retry_of=prev, presence="working")
            else:
                add_dispatch(did, R1, "task_e2e106", "stopped", "cursor", None, "orca-board/e2e", created=start,
                             retry_of=prev, presence="gone", completed=end, last_error="e2e: timeout in login.spec")
            prev = did
        self.workers.append(prev)

        add_task("task_l1n107", R1, "T6 lint every package", "dispatched", created=-1060)
        add_dispatch("ctx_l1n1d1", R1, "task_l1n107", "ready", "claude", "sonnet-5.5", "orca-board/t6-lint",
                     created=-1050, presence="working")
        self.workers.append("ctx_l1n1d1")
        pkgs = ("api", "cli", "core", "docs", "editor", "panel", "relay", "server", "sources", "static",
                "tests", "units", "vendor", "worker")
        for i, pkg in enumerate(pkgs):
            tid, did = "task_l1nc%02d" % i, "ctx_l1nc%02d" % i
            start = -1040 + i * 20
            if i < 11:
                end = start + 90 + (i * 37) % 160
                add_task(tid, R1, "Lint package %s" % pkg, "completed", parent="task_l1n107", created=start - 2,
                         completed=end, result="0 warnings.")
                add_dispatch(did, R1, tid, "done", "claude", "haiku-5.5", "orca-board/lint-%s" % pkg, created=start,
                             completed=end, presence="gone", creator="ctx_l1n1d1")
            elif i == 11:
                add_task(tid, R1, "Lint package %s" % pkg, "failed", parent="task_l1n107", created=start - 2,
                         completed=start + 70)
                add_dispatch(did, R1, tid, "stopped", "claude", "haiku-5.5", "orca-board/lint-%s" % pkg,
                             created=start, completed=start + 70, presence="gone", creator="ctx_l1n1d1",
                             last_error="eslint: config not found")
            else:
                add_task(tid, R1, "Lint package %s" % pkg, "dispatched", parent="task_l1n107", created=start - 2)
                add_dispatch(did, R1, tid, "ready", "claude", "haiku-5.5", "orca-board/lint-%s" % pkg,
                             created=start, presence="working", creator="ctx_l1n1d1")
                self.workers.append(did)
        add_gate("gate_l1n001", R1, "task_l1n107", "Merge the lint fixes without review?",
                 ["Merge them", "Open one PR per package"], created=-840, sticky=True)
        add_message(R1, "decision_gate", "dispatch:ctx_l1n1d1", c, "Merge the lint fixes without review?",
                    created=-840, task_id="task_l1n107", priority="high")
        for i, d in enumerate(w for w in self.workers if w not in ("ctx_b2c2d1", "ctx_f3e4d2", "ctx_5q1md1")):
            add_message(R1, "heartbeat", "dispatch:" + d, c, "alive", created=-25 + i * 3)

        # A run started from inside a worker: the T3 frontend worker (ctx_f3e4d2) coordinates a theme pass
        # from its own terminal, so the board draws it under T3 and links back from its coordinator.
        R3, coord3 = self.r3, term_for("ctx_f3e4d2")
        self.runs[R3] = {"id": R3, "objective": name + ": theme pass for the board cards",
                         "coordinator_handle": coord3, "coordinator_handles": [coord3],
                         "created_at": ts(-600), "updated_at": ts(-200)}
        add_task("task_th3m01", R3, "Pick a palette for status colours", "completed", created=-590, completed=-420,
                 result="Palette in docs/theme.md: 8 status colours, AA contrast in both themes.")
        add_task("task_th3m02", R3, "Apply the palette to cards and chips", "dispatched", deps=["task_th3m01"],
                 created=-410)
        add_dispatch("ctx_th3md1", R3, "task_th3m01", "done", "claude", "haiku-5.5", "orca-board/theme-palette",
                     created=-585, completed=-420, presence="gone")
        add_dispatch("ctx_th3md2", R3, "task_th3m02", "ready", "codex", "gpt-5-codex", "orca-board/theme-cards",
                     created=-405, presence="working")
        c3 = coord3
        add_message(R3, "dispatch", c3, "dispatch:ctx_th3md1", "Pick a palette", created=-585)
        add_message(R3, "worker_done", "dispatch:ctx_th3md1", c3, "Palette ready", "8 colours, AA contrast.",
                    created=-420)
        add_message(R3, "dispatch", c3, "dispatch:ctx_th3md2", "Apply the palette", created=-405)
        add_message(R3, "heartbeat", "dispatch:ctx_th3md2", c3, "alive", created=-200)

    # ------------------------------------------------------------ simulation

    def start(self, stopping):
        """Run step() once a second in a daemon thread until the `stopping` Event is set."""
        def loop():
            while not stopping.wait(TICK_SECONDS):
                self.step()
        t = threading.Thread(target=loop, name="orca-board-demo", daemon=True)
        t.start()
        return t

    def step(self):
        """One second of the simulation. Returns True when something changed."""
        with self.lock:
            self.tick += 1
            if self.cycle and self.tick > self.cycle:
                self.reset()  # feeds see the new generation and send a fresh `hello`
                self.lock.notify_all()
                return True
            changed = self._step()
            if changed:
                self.runs[self.r1]["updated_at"] = ts()
                self.emit(self.r1, "run", self.run_obj(self.r1))
                self.lock.notify_all()
            return changed

    def _step(self):
        R1, tick = self.r1, self.tick
        c = "run:" + R1
        changed = False
        D, T, G = self.dispatches, self.tasks, self.gates

        if tick % 3 == 0:
            live = [w for w in self.workers if D.get(w, {}).get("state") == "ready"]
            if live:
                w = live[(tick // 3) % len(live)]
                if (tick // 3) % 4 == 3:
                    m = self.add_message(R1, "status", "dispatch:" + w, c, "progress: %d%%" % min(95, tick),
                                         "Still working.")
                else:
                    m = self.add_message(R1, "heartbeat", term_for(w), c, "alive")
                self.emit(R1, "message", m)
                changed = True

        if tick == 8:
            d = D["ctx_5q1md1"]
            d.update(state="done", stage="done", status="completed", presence="gone",
                     completed_at=iso(), updated_at=iso(), presence_at=iso())
            t = T["task_5q1m03"]
            t.update(status="completed", completed_at=iso(), result="sql.py: 9 queries, schema_ok check added.")
            self.emit(R1, "message", self.add_message(R1, "worker_done", "dispatch:ctx_5q1md1", "dispatch:ctx_b2c2d1",
                                                      "T2a done", "All queries in one module."))
            self.emit(R1, "task", t)
            self.emit(R1, "dispatch", d)
            changed = True

        if tick == 10:
            d = self.add_dispatch("ctx_7e57d1", R1, "task_7e5706", "starting", "claude", None,
                                  "orca-board/t2b-tests", creator="ctx_b2c2d1", presence="working")
            T["task_7e5706"]["status"] = "dispatched"
            self.workers.append("ctx_7e57d1")
            self.emit(R1, "dispatch", d)
            self.emit(R1, "task", T["task_7e5706"])
            self.emit(R1, "message", self.add_message(R1, "dispatch", "dispatch:ctx_b2c2d1", "dispatch:ctx_7e57d1",
                                                      "T2b tests"))
            changed = True
        if tick == 12:
            d = D["ctx_7e57d1"]
            d.update(state="ready", updated_at=iso())
            self.emit(R1, "dispatch", d)

        # decision gates: the seeded one resolves at t=20; then a new one every 50 s
        for g in list(G.values()):
            if g["run_id"] == R1 and g["status"] == "pending" and not g.get("_sticky"):
                age = tick - g.get("_opened", 0)
                if age >= 20:
                    g.update(status="resolved", resolution=g["options"][1], resolved_at=ts())
                    self.emit(R1, "gate", _public(g))
                    self.emit(R1, "message", self.add_message(R1, "status", "owner", c,
                                                              "Gate resolved: " + g["resolution"]))
                    changed = True
        if tick >= 50 and tick % 50 == 0:
            self.gate_n += 1
            n = self.gate_n
            g = self.add_gate("gate_g%da%03d" % (n, n), R1, "task_f3e404",
                              "Gate %d: keep the mock screenshots in the repo?" % n, ["Yes", "No, link them"])
            g["_opened"] = tick
            self.emit(R1, "gate", _public(g))
            self.emit(R1, "message", self.add_message(R1, "decision_gate", "dispatch:ctx_f3e4d2", c, "Gate %d opened" % n,
                                                      task_id="task_f3e404", priority="high"))
            changed = True

        # smoke probe loop: dispatch at phase 4, finish at phase 10 of a 12 s cycle
        phase = tick % 12
        t = T["task_9b0b07"]
        if phase == 4:
            self.probe_n += 1
            n = self.probe_n
            prev = "ctx_9b0bd%d" % (n - 1) if n > 1 else None
            did = "ctx_9b0bd%d" % n
            d = self.add_dispatch(did, R1, "task_9b0b07", "starting", "codex", None,
                                  "orca-board/probe", retry_of=prev, presence="working")
            t.update(status="dispatched", completed_at=None, result=None)
            self.emit(R1, "dispatch", d)
            self.emit(R1, "task", t)
            self.emit(R1, "message", self.add_message(R1, "dispatch", c, "dispatch:" + did, "Probe #%d" % n))
            changed = True
        elif phase == 5 and self.probe_n:
            d = D["ctx_9b0bd%d" % self.probe_n]
            d.update(state="ready", updated_at=iso())
            self.emit(R1, "dispatch", d)
        elif phase == 10 and self.probe_n:
            n = self.probe_n
            did = "ctx_9b0bd%d" % n
            d = D[did]
            if n % 2 == 1:
                d.update(state="stopped", status="failed", stage="error", presence="gone", presence_at=iso(),
                         last_error="smoke check: SSE stream closed early", completed_at=iso(), updated_at=iso())
                t.update(status="failed", completed_at=iso(), result=None)
                m = self.add_message(R1, "escalation", "dispatch:" + did, c, "Probe #%d failed" % n,
                                     "SSE stream closed early.", priority="high")
            else:
                d.update(state="done", status="completed", stage="done", presence="gone", presence_at=iso(),
                         completed_at=iso(), updated_at=iso())
                t.update(status="completed", completed_at=iso(), result="Probe #%d passed." % n)
                m = self.add_message(R1, "worker_done", "dispatch:" + did, c, "Probe #%d passed" % n)
            self.emit(R1, "message", m)
            self.emit(R1, "task", t)
            self.emit(R1, "dispatch", d)
            changed = True
        return changed

    # ------------------------------------------------------------ API answers (docs/reference/api.md)

    def _resolve(self, run):
        """'active' (or empty) -> the run with the newest activity; an unknown id raises UnknownRun."""
        if not run or run == "active":
            return max(self.runs, key=lambda r: self.run_obj(r)["last_activity"] or "")
        if run not in self.runs:
            raise UnknownRun("unknown run")
        return run

    def health(self):
        out = {"ok": True, "db": "(demo, synthetic data)", "read_only": True, "schema_ok": True, "missing": []}
        if self.marker:
            out["demo"] = True
        return out

    def snapshot(self, run="active", n_messages=200):
        with self.lock:
            rid = self._resolve(run)
            msgs = [m for m in self.messages if m["run_id"] == rid]
            return {
                "generated_at": ts(), "cursor": self.cursor(),
                "runs": sorted((self.run_obj(r) for r in self.runs), key=lambda r: r["created_at"], reverse=True),
                "run": self.run_obj(rid),
                "tasks": [dict(t) for t in self.tasks.values() if t["run_id"] == rid],
                "dispatches": [dict(d) for d in self.dispatches.values() if d["run_id"] == rid],
                "gates": [_public(g) for g in self.gates.values() if g["run_id"] == rid],
                "messages": msgs[-n_messages:] if n_messages > 0 else [],
                "stats": self.stats(rid),
            }

    def history(self, run="active"):
        with self.lock:
            rid = self._resolve(run)
            ev = []
            for t in self.tasks.values():
                if t["run_id"] != rid:
                    continue
                ev.append({"t": norm(t["created_at"]), "kind": "task_created", "seq": None, "ref": t["id"], "data": dict(t)})
                if t["completed_at"]:
                    ev.append({"t": norm(t["completed_at"]), "kind": "task_completed", "seq": None, "ref": t["id"],
                               "data": dict(t)})
            for d in self.dispatches.values():
                if d["run_id"] != rid:
                    continue
                ev.append({"t": norm(d["created_at"]), "kind": "dispatch_started", "seq": None, "ref": d["id"],
                           "data": dict(d)})
                if norm(d["updated_at"]) != d["created_at"]:
                    ev.append({"t": norm(d["updated_at"]), "kind": "dispatch_updated", "seq": None, "ref": d["id"],
                               "data": dict(d)})
            for g in self.gates.values():
                if g["run_id"] != rid:
                    continue
                clean = _public(g)
                ev.append({"t": norm(g["created_at"]), "kind": "gate_created", "seq": None, "ref": g["id"], "data": clean})
                if g["resolved_at"]:
                    ev.append({"t": norm(g["resolved_at"]), "kind": "gate_resolved", "seq": None, "ref": g["id"],
                               "data": clean})
            for m in self.messages:
                if m["run_id"] == rid:
                    ev.append({"t": norm(m["created_at"]), "kind": "message", "seq": m["sequence"], "ref": m["id"],
                               "data": m})
            ev.sort(key=lambda e: (e["t"], e["seq"] if e["seq"] is not None else -1))
            return {"run": self.run_obj(rid), "events": ev}

    def profiles(self, run="active", window=20, configured=None):
        """A Profiles object from the synthetic history above plus the live run."""
        with self.lock:
            rid = self._resolve(run)
            cur = {}
            for d in self.dispatches.values():
                if d["run_id"] != rid:
                    continue
                a = cur.setdefault(d["agent"] or "unknown", {"dispatches": 0, "finished": 0, "failed": 0, "durs": []})
                a["dispatches"] += 1
                failed = d["status"] == "failed" or d["state"] == "stopped"
                if d["completed_at"]:
                    a["finished"] += 1
                    a["failed"] += 1 if failed else 0
                    if not failed:
                        a["durs"].append(_gap(d["dispatched_at"], d["completed_at"]))
            shape = lambda n, f, done, durs: {  # noqa: E731
                "dispatches": n, "finished": done, "failed": f, "failure_rate": round(f / done, 3) if done else None,
                "samples": len(durs), "median_s": _rank(durs, 50), "p95_s": _rank(durs, 95)}
            agents = []
            for name, (n, f, samples, med, p95) in HISTORY_AGENTS.items():
                c = cur.get(name)
                agents.append({"agent": name, "dispatches": n + (c["dispatches"] if c else 0), "finished": samples + f,
                               "failed": f, "failure_rate": round(f / (samples + f), 3), "samples": samples,
                               "median_s": med, "p95_s": p95,
                               "run": shape(c["dispatches"], c["failed"], c["finished"], c["durs"]) if c else None})
            agents.sort(key=lambda r: -r["dispatches"])
            slow = sorted(({"pattern": k, "example": k.capitalize(), "dispatches": n + f, "failed": f, "samples": n,
                            "median_s": med, "p95_s": p95} for k, n, med, p95, f in HISTORY_PATTERNS),
                          key=lambda r: -r["p95_s"])
            history = dict(HISTORY_RUNS)
            limits, derived_from = thresholds.derive(configured or {}, history)
            return {
                "generated_at": ts(), "run": rid, "thresholds": limits, "derived_from": derived_from,
                "window": {"kind": "runs", "runs": window, "included": min(window, history["earlier_runs"] + 1),
                           "from": self.runs[self.r2]["created_at"], "to": self.runs[rid]["created_at"]},
                "agents": agents, "slowest": slow,
                "baselines": {"agent": {k: {"samples": v[2], "p95_s": v[4]} for k, v in HISTORY_AGENTS.items()},
                              "pattern": {k: {"samples": n, "p95_s": p95} for k, n, _m, p95, _f in HISTORY_PATTERNS}},
                "history": history,
            }

    def feed(self, run="all", since=None):
        """An event feed for one SSE client (the board server's ChangeFeed for a database)."""
        return DemoFeed(self, run, since)


class DemoFeed:
    """What changed in the demo since the last poll(), as (event, data) pairs. `run` is "all", "active" or
    a run id. When the demo starts over, the next poll() returns a fresh `hello`, and the page reloads
    its snapshot (as it does when a source's stream is reopened)."""

    def __init__(self, demo, run="all", since=None):
        self.demo = demo
        with demo.lock:
            self.run_id = None if run == "all" else demo._resolve(run)
            self.generation = demo.generation
            self.index = len(demo.log)
            self.backlog = []
            if since is not None:
                self.backlog = [m for m in demo.messages if m["sequence"] > int(since)
                                and (self.run_id is None or m["run_id"] == self.run_id)]
            self.hello = {"cursor": self._cursor()}

    def _cursor(self):
        cur = self.demo.cursor()
        return {k: (v[:19] if isinstance(v, str) else v) for k, v in cur.items()}

    def cursor(self):
        return self.hello["cursor"]

    def poll(self):
        demo = self.demo
        with demo.lock:
            out = [("message", m) for m in self.backlog]
            self.backlog = []
            if demo.generation != self.generation:
                self.generation = demo.generation
                self.index = len(demo.log)
                if self.run_id is not None and self.run_id not in demo.runs:
                    self.run_id = demo._resolve("active")
                return out + [("hello", {"cursor": self._cursor()})]
            batch = demo.log[self.index:]
            self.index = len(demo.log)
        for rid, event, payload in batch:
            if self.run_id is None:
                if event != "stats":  # like the real server: stats only for one focused run
                    out.append((event, payload))
            elif rid == self.run_id or event == "run":
                out.append((event, payload))
        return out

    def close(self):
        pass
