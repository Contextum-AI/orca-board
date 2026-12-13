"""Orca Board server: a read-only view of ~/.orca/orchestration.db.

Runs on Linux, macOS and Windows; see orca_board/paths.py for where the database is looked for.

Implements docs/reference/api.md: /api/snapshot, /api/events (SSE), /api/history, /api/profiles,
/api/health, /api/sources, plus static serving of index.html and /vendor/* from the package's static/ folder.
Standard library only. All SQL lives in board_sql.py; this file has none. There is no endpoint that
writes, and the only call to Orca is its read-only `terminal list` command, cached (terminals.py), for
each run summary's `coordinator_open`. With --source, the same endpoints can also be answered by another board
server (sources.py), on `source=<label>`. With --demo, they answer from a built-in synthetic run
(demo.py) instead of a database.

    orca-board                     # serve on 127.0.0.1:${ORCA_BOARD_PORT:-8510}
    orca-board --once              # print one snapshot (active run) as JSON and exit
    orca-board --demo              # serve a synthetic, moving run; no Orca and no database needed
    orca-board --tui               # live view of every running run in this terminal (Ctrl-C quits)
    python -m orca_board ...       # the same, without the console script
    python3 server.py ...          # the same, from a clone (root shim)
"""

import argparse
import base64
import errno
import hashlib
import json
import mimetypes
import os
import queue
import re
import select
import signal
import socket
import socketserver
import sqlite3
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

from . import __version__, board_sql, demo, paths, redact, service, sources, terminals, thresholds, tui, units

# Static files are found relative to this package, never through the working directory.
HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(HERE, "static")
VENDOR = os.path.join(STATIC, "vendor")
DEFAULT_PORT = 8510
DEMO_ENV = "ORCA_BOARD_DEMO"
DEFAULT_DB = "~/.orca/orchestration.db"  # Orca's default on Linux; see paths.candidates() for every OS
POLL_SECONDS = 1.0
PING_SECONDS = 15.0
DEFAULT_MESSAGES = 200
MAX_MESSAGES = 2000
PROFILE_TTL = 30.0  # seconds a /api/profiles answer is reused (its numbers move slowly)
PROFILE_CACHE_MAX = 32


def db_path():
    """$ORCA_BOARD_DB, else the first place Orca keeps its database on this OS (paths.py)."""
    if os.environ.get("ORCA_BOARD_DB"):
        return os.path.expanduser(os.environ["ORCA_BOARD_DB"])
    return paths.default_db()


def port_from_env():
    return int(os.environ.get("ORCA_BOARD_PORT") or DEFAULT_PORT)


class NotFound(Exception):
    pass


class BadRequest(Exception):
    pass


# --------------------------------------------------------------------------------------------- views

def api_cursor(cur):
    """The public Cursor object (docs/API.md): four fields, timestamps as 'YYYY-MM-DD HH:MM:SS'."""
    return {
        "message_seq": cur["message_seq"],
        "task_ts": cur["task_ts"][:19],
        "dispatch_ts": cur["dispatch_ts"][:19],
        "gate_ts": cur["gate_ts"][:19],
    }


def resolve_run(conn, value):
    """'active' (or empty) -> the active run id; an unknown id raises NotFound."""
    if not value or value == "active":
        return board_sql.active_run_id(conn)
    if board_sql.run(conn, value) is None:
        raise NotFound("unknown run")
    return value


def _live(probe):
    """The live terminal handles from a terminals.Probe (cached), or None when unknown or no probe."""
    return probe.handles() if probe is not None else None


def with_open(run, live):
    """A run summary with `coordinator_open` (terminals.coordinator_open); None passes through."""
    return dict(run, coordinator_open=terminals.coordinator_open(run, live)) if run is not None else None


def snapshot(conn, run_param="active", n_messages=DEFAULT_MESSAGES, probe=None):
    run_id = resolve_run(conn, run_param)
    resolver = board_sql.Resolver(conn)
    cur = board_sql.cursor(conn)
    live = _live(probe)
    found = board_sql.starters(conn)
    focused = with_open(board_sql.run(conn, run_id, found), live) if run_id else None
    return {
        "generated_at": board_sql.now(conn),
        "cursor": api_cursor(cur),
        "runs": [with_open(r, live) for r in board_sql.runs(conn, found)],
        "run": focused,
        "tasks": board_sql.tasks(conn, run_id) if run_id else [],
        "dispatches": board_sql.dispatches(conn, run_id) if run_id else [],
        "gates": board_sql.gates(conn, run_id) if run_id else [],
        "messages": board_sql.messages(conn, run_id, last_n=n_messages, resolver=resolver)
        if run_id else [],
        "stats": board_sql.stats(conn, run_id) if run_id else None,
    }


def _stats_sig(st):
    """Signature of a Stats object without idle_s, which moves every second on its own."""
    if not st:
        return None
    return _sig(dict(st, time={k: v for k, v in st["time"].items() if k != "idle_s"}))


def history(conn, run_param, probe=None):
    if not run_param or run_param == "active":
        run_id = board_sql.active_run_id(conn)
        if run_id is None:
            raise NotFound("unknown run")
    else:
        run_id = resolve_run(conn, run_param)
    return {"run": with_open(board_sql.run(conn, run_id), _live(probe)), "events": board_sql.history(conn, run_id)}


def profiles(conn, run_param, window, configured):
    """GET /api/profiles: agent profiles, slowest task kinds and the health thresholds of one run."""
    run_id = resolve_run(conn, run_param)
    if run_id is None:
        raise NotFound("unknown run")
    configured = configured or {}
    out = board_sql.profiles(conn, run_id, window,
                             min_samples=configured.get("long_running_min_samples",
                                                        thresholds.NAMES["samples"][1]))
    if out is None:
        raise NotFound("unknown run")
    limits, derived_from = thresholds.derive(configured, out["history"])
    return dict({"generated_at": board_sql.now(conn), "run": run_id}, thresholds=limits,
                derived_from=derived_from, **out)


def health(path):
    out = {"ok": True, "db": path, "read_only": True, "schema_ok": False, "missing": []}
    try:
        conn = board_sql.connect(path)
        try:
            out["missing"] = board_sql.missing_columns(conn)
            out["schema_ok"] = not out["missing"]
        finally:
            conn.close()
    except sqlite3.Error as exc:
        out["ok"] = False
        out["error"] = str(exc)
    return out


def source_list(server):
    """GET /api/sources: the board's own database first, then each --source, with its status."""
    h = server.demo.health() if server.demo else health(server.db_path)
    local = {"label": server.sources.local_label, "kind": "local",
             "status": "live" if h["ok"] else "unreachable", "error": None if h["ok"] else h.get("error"),
             "address": None}
    return {"sources": [local] + [r.info() for r in server.sources.remotes]}


def _sig(obj):
    return json.dumps(obj, sort_keys=True, default=str)


class ChangeFeed:
    """Per-SSE-client change tracker. Cursors pick the candidate rows (timestamps at or past the
    cursor, so rows written in the same second are not lost); a per-row signature makes sure each
    change is sent once. Tasks of a changed dispatch are re-checked too, because a task's status can
    move without its timestamps moving. Run summaries carry `coordinator_open` from `probe` (cached), so
    a coordinator terminal that closes changes its run's signature and sends a `run` event."""

    def __init__(self, conn, run_id=None, since=None, probe=None):
        self.conn = conn
        self.run_id = run_id
        self.probe = probe
        self.live = _live(probe)
        cur = board_sql.cursor(conn)
        self.msg_seq = cur["message_seq"] if since is None else int(since)
        self.task_ts = cur["task_ts"]
        self.dispatch_ts = cur["dispatch_ts"]
        self.gate_ts = cur["gate_ts"]
        self.run_ts = cur["run_ts"]
        self.task_sig = {t["id"]: _sig(t) for t in board_sql.tasks(conn, run_id)}
        self.dispatch_sig = {d["id"]: _sig(d) for d in board_sql.dispatches(conn, run_id)}
        self.gate_sig = {g["id"]: _sig(g) for g in board_sql.gates(conn, run_id)}
        self.run_sig = {r["id"]: _sig(with_open(r, self.live)) for r in board_sql.runs(conn)}
        self.stats_sig = _stats_sig(board_sql.stats(conn, run_id)) if run_id else None

    def cursor(self):
        return api_cursor({"message_seq": self.msg_seq, "task_ts": self.task_ts,
                           "dispatch_ts": self.dispatch_ts, "gate_ts": self.gate_ts})

    @staticmethod
    def _changed(rows, sigs):
        out = []
        for obj, _ts in rows:
            s = _sig(obj)
            if sigs.get(obj["id"]) != s:
                sigs[obj["id"]] = s
                out.append(obj)
        return out

    @staticmethod
    def _advance(current, rows):
        return max([current] + [ts for _obj, ts in rows if ts])

    def poll(self):
        """Return a list of (event_name, data) for everything that changed since the last poll."""
        conn = self.conn
        events = []

        msgs = board_sql.messages(conn, self.run_id, after_seq=self.msg_seq)
        for m in msgs:
            events.append(("message", m))
            self.msg_seq = max(self.msg_seq, m["sequence"])

        d_rows = board_sql.dispatches_since(conn, self.run_id, self.dispatch_ts)
        changed_d = self._changed(d_rows, self.dispatch_sig)
        self.dispatch_ts = self._advance(self.dispatch_ts, d_rows)

        t_rows = board_sql.tasks_since(conn, self.run_id, self.task_ts)
        extra_ids = {d["task_id"] for d in changed_d if d.get("task_id")} - {t["id"] for t, _ in t_rows}
        if extra_ids:
            t_rows = t_rows + [(t, None) for t in board_sql.tasks(conn, self.run_id, ids=extra_ids)]
        changed_t = self._changed(t_rows, self.task_sig)
        self.task_ts = self._advance(self.task_ts, t_rows)

        g_rows = board_sql.gates_since(conn, self.run_id, self.gate_ts)
        changed_g = self._changed(g_rows, self.gate_sig)
        self.gate_ts = self._advance(self.gate_ts, g_rows)

        events += [("task", t) for t in changed_t]
        events += [("dispatch", d) for d in changed_d]
        events += [("gate", g) for g in changed_g]

        # Runs: a new run, a moved runs.updated_at, changed counts, or a changed set of live terminals
        # (coordinator_open). There are few runs, and their counts move with every task or dispatch
        # change, so all summaries are compared.
        cur_run_ts = board_sql.cursor(conn)["run_ts"]
        live = _live(self.probe)
        if events or cur_run_ts != self.run_ts or live != self.live:
            self.run_ts, self.live = cur_run_ts, live
            for r in board_sql.runs(conn):
                r = with_open(r, live)
                s = _sig(r)
                if self.run_sig.get(r["id"]) != s:
                    self.run_sig[r["id"]] = s
                    events.append(("run", r))
        # Stats of the focused run: recomputed only when one of its rows changed, sent when they moved.
        if self.run_id and any(name != "run" for name, _ in events):
            st = board_sql.stats(conn, self.run_id)
            s = _stats_sig(st)
            if st and s != self.stats_sig:
                self.stats_sig = s
                events.append(("stats", st))
        return events


# --------------------------------------------------------------------------------------------- security
# Threat model: docs/explanation/security.md.

LOOPBACK_NAMES = ("127.0.0.1", "localhost", "[::1]")
ALLOWED_HOSTS_ENV = "ORCA_BOARD_ALLOWED_HOSTS"
# The only files the server sends: request path -> file under static/. Nothing else is read from disk.
STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/vendor/d3.js": "vendor/d3.js",
}
# The endpoints that take `source=<label>` (--source); /api/sources lists the labels.
API_PATHS = ("/api/health", "/api/snapshot", "/api/history", "/api/profiles", "/api/events")
SAFE_PATH = re.compile(r"/[A-Za-z0-9._/\-]*")  # no %, no backslash, no NUL; ".." is refused separately
MAX_TARGET = 2048  # request path plus query string, in bytes
MAX_SSE_CLIENTS = 16
SOCKET_TIMEOUT = 30.0  # seconds a connection may sit idle (or a write may block) before it is closed
COMMON_HEADERS = (
    ("X-Content-Type-Options", "nosniff"),
    ("Referrer-Policy", "no-referrer"),
    ("Cross-Origin-Opener-Policy", "same-origin"),
    ("Cross-Origin-Resource-Policy", "same-origin"),
    ("X-Frame-Options", "DENY"),
)
# Responses other than the page (JSON, SSE, the d3 file) never need to load or run anything.
DATA_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"


def _hashes(html, tag):
    """CSP source expressions for each inline <tag>…</tag> block of the page."""
    out = []
    for m in re.finditer(r"<%s>(.*?)</%s>" % (tag, tag), html, re.S):
        digest = hashlib.sha256(m.group(1).encode("utf-8")).digest()
        out.append("'sha256-%s'" % base64.b64encode(digest).decode("ascii"))
    return " ".join(out)


def page_csp(path=None):
    """Content-Security-Policy for index.html: nothing external, and only the page's own inline script
    and style blocks (by hash), computed from the file at startup."""
    path = path or os.path.join(STATIC, "index.html")
    try:
        # Bytes, not text mode: text mode turns CRLF into LF on Windows, and the hashes must be of the
        # exact bytes _file() serves.
        with open(path, "rb") as fh:
            html = fh.read().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        html = ""
    return ("default-src 'none'; script-src 'self' %s; style-src 'self' %s; connect-src 'self'; "
            "img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
            % (_hashes(html, "script"), _hashes(html, "style")))


def split_host(value):
    """'Name:port' -> ('name', 'port' or None). IPv6 literals keep their brackets."""
    value = (value or "").strip().lower()
    if value.startswith("["):
        end = value.find("]")
        if end < 0:
            return value, None
        name, rest = value[:end + 1], value[end + 1:]
        return name, (rest[1:] if rest.startswith(":") else None)
    if value.count(":") == 1:
        name, port = value.split(":")
        return name, port
    return value, None


def parse_allowed_hosts(values):
    """Validate --allow-host / ORCA_BOARD_ALLOWED_HOSTS entries ('name' or 'name:port'). Raises ValueError."""
    out = []
    for raw in values:
        for item in str(raw).split(","):
            item = item.strip().lower()
            if not item:
                continue
            name, port = split_host(item)
            if (not name or "*" in item or "/" in item or "@" in item
                    or not re.fullmatch(r"\[[0-9a-f:.]+\]|[a-z0-9.\-_]+", name)
                    or (port is not None and not (port.isdigit() and 0 < int(port) < 65536))):
                raise ValueError("bad host %r: give a host name or name:port, no scheme or wildcard" % item)
            out.append(item)
    return out


class HostPolicy:
    """Which Host header values (and Origins) the server answers. Loopback names count only with the
    server's own port; an extra host without a port is accepted on any port (an SSH tunnel or a proxy may
    use another one), with a port only on that port."""

    def __init__(self, port, extra=()):
        self.exact = {(n, str(port)) for n in LOOPBACK_NAMES}
        self.any_port = set()
        for item in extra:
            name, p = split_host(item)
            if p is None:
                self.any_port.add(name)
            else:
                self.exact.add((name, p))

    def allows(self, host):
        name, port = split_host(host)
        if not name:
            return False
        return name in self.any_port or (name, port) in self.exact

    def allows_origin(self, origin):
        """An Origin header ('http://host[:port]'); 'null' and other schemes are refused."""
        parsed = urlparse(origin or "")
        if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.path not in ("", "/"):
            return False
        name, port = split_host(parsed.netloc)
        if port is None:
            port = "443" if parsed.scheme == "https" else "80"
        return self.allows("%s:%s" % (name, port))


def shown(value, limit=100):
    """A header value made safe to echo in a plain-text body or a log line: printable ASCII only, capped."""
    if value is None:
        return "(none)"
    text = "".join(c if 32 < ord(c) < 127 else "?" for c in str(value))
    return '"%s"' % (text[:limit] + ("..." if len(text) > limit else ""))


def allow_value(value):
    """The --allow-host argument that would admit this Host header, or None when it is not a valid one."""
    try:
        return parse_allowed_hosts([value])[0] if value and "," not in value else None
    except (ValueError, IndexError):
        return None


def refused_host_text(host, port):
    fix = allow_value(host)
    lines = ["Orca Board did not answer: this request was addressed to Host %s." % shown(host),
             "It answers only 127.0.0.1:%d, localhost:%d and [::1]:%d, so that other web pages cannot read "
             "it (DNS rebinding)." % (port, port, port), ""]
    if fix:
        lines += ["If you opened the board through an SSH tunnel on another port, a reverse proxy or a VPN name",
                  "on purpose, restart it with", "", "    orca-board --allow-host %s" % fix, "",
                  "or set ORCA_BOARD_ALLOWED_HOSTS=%s. Only do this for a name you control." % fix, ""]
    else:
        lines += ["Open http://127.0.0.1:%d/ instead." % port]
    lines += ["More: docs/reference/configuration.md (Host check).", ""]
    return "\n".join(lines)


def refused_origin_text(origin, port):
    netloc = urlparse(origin or "").netloc
    fix = allow_value(netloc)
    lines = ["Orca Board did not answer: this API request came from a page at Origin %s," % shown(origin),
             "and the API answers only pages served by the board itself (127.0.0.1:%d, localhost:%d, "
             "[::1]:%d)." % (port, port, port), ""]
    if fix:
        lines += ["If that page is the board, reached through a tunnel, proxy or VPN name, restart it with", "",
                  "    orca-board --allow-host %s" % fix, "",
                  "or set ORCA_BOARD_ALLOWED_HOSTS=%s. Only do this for a name you control." % fix, ""]
    lines += ["More: docs/reference/configuration.md (Host check).", ""]
    return "\n".join(lines)


# --------------------------------------------------------------------------------------------- HTTP
class StreamCount:
    """The open event streams, counted for a one-line stderr note per open and close when ORCA_BOARD_LOG
    is set, so a report of a stream leak comes with numbers."""

    def __init__(self, limit):
        self.limit = limit
        self.open = 0
        self._lock = threading.Lock()

    def change(self, delta, who, what):
        with self._lock:
            self.open += delta
            n = self.open
        if os.environ.get("ORCA_BOARD_LOG"):
            sys.stderr.write("%s - event stream %s (%d of %d open)\n" % (who, what, n, self.limit))
        return n


class Handler(BaseHTTPRequestHandler):
    server: "BoardServer"
    server_version = "OrcaBoard/1"
    protocol_version = "HTTP/1.1"
    timeout = SOCKET_TIMEOUT  # StreamRequestHandler.setup() applies it to the socket
    _csp = DATA_CSP

    def log_message(self, fmt, *args):  # quiet by default; ORCA_BOARD_LOG=1 to log requests
        if os.environ.get("ORCA_BOARD_LOG"):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # -- responses

    def end_headers(self):
        """Every response, errors included, carries the security headers; no CORS headers, ever."""
        for name, value in COMMON_HEADERS:
            self.send_header(name, value)
        self.send_header("Content-Security-Policy", self._csp)
        super().end_headers()

    def _send(self, status, body, ctype, headers=()):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj, headers=()):
        if self.server.redact:
            obj = redact.scrub(obj)
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8", headers)

    def _text(self, status, text, headers=()):
        self._send(status, text.encode("utf-8"), "text/plain; charset=utf-8", headers)

    def _file(self, path):
        try:
            with open(path, "rb") as fh:
                body = fh.read()
        except OSError:
            return self._json(404, {"error": "not found"})
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        if path.endswith(".html"):
            self._csp = self.server.page_csp
        self._send(200, body, ctype)

    # -- request checks

    def _refuse(self):
        """Host, Origin, path and size checks. Sends the refusal and returns True when the request is
        refused; nothing about the data is in a refusal."""
        hosts = self.headers.get_all("Host") or []
        if len(hosts) > 1 or (hosts and not hosts[0].strip()):
            # Two Host headers (proxies may pick either one) or an empty one: never guess which applies.
            self.close_connection = True
            self._text(400, "Orca Board did not answer: the request has %s.\n"
                       % ("%d Host headers; send exactly one" % len(hosts) if len(hosts) > 1
                          else "an empty Host header"), (("Connection", "close"),))
            return True
        host = hosts[0] if hosts else None
        if not self.server.hosts.allows(host):
            # DNS rebinding: a page on another name that resolves to 127.0.0.1.
            self.close_connection = True
            self.server.note_refused("Host", host)
            self._text(421, refused_host_text(host, self.server.server_address[1]),
                       (("Connection", "close"),))
            return True
        if len(self.path) > MAX_TARGET:
            self.close_connection = True
            self._json(414, {"error": "request target too long"}, (("Connection", "close"),))
            return True
        raw_path = self.path.split("?", 1)[0]
        if (not SAFE_PATH.fullmatch(raw_path) or raw_path.startswith("//") or ".." in raw_path):
            self._json(400, {"error": "bad path"})
            return True
        origin = self.headers.get("Origin")
        if raw_path.startswith("/api/") and origin is not None and not self.server.hosts.allows_origin(origin):
            self.server.note_refused("Origin", origin)
            self._text(403, refused_origin_text(origin, self.server.server_address[1]))
            return True
        return False

    # -- routing

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        self._csp = DATA_CSP
        try:
            if self._refuse():
                return None
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return None
        url = urlparse(self.path)
        q = {k: v[-1] for k, v in parse_qs(url.query).items()}
        path = url.path
        try:
            if path in STATIC_FILES:
                return self._file(os.path.join(STATIC, *STATIC_FILES[path].split("/")))
            if path == "/api/sources":
                return self._json(200, source_list(self.server))
            if path in API_PATHS and q.get("source") is not None:
                try:
                    remote = self.server.sources.find(q["source"])
                except KeyError:
                    raise NotFound("unknown source")
                if remote is not None:
                    return self._relay(remote, path, q)
            run_demo = self.server.demo
            if path == "/api/health":
                return self._json(200, run_demo.health() if run_demo else health(self.server.db_path))
            if path == "/api/snapshot":
                n = self._int(q.get("messages"), DEFAULT_MESSAGES, 0, MAX_MESSAGES, "messages")
                if run_demo:
                    return self._json(200, run_demo.snapshot(q.get("run", "active"), n))
                with self._conn() as conn:
                    return self._json(200, snapshot(conn, q.get("run", "active"), n, self.server.terminal_probe))
            if path == "/api/history":
                if run_demo:
                    return self._json(200, run_demo.history(q.get("run")))
                with self._conn() as conn:
                    return self._json(200, history(conn, q.get("run"), self.server.terminal_probe))
            if path == "/api/profiles":
                return self._json(200, self._profiles(q))
            if path == "/api/events":
                return self._events(q)
            return self._json(404, {"error": "not found"})
        except (NotFound, demo.UnknownRun) as exc:
            return self._json(404, {"error": str(exc)})
        except BadRequest as exc:
            return self._json(400, {"error": str(exc)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return None
        except sqlite3.Error as exc:
            return self._json(503, {"error": "database: %s" % exc})

    @staticmethod
    def _int(raw, default, lo, hi, name):
        if raw in (None, ""):
            return default
        try:
            n = int(raw)
        except ValueError:
            raise BadRequest("%s must be an integer" % name)
        return max(lo, min(hi, n))

    def _conn(self):
        return _Closing(board_sql.connect(self.server.db_path, self.server.redact))

    def _profiles(self, q):
        srv = self.server
        window = self._int(q.get("window"), thresholds.window(srv.thresholds), 1,
                           thresholds.NAMES["window"][3], "window")
        if srv.demo:
            return srv.demo.profiles(q.get("run", "active"), window, srv.thresholds)
        with self._conn() as conn:
            run_id = resolve_run(conn, q.get("run", "active"))
            if run_id is None:
                raise NotFound("unknown run")
            key = (run_id, window)
            with srv.profile_lock:
                hit = srv.profile_cache.get(key)
            if hit and time.monotonic() - hit[0] < PROFILE_TTL:
                return hit[1]
            out = profiles(conn, run_id, window, srv.thresholds)
        with srv.profile_lock:
            if len(srv.profile_cache) >= PROFILE_CACHE_MAX:
                srv.profile_cache.clear()
            srv.profile_cache[key] = (time.monotonic(), out)
        return out

    # -- another board server (--source)

    def _relay(self, remote, path, q):
        """Answer an allowlisted GET from a remote source: only the documented parameters are sent on,
        and its JSON answer is passed back (redacted again here unless --no-redact)."""
        try:
            query_string = sources.query_for(path, q)
        except ValueError as exc:
            raise BadRequest(str(exc))
        if path == "/api/events":
            return self._relay_events(remote, query_string)
        try:
            status, data = remote.get(path, query_string)
        except sources.SourceError as exc:
            return self._json(exc.status, {"error": str(exc)})
        return self._json(status, data)

    def _relay_events(self, remote, query_string):
        if self.command == "HEAD":
            return self._send(200, b"", "text/event-stream; charset=utf-8")
        # A relayed stream is one of the 16 like any other, and one source can hold at most 8 of them.
        if not self.server.sse_slots.acquire(blocking=False):
            self.close_connection = True
            return self._json(503, {"error": "too many event streams"},
                              (("Retry-After", "10"), ("Connection", "close")))
        self.server.stream_count.change(1, self.address_string(), "opened, source %s" % remote.label)
        try:
            if not remote.streams.acquire(blocking=False):
                self.close_connection = True
                return self._json(503, {"error": "too many event streams for source %s" % remote.label},
                                  (("Retry-After", "10"), ("Connection", "close")))
            try:
                self._relay_stream(remote, dict(parse_qs(query_string)))
            finally:
                remote.streams.release()
        finally:
            self.server.sse_slots.release()
            self.server.stream_count.change(-1, self.address_string(), "closed, source %s" % remote.label)

    def _wait_or_gone(self, seconds):
        """Sleep up to `seconds`, pinging the client; False when the client left or the server stops."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if self.server.stopping.is_set() or self._client_gone():
                return False
            self.wfile.write(b": ping\n\n")
            self.wfile.flush()
            self.server.stopping.wait(min(POLL_SECONDS, max(0.0, end - time.monotonic())))
        return not self.server.stopping.is_set()

    def _reopen(self, remote, params, last_seq):
        """The source's stream dropped: reopen it from the last message seen, a few times. Returns the
        new reader, or None (gave up, the run is gone, or the client left)."""
        if last_seq is not None:
            params = dict(params, since=[str(last_seq)])
        query_string = urlencode({k: v[-1] for k, v in params.items()})
        for delay in sources.RECONNECT_DELAYS:
            if not self._wait_or_gone(delay):
                return None
            try:
                opened = remote.open_stream(query_string)
            except sources.SourceError:
                continue
            return None if isinstance(opened, tuple) else opened
        remote.failed(remote.error or "event stream ended")
        return None

    def _relay_stream(self, remote, params):
        try:
            opened = remote.open_stream(urlencode({k: v[-1] for k, v in params.items()}))
        except sources.SourceError as exc:
            return self._json(exc.status, {"error": str(exc)})
        if isinstance(opened, tuple):  # e.g. 404 unknown run, or 503 from the source
            return self._json(*opened)
        reader = opened
        last_seq = int(params["since"][-1]) if params.get("since") else None
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.close_connection = True
            self.wfile.flush()
            last_ping = time.monotonic()
            while reader is not None and not self.server.stopping.is_set():
                if self._client_gone():
                    break
                try:
                    item = reader.items.get(timeout=POLL_SECONDS)
                except queue.Empty:
                    item = None
                if item is not None and item[0] == "end":
                    reader.close()
                    remote.failed(item[1], "reconnecting")
                    # After a reopen the source sends a new `hello`; the page then reloads the
                    # snapshot, so rows that changed while the stream was down are caught up.
                    reader = self._reopen(remote, params, last_seq)
                    last_ping = time.monotonic()
                    continue
                if item is not None:
                    _kind, name, data = item
                    try:
                        obj = json.loads(data)
                    except ValueError:
                        obj = None
                    if name in sources.SSE_EVENTS and obj is not None:  # anything else is dropped
                        if name == "hello" and isinstance(obj, dict):
                            seq = (obj.get("cursor") or {}).get("message_seq")
                            last_seq = seq if isinstance(seq, int) else last_seq
                        elif name == "message" and isinstance(obj, dict) and isinstance(obj.get("sequence"), int):
                            last_seq = max(last_seq or 0, obj["sequence"])
                        self._event(name, obj)
                if time.monotonic() - last_ping >= PING_SECONDS:
                    self.wfile.write(b": ping\n\n")
                    last_ping = time.monotonic()
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            pass
        finally:
            if reader is not None:
                reader.close()

    # -- SSE

    def _client_gone(self):
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            if readable:
                return self.connection.recv(1, socket.MSG_PEEK) == b""
        except OSError:
            return True
        return False

    def _event(self, name, data):
        if self.server.redact:
            data = redact.scrub(data)
        payload = json.dumps(data, ensure_ascii=False)
        self.wfile.write(("event: %s\ndata: %s\n\n" % (name, payload)).encode("utf-8"))

    def _events(self, q):
        run_param = q.get("run") or "all"
        since = q.get("since")
        if since not in (None, ""):
            try:
                since = int(since)
            except ValueError:
                raise BadRequest("since must be an integer")
        else:
            since = None
        if self.command == "HEAD":  # a HEAD has no body; do not hold the SSE loop open
            return self._send(200, b"", "text/event-stream; charset=utf-8")
        if not self.server.sse_slots.acquire(blocking=False):
            self.close_connection = True
            return self._json(503, {"error": "too many event streams"},
                              (("Retry-After", "10"), ("Connection", "close")))
        self.server.stream_count.change(1, self.address_string(), "opened")
        try:
            self._stream(run_param, since)
        finally:
            self.server.sse_slots.release()
            self.server.stream_count.change(-1, self.address_string(), "closed")

    def _stream(self, run_param, since):
        if self.server.demo:
            conn = None
            feed = self.server.demo.feed(run_param, since)  # raises UnknownRun before any header
        else:
            conn = board_sql.connect(self.server.db_path, self.server.redact)  # this client's own connection
        try:
            if conn is not None:
                run_id = None if run_param == "all" else resolve_run(conn, run_param)
                feed = ChangeFeed(conn, run_id, since, self.server.terminal_probe)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.close_connection = True
            self._event("hello", {"cursor": feed.cursor()})
            self.wfile.flush()
            last_ping = time.monotonic()
            while not self.server.stopping.is_set():
                if self._client_gone():
                    break
                try:
                    events = feed.poll()
                except sqlite3.Error:
                    events = []  # e.g. database briefly locked during a checkpoint; retry next tick
                for name, data in events:
                    self._event(name, data)
                if time.monotonic() - last_ping >= PING_SECONDS:
                    self.wfile.write(b": ping\n\n")
                    last_ping = time.monotonic()
                self.wfile.flush()
                self.server.stopping.wait(POLL_SECONDS)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            pass  # TimeoutError: the client stopped reading for SOCKET_TIMEOUT seconds
        finally:
            if conn is not None:
                conn.close()


class _Closing:
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self.conn

    def __exit__(self, *exc):
        self.conn.close()
        return False


WINDOWS = sys.platform == "win32"


def _exclusive_bind(sock):
    """Socket options before bind(). POSIX: SO_REUSEADDR, so a port in TIME_WAIT after a restart is
    free. Windows: SO_REUSEADDR there lets a second process bind a port that is already in use, so
    it is never set; SO_EXCLUSIVEADDRUSE keeps other processes from binding the board's port."""
    if WINDOWS:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    else:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)


class BoardServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False  # set per OS in server_bind()

    def __init__(self, addr, db, handler=Handler, allowed_hosts=(), redact=True,
                 max_sse=MAX_SSE_CLIENTS, board_sources=None, health_thresholds=None, demo_run=None,
                 terminal_probe=None):
        self.db_path = db
        self.terminal_probe = terminal_probe  # a terminals.Probe for coordinator_open; None: always null
        self.demo = demo_run  # a demo.DemoRun: the API answers from it, and `db` is never opened
        self.thresholds = dict(health_thresholds or {})
        self.profile_cache = {}
        self.profile_lock = threading.Lock()
        self.sources = board_sources if board_sources is not None else sources.Sources()
        self.stopping = threading.Event()
        self.redact = redact
        self.sse_slots = threading.BoundedSemaphore(max_sse)
        self.stream_count = StreamCount(max_sse)
        self.page_csp = page_csp()
        super().__init__(addr, handler)
        self.hosts = HostPolicy(self.server_address[1], allowed_hosts)
        self._refused = set()
        self._refused_lock = threading.Lock()
        self.sources.start_probing(self.stopping)
        if self.demo is not None:
            self.demo.start(self.stopping)

    def note_refused(self, kind, value):
        """One stderr line the first time each unknown Host or Origin is refused (at most 100 kept)."""
        key = (kind, shown(value))
        with self._refused_lock:
            if key in self._refused or len(self._refused) >= 100:
                return
            self._refused.add(key)
        hint = (" (if that is your tunnel, proxy or VPN name, start with --allow-host %s)" % allow_value(value)
                if kind == "Host" and allow_value(value) else "")
        try:
            sys.stderr.write("orca-board: refused a request for %s %s%s\n" % (kind, key[1], hint))
        except (OSError, ValueError, AttributeError):
            pass

    def server_bind(self):
        """Bind like HTTPServer.server_bind(), minus its socket.getfqdn(host): that reverse DNS lookup
        of 127.0.0.1 can stall for many seconds (macOS CI runners: about 17 s per server), and the
        name is only used for CGI. The board binds a fixed loopback address, so the address is the name."""
        _exclusive_bind(self.socket)
        socketserver.TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port

    def shutdown(self):
        self.stopping.set()
        super().shutdown()


# bind() errors that mean "someone else has this port": EADDRINUSE everywhere; on Windows also
# WSAEADDRINUSE (10048) and WSAEACCES (10013, e.g. a port in a range Windows reserved).
ADDR_IN_USE = {errno.EADDRINUSE, getattr(errno, "WSAEADDRINUSE", 10048)}
ADDR_REFUSED = {errno.EACCES, getattr(errno, "WSAEACCES", 10013)}


def port_in_use(host, port):
    """True when `port` on `host` is taken: something answers there, or a bind with the board's own
    socket options fails."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        if s.connect_ex((host, port)) == 0:
            return True
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        _exclusive_bind(s)  # as BoardServer does
        try:
            s.bind((host, port))
        except OSError:
            return True
    return False


def _stop_on_signals():
    """Make SIGTERM (systemd, launchd, `kill`) and, on Windows, SIGBREAK (Ctrl+Break) end
    serve_forever() the way Ctrl+C does, so the socket is closed cleanly. Windows has no real
    SIGTERM delivery (TerminateProcess cannot be caught); registering it there is harmless.
    Signal handlers can only be set from the main thread; elsewhere (tests) this does nothing."""
    if threading.current_thread() is not threading.main_thread():
        return

    def _raise(_signum, _frame):
        raise KeyboardInterrupt

    for name in ("SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            try:
                signal.signal(getattr(signal, name), _raise)
            except (OSError, ValueError):
                pass


# --------------------------------------------------------------------------------------------- startup

HOST = "127.0.0.1"  # loopback only, by design: the board has no authentication


def not_found_message(path, searched=None):
    """The 'database not found' text. With `searched` (the default was used), it lists every place
    that was looked in, because the macOS and Windows locations are not confirmed on a real install."""
    msg = "orca-board: database not found: %s (use --db or set ORCA_BOARD_DB)\n" % path
    if searched:
        msg += ("orca-board: looked for Orca's orchestration.db in:\n"
                + "".join("  %s\n" % p for p in searched)
                + "orca-board: if Orca keeps it elsewhere on this system, pass --db PATH\n")
    return msg


def open_checked(path, searched=None, redacted=True):
    """Open the database read-only and warn about missing columns. Returns (conn, None) or
    (None, exit_status) after printing one clear line (plus the searched places, if any)."""
    if not os.path.exists(path):
        sys.stderr.write(not_found_message(path, searched))
        return None, 1
    try:
        conn = board_sql.connect(path, redacted)
        missing = board_sql.missing_columns(conn)
    except sqlite3.Error as exc:  # QA F5: one clear line instead of a traceback
        sys.stderr.write("orca-board: cannot read database %s: %s\n" % (path, exc))
        return None, 1
    if missing:
        sys.stderr.write("orca-board: warning: schema is missing %s\n" % ", ".join(missing))
    return conn, None


def _reconfigure(stream, **kw):
    """TextIOWrapper.reconfigure() when the stream has it (a test may swap in a StringIO)."""
    if hasattr(stream, "reconfigure"):
        try:
            stream.reconfigure(**kw)
        except (ValueError, OSError):
            pass


def _usable_stdio():
    """Under pythonw.exe (the Windows task) there is no console: sys.stdout and sys.stderr are None,
    and every write would fail. Send them to the null device instead."""
    for name in ("stdout", "stderr"):
        if getattr(sys, name) is None:
            setattr(sys, name, open(os.devnull, "w", encoding="utf-8"))


def print_once(conn, run_param, redacted=True):
    """`--once`: print one snapshot as JSON (redacted like the API unless `redacted` is False)."""
    try:
        snap = snapshot(conn, run_param)
        if redacted:
            snap = redact.scrub(snap)
    except NotFound as exc:
        sys.stderr.write("orca-board: %s: %s\n" % (exc, run_param))
        return 1
    # JSON is UTF-8. A pipe on Windows defaults to the ANSI code page, which cannot hold every
    # character a message may contain.
    _reconfigure(sys.stdout, encoding="utf-8")
    try:
        sys.stdout.write(json.dumps(snap, ensure_ascii=False, indent=1) + "\n")
        sys.stdout.flush()
    except OSError as exc:  # e.g. `--once | head`; Windows reports a closed pipe as EINVAL
        if not (isinstance(exc, BrokenPipeError) or (WINDOWS and exc.errno == errno.EINVAL)):
            raise
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
    return 0


def serve(path, port, host=HOST, allowed_hosts=(), redacted=True, board_sources=None, health_thresholds=None,
          demo_run=None, terminal_probe=None):
    """Serve the board until interrupted. Returns the exit status. With `demo_run`, `path` is not used."""
    if port_in_use(host, port):
        sys.stderr.write("orca-board: port %d on %s is already in use; use --port or set "
                         "ORCA_BOARD_PORT to a free port\n" % (port, host))
        return 2
    try:
        httpd = BoardServer((host, port), path, allowed_hosts=allowed_hosts, redact=redacted,
                            board_sources=board_sources, health_thresholds=health_thresholds, demo_run=demo_run,
                            terminal_probe=terminal_probe)
    except OSError as exc:
        codes = {exc.errno, getattr(exc, "winerror", None)}
        if codes & ADDR_IN_USE:
            sys.stderr.write("orca-board: port %d on %s is already in use\n" % (port, host))
            return 2
        if codes & ADDR_REFUSED:
            sys.stderr.write("orca-board: not allowed to use port %d on %s (reserved or privileged); "
                             "use --port\n" % (port, host))
            return 2
        raise
    if demo_run is not None:
        sys.stderr.write("orca-board: serving http://%s:%d/ (synthetic data, no database)\n" % (host, port))
    else:
        sys.stderr.write("orca-board: serving http://%s:%d/ (db %s, read-only)\n" % (host, port, path))
    if allowed_hosts:
        sys.stderr.write("orca-board: also answering Host: %s\n" % ", ".join(allowed_hosts))
    if httpd.sources.remotes:
        sys.stderr.write("orca-board: sources: %s (this database), %s\n" % (
            httpd.sources.local_label, ", ".join("%s (%s)" % (r.label, r.origin) for r in httpd.sources.remotes)))
    if not redacted:
        sys.stderr.write("orca-board: WARNING: --no-redact: tokens and passwords in Orca data are shown "
                         "and sent over the API as they are\n")
    _stop_on_signals()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.stopping.set()
        httpd.server_close()
    return 0


# --------------------------------------------------------------------------------------------- CLI

def build_parser():
    ap = argparse.ArgumentParser(
        prog="orca-board",
        description="Orca Board: read-only live view of Orca orchestration, served on 127.0.0.1.")
    ap.add_argument("--port", type=int, default=None,
                    help="port on 127.0.0.1 (default: $ORCA_BOARD_PORT or %d)" % DEFAULT_PORT)
    ap.add_argument("--db", default=None,
                    help="path to orchestration.db (default: $ORCA_BOARD_DB, else the first that "
                         "exists of: %s)" % ", ".join(paths.candidates()).replace("%", "%%"))
    ap.add_argument("--demo", action="store_true",
                    help="serve a built-in synthetic run that keeps moving, to try the board without Orca; reads "
                         "no database (also $%s=1); not with --db or --source" % DEMO_ENV)
    ap.add_argument("--once", action="store_true", help="print one snapshot as JSON and exit")
    ap.add_argument("--run", default="active", help="run id for --once (default: active)")
    ap.add_argument("--tui", action="store_true",
                    help="show every live run, its workers, waiting gates and latest messages in this terminal, "
                         "redrawn every --interval seconds, instead of serving; Ctrl-C quits. Piped, it prints "
                         "one frame without colour")
    ap.add_argument("--interval", type=float, default=2.0, metavar="SECONDS",
                    help="refresh interval for --tui (default: 2, at least 0.5)")
    services = ap.add_mutually_exclusive_group()
    services.add_argument("--print-systemd-unit", action="store_true",
                          help="Linux: print a systemd user unit that starts this executable, and exit")
    services.add_argument("--print-launchd-plist", action="store_true",
                          help="macOS: print a LaunchAgent plist (for ~/Library/LaunchAgents), and exit")
    services.add_argument("--print-windows-task", action="store_true",
                          help="Windows: print a schtasks command that starts the board at logon, "
                               "and exit")
    ap.add_argument("--allow-host", action="append", default=[], metavar="HOST",
                    help="also answer requests for this Host (name or name:port), e.g. for an SSH tunnel on "
                         "another port or a VPN name; repeatable; adds to $%s (comma-separated)"
                         % ALLOWED_HOSTS_ENV)
    ap.add_argument("--source", action="append", default=[], metavar="LABEL=URL",
                    help="also show another orca-board server, e.g. Remote=https://board.example.ts.net; URL is "
                         "http://127.0.0.1:<port> (or localhost, [::1]) or https://<host name>[:port], no path; "
                         "repeatable; adds to $%s (comma- or newline-separated)" % sources.SOURCES_ENV)
    ap.add_argument("--label", default=None,
                    help="name of this board's own database next to its sources (default: $%s or %r)"
                         % (sources.LABEL_ENV, sources.DEFAULT_LABEL))
    ap.add_argument("--threshold", action="append", default=[], metavar="NAME=VALUE",
                    help="a health threshold the page flags against: stalled, gate_wait (seconds, or with "
                         "s/m/h/d), retries, fanout, depth, samples, window (counts); repeatable; adds to $%s "
                         "(comma-separated); see docs/reference/configuration.md" % thresholds.ENV)
    ap.add_argument("--no-redact", action="store_true",
                    help="show secrets found in Orca data (tokens, keys, passwords) instead of masking them")
    ap.add_argument("--version", action="version", version="orca-board " + __version__)
    return ap


def _tui(fetch, fetch_profiles, args, source):
    """`--tui`: tui.run over a snapshot and a profiles reader, redacted like the API unless --no-redact."""
    if args.interval < 0.5:
        sys.stderr.write("orca-board: --interval must be at least 0.5 seconds\n")
        return 2
    _reconfigure(sys.stdout, encoding="utf-8")
    reader = tui.Reader(fetch, fetch_profiles, None if args.no_redact else redact.scrub)
    return tui.run(reader, interval=args.interval, source=source)


def demo_from_env():
    return os.environ.get(DEMO_ENV, "").strip().lower() in ("1", "true", "yes", "on")


def main_demo(args):
    """`--demo` (or ORCA_BOARD_DEMO=1): the board on a built-in synthetic run. No database is looked
    for or opened, and no other source is read; $ORCA_BOARD_DB and $ORCA_BOARD_SOURCES are ignored."""
    clash = [flag for flag, given in (("--db", args.db), ("--source", args.source),
                                      ("--print-systemd-unit", args.print_systemd_unit),
                                      ("--print-launchd-plist", args.print_launchd_plist),
                                      ("--print-windows-task", args.print_windows_task)) if given]
    if clash:
        sys.stderr.write("orca-board: --demo serves synthetic data only and reads no database or source; "
                         "it cannot be combined with %s. Drop %s, or start without --demo (and unset %s) "
                         "to read Orca.\n" % (", ".join(clash), "it" if len(clash) == 1 else "them", DEMO_ENV))
        return 2
    try:
        port = args.port if args.port is not None else port_from_env()
    except ValueError:
        sys.stderr.write("orca-board: ORCA_BOARD_PORT must be an integer\n")
        return 2
    if not 0 < port < 65536:
        sys.stderr.write("orca-board: port must be between 1 and 65535\n")
        return 2
    try:
        allowed = parse_allowed_hosts([os.environ.get(ALLOWED_HOSTS_ENV, "")] + args.allow_host)
        label = sources.parse_label(args.label if args.label is not None else "Demo")
        limits = thresholds.parse([os.environ.get(thresholds.ENV, "")] + args.threshold)
    except ValueError as exc:
        sys.stderr.write("orca-board: %s\n" % exc)
        return 2
    run = demo.DemoRun("Demo")
    if args.tui:
        stopping = threading.Event()
        run.start(stopping)
        try:
            return _tui(run.snapshot, lambda rp: run.profiles(rp, thresholds.window(limits), limits),
                        args, "demo data")
        finally:
            stopping.set()
    if args.once:
        _reconfigure(sys.stdout, encoding="utf-8")
        try:
            snap = run.snapshot(args.run)
        except demo.UnknownRun as exc:
            sys.stderr.write("orca-board: %s: %s\n" % (exc, args.run))
            return 1
        sys.stdout.write(json.dumps(redact.scrub(snap) if not args.no_redact else snap,
                                    ensure_ascii=False, indent=1) + "\n")
        return 0
    return serve(None, port, allowed_hosts=allowed, redacted=not args.no_redact,
                 board_sources=sources.Sources(label, []), health_thresholds=limits, demo_run=run)


def main(argv=None):
    """Entry point of the `orca-board` command, `python -m orca_board` and the root server.py."""
    _usable_stdio()
    args = build_parser().parse_args(argv)
    printers = args.print_systemd_unit or args.print_launchd_plist or args.print_windows_task
    if args.demo or (demo_from_env() and not printers):
        return main_demo(args)
    path = os.path.expanduser(args.db) if args.db else db_path()
    explicit = bool(args.db or os.environ.get("ORCA_BOARD_DB"))
    try:
        port = args.port if args.port is not None else port_from_env()
    except ValueError:
        sys.stderr.write("orca-board: ORCA_BOARD_PORT must be an integer\n")
        return 2
    if not 0 < port < 65536:
        sys.stderr.write("orca-board: port must be between 1 and 65535\n")
        return 2

    try:
        allowed = parse_allowed_hosts([os.environ.get(ALLOWED_HOSTS_ENV, "")] + args.allow_host)
    except ValueError as exc:
        sys.stderr.write("orca-board: %s\n" % exc)
        return 2

    try:
        label = sources.parse_label(args.label if args.label is not None
                                    else os.environ.get(sources.LABEL_ENV) or sources.DEFAULT_LABEL)
        remotes = sources.parse_sources([os.environ.get(sources.SOURCES_ENV, "")] + args.source,
                                        local_label=label, own_port=port)
    except ValueError as exc:
        sys.stderr.write("orca-board: %s\n" % exc)
        return 2
    try:
        limits = thresholds.parse([os.environ.get(thresholds.ENV, "")] + args.threshold)
    except ValueError as exc:
        sys.stderr.write("orca-board: %s\n" % exc)
        return 2

    # What a service needs to start the board with the same sources (None when there are none).
    extra = {"label": label if (remotes or label != sources.DEFAULT_LABEL) else None, "sources": remotes}

    if args.print_systemd_unit or args.print_launchd_plist or args.print_windows_task:
        if args.print_systemd_unit:
            text = units.systemd_unit(port, path, **extra)
        elif args.print_launchd_plist:
            text = service.launchd_plist(port, path, **extra)
        else:
            text = service.windows_task(port, path, **extra)
        if not args.print_windows_task:
            # A unit or plist is read on Linux or macOS: keep LF line ends even when printed on Windows.
            _reconfigure(sys.stdout, newline="\n")
        sys.stdout.write(text)
        return 0

    conn, status = open_checked(path, None if explicit else paths.candidates(), not args.no_redact)
    if conn is None:
        return status
    try:
        if args.once:
            return print_once(conn, args.run, redacted=not args.no_redact)
        if args.tui:
            if remotes:
                sys.stderr.write("orca-board: --tui reads this machine's database only; --source is ignored\n")
            probe = terminals.Probe()
            return _tui(lambda rp, n: snapshot(conn, rp, n, probe),
                        lambda rp: profiles(conn, rp, thresholds.window(limits), limits), args, label)
    finally:
        conn.close()
    return serve(path, port, allowed_hosts=allowed, redacted=not args.no_redact,
                 board_sources=sources.Sources(label, remotes), health_thresholds=limits,
                 terminal_probe=terminals.Probe())


if __name__ == "__main__":
    sys.exit(main())
