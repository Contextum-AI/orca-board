"""Tests for board sources (`orca-board --source LABEL=URL`, orca_board/sources.py).

A board server here reads another board server for the page. The remote side is either a real board
server on the synthetic database or a small fake board (FakeBoard) whose answers the test controls:
slow, down, a stream that drops, a secret it did not redact. Nothing here uses port 8510.
"""

import http.client
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from orca_board import server, service, sources, units  # noqa: E402
from tests import fixture_db as F  # noqa: E402

SKIP_SYSTEMD = unittest.skipIf(sys.platform == "win32", "systemd units are Linux-only")


def free_port():
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def get(port, path, timeout=10):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        conn.request("GET", path)
        resp = conn.getresponse()
        body = resp.read()
        try:
            return resp.status, json.loads(body.decode("utf-8"))
        except ValueError:
            return resp.status, body.decode("utf-8", "replace")
    finally:
        conn.close()


class FakeBoard:
    """A stand-in board server on 127.0.0.1: records every request and answers what the test set."""

    def __init__(self):
        self.requests = []
        self.delay = 0.0
        self.streams = []  # one list of SSE text chunks per expected /api/events connection
        self.snapshot = {"runs": [{"id": "run_r"}], "run": {"id": "run_r"}, "tasks": [], "dispatches": [],
                         "gates": [], "messages": [], "stats": None}
        board = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                board.requests.append((self.command, self.path, dict(self.headers)))
                if board.delay:
                    time.sleep(board.delay)
                path = self.path.split("?", 1)[0]
                if path == "/api/events":
                    chunks = board.streams.pop(0) if board.streams else None
                    if chunks is None:
                        return self._json(503, {"error": "too many event streams"})
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    for chunk in chunks:
                        if isinstance(chunk, float):
                            time.sleep(chunk)
                            continue
                        self.wfile.write(chunk.encode("utf-8"))
                        self.wfile.flush()
                    self.close_connection = True
                    return None
                if path == "/api/snapshot":
                    return self._json(200, board.snapshot)
                if path == "/api/health":
                    return self._json(200, {"ok": True, "schema_ok": True, "missing": []})
                if path == "/api/history":
                    return self._json(404, {"error": "unknown run"})
                if path == "/api/profiles":
                    return self._json(200, {"run": "run_x", "agents": [], "thresholds": {"stalled_s": 120}})
                return self._json(404, {"error": "not found"})

            def _json(self, status, obj):
                body = json.dumps(obj).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        class Quiet(ThreadingHTTPServer):
            def handle_error(self, request, client_address):
                pass  # a client that gave up on a slow answer (the timeout tests) is expected

        self.httpd = Quiet(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.origin = "http://127.0.0.1:%d" % self.port
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def paths(self):
        return [p for _m, p, _h in self.requests if not p.startswith("/api/health")]

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class Board:
    """A real BoardServer on the fixture database with the given remote sources."""

    def __init__(self, db, remotes, label=sources.DEFAULT_LABEL, **remote_kw):
        self.sources = sources.Sources(label, remotes, **remote_kw)
        self.httpd = server.BoardServer(("127.0.0.1", 0), db, board_sources=self.sources)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def setUpModule():
    global TMP, DB
    TMP = tempfile.mkdtemp(prefix="orca-board-sources-")
    DB = os.path.join(TMP, "fixture.db")
    F.build(DB)


# --------------------------------------------------------------------------------------------- parsing

class ParseTests(unittest.TestCase):

    def test_allowed_addresses_and_their_origin(self):
        for given, origin in [
            ("http://127.0.0.1:8511", "http://127.0.0.1:8511"),
            ("http://localhost:9000/", "http://localhost:9000"),
            ("http://[::1]:8510", "http://[::1]:8510"),
            ("https://board.example.ts.net", "https://board.example.ts.net"),
            ("https://Board.Example.ts.net:8510", "https://board.example.ts.net:8510"),
            ("https://board.example.ts.net:443/", "https://board.example.ts.net"),
        ]:
            self.assertEqual(sources.board_origin(given), origin, given)

    def test_refused_addresses(self):
        for bad in ["http://board.example.ts.net:8510",   # plain http off the machine
                    "http://10.0.0.5:8510", "https://10.0.0.5", "https://[fd00::1]",  # IP addresses
                    "https://board.example.ts.net/api", "https://board.example.ts.net/?x=1",
                    "https://board.example.ts.net#x", "https://user:pw@board.example.ts.net",
                    "https://user@board.example.ts.net", "file:///etc/passwd", "ftp://board.example",
                    "https://bad_host.example", "https://-x.example", "https://board.example.ts.net:99999",
                    "http://127.0.0.1:8510\\@evil.example", "", "   ", "https://"]:
            self.assertIsNone(sources.board_origin(bad), bad)

    def test_parse_sources(self):
        got = sources.parse_sources(["Remote=https://board.example.ts.net, Lab = http://127.0.0.1:8521",
                                     "Tunnel=http://localhost:8511\n"])
        self.assertEqual(got, [("Remote", "https://board.example.ts.net"), ("Lab", "http://127.0.0.1:8521"),
                               ("Tunnel", "http://localhost:8511")])
        self.assertEqual(sources.parse_sources(["", " , "]), [])

    def test_parse_refusals_say_why(self):
        cases = [
            (["https://board.example.ts.net"], "LABEL=URL"),
            (["=https://board.example.ts.net"], "LABEL=URL"),
            (["Remote=http://board.example.ts.net"], "address not allowed"),
            (["Re/mote=https://board.example.ts.net"], "bad source label"),
            (["Remote=https://a.example", "remote=https://b.example"], "used twice"),
            (["This machine=https://a.example"], "used twice"),
            (["S%d=https://s%d.example" % (i, i) for i in range(9)], "at most 8"),
        ]
        for values, why in cases:
            with self.assertRaises(ValueError) as ctx:
                sources.parse_sources(values)
            self.assertIn(why, str(ctx.exception), values)
        with self.assertRaises(ValueError) as ctx:
            sources.parse_sources(["Me=http://127.0.0.1:8530"], own_port=8530)
        self.assertIn("this board itself", str(ctx.exception))

    def test_refusals_never_repeat_the_address(self):
        """It may hold a password or a token; a part of it, too, wherever the entry splits at a '='."""
        secret = "hunter2" * 2
        for url in ("https://ada:%s@board.example.com" % secret, "https://board.example.com/?token=%s" % secret,
                    "https://%s.example.com/path" % secret, "http://10.0.0.5/%s" % secret, secret):
            for entry in (url, "Remote=" + url, "=" + url):
                with self.assertRaises(ValueError) as ctx:
                    sources.parse_sources([entry])
                self.assertNotIn("hunter", str(ctx.exception), entry)
                self.assertNotIn("ada", str(ctx.exception), entry)
        with self.assertRaises(ValueError) as ctx:
            sources.parse_sources(["A=https://a.example, https://ada:%s@b.example/?x=y" % secret])
        self.assertRegex(str(ctx.exception), r"^bad source label \(source 2\): use ")
        out = subprocess.run([sys.executable, "-m", "orca_board", "--source", "Remote=https://ada:%s@b.example" % secret],
                             cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 2)
        self.assertIn("source Remote: address not allowed; ", out.stderr)
        self.assertNotIn("hunter", out.stderr + out.stdout)

    def test_labels(self):
        self.assertEqual(sources.parse_label("  Build   server "), "Build server")
        for bad in ["", "x" * 41, "a<b", "a&b", "ä", "a=b", "a,b", "a~b"]:
            with self.assertRaises(ValueError, msg=bad):
                sources.parse_label(bad)

    def test_cli_refuses_bad_sources_with_exit_status_2(self):
        for argv, env in [(["--source", "Remote=http://board.example.ts.net"], {}),
                          (["--label", "a/b"], {}),
                          ([], {sources.SOURCES_ENV: "Remote=https://x.example/path"}),
                          ([], {sources.LABEL_ENV: "<b>"}),
                          (["--port", "8532", "--source", "Me=http://127.0.0.1:8532"], {})]:
            err = []
            with mock.patch.dict(os.environ, env), \
                    mock.patch.object(sys, "stderr", new=_Collect(err)), \
                    mock.patch.object(server, "serve", side_effect=AssertionError("must not serve")):
                status = server.main(argv + ["--db", DB])
            self.assertEqual(status, 2, (argv, env))
            self.assertTrue("".join(err).startswith("orca-board: "), err)
            self.assertNotIn("Traceback", "".join(err))

    def test_env_and_flags_are_combined(self):
        seen = {}
        with mock.patch.dict(os.environ, {sources.SOURCES_ENV: "A=https://a.example\nB=https://b.example",
                                          sources.LABEL_ENV: "Desk"}), \
                mock.patch.object(server, "serve", side_effect=lambda *a, **kw: seen.update(kw) or 0):
            self.assertEqual(server.main(["--db", DB, "--source", "C=http://127.0.0.1:8521"]), 0)
        board_sources = seen["board_sources"]
        self.assertEqual(board_sources.local_label, "Desk")
        self.assertEqual([r.label for r in board_sources.remotes], ["A", "B", "C"])


class _Collect:
    def __init__(self, out):
        self.out = out

    def write(self, text):
        self.out.append(text)

    def flush(self):
        pass


# --------------------------------------------------------------------------------------------- allowlist

class AllowlistTests(unittest.TestCase):

    def test_matches_the_plugin_relay(self):
        """orca-panel/src/relay.ts allows what this server forwards, plus `source` and /api/sources."""
        with open(os.path.join(ROOT, "orca-panel", "src", "relay.ts"), encoding="utf-8") as fh:
            ts = fh.read()
        consts = dict(re.findall(r"^const (RUN|INT|LABEL) = /(.+)/$", ts, re.M))
        self.assertEqual(consts, {"RUN": sources.RUN, "INT": sources.INT, "LABEL": sources.LABEL})
        block = re.search(r"GET_ENDPOINTS[^=]*= \{\n(.*?)\n\}", ts, re.S).group(1)
        relay = {}
        for path, params in re.findall(r"'(/api/[a-z]+)': \{([^}]*)\}", block):
            relay[path] = dict(re.findall(r"(\w+): (RUN|INT|LABEL)", params))
        named = {sources.RUN: "RUN", sources.INT: "INT", sources.LABEL: "LABEL"}
        expected = {p: dict({k: named[v] for k, v in params.items()}, source="LABEL")
                    for p, params in sources.FORWARD_GET.items()}
        expected["/api/sources"] = {}
        self.assertEqual(relay, expected)
        events = re.search(r"EVENTS_PARAMS[^=]*= \{([^}]*)\}", ts).group(1)
        self.assertEqual(dict(re.findall(r"(\w+): (RUN|INT|LABEL)", events)),
                         dict({k: named[v] for k, v in sources.FORWARD_EVENTS.items()}, source="LABEL"))

    def test_query_for(self):
        self.assertEqual(sources.query_for("/api/snapshot", {"run": "run_a", "messages": "5", "source": "R"}),
                         "run=run_a&messages=5")
        self.assertEqual(sources.query_for("/api/events", {"run": "all", "since": "7"}), "run=all&since=7")
        self.assertEqual(sources.query_for("/api/profiles", {"run": "run_a", "window": "20", "source": "R"}),
                         "run=run_a&window=20")
        for path, q in [("/api/sources", {}), ("/", {}), ("/vendor/d3.js", {}), ("/api/nope", {}),
                        ("/api/snapshot", {"extra": "1"}), ("/api/snapshot", {"run": "../x"}),
                        ("/api/snapshot", {"messages": "5;x"}), ("/api/health", {"run": "a"}),
                        ("/api/history", {"run": "a b"}), ("/api/events", {"run": "x" * 129}),
                        ("/api/profiles", {"window": "-1"}), ("/api/profiles", {"messages": "5"})]:
            with self.assertRaises(ValueError, msg=(path, q)):
                sources.query_for(path, q)

    def test_relay_code_only_sends_get(self):
        with open(os.path.join(ROOT, "orca_board", "sources.py"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertEqual(re.findall(r"putrequest\(\s*\"(\w+)\"", src), ["GET"])
        self.assertNotRegex(src, r"\.request\(|urlopen|\bPOST\b|\bPUT\b|\bDELETE\b|redirect\(")


# --------------------------------------------------------------------------------------------- relay

class RelayTests(unittest.TestCase):

    def setUp(self):
        self.fake = FakeBoard()
        self.board = Board(DB, [("Remote", self.fake.origin)], read_timeout=1.5, connect_timeout=1.0)

    def tearDown(self):
        self.board.stop()
        self.fake.stop()

    def test_get_passes_the_answer_through(self):
        status, body = get(self.board.port, "/api/snapshot?run=active&messages=3&source=Remote")
        self.assertEqual(status, 200)
        self.assertEqual(body, self.fake.snapshot)
        self.assertIn("/api/snapshot?run=active&messages=3", self.fake.paths())
        method, _path, headers = self.fake.requests[-1]
        self.assertEqual(method, "GET")
        self.assertNotIn("Origin", headers)
        self.assertNotIn("Cookie", headers)
        status, body = get(self.board.port, "/api/history?run=run_x&source=Remote")
        self.assertEqual((status, body), (404, {"error": "unknown run"}), "the source's 404 is passed on")
        status, body = get(self.board.port, "/api/profiles?run=run_x&window=5&source=Remote")
        self.assertEqual((status, body["thresholds"]), (200, {"stalled_s": 120}), "the source's own thresholds")
        self.assertIn("/api/profiles?run=run_x&window=5", self.fake.paths())

    def test_the_local_source_is_the_default_and_answers_by_its_label(self):
        status, local = get(self.board.port, "/api/snapshot?messages=0")
        self.assertEqual(status, 200)
        status2, by_label = get(self.board.port, "/api/snapshot?messages=0&source=this%20machine")
        self.assertEqual(status2, 200)
        self.assertEqual([r["id"] for r in local["runs"]], [r["id"] for r in by_label["runs"]])
        self.assertNotEqual(local["runs"], self.fake.snapshot["runs"])
        self.assertEqual(self.fake.paths(), [], "the remote was not asked")

    def test_unknown_source_and_refused_parameters_never_reach_the_remote(self):
        self.assertEqual(get(self.board.port, "/api/snapshot?source=Nope"), (404, {"error": "unknown source"}))
        for path in ["/api/snapshot?source=Remote&extra=1", "/api/snapshot?source=Remote&run=../x",
                     "/api/health?source=Remote&run=a", "/api/events?source=Remote&foo=bar"]:
            status, body = get(self.board.port, path)
            self.assertEqual(status, 400, path)
            self.assertIn("not allowed" if "extra" in path or "foo" in path or "health" in path else "bad value",
                          body["error"])
        # Only the allowlisted endpoints are relayed: anything else is answered (or refused) here.
        status, page = get(self.board.port, "/?source=Remote")
        self.assertEqual(status, 200)
        self.assertIn("<title>", page)
        status, body = get(self.board.port, "/api/sources?source=Remote")
        self.assertEqual(status, 200)
        self.assertEqual(get(self.board.port, "/api/nope?source=Remote")[0], 404)
        self.assertEqual(self.fake.paths(), [])

    def test_api_sources(self):
        status, body = get(self.board.port, "/api/sources")
        self.assertEqual(status, 200)
        local, remote = body["sources"]
        self.assertEqual(local, {"label": "This machine", "kind": "local", "status": "live", "error": None,
                                 "address": None})
        self.assertEqual(set(remote), {"label", "kind", "status", "error", "address"})
        self.assertEqual((remote["label"], remote["kind"], remote["address"]), ("Remote", "remote", self.fake.origin))
        self.assertIn(remote["status"], ("live", "reconnecting"))
        get(self.board.port, "/api/health?source=Remote")
        self.assertEqual(get(self.board.port, "/api/sources")[1]["sources"][1]["status"], "live")

    def test_secrets_are_redacted_again_here(self):
        token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0" * 2
        self.fake.snapshot = dict(self.fake.snapshot, messages=[{"id": "m1", "body": "token " + token}])
        status, body = get(self.board.port, "/api/snapshot?source=Remote")
        self.assertEqual(status, 200)
        self.assertNotIn(token, json.dumps(body))
        self.assertIn("[redacted:", body["messages"][0]["body"])

    def test_slow_source_does_not_slow_the_local_one(self):
        self.fake.delay = 3.0
        results = {}

        def remote():
            t = time.monotonic()
            results["remote"] = get(self.board.port, "/api/snapshot?source=Remote")[0], time.monotonic() - t

        th = threading.Thread(target=remote)
        th.start()
        time.sleep(0.2)
        t = time.monotonic()
        status, _ = get(self.board.port, "/api/snapshot?messages=10")
        local_s = time.monotonic() - t
        th.join(10)
        self.assertEqual(status, 200)
        self.assertLess(local_s, 2.0, "the local source answered while the remote one hung")
        self.assertEqual(results["remote"][0], 504, "a source slower than the read timeout gives 504")
        self.assertLess(results["remote"][1], 3.0)
        info = get(self.board.port, "/api/sources")[1]["sources"][1]
        self.assertEqual((info["status"], info["error"]), ("unreachable", "timed out"))


class DownSourceTests(unittest.TestCase):

    def test_down_source_fails_fast_and_never_breaks_the_local_one(self):
        dead = "http://127.0.0.1:%d" % free_port()  # nothing listens there
        board = Board(DB, [("Gone", dead)], connect_timeout=1.0)
        try:
            t = time.monotonic()
            # Windows retries a refused loopback connect for about 2 s, so there it can end as a timeout.
            refused = ("connection refused", "timed out")
            status, body = get(board.port, "/api/snapshot?source=Gone")
            self.assertIn(status, (502, 504))
            self.assertIn(body["error"], ["Gone: not reachable (%s)" % r for r in refused])
            self.assertNotIn(dead, body["error"])
            status, body = get(board.port, "/api/snapshot?source=Gone")  # within the fail-fast window
            self.assertEqual(status, 502)
            self.assertLess(time.monotonic() - t, 3.0)
            t = time.monotonic()
            self.assertEqual(get(board.port, "/api/snapshot")[0], 200)
            self.assertLess(time.monotonic() - t, 2.0)
            info = get(board.port, "/api/sources")[1]["sources"]
            self.assertEqual(info[0]["status"], "live")
            self.assertEqual(info[1]["status"], "unreachable")
            self.assertIn(info[1]["error"], refused)
            self.assertIn(get(board.port, "/api/events?source=Gone")[0], (502, 504))
        finally:
            board.stop()

    def test_redirects_are_never_followed(self):
        """Every redirect status, for a GET and for the event stream: refused, and its target is never asked."""
        target = FakeBoard()
        self.addCleanup(target.stop)
        fake = FakeBoard()
        self.addCleanup(fake.stop)
        # A path only this test asks for: another program on this computer may poll any local port.
        landing = "/redirect-target-" + uuid.uuid4().hex
        for status in (301, 302, 303, 307, 308):
            def answer(h, status=status):
                h.send_response(status)
                h.send_header("Location", target.origin + landing)
                h.send_header("Content-Length", "0")
                h.end_headers()
            board = Board(DB, [("Odd", fake.origin)])
            try:
                with mock.patch.object(fake.httpd.RequestHandlerClass, "do_GET", answer):
                    for path in ("/api/snapshot?source=Odd", "/api/events?source=Odd"):
                        board.sources.remotes[0].last_fail = float("-inf")  # no fail-fast answer
                        code, body = get(board.port, path)
                        self.assertEqual(code, 502, (status, path))
                        self.assertIn("redirect (%d), which is not followed" % status, body["error"])
            finally:
                board.stop()
        landed = lambda: [p for p in target.paths() if landing in p]  # noqa: E731
        self.assertEqual(landed(), [])
        get(target.port, landing)
        self.assertEqual(landed(), [landing], "a followed redirect would have shown here")

    def test_error_lines_are_masked_before_the_cut(self):
        token = "ghp_" + "a1B2" * 9
        for pad in range(100, 160):
            line = sources.short_error(OSError("e" * pad + " " + token + " end"))
            self.assertLessEqual(len(line), 160)
            self.assertNotIn("ghp_", line, pad)

    def test_not_a_board(self):
        fake = FakeBoard()
        fake.snapshot = None
        board = Board(DB, [("Odd", fake.origin)])
        try:
            with mock.patch.object(fake.httpd.RequestHandlerClass, "_json",
                                   lambda h, s, o: (h.send_response(302), h.send_header("Location", "https://x.example/"),
                                                    h.send_header("Content-Length", "0"), h.end_headers())):
                status, body = get(board.port, "/api/health?source=Odd")
            self.assertEqual(status, 502)
            self.assertIn("redirect (302), which is not followed", body["error"])
        finally:
            board.stop()
            fake.stop()


def read_events(port, path, count, timeout=15):
    """Open an SSE stream and collect `count` events as (name, data) or until the stream ends."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    conn.request("GET", path)
    resp = conn.getresponse()
    out = []
    name = None
    try:
        if resp.status != 200:
            return resp.status, json.loads(resp.read().decode("utf-8"))
        while len(out) < count:
            line = resp.readline()
            if not line:
                break
            text = line.decode("utf-8").rstrip("\n")
            if text.startswith("event: "):
                name = text[7:]
            elif text.startswith("data: "):
                out.append((name, json.loads(text[6:])))
        return resp.status, out
    finally:
        conn.close()


class StreamTests(unittest.TestCase):

    def setUp(self):
        self.fake = FakeBoard()
        self.board = Board(DB, [("Remote", self.fake.origin)])

    def tearDown(self):
        self.board.stop()
        self.fake.stop()

    def test_stream_is_relayed_and_reopened_from_the_last_message(self):
        hello = 'event: hello\ndata: {"cursor": {"message_seq": 4}}\n\n'
        self.fake.streams = [
            [hello, 'event: message\ndata: {"id": "m5", "sequence": 5}\n\n',
             'retry: 1\nevent: evil\ndata: {"x": 1}\n\n',          # unknown event: dropped
             ': ping\n\nevent: task\ndata: not json\n\n'],          # bad payload: dropped
            [hello.replace("4", "5"), 'event: message\ndata: {"id": "m6", "sequence": 6}\n\n', 3.0],
        ]
        with mock.patch.object(sources, "RECONNECT_DELAYS", (0.1, 0.1)):
            status, events = read_events(self.board.port, "/api/events?run=run_r&source=Remote", 4)
        self.assertEqual(status, 200)
        self.assertEqual([n for n, _ in events], ["hello", "message", "hello", "message"])
        self.assertEqual([d.get("sequence") for _n, d in events if _n == "message"], [5, 6])
        streams = [p for p in self.fake.paths() if p.startswith("/api/events")]
        self.assertEqual(streams, ["/api/events?run=run_r", "/api/events?run=run_r&since=5"],
                         "reopened after the last message seen, nothing lost and nothing twice")

    def test_stream_errors_of_the_source_are_passed_on(self):
        self.fake.streams = []  # the fake answers 503 "too many event streams"
        status, body = read_events(self.board.port, "/api/events?source=Remote", 1)
        self.assertEqual((status, body), (503, {"error": "too many event streams"}))

    def test_stream_ends_when_the_source_stays_away(self):
        self.fake.streams = [['event: hello\ndata: {"cursor": {"message_seq": 1}}\n\n']]
        with mock.patch.object(sources, "RECONNECT_DELAYS", (0.1, 0.1)):
            t = time.monotonic()
            status, events = read_events(self.board.port, "/api/events?source=Remote", 5)
        self.assertEqual(status, 200)
        self.assertEqual([n for n, _ in events], ["hello"])
        self.assertLess(time.monotonic() - t, 5, "the stream was ended, so the page reconnects itself")

    def test_relayed_streams_count_against_the_caps(self):
        self.board.sources.remotes[0].streams = threading.BoundedSemaphore(1)
        self.fake.streams = [['event: hello\ndata: {"cursor": {"message_seq": 1}}\n\n', 3.0]]
        conn = http.client.HTTPConnection("127.0.0.1", self.board.port, timeout=10)
        conn.request("GET", "/api/events?source=Remote")
        first = conn.getresponse()
        self.assertEqual(first.status, 200)
        first.readline()
        try:
            status, body = get(self.board.port, "/api/events?source=Remote")
            self.assertEqual(status, 503)
            self.assertEqual(body, {"error": "too many event streams for source Remote"})
        finally:
            conn.close()


class EndToEndTests(unittest.TestCase):
    """Two real board servers: one reads the other as its source."""

    def test_real_board_as_source(self):
        remote = Board(DB, [])
        try:
            board = Board(DB, [("Remote", "http://127.0.0.1:%d" % remote.port)], label="Desk")
            try:
                direct = get(remote.port, "/api/snapshot?messages=5")[1]
                via = get(board.port, "/api/snapshot?messages=5&source=Remote")[1]
                self.assertEqual([r["id"] for r in direct["runs"]], [r["id"] for r in via["runs"]])
                status, events = read_events(board.port, "/api/events?run=all&source=Remote", 1)
                self.assertEqual((status, events[0][0]), (200, "hello"))
                labels = [s["label"] for s in get(board.port, "/api/sources")[1]["sources"]]
                self.assertEqual(labels, ["Desk", "Remote"])
                # Sources are not transitive: the remote is asked without `source`, for its own data.
                self.assertEqual(get(remote.port, "/api/snapshot?source=Remote")[0], 404)
            finally:
                board.stop()
        finally:
            remote.stop()


class ChunkedSse:
    """A board-like server that answers /api/events as HTTP/1.1 chunked transfer, as a reverse proxy
    or VPN front end does (the case of the Windows report). Each connection plays the next script:
    a list of raw chunks (str), pauses (float) and 'cut' (send a chunk header and half of its data,
    then drop the connection)."""

    def __init__(self, scripts):
        self.scripts = list(scripts)
        self.paths = []
        board = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                if not self.path.startswith("/api/events"):  # e.g. the relay's background /api/health
                    body = b'{"ok": true, "schema_ok": true, "missing": []}'
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                board.paths.append(self.path)
                script = board.scripts.pop(0) if board.scripts else [30.0]
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                try:
                    for step in script:
                        if isinstance(step, float):
                            time.sleep(step)
                        elif step == "cut":
                            self.wfile.write(b"100\r\nevent: message\ndata: {\"sequ")
                            self.wfile.flush()
                            self.close_connection = True
                            self.connection.shutdown(2)
                            return
                        else:
                            data = step.encode("utf-8")
                            self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
                            self.wfile.flush()
                    self.wfile.write(b"0\r\n\r\n")
                except OSError:
                    pass
                self.close_connection = True

        class Quiet(ThreadingHTTPServer):
            daemon_threads = True

            def handle_error(self, request, client_address):
                pass

        self.httpd = Quiet(("127.0.0.1", 0), H)
        self.origin = "http://127.0.0.1:%d" % self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


HELLO = 'event: hello\ndata: {"cursor": {"message_seq": 4}}\n\n'


class EventReaderTests(unittest.TestCase):
    """Regression for the Windows report: closing a relayed stream while its reader thread is blocked
    on a chunked response killed the thread with an AttributeError traceback."""

    def setUp(self):
        self.hooked = []
        patcher = mock.patch.object(threading, "excepthook", side_effect=lambda args: self.hooked.append(args))
        patcher.start()
        self.addCleanup(patcher.stop)

    def _drain(self, reader, timeout=10):
        out = []
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                item = reader.items.get(timeout=0.2)
            except Exception:  # noqa: BLE001 - queue.Empty
                continue
            out.append(item)
            if item[0] == "end":
                break
        return out

    def test_close_from_another_thread_while_blocked_on_a_chunked_stream(self):
        fake = ChunkedSse([[HELLO, 30.0]])
        try:
            reader = sources.RemoteSource("Remote", fake.origin).open_stream("run=all")
            self.assertIsInstance(reader, sources.EventReader)
            first = reader.items.get(timeout=10)
            self.assertEqual(first[:2], ("event", "hello"))
            time.sleep(0.3)  # the reader thread is now blocked reading the next chunk
            closer = threading.Thread(target=reader.close)  # as the handler thread does
            closer.start()
            closer.join(5)
            reader.thread.join(5)
            self.assertFalse(reader.thread.is_alive(), "the reader thread ended")
            self.assertEqual(self._drain(reader), [("end", "closed")])
            self.assertEqual(self.hooked, [], "no exception escaped the reader thread")
        finally:
            fake.stop()

    def test_close_twice_is_safe(self):
        fake = ChunkedSse([[HELLO, 30.0]])
        try:
            reader = sources.RemoteSource("Remote", fake.origin).open_stream("")
            reader.items.get(timeout=10)
            reader.close()
            reader.close()
            reader.thread.join(5)
            reader.close()
            self.assertFalse(reader.thread.is_alive())
            self.assertEqual(self.hooked, [])
        finally:
            fake.stop()

    def test_source_cuts_the_stream_mid_chunk(self):
        fake = ChunkedSse([[HELLO, 0.2, "cut"]])
        try:
            remote = sources.RemoteSource("Remote", fake.origin)
            reader = remote.open_stream("")
            items = self._drain(reader)
            self.assertEqual(items[0][:2], ("event", "hello"))
            kind, reason = items[-1]
            self.assertEqual(kind, "end")
            self.assertNotEqual(reason, "closed")
            self.assertTrue(reason, "a reason is reported")
            reader.thread.join(5)
            self.assertFalse(reader.thread.is_alive())
            reader.close()  # what the relay does next: harmless after the thread ended
            self.assertEqual(self.hooked, [])
        finally:
            fake.stop()

    def test_relay_reopens_after_a_cut_and_page_closes_cleanly(self):
        fake = ChunkedSse([
            [HELLO, 'event: message\ndata: {"id": "m5", "sequence": 5}\n\n', 0.2, "cut"],
            [HELLO.replace("4", "5"), 'event: message\ndata: {"id": "m6", "sequence": 6}\n\n', 30.0],
        ])
        board = Board(DB, [("Remote", fake.origin)])
        try:
            with mock.patch.object(sources, "RECONNECT_DELAYS", (0.1, 0.1)):
                status, events = read_events(board.port, "/api/events?run=run_r&source=Remote", 4)
            self.assertEqual(status, 200)
            self.assertEqual([n for n, _ in events], ["hello", "message", "hello", "message"])
            self.assertEqual(fake.paths, ["/api/events?run=run_r", "/api/events?run=run_r&since=5"])
            # read_events closed the page's stream while the source's stream was still open: the
            # relay notices and closes its reader; give it a poll interval or two.
            time.sleep(2.5)
            self.assertEqual(self.hooked, [], "no traceback in the server")
        finally:
            board.stop()
            fake.stop()


class MockRunIdTests(unittest.TestCase):
    """dev/mock_api.py --shared-runs: two mocks share one run id (the merge on the page), not the other."""

    def ids(self, name, shared):
        import importlib.util
        spec = importlib.util.spec_from_file_location("mock_api_%s_%s" % (name, shared),
                                                      os.path.join(ROOT, "dev", "mock_api.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.set_run_ids(name, shared)
        self.assertEqual(set(mod.COORD_TERM), {mod.R1, mod.R2})
        return mod.R1, mod.R2

    def test_shared_runs(self):
        classic = self.ids("Mock", False)
        self.assertEqual(classic, ("run_7f3c9a1e2b40", "run_2a9d0c55e111"), "the default mock is unchanged")
        a, b = self.ids("Alpha", True), self.ids("Beta", True)
        self.assertEqual(a[0], b[0], "the live run is shared")
        self.assertNotEqual(a[1], b[1], "the other run is not")
        self.assertTrue(set(self.ids("Alpha", False)).isdisjoint(self.ids("Beta", False)))


# --------------------------------------------------------------------------------------------- services

class PrinterTests(unittest.TestCase):
    SOURCES = [("Remote", "https://board.example.ts.net:8510"), ("Lab", "http://127.0.0.1:8521")]

    @SKIP_SYSTEMD
    def test_systemd_unit_carries_the_sources(self):
        unit = units.systemd_unit(8510, "/home/ada/.orca/orchestration.db", label="Desk top", sources=self.SOURCES)
        line = [ln for ln in unit.splitlines() if ln.startswith("ExecStart=")][0]
        self.assertTrue(line.endswith(' --label "Desk top" --source Remote=https://board.example.ts.net:8510 '
                                      '--source Lab=http://127.0.0.1:8521'), line)
        plain = units.systemd_unit(8510, "/home/ada/.orca/orchestration.db")
        self.assertNotIn("--source", plain)

    def test_launchd_plist_carries_the_sources(self):
        import plistlib
        with mock.patch.object(sys, "stderr", new=_Collect([])):
            text = service.launchd_plist(8510, "/Users/ada/.orca/orchestration.db", home="/Users/ada",
                                         label="Desk", sources=self.SOURCES)
        args = plistlib.loads(text.encode("utf-8"))["ProgramArguments"]
        self.assertEqual(args[-6:], ["--label", "Desk", "--source", "Remote=https://board.example.ts.net:8510",
                                     "--source", "Lab=http://127.0.0.1:8521"])

    def test_windows_task_carries_the_sources(self):
        with mock.patch.object(sys, "stderr", new=_Collect([])):
            text = service.windows_task(8510, os.path.join(tempfile.gettempdir(), "o.db"), label="This machine",
                                        sources=self.SOURCES[:1])
        first = text.splitlines()[0]
        self.assertTrue(first.endswith('--label \\"This machine\\" --source Remote=https://board.example.ts.net:8510"'), first)

    def test_cli_printers_carry_the_flags(self):
        for flag in ("--print-launchd-plist", "--print-windows-task") + (
                () if sys.platform == "win32" else ("--print-systemd-unit",)):
            out = []
            with mock.patch.object(sys, "stdout", new=_Collect(out)), mock.patch.object(sys, "stderr", new=_Collect([])):
                status = server.main([flag, "--db", DB, "--label", "Desk", "--source", "Remote=https://board.example.ts.net"])
            self.assertEqual(status, 0, flag)
            text = "".join(out)
            self.assertIn("Remote=https://board.example.ts.net", text, flag)
            self.assertIn("Desk", text, flag)


if __name__ == "__main__":
    unittest.main()
