"""Board sources: other orca-board servers this board shows next to its own database.

`orca-board --source LABEL=URL` (or ORCA_BOARD_SOURCES) names another board server, for example the
one on a remote Orca host reached over a VPN. The page and scripts address it on the existing
endpoints with `source=<label>`; this server then GETs the same endpoint from that server and passes
the answer on. It never sends anything but those GETs, never follows a redirect, and never reaches a
URL that was not configured at startup, so it is not a proxy anyone can point elsewhere.

Standard library only (http.client, ssl). No SQL here.
"""

import http.client
import json
import queue
import re
import socket
import ssl
import sys
import threading
import time
from urllib.parse import urlencode, urlsplit

from . import __version__, redact

DEFAULT_LABEL = "This machine"
SOURCES_ENV = "ORCA_BOARD_SOURCES"
LABEL_ENV = "ORCA_BOARD_LABEL"
MAX_SOURCES = 8

# What may be asked of a remote source: the GET endpoints of docs/reference/api.md, each with its
# documented query parameters, and the pattern each value must match. The plugin's worker allows
# the same (orca-panel/src/relay.ts GET_ENDPOINTS / EVENTS_PARAMS, plus `source` and /api/sources,
# which are answered by the board the plugin talks to); tests/test_sources.py checks the two agree.
RUN = r"^[A-Za-z0-9_.:-]{1,128}$"
INT = r"^[0-9]{1,9}$"
LABEL = r"^[A-Za-z0-9 _.-]{1,40}$"
FORWARD_GET = {
    "/api/health": {},
    "/api/snapshot": {"run": RUN, "messages": INT},
    "/api/history": {"run": RUN},
    "/api/profiles": {"run": RUN, "window": INT},
}
FORWARD_EVENTS = {"run": RUN, "since": INT}
SSE_EVENTS = ("hello", "message", "task", "dispatch", "gate", "run", "stats")

CONNECT_TIMEOUT = 4.0      # seconds to open a connection (and TLS) to a source
READ_TIMEOUT = 15.0        # seconds a GET may wait for the source's answer
STREAM_READ_TIMEOUT = 40.0  # a source's event stream pings every 15 s; 40 s of silence means it is gone
FAIL_FAST_SECONDS = 5.0    # after a failure, further GETs are refused at once for this long
PROBE_SECONDS = 30.0       # how often an idle source is checked, so /api/sources stays current
PROBE_DOWN_SECONDS = 10.0  # the same for a source that is unreachable, so it shows as live again soon
MAX_BODY = 32 * 1024 * 1024
MAX_LINE = 4 * 1024 * 1024
MAX_STREAMS_PER_SOURCE = 8  # relayed event streams per source; all of them also count against the 16
# A dropped stream is reopened after these pauses (a short VPN hiccup goes unnoticed); after that the
# stream to the page is ended, so the page shows the source as reconnecting within a few seconds.
RECONNECT_DELAYS = (1.0, 3.0)

LOOPBACK = ("127.0.0.1", "localhost", "::1")
_HOST_NAME = re.compile(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*")
ADDRESS_RULE = ("use http://127.0.0.1:<port> (or localhost, [::1]) or https://<host name>[:port], "
                "with no path, query or user name")


# --------------------------------------------------------------------------------------------- parsing

def board_origin(value):
    """The origin ('scheme://host[:port]') of an allowed source URL, or None. Allowed: loopback http
    on any port, or https with a host name (not an IP address) and an optional port. Never a path,
    query, fragment or credentials. The same rule as boardOrigin() in orca-panel/src/relay.ts."""
    text = str(value or "").strip()
    if not text or len(text) > 256 or re.search(r"[?#\s\\]", text):
        return None
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        return None
    if parts.username is not None or parts.password is not None or "@" in parts.netloc:
        return None
    if parts.path not in ("", "/") or parts.query or parts.fragment:
        return None
    host = (parts.hostname or "").lower()
    if not host:
        return None
    if parts.scheme == "http":
        if host not in LOOPBACK:
            return None
        name = "[::1]" if host == "::1" else host
        return "http://%s%s" % (name, "" if port in (None, 80) else ":%d" % port)
    if parts.scheme != "https":
        return None
    if ":" in host or re.fullmatch(r"[0-9.]+", host) or not _HOST_NAME.fullmatch(host):
        return None
    return "https://%s%s" % (host, "" if port in (None, 443) else ":%d" % port)


def parse_label(value, what="label"):
    """A source label: 1-40 letters, digits, spaces, '_', '.' or '-'. Raises ValueError."""
    label = " ".join(str(value or "").split())
    if not re.fullmatch(LABEL, label):
        raise ValueError("bad %s: use 1-40 letters, digits, spaces, '_', '.' or '-'" % what)
    return label


def parse_sources(values, local_label=DEFAULT_LABEL, own_port=None):
    """Validate --source / ORCA_BOARD_SOURCES entries, each 'LABEL=URL' (an entry may hold several,
    separated by commas or new lines). Returns [(label, origin)]. Raises ValueError with the reason, which
    names the entry by its number or label and never repeats what was given: an address may hold a password,
    and one given without a label, or with a '=' in it, lands in the other parts of the entry."""
    out = []
    seen = {local_label.lower()}
    n = 0
    for raw in values:
        for item in re.split(r"[,\r\n]", str(raw or "")):
            item = item.strip()
            if not item:
                continue
            n += 1
            label, eq, url = item.partition("=")
            if not eq or not label.strip():
                raise ValueError("source %d: give LABEL=URL, for example Remote=https://board.example.ts.net" % n)
            label = parse_label(label, "source label (source %d)" % n)
            origin = board_origin(url)
            if not origin:
                raise ValueError("source %s: address not allowed; %s" % (label, ADDRESS_RULE))
            if label.lower() in seen:
                raise ValueError("source label %r is used twice (the board's own database is %r; "
                                 "change it with --label)" % (label, local_label))
            if own_port is not None and origin.startswith("http://") and urlsplit(origin).port == own_port:
                raise ValueError("source %s points at this board itself (port %d)" % (label, own_port))
            seen.add(label.lower())
            out.append((label, origin))
    if len(out) > MAX_SOURCES:
        raise ValueError("at most %d sources" % MAX_SOURCES)
    return out


def query_for(path, query):
    """The query string to forward for an allowlisted path, from the request's parameters (without
    `source`). Raises ValueError naming what is not allowed."""
    allowed = FORWARD_EVENTS if path == "/api/events" else FORWARD_GET.get(path)
    if allowed is None:
        raise ValueError("path not allowed for a source: %s" % path[:80])
    out = {}
    for key, value in query.items():
        if key == "source":
            continue
        pattern = allowed.get(key)
        if pattern is None:
            raise ValueError("query parameter not allowed on %s: %s" % (path, key[:40]))
        if not re.fullmatch(pattern, value):
            raise ValueError("bad value for %s" % key[:40])
        out[key] = value
    return urlencode(out)


def short_error(exc):
    """One short line for an error from a source: no tracebacks, no headers, secrets masked, at most
    160 characters."""
    if isinstance(exc, ssl.SSLCertVerificationError):
        text = "certificate not trusted (%s)" % (exc.verify_message or "verification failed")
    elif isinstance(exc, (socket.timeout, TimeoutError)):
        text = "timed out"
    elif isinstance(exc, ConnectionRefusedError):
        text = "connection refused"
    elif isinstance(exc, socket.gaierror):
        text = "host name not found"
    else:
        text = str(exc) or exc.__class__.__name__
    text, _ = redact.redact_then_cap(text, 160)  # masked before the cut, which could split a secret
    return "".join(c if 31 < ord(c) < 127 else " " for c in text)


class SourceError(Exception):
    """A source did not give a usable answer. `status` is what this server answers instead."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


# --------------------------------------------------------------------------------------------- one source

class RemoteSource:
    """Another board server, read with GETs only. Keeps a status for /api/sources:
    'live' (it answered), 'reconnecting' (not reached yet, or retrying) or 'unreachable'."""

    kind = "remote"

    def __init__(self, label, origin, connect_timeout=CONNECT_TIMEOUT, read_timeout=READ_TIMEOUT):
        self.label = label
        self.origin = origin
        parts = urlsplit(origin)
        self.https = parts.scheme == "https"
        self.host = parts.hostname or ""
        self.port = parts.port or (443 if self.https else 80)
        self.connect_timeout = connect_timeout
        self.read_timeout = read_timeout
        self.status = "reconnecting"
        self.error = None
        self.last_ok = 0.0
        self.last_fail = 0.0
        self.lock = threading.Lock()
        self.streams = threading.BoundedSemaphore(MAX_STREAMS_PER_SOURCE)
        self._ctx = ssl.create_default_context() if self.https else None  # normal certificate checks

    # -- status

    def ok(self, note=None):
        with self.lock:
            self.status, self.error, self.last_ok = "live", note, time.monotonic()

    def failed(self, message, status="unreachable"):
        with self.lock:
            self.status, self.error, self.last_fail = status, message, time.monotonic()

    def info(self):
        with self.lock:
            return {"label": self.label, "kind": "remote", "status": self.status, "error": self.error,
                    "address": self.origin}

    # -- HTTP

    def _connection(self, timeout):
        if self.https:
            conn = http.client.HTTPSConnection(self.host, self.port, timeout=self.connect_timeout,
                                               context=self._ctx)
        else:
            conn = http.client.HTTPConnection(self.host, self.port, timeout=self.connect_timeout)
        conn.connect()
        conn.sock.settimeout(timeout)
        conn.board_sock = conn.sock  # see EventReader.sock
        return conn

    def _request(self, target, accept, timeout):
        """Open a connection and send one GET; returns (conn, response). Raises SourceError."""
        conn = None
        try:
            conn = self._connection(timeout)
            conn.putrequest("GET", target, skip_accept_encoding=True)
            conn.putheader("Accept", accept)
            conn.putheader("User-Agent", "OrcaBoard/%s (source relay)" % __version__)
            conn.endheaders()
            return conn, conn.getresponse()
        except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
            if conn is not None:
                conn.close()
            timed_out = isinstance(exc, (socket.timeout, TimeoutError))
            msg = short_error(exc)
            self.failed(msg)
            raise SourceError(504 if timed_out else 502, "%s: not reachable (%s)" % (self.label, msg))

    def _refused(self, resp, want):
        """Why this answer is not one a board server gives (so it is not passed on), or None."""
        if resp.status == 421:
            return ("%s refused the Host header %s (421); start that board with --allow-host %s"
                    % (self.label, self.host, self.host))
        if resp.status == 403:
            return "%s refused the request (403)" % self.label
        if 300 <= resp.status < 400:
            return "%s answered a redirect (%d), which is not followed" % (self.label, resp.status)
        ctype = (resp.getheader("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != (want if resp.status == 200 else "application/json"):
            return "%s did not answer like an Orca Board (HTTP %d, %s)" % (
                self.label, resp.status, ctype or "no content type")
        return None

    def get(self, path, query_string):
        """GET an allowlisted endpoint. Returns (status, parsed JSON). Raises SourceError."""
        with self.lock:
            recent = self.status == "unreachable" and time.monotonic() - self.last_fail < FAIL_FAST_SECONDS
            error = self.error
        if recent:
            raise SourceError(502, "%s: not reachable (%s)" % (self.label, error))
        target = path + ("?" + query_string if query_string else "")
        conn, resp = self._request(target, "application/json", self.read_timeout)
        try:
            refused = self._refused(resp, "application/json")
            if refused:
                self.failed(refused)
                raise SourceError(502, refused)
            try:
                body = resp.read(MAX_BODY + 1)
            except (OSError, http.client.HTTPException) as exc:
                msg = short_error(exc)
                self.failed(msg)
                raise SourceError(504 if isinstance(exc, (socket.timeout, TimeoutError)) else 502,
                                  "%s: answer cut off (%s)" % (self.label, msg))
            if len(body) > MAX_BODY:
                raise SourceError(502, "%s: answer larger than %d MiB" % (self.label, MAX_BODY >> 20))
            try:
                data = json.loads(body.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                self.failed("answered with something that is not JSON")
                raise SourceError(502, "%s answered with something that is not JSON" % self.label)
            err = data.get("error") if isinstance(data, dict) and resp.status >= 500 else None
            # A board that answers is live, even when its own database has a problem (503).
            self.ok("answered %d: %s" % (resp.status, short_error(err)) if err else None)
            return resp.status, data
        finally:
            conn.close()

    def probe(self):
        """Check /api/health, for the status only."""
        with self.lock:
            idle = time.monotonic() - max(self.last_ok, self.last_fail)
            every = PROBE_DOWN_SECONDS if self.status == "unreachable" else PROBE_SECONDS
        if idle < every:
            return
        try:
            self.get("/api/health", "")
        except SourceError:
            pass

    def open_stream(self, query_string):
        """GET /api/events. Returns an EventReader, or (status, JSON) when the source answered with an
        error such as 404 unknown run. Raises SourceError."""
        target = "/api/events" + ("?" + query_string if query_string else "")
        conn, resp = self._request(target, "text/event-stream", STREAM_READ_TIMEOUT)
        refused = self._refused(resp, "text/event-stream")
        if refused:
            conn.close()
            self.failed(refused)
            raise SourceError(502, refused)
        if resp.status != 200:
            try:
                data = json.loads(resp.read(MAX_BODY).decode("utf-8"))
            except (OSError, http.client.HTTPException, UnicodeDecodeError, ValueError):
                data = {"error": "%s answered %d" % (self.label, resp.status)}
            finally:
                conn.close()
            return resp.status, data
        self.ok()
        return EventReader(conn, resp)


class EventReader:
    """Reads one source's event stream on its own thread and hands complete events to the relaying
    handler through a queue, so the handler can keep checking its own client and the server's
    shutdown. Items: ('event', name, data) and finally ('end', reason).

    close() may be called from the handler thread while this thread is blocked reading. It only marks
    the reader closed and shuts the socket down, which wakes the read; the reading thread itself then
    closes the response and the connection. (Closing them from the other thread under a blocked read
    of a chunked response made http.client raise AttributeError in the reader: issue found on Windows.)"""

    def __init__(self, conn, resp):
        self.conn = conn
        self.resp = resp
        # The socket, kept here: http.client drops conn.sock for a response that ends with the
        # connection, but the response still reads from it, and close() must be able to wake that read.
        self.sock = getattr(conn, "board_sock", None) or conn.sock
        self.items = queue.Queue(maxsize=1000)
        self.closed = False
        self._close_lock = threading.Lock()
        self.thread = threading.Thread(target=self._run, name="orca-board-source-stream", daemon=True)
        self.thread.start()

    def _put(self, item):
        while not self.closed:
            try:
                self.items.put(item, timeout=1.0)
                return
            except queue.Full:
                continue
        try:  # closed: nobody waits any more, but leave the end marker when there is room
            self.items.put_nowait(item)
        except queue.Full:
            pass

    def _run(self):
        name, data = "message", []
        reason = "event stream ended"
        try:
            while not self.closed:
                line = self.resp.readline(MAX_LINE + 1)
                if not line:
                    break
                if len(line) > MAX_LINE:
                    reason = "event too large"
                    break
                text = line.decode("utf-8", "replace").rstrip("\r\n")
                if text == "":
                    if data:
                        self._put(("event", name, "\n".join(data)))
                    name, data = "message", []
                    continue
                if text.startswith(":"):
                    continue
                field, _, value = text.partition(":")
                if value.startswith(" "):
                    value = value[1:]
                if field == "event":
                    name = value
                elif field == "data":
                    data.append(value)
        except Exception as exc:  # noqa: BLE001 - nothing may escape this thread
            # After close() any error is how the shut-down socket ends the read. Otherwise: OSError,
            # HTTPException (IncompleteRead: the source cut a chunk short), ValueError (a bad chunk
            # size) or the AttributeError http.client raises on a response closed under it.
            reason = "closed" if self.closed else short_error(exc)
        if self.closed:
            reason = "closed"
        self._put(("end", reason))
        for thing in (self.resp, self.conn):
            try:
                thing.close()
            except Exception:  # noqa: BLE001
                pass

    def close(self):
        """Stop reading. Safe to call more than once and from any thread."""
        with self._close_lock:
            if self.closed:
                return
            self.closed = True
        if self.sock is None:
            return
        try:
            self.sock.shutdown(socket.SHUT_RDWR)  # wakes the blocked read on Linux and macOS
        except OSError:
            pass
        if sys.platform == "win32":
            # Winsock: shutdown() does not wake a recv() another thread is blocked in, closing the socket
            # does. socket.close() would only drop a reference while the response's file object holds
            # one, so close the handle itself. The reader then gets an OSError and ends as "closed".
            try:
                self.sock._real_close()
            except Exception:  # noqa: BLE001
                pass


# --------------------------------------------------------------------------------------------- the set

class Sources:
    """The board's own database (local) plus the configured remote sources, by label."""

    def __init__(self, local_label=DEFAULT_LABEL, remotes=(), **remote_kw):
        self.local_label = local_label
        self.remotes = [RemoteSource(label, origin, **remote_kw) for label, origin in remotes]
        self._by_label = {r.label.lower(): r for r in self.remotes}
        self._prober = None

    def find(self, label):
        """None for the local database (no label, or the local label); a RemoteSource; KeyError otherwise."""
        if label is None or label == "" or label.lower() == self.local_label.lower():
            return None
        try:
            return self._by_label[label.lower()]
        except KeyError:
            raise KeyError(label) from None

    def start_probing(self, stopping):
        """Check each remote now and then in the background, so /api/sources is current."""
        if not self.remotes or self._prober is not None:
            return

        def loop():
            while not stopping.is_set():
                for remote in self.remotes:
                    if stopping.is_set():
                        break
                    remote.probe()
                stopping.wait(5.0)

        for remote in self.remotes:
            remote.last_ok = remote.last_fail = -PROBE_SECONDS  # probe each one right away
        self._prober = threading.Thread(target=loop, name="orca-board-source-probe", daemon=True)
        self._prober.start()
