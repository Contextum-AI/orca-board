"""Security tests: Host and Origin checks, response headers, static allowlist, limits, redaction and the
vendored d3 hash. Threat model: docs/explanation/security.md.

    python3 -m unittest tests.test_security -v

Every fake secret below is assembled at run time from pieces (see `fake()`), so the source file itself
contains no string a secret scanner would flag. None of them is a real credential.
"""

import base64
import hashlib
import http.client
import io
import json
import os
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

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC = os.path.join(ROOT, "orca_board", "static")
sys.path.insert(0, ROOT)

from orca_board import board_sql, redact, server  # noqa: E402
from tests import fixture_db as F  # noqa: E402


def fake(*parts):
    """Join pieces into a synthetic secret-shaped string; keeps scanners quiet about this file."""
    return "".join(parts)


ALNUM36 = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"  # 36 synthetic characters
FAKES = {
    "github-token": [fake("gh", "p_", ALNUM36), fake("gh", "o_", ALNUM36), fake("gh", "u_", ALNUM36),
                     fake("gh", "s_", ALNUM36), fake("gh", "r_", ALNUM36),
                     fake("github", "_pat_", "11ABCDEFG0", "_", ALNUM36, ALNUM36[:20])],
    "openai-key": [fake("sk", "-", "proj-", ALNUM36), fake("sk", "-", ALNUM36[:32])],
    "anthropic-key": [fake("sk", "-ant-", "api03-", ALNUM36, "-", ALNUM36)],
    "aws-access-key": [fake("AK", "IA", "ABCDEFGH23456789"), fake("AS", "IA", "QRSTUVWX23456789")],
    "slack-token": [fake("xo", "xb-", "123456789012-", "abcdefABCDEF1234")],
    "google-api-key": [fake("AI", "za", "Sy", ALNUM36[:33])],
    "jwt": [fake("ey", "J", "hbGciOiJIUzI1NiJ9", ".", "ey", "J", "zdWIiOiIxMjM0In0", ".", "c2lnbmF0dXJlX2Zha2U")],
}


def serve(db, **kw):
    """Start a BoardServer on a free port in a thread; returns (httpd, port)."""
    handler = kw.pop("handler", server.Handler)
    httpd = server.BoardServer(("127.0.0.1", 0), db, handler=handler, **kw)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def stop(httpd):
    httpd.shutdown()
    httpd.server_close()


def request(port, path, headers=None, host: "bool | str" = True, method="GET"):
    """GET with full control of the Host header (host=False sends none). Returns (status, headers, body)."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        if host is True:
            conn.putheader("Host", "127.0.0.1:%d" % port)
        elif host:
            conn.putheader("Host", host)
        for k, v in (headers or {}).items():
            conn.putheader(k, v)
        conn.endheaders()
        resp = conn.getresponse()
        return resp.status, {k.lower(): v for k, v in resp.getheaders()}, resp.read()
    finally:
        conn.close()


def raw(port, data):
    """Send raw bytes, return the status code of the reply (or None if the server closed the connection)."""
    with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
        s.sendall(data)
        buf = b""
        while b"\r\n" not in buf:
            chunk = s.recv(4096)
            if not chunk:
                break
            buf += chunk
    m = re.match(rb"HTTP/1\.[01] (\d{3})", buf)
    return int(m.group(1)) if m else None


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="orca-board-sec-")
        cls.db = F.build(os.path.join(cls.tmp, "orchestration.db"))
        cls.httpd, cls.port = serve(cls.db)

    @classmethod
    def tearDownClass(cls):
        stop(cls.httpd)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        # Refusals log a line to stderr; keep the test output readable.
        patcher = mock.patch.object(sys, "stderr", io.StringIO())
        patcher.start()
        self.addCleanup(patcher.stop)


# --------------------------------------------------------------------------------------------- Host / Origin

class HostTests(Base):

    def test_loopback_hosts_allowed(self):
        for host in ("127.0.0.1:%d", "localhost:%d", "[::1]:%d", "LOCALHOST:%d"):
            status, _, _ = request(self.port, "/api/health", host=host % self.port)
            self.assertEqual(status, 200, host)

    def test_forged_host_refused_without_data(self):
        for host in ("evil.example", "evil.example:%d" % self.port, "127.0.0.1", "localhost",
                     "127.0.0.1:1", "localhost.evil.example:%d" % self.port, "127.0.0.1:%d@evil" % self.port):
            for path in ("/api/snapshot", "/api/history?run=" + F.RUN_ACTIVE, "/api/health", "/",
                         "/vendor/d3.js", "/api/events"):
                status, headers, body = request(self.port, path, host=host)
                self.assertEqual(status, 421, (host, path))
                self.assertTrue(headers["content-type"].startswith("text/plain"))
                self.assertIn(('Host "%s"' % host).encode(), body)
                self.assertNotIn(F.RUN_ACTIVE.encode(), body)
                self.assertNotIn(b"Synthetic", body)
                self.assertNotIn("access-control-allow-origin", headers)

    def test_refusal_explains_the_fix(self):
        status, _, body = request(self.port, "/api/snapshot", host="board.example:9000")
        text = body.decode("utf-8")
        self.assertEqual(status, 421)
        self.assertIn('addressed to Host "board.example:9000"', text)
        self.assertIn("127.0.0.1:%d, localhost:%d and [::1]:%d" % ((self.port,) * 3), text)
        self.assertIn("    orca-board --allow-host board.example:9000\n", text)
        self.assertIn("ORCA_BOARD_ALLOWED_HOSTS=board.example:9000", text)
        # An unusable Host gets no --allow-host suggestion, and control characters are not echoed.
        status, _, body = request(self.port, "/api/snapshot", host="a\tb*c")
        self.assertEqual(status, 421)
        self.assertNotIn(b"--allow-host", body)
        self.assertIn(b'Host "a?b*c"', body)
        self.assertIn(b"Open http://127.0.0.1:%d/ instead." % self.port, body)
        status, _, body = request(self.port, "/api/snapshot", headers={"Origin": "http://board.example:9000"})
        text = body.decode("utf-8")
        self.assertEqual(status, 403)
        self.assertIn('Origin "http://board.example:9000"', text)
        self.assertIn("orca-board --allow-host board.example:9000", text)

    def test_refusal_logged_once_per_host(self):
        httpd, port = serve(self.db)
        buf = io.StringIO()
        try:
            with mock.patch.object(sys, "stderr", buf):
                for _ in range(3):
                    request(port, "/api/health", host="once.example:1")
                request(port, "/api/health", host="other.example")
                request(port, "/api/snapshot", headers={"Origin": "http://evil.example"})
                request(port, "/api/snapshot", headers={"Origin": "http://evil.example"})
        finally:
            stop(httpd)
        lines = buf.getvalue().splitlines()
        self.assertEqual(lines, [
            'orca-board: refused a request for Host "once.example:1" '
            '(if that is your tunnel, proxy or VPN name, start with --allow-host once.example:1)',
            'orca-board: refused a request for Host "other.example" '
            '(if that is your tunnel, proxy or VPN name, start with --allow-host other.example)',
            'orca-board: refused a request for Origin "http://evil.example"',
        ])

    def test_missing_host_refused(self):
        status, _, body = request(self.port, "/api/snapshot", host=False)
        self.assertEqual(status, 421)
        self.assertIn(b"Host (none)", body)

    def test_duplicate_or_empty_host_refused(self):
        good = "127.0.0.1:%d" % self.port
        for hosts in ([good, "evil.example"], [good, good], ["evil.example", good]):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            try:
                conn.putrequest("GET", "/api/snapshot", skip_host=True, skip_accept_encoding=True)
                for h in hosts:
                    conn.putheader("Host", h)
                conn.endheaders()
                resp = conn.getresponse()
                body = resp.read()
            finally:
                conn.close()
            self.assertEqual(resp.status, 400, hosts)
            self.assertTrue(resp.getheader("Content-Type").startswith("text/plain"), hosts)
            self.assertIn(b"2 Host headers", body)
            self.assertNotIn(b"run_", body)  # no data in a refusal
        status, _, body = request(self.port, "/api/snapshot", host=" ")
        self.assertEqual(status, 400)
        self.assertIn(b"empty Host header", body)

    def test_allow_host_extra_names(self):
        httpd, port = serve(self.db, allowed_hosts=server.parse_allowed_hosts(
            ["board.example", "tunnel.example:9000"]))
        try:
            self.assertEqual(request(port, "/api/health", host="board.example")[0], 200)
            self.assertEqual(request(port, "/api/health", host="board.example:1234")[0], 200)
            self.assertEqual(request(port, "/api/health", host="tunnel.example:9000")[0], 200)
            self.assertEqual(request(port, "/api/health", host="tunnel.example:9001")[0], 421)
            self.assertEqual(request(port, "/api/health", host="evil.example")[0], 421)
            status, _, _ = request(port, "/api/snapshot", host="tunnel.example:9000",
                                   headers={"Origin": "http://tunnel.example:9000"})
            self.assertEqual(status, 200)
        finally:
            stop(httpd)

    def test_parse_allowed_hosts(self):
        self.assertEqual(server.parse_allowed_hosts(["a.example, B.example:9000", "", "[::1]:8000"]),
                         ["a.example", "b.example:9000", "[::1]:8000"])
        for bad in ("*.example", "http://a.example", "a.example/x", "a.example:0", "a.example:99999",
                    "user@a.example", "a b"):
            with self.assertRaises(ValueError, msg=bad):
                server.parse_allowed_hosts([bad])

    def test_cli_rejects_bad_allow_host(self):
        out = subprocess.run([sys.executable, "-m", "orca_board", "--db", self.db, "--allow-host", "*.x",
                              "--once"], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 2)
        self.assertIn("bad host", out.stderr)
        out = subprocess.run([sys.executable, "-m", "orca_board", "--db", self.db, "--once"], cwd=ROOT,
                             capture_output=True, text=True, timeout=30,
                             env=dict(os.environ, ORCA_BOARD_ALLOWED_HOSTS="ok.example,*.bad"))
        self.assertEqual(out.returncode, 2)


class OriginTests(Base):

    def test_foreign_origin_refused_on_api(self):
        for origin in ("http://evil.example", "http://127.0.0.1:1", "null", "http://127.0.0.1",
                       "file://", "http://localhost.evil.example:%d" % self.port):
            for path in ("/api/snapshot", "/api/events", "/api/history?run=" + F.RUN_ACTIVE, "/api/health"):
                status, headers, body = request(self.port, path, headers={"Origin": origin})
                self.assertEqual(status, 403, (origin, path))
                self.assertNotIn(F.RUN_ACTIVE.encode(), body)
                self.assertNotIn("access-control-allow-origin", headers)

    def test_own_origin_allowed(self):
        for origin in ("http://127.0.0.1:%d", "http://localhost:%d", "http://[::1]:%d"):
            status, headers, _ = request(self.port, "/api/snapshot", headers={"Origin": origin % self.port})
            self.assertEqual(status, 200, origin)
            self.assertFalse([h for h in headers if h.startswith("access-control-")])

    def test_no_origin_allowed(self):
        self.assertEqual(request(self.port, "/api/snapshot")[0], 200)


# --------------------------------------------------------------------------------------------- headers

class HeaderTests(Base):
    COMMON = {"x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
              "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin",
              "x-frame-options": "DENY"}

    def _common(self, headers, what):
        for k, v in self.COMMON.items():
            self.assertEqual(headers.get(k), v, (what, k))
        self.assertIn("frame-ancestors 'none'", headers.get("content-security-policy", ""), what)
        self.assertFalse([h for h in headers if h.startswith("access-control-")], what)

    def test_headers_on_every_response(self):
        for path, host in (("/", True), ("/vendor/d3.js", True), ("/api/snapshot", True),
                           ("/api/health", True), ("/nope", True), ("/vendor/../x", True),
                           ("/api/snapshot", "evil.example")):
            status, headers, _ = request(self.port, path, host=host)
            self._common(headers, (path, status))

    def test_api_no_store(self):
        for path in ("/api/snapshot", "/api/health", "/api/history?run=" + F.RUN_ACTIVE, "/api/nope"):
            self.assertEqual(request(self.port, path)[1].get("cache-control"), "no-store", path)

    def test_page_csp(self):
        _, headers, body = request(self.port, "/")
        csp = headers["content-security-policy"]
        directives = dict(d.strip().split(" ", 1) for d in csp.split(";"))
        self.assertEqual(directives["default-src"], "'none'")
        self.assertEqual(directives["connect-src"], "'self'")
        self.assertEqual(directives["img-src"], "'self' data:")
        self.assertEqual(directives["frame-ancestors"], "'none'")
        self.assertEqual(directives["base-uri"], "'none'")
        self.assertEqual(directives["form-action"], "'none'")
        html = body.decode("utf-8")
        for tag, key in (("script", "script-src"), ("style", "style-src")):
            blocks = re.findall(r"<%s>(.*?)</%s>" % (tag, tag), html, re.S)
            self.assertEqual(len(blocks), 1, tag)
            want = "'sha256-%s'" % base64.b64encode(hashlib.sha256(blocks[0].encode()).digest()).decode()
            self.assertEqual(directives[key], "'self' " + want)
        self.assertNotIn("unsafe-inline", csp)
        self.assertNotIn("unsafe-eval", csp)
        self.assertNotIn("http", csp)

    def test_page_needs_nothing_the_csp_blocks(self):
        """Inline handlers, style attributes, javascript: URLs and external sources would break under the
        CSP (or need it loosened). Keep the page free of them."""
        with open(os.path.join(STATIC, "index.html"), encoding="utf-8") as fh:
            html = fh.read()
        self.assertIsNone(re.search(r"<[^>]+\son[a-z]+\s*=", html, re.I), "inline event handler")
        self.assertIsNone(re.search(r"<[^>]+\sstyle\s*=", html, re.I), "style attribute")
        self.assertNotIn("javascript:", html.lower())
        self.assertIsNone(re.search(r"""(src|href)\s*=\s*["']?(https?:)?//""", html, re.I), "external URL")
        self.assertIsNone(re.search(r"\.innerHTML\s*=|insertAdjacentHTML|\beval\(|new Function\(", html))
        scripts = re.findall(r"<script([^>]*)>", html)
        # Relative, so the same page also loads d3 inside the Orca plugin, where it is served from the
        # plugin folder (orca_board/static/) instead of from this server's root.
        self.assertEqual(scripts, [' src="vendor/d3.js"', ""])

    def test_relative_d3_resolves_to_the_served_file(self):
        """Both page addresses the server answers resolve vendor/d3.js to /vendor/d3.js."""
        from urllib.parse import urljoin
        for page in ("/", "/index.html", "/?run=x"):
            path = urljoin("http://127.0.0.1:%d%s" % (self.port, page), "vendor/d3.js")
            self.assertTrue(path.endswith(":%d/vendor/d3.js" % self.port), path)
        status, headers, body = request(self.port, "/vendor/d3.js")
        self.assertEqual(status, 200)
        self.assertGreater(len(body), 100000)


# --------------------------------------------------------------------------------------------- static

class StaticTests(Base):

    def test_allowlisted_files(self):
        for path in ("/", "/index.html", "/vendor/d3.js"):
            self.assertEqual(request(self.port, path)[0], 200, path)

    def test_files_outside_allowlist_not_served(self):
        # Exist on disk but are not on the list.
        for path in ("/vendor/LICENSE-d3", "/vendor/VENDOR.json", "/vendor/", "/vendor", "/static/index.html",
                     "/server.py", "/__init__.py", "/index.htm", "/vendor/d3.js/"):
            self.assertEqual(request(self.port, path)[0], 404, path)

    def test_traversal_and_odd_paths_refused(self):
        bad = ["/vendor/../server.py", "/vendor/../../board_sql.py", "/../../etc/passwd",
               "/vendor/%2e%2e/server.py", "/vendor/%2E%2E%2Fserver.py", "/%2e%2e/%2e%2e/etc/passwd",
               "/vendor/..%2fserver.py", "/vendor/%252e%252e/server.py", "/vendor\\..\\server.py",
               "/vendor/d3.js%00", "/vendor/./../server.py",
               "/index.html%3f", "/%69ndex.html", "/vendor/..", "/.."]
        for path in bad:
            status, _, body = request(self.port, path)
            self.assertEqual(status, 400, path)
            self.assertEqual(json.loads(body), {"error": "bad path"})

    def test_double_slash_paths_get_nothing(self):
        # Python 3.12+ http.server folds a leading '//' into '/' before the handler sees it (404 then);
        # older versions pass it through and the handler refuses it (400). Neither serves a file.
        for path in ("//etc/passwd", "//vendor/../server.py", "///index.html/.."):
            status, _, body = request(self.port, path)
            self.assertIn(status, (400, 404), path)
            self.assertIn(b'"error"', body)

    def test_absolute_form_and_garbage_targets(self):
        for target in (b"http://127.0.0.1/etc/passwd", b"*", b"etc/passwd", b"C:\\windows\\win.ini"):
            req = b"GET " + target + b" HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n\r\n" % self.port
            self.assertEqual(raw(self.port, req), 400, target)


# --------------------------------------------------------------------------------------------- limits

class LimitTests(Base):

    def test_long_query_refused(self):
        status, _, _ = request(self.port, "/api/snapshot?run=active&x=" + "a" * 3000)
        self.assertEqual(status, 414)
        self.assertEqual(request(self.port, "/api/snapshot?run=active&x=" + "a" * 500)[0], 200)

    def test_messages_bounds_kept(self):
        _, _, body = request(self.port, "/api/snapshot?messages=999999")
        self.assertLessEqual(len(json.loads(body)["messages"]), server.MAX_MESSAGES)
        self.assertEqual(request(self.port, "/api/snapshot?messages=abc")[0], 400)

    def _open_sse(self, port):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("GET", "/api/events")
        resp = conn.getresponse()
        return conn, resp

    def test_sse_client_cap(self):
        httpd, port = serve(self.db, max_sse=2)
        conns = []
        try:
            for _ in range(2):
                conn, resp = self._open_sse(port)
                conns.append(conn)
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.fp.readline(), b"event: hello\n")
            conn, resp = self._open_sse(port)
            self.assertEqual(resp.status, 503)
            self.assertEqual(resp.getheader("Retry-After"), "10")
            self.assertEqual(json.loads(resp.read()), {"error": "too many event streams"})
            conn.close()
            # Other endpoints still answer while the streams are full.
            self.assertEqual(request(port, "/api/health")[0], 200)
            # Closing a stream frees its slot within a poll or two.
            conns.pop().close()
            deadline = time.monotonic() + 5
            while True:
                conn, resp = self._open_sse(port)
                if resp.status == 200 or time.monotonic() > deadline:
                    break
                conn.close()
                time.sleep(0.2)
            conns.append(conn)
            self.assertEqual(resp.status, 200)
        finally:
            for c in conns:
                c.close()
            stop(httpd)

    def test_idle_socket_times_out(self):
        class Quick(server.Handler):
            timeout = 0.5

        httpd, port = serve(self.db, handler=Quick)
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
                s.sendall(b"GET /api/health HTTP/1.1\r\n")  # never finishes the request
                start = time.monotonic()
                self.assertEqual(s.recv(1024), b"")  # server closed the connection
                self.assertLess(time.monotonic() - start, 5)
        finally:
            stop(httpd)

    def test_default_limits(self):
        self.assertEqual(server.Handler.timeout, server.SOCKET_TIMEOUT)
        self.assertGreater(server.SOCKET_TIMEOUT, 0)
        self.assertEqual(server.MAX_SSE_CLIENTS, 16)


# --------------------------------------------------------------------------------------------- redaction

class RedactUnitTests(unittest.TestCase):

    def test_each_kind_masked(self):
        for kind, values in FAKES.items():
            for v in values:
                out = redact.redact("before %s after" % v)
                self.assertEqual(out, "before [redacted:%s] after" % kind, (kind, v))

    def test_pem_block(self):
        begin, end = fake("-----BEGIN ", "RSA PRIVATE", " KEY-----"), fake("-----END ", "RSA PRIVATE", " KEY-----")
        text = "key:\n%s\nMIIEowIBAAKCAQEA\nabc\n%s\ndone" % (begin, end)
        self.assertEqual(redact.redact(text), "key:\n[redacted:private-key]\ndone")
        cut = "head %s\nMIIEowIBAAKCAQEA\nabc" % fake("-----BEGIN ", "OPENSSH PRIVATE", " KEY-----")
        self.assertEqual(redact.redact(cut), "head [redacted:private-key]")
        plain = fake("-----BEGIN ", "PRIVATE", " KEY-----") + "\nxyz\n" + fake("-----END ", "PRIVATE", " KEY-----")
        self.assertEqual(redact.redact(plain), "[redacted:private-key]")

    def test_bearer_and_url_credentials(self):
        self.assertEqual(redact.redact("Authorization: Bearer " + fake("abc.DEF_", "ghi-1234567890")),
                         "Authorization: Bearer [redacted:bearer-token]")
        self.assertEqual(redact.redact("git clone https://" + fake("bob", ":", "s3cretpw") + "@git.example/r.git"),
                         "git clone https://[redacted:url-credentials]@git.example/r.git")
        self.assertEqual(redact.redact("postgres://" + fake("app", ":", "pw") + "@db.example:5432/x"),
                         "postgres://[redacted:url-credentials]@db.example:5432/x")

    def test_aws_secret(self):
        secret = fake("wJalrXUtnFEMI/K7MDENG/", "bPxRfiCYEXAMPLEKEY")
        self.assertEqual(len(secret), 40)
        self.assertEqual(redact.redact("aws_secret_access_key = " + secret),
                         "aws_secret_access_key = [redacted:aws-secret-key]")
        self.assertEqual(redact.redact("AWS_SECRET_ACCESS_KEY=" + secret),
                         "AWS_SECRET_ACCESS_KEY=[redacted:aws-secret-key]")

    def test_key_value_pairs(self):
        cases = {
            "GITHUB_TOKEN=" + fake("abcd", "efgh1234"): "GITHUB_TOKEN=[redacted:secret]",
            "export DB_PASSWORD='" + fake("hunter2", "hunter2") + "'": "export DB_PASSWORD='[redacted:secret]'",
            "client_secret: " + fake("zzzz", "9999yy"): "client_secret: [redacted:secret]",
            '{"api_key": "' + fake("k-", "1234567890") + '"}': '{"api_key": "[redacted:secret]"}',
            "MY_APIKEY=" + fake("abc", "defghij"): "MY_APIKEY=[redacted:secret]",
            "?access_token=" + fake("abc", "defghij") + "&x=1": "?access_token=[redacted:secret]&x=1",
        }
        for src, want in cases.items():
            self.assertEqual(redact.redact(src), want, src)

    def test_marker_not_rewrapped(self):
        tok = FAKES["github-token"][0]
        self.assertEqual(redact.redact("GH_TOKEN=" + tok), "GH_TOKEN=[redacted:github-token]")
        self.assertEqual(redact.redact("Bearer " + tok), "Bearer [redacted:github-token]")

    def test_ordinary_text_untouched(self):
        for text in ("max_tokens=200", "tokens: 120000", "token_budget=12345678", "the password is in the vault",
                     "risk-assessment-for-the-whole-thing-2026", "task-1234567890abcdefghij",
                     "https://github.com/ClemenceChee/orca-board", "ssh git@github.com:org/repo.git",
                     "Bearer of bad news", "AKIA is a prefix", "ghp_short", "sk-learn",
                     "commit 7749390 and ctx_a00000000001", "eyJ alone", "user@example.com",
                     "SECRET=short", "Use cursor pagination.", ""):
            self.assertEqual(redact.redact(text), text, text)

    def test_scrub_walks_values_not_keys(self):
        tok = FAKES["slack-token"][0]
        obj = {"token_count": 3, "spec": tok, "n": None, "ok": True,
               "nested": [{"body": "x " + tok}, tok, 7], "TOKEN=abcdefghij": "k"}
        out = redact.scrub(obj)
        self.assertEqual(out["spec"], "[redacted:slack-token]")
        self.assertEqual(out["nested"], [{"body": "x [redacted:slack-token]"}, "[redacted:slack-token]", 7])
        self.assertEqual(out["token_count"], 3)
        self.assertIn("TOKEN=abcdefghij", out)
        self.assertEqual(obj["spec"], tok)  # input not modified
        self.assertIsNone(redact.redact(None))


class RedactApiTests(unittest.TestCase):
    """Secrets planted in every text column the API returns come back masked; --no-redact shows them."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="orca-board-redact-")
        cls.db = F.build(os.path.join(cls.tmp, "orchestration.db"))
        cls.tok = {k: v[0] for k, v in FAKES.items()}
        t = cls.tok
        conn = sqlite3.connect(cls.db)
        try:
            conn.execute("UPDATE tasks SET spec = ?, result = ? WHERE id = ?",
                         ("use " + t["github-token"], "done, key " + t["openai-key"], F.T_API))
            conn.execute("UPDATE tasks SET task_title = ? WHERE id = ?", ("title " + t["jwt"], F.T_UI))
            conn.execute("UPDATE runs SET objective = ? WHERE id = ?", ("objective " + t["google-api-key"],
                                                                        F.RUN_ACTIVE))
            conn.execute("UPDATE worker_dispatches SET last_error = ? WHERE dispatch_id = ?",
                         ("auth failed for " + t["anthropic-key"], F.D1))
            conn.execute("UPDATE decision_gates SET question = ?, resolution = ? WHERE id = ?",
                         ("rotate " + t["aws-access-key"] + "?", "yes, rotated " + t["slack-token"], F.G_RESOLVED))
            conn.execute("UPDATE messages SET subject = ?, body = ? WHERE sequence = 6",
                         ("subject " + t["github-token"], "body " + t["slack-token"]))
            conn.commit()
        finally:
            conn.close()
        cls.httpd, cls.port = serve(cls.db)
        cls.raw_httpd, cls.raw_port = serve(cls.db, redact=False)

    @classmethod
    def tearDownClass(cls):
        stop(cls.httpd)
        stop(cls.raw_httpd)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def _assert_clean(self, body):
        text = body.decode("utf-8") if isinstance(body, bytes) else body
        for kind, value in self.tok.items():
            self.assertNotIn(value, text, kind)
        return text

    def test_snapshot_and_history_redacted(self):
        for path in ("/api/snapshot?run=" + F.RUN_ACTIVE, "/api/history?run=" + F.RUN_ACTIVE):
            status, _, body = request(self.port, path)
            self.assertEqual(status, 200)
            text = self._assert_clean(body)
            for kind in self.tok:
                self.assertIn("[redacted:%s]" % kind, text, (path, kind))
        snap = json.loads(request(self.port, "/api/snapshot?run=" + F.RUN_ACTIVE)[2])
        task = next(t for t in snap["tasks"] if t["id"] == F.T_API)
        self.assertEqual(task["spec"], "use [redacted:github-token]")
        self.assertEqual(task["result"], "done, key [redacted:openai-key]")
        disp = next(d for d in snap["dispatches"] if d["id"] == F.D1)
        self.assertEqual(disp["last_error"], "auth failed for [redacted:anthropic-key]")
        gate = next(g for g in snap["gates"] if g["id"] == F.G_RESOLVED)
        self.assertEqual(gate["question"], "rotate [redacted:aws-access-key]?")
        self.assertEqual(gate["resolution"], "yes, rotated [redacted:slack-token]")
        msg = next(m for m in snap["messages"] if m["sequence"] == 6)
        self.assertEqual((msg["subject"], msg["body"]),
                         ("subject [redacted:github-token]", "body [redacted:slack-token]"))
        self.assertEqual(snap["run"]["objective"], "objective [redacted:google-api-key]")

    def test_events_redacted(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("GET", "/api/events?run=" + F.RUN_ACTIVE)
            resp = conn.getresponse()
            self.assertEqual(resp.fp.readline(), b"event: hello\n")
            resp.fp.readline()
            resp.fp.readline()
            w = sqlite3.connect(self.db)
            try:
                seq = w.execute("SELECT max(sequence) + 1 FROM messages").fetchone()[0]
                w.execute("INSERT INTO messages (id, run_id, sequence, from_handle, to_handle, subject, body, type)"
                          " VALUES ('msg_redact', ?, ?, 'dispatch:x', 'run:x', 'live', ?, 'status')",
                          (F.RUN_ACTIVE, seq, "env " + self.tok["github-token"]))
                w.commit()
            finally:
                w.close()
            deadline = time.monotonic() + 5
            seen = None
            while time.monotonic() < deadline and seen is None:
                line = resp.fp.readline().decode("utf-8")
                if line.startswith("data: ") and "msg_redact" in line:
                    seen = json.loads(line[6:])
            self.assertIsNotNone(seen)
            self.assertEqual(seen["body"], "env [redacted:github-token]")
        finally:
            conn.close()

    def test_no_redact_shows_raw(self):
        _, _, body = request(self.raw_port, "/api/snapshot?run=" + F.RUN_ACTIVE)
        self.assertIn(self.tok["github-token"], body.decode("utf-8"))
        self.assertNotIn("[redacted:", body.decode("utf-8"))

    def test_once_redacted_unless_no_redact(self):
        base = [sys.executable, "-m", "orca_board", "--db", self.db, "--once", "--run", F.RUN_ACTIVE]
        out = subprocess.run(base, cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 0, out.stderr)
        self._assert_clean(out.stdout)
        self.assertIn("[redacted:github-token]", out.stdout)
        out = subprocess.run(base + ["--no-redact"], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertIn(self.tok["github-token"], out.stdout)

    def test_no_redact_warns_at_startup(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            free = s.getsockname()[1]
        proc = subprocess.Popen([sys.executable, "-m", "orca_board", "--db", self.db, "--port", str(free),
                                 "--no-redact"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                text=True)
        try:
            lines = [proc.stderr.readline(), proc.stderr.readline()]
            self.assertIn("WARNING: --no-redact", "".join(lines))
        finally:
            proc.terminate()
            proc.wait(timeout=10)
            proc.stderr.close()


class RedactBeforeCutTests(unittest.TestCase):
    """Text that is cut to a length is masked first, so a cut never leaves the start of a secret. The plugin's
    reader has the same cases in tests/plugin/hardening.test.ts."""

    TOKEN = FAKES["github-token"][0]

    def test_wherever_the_cut_falls(self):
        for before in range(0, len(self.TOKEN) + 2):
            text = "x" * (99 - before) + " " + self.TOKEN + " and more text after it " * 20
            out, cut = redact.redact_then_cap(text, 100)
            self.assertTrue(cut)
            self.assertLessEqual(len(out), 100)
            self.assertNotIn(self.TOKEN[:5], out, before)

    def test_masking_never_brings_a_split_secret_into_view(self):
        # The first secrets shrink by so much that the end of the part read shows: it must not end in a secret.
        long = "Bearer " + "a1B2" * 500
        for pad in range(0, 60):
            text = (long + " ") * 2 + "y" * (100 + redact.MARGIN - 2 * len(long) - 2 - 60 + pad) + " " + self.TOKEN + " z"
            out, _ = redact.redact_then_cap(text, 100)
            self.assertNotIn("a1B2", out)
            self.assertNotIn(self.TOKEN[:5], out, pad)

    def test_truncated_only_when_text_was_left_out(self):
        self.assertEqual(redact.redact_then_cap("a" * 10, 10), ("a" * 10, False))
        self.assertEqual(redact.redact_then_cap("a" * 11, 10), ("a" * 10, True))
        self.assertEqual(redact.redact_then_cap("", 10), ("", False))

    def test_a_large_body_is_quick(self):
        t = time.monotonic()
        redact.redact_then_cap("a-" * 200_000, 4000)
        self.assertLess(time.monotonic() - t, 5.0)

    def test_message_bodies_and_title_patterns(self):
        with tempfile.TemporaryDirectory(prefix="orca-board-cut-") as tmp:
            db = F.build(os.path.join(tmp, "orchestration.db"))
            w = sqlite3.connect(db)
            w.execute("UPDATE messages SET body = ? WHERE sequence = 6", ("w" * 3989 + " " + self.TOKEN + " tail " * 9,))
            w.execute("UPDATE tasks SET task_title = ?", ("t" * 69 + " " + self.TOKEN,))
            w.commit()
            w.close()
            for redacted in (True, False):
                conn = board_sql.connect(db, redacted)
                try:
                    body = next(m for m in board_sql.messages(conn) if m["sequence"] == 6)
                    pattern = conn.execute("SELECT title_pattern(task_title) FROM tasks LIMIT 1").fetchone()[0]
                finally:
                    conn.close()
                self.assertTrue(body["body_truncated"])
                self.assertEqual(len(body["body"]), 4000)
                self.assertEqual(self.TOKEN[:5] in body["body"], not redacted)
                self.assertEqual(self.TOKEN[:4] in pattern, not redacted)


# --------------------------------------------------------------------------------------------- supply chain

class VendorTests(unittest.TestCase):

    def test_d3_matches_recorded_hash(self):
        vendor = os.path.join(STATIC, "vendor")
        with open(os.path.join(vendor, "VENDOR.json"), encoding="utf-8") as fh:
            meta = json.load(fh)
        self.assertEqual(set(meta), {"d3.js"})
        d3 = meta["d3.js"]
        with open(os.path.join(vendor, "d3.js"), "rb") as fh:
            data = fh.read()
        self.assertEqual(hashlib.sha256(data).hexdigest(), d3["sha256"])
        self.assertIn(("d3 v" + d3["version"]).encode(), data[:200])
        # Readable, not packed: Orca's plugin directory holds minified or escaped code for review.
        self.assertLess(max(len(line) for line in data.splitlines()), 2000)
        self.assertNotIn(b"\\x", data)
        self.assertTrue(os.path.exists(os.path.join(vendor, d3["license_file"])))


if __name__ == "__main__":
    unittest.main()
