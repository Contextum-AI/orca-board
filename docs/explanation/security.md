# Security model

For people deciding whether to run the board, and for contributors changing the server. How to report a
vulnerability: [SECURITY.md](../../SECURITY.md).

## What the board is

A read-only HTTP server on `127.0.0.1` with **no authentication**. It reads Orca's database (opened `mode=ro`, with
`PRAGMA query_only`), serves one page and five JSON/SSE endpoints, and never writes anything. The one command it
runs is Orca's read-only `terminal list --json` (an argument list, no shell, 3 s timeout, cached for 30 s), to tell
whether a run's coordinator terminal is still open; `ORCA_BOARD_ORCA_CLI=` turns it off. With
`--source` it also reads other board servers, with GET requests only.
Anyone who can reach the port can read every run, so the protections below are about who *can* reach it, and what
they get when they do.

## Threats and what stops them

| # | Threat | Defence |
|---|---|---|
| a | **DNS rebinding.** A web page you visit points its own hostname at `127.0.0.1` and reads `/api/*` as if it were the same site. Message bodies can hold secrets. | Every request must carry `Host: 127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (plus hosts you add with `--allow-host`). Anything else gets `421` with a plain-text note naming the fix, and no data. An `/api/*` request with an `Origin` header must come from one of those hosts too, or it gets `403`. No CORS headers are ever sent. |
| b | **Framing and embedding** by another site (clickjacking, reading pixels). | `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` on every response; `Cross-Origin-Resource-Policy: same-origin` and `Cross-Origin-Opener-Policy: same-origin`. |
| c | **Secrets inside Orca data**: tokens pasted into task specs, results, worker errors, gate questions or message bodies, shown on screen or sent over the API. | Redaction is **on by default**: every string the API returns (and `--once` prints) goes through `orca_board/redact.py`, which, with the patterns in `orca_board/redact.json`, replaces GitHub, OpenAI, Anthropic, AWS, Slack and Google keys, JWTs, PEM private keys, Bearer tokens, `user:password@` in URLs and `*TOKEN*=`, `*SECRET*=`, `*PASSWORD*=`, `*API_KEY*=` values with markers such as `[redacted:github-token]`. Message bodies are masked before they are cut to 4000 characters, over those and at most 4096 more: a secret that runs on past that can still be split. `--no-redact` turns it off and prints a warning. Pattern matching is a safety net: a secret with no recognisable shape gets through, and the server's Python misses most shapes when they directly follow a non-ASCII letter such as `é` (the plugin's local reader does not). |
| d | **Path traversal** or odd paths in static serving. | The server sends exactly three paths (`/`, `/index.html`, `/vendor/d3.js`) from a fixed table. Paths with `..`, `%`-encoding, backslashes or other unexpected characters get `400`; every other path gets `404`. Nothing is looked up on disk from the request. |
| e | **Resource exhaustion.** | At most 16 concurrent `/api/events` streams (`503` with `Retry-After` beyond that); request target capped at 2048 bytes (`414`); `messages=` clamped to 0–2000; a 30-second socket timeout closes idle connections and streams whose client stopped reading. |
| f | **Supply chain.** | No runtime dependencies. A readable bundle of the d3 v7 modules the page uses is vendored, built from pinned versions by `dev/d3/build.mjs`, with its sha256 recorded in `orca_board/static/vendor/VENDOR.json` and checked by a test. GitHub Actions are pinned to full commit SHAs, workflows default to `contents: read`, and Dependabot proposes action updates weekly. |
| g | **The repo leaking tokens or personal data.** | `.gitignore` excludes `.env*`, keys, certificates and every database file; the `Security` workflow runs gitleaks over the whole git history and CodeQL over the Python and JavaScript on every push and pull request; the tests build their synthetic database at run time and assemble fake secrets from pieces. |
| h | **Board sources (`--source`) used as a proxy**, or a source that misbehaves. | Only the sources given at startup, by label: there is no parameter that carries a URL, and a `source=` that names no source gets `404`. Source URLs are loopback `http` or `https` with a host name, with no path, query or credentials, checked at startup (exit `2` otherwise). Only the documented GET endpoints are sent on, each with only its documented parameters, values checked against the same patterns the Orca plugin uses (a test keeps the two lists equal); `/api/sources`, the page and anything else are never forwarded, and sources are not transitive. Requests are plain GETs without cookies, `Origin` or the client's headers; redirects are not followed; `https` verifies the certificate and host name. Answers must be JSON (or an event stream) from a board; they are redacted again here unless `--no-redact`, and only known event names are relayed. Timeouts (4 s connect, 15 s answer), a 32 MiB cap, a 5 s fail-fast after an error, and at most 8 relayed streams per source, each also counting against the 16. The browser never talks to a source: the CSP keeps `connect-src 'self'`, and the Host, Origin and header checks apply to every request as before. |

The page itself runs under a strict policy: `default-src 'none'`, scripts and styles only from the server itself or
the page's own inline blocks (allowed by sha256 hashes computed when the server starts), `connect-src 'self'`,
`img-src 'self' data:`, `base-uri 'none'`, `form-action 'none'`. Database text is always inserted as text, never as
HTML. Other responses carry `default-src 'none'`, plus `X-Content-Type-Options: nosniff`, `Referrer-Policy:
no-referrer`, and `Cache-Control: no-store`.

## The Orca plugin's built-in local source

Inside the Orca desktop app the plugin reads this desktop's `orchestration.db` itself (`orca-panel/src/local/`),
from Orca's own worker process. That source **opens no port**: there is no HTTP surface for it, so threats a, b, d
and e above do not arise for it; the page reaches it only through Orca's plugin messaging. It keeps the read-only
layers (`node:sqlite` `readOnly`, `PRAGMA query_only`, the shared SELECT-only SQL, read transactions only) and the
redaction of threat c, with the same `redact.json` patterns, always on. It reads the file Orca names in
`ORCA_USER_DATA_PATH`, and reading it needs no capability (a trusted-worker plugin runs as your user and can read
your files; reading Orca's data folder is what this source does with that). Board servers in the same setting go
through the relay's allowlist as before, and the worker follows no redirect, so a server in the setting cannot send a
request on to an address that is not. Besides `settings:own` (Board sources), the plugin asks for `workspace:read`
and `workspace:write`. Show in Orca uses both when someone clicks it: it lists workspaces and their terminals and
focuses a terminal or shows a workspace (`orca-panel/src/jump.ts`). The local source uses `workspace:read` to see
whether a run's coordinator terminal is still open (`orca-panel/src/local/terminals.ts`), and keeps only terminal ids. A view can only pass what the board shows
(terminal handles, a worktree path, a task title), checked for shape; nothing reaches a terminal's input or output.

## Out of scope

- **Other users and processes on the same machine.** Anything that can open a socket to `127.0.0.1` can read the
  board, and anything that can read your home directory can read Orca's database directly.
- **Exposing the board yourself.** A reverse proxy or port forward that publishes the port publishes your runs.
  [Remote access](../guides/remote-access.md) keeps it private; add the proxy's or tunnel's host name with
  `--allow-host`.
- **A compromised browser or browser extension**, which can read any page you open.

## When you add something

- A new endpoint goes through the same handler, so it inherits the Host, Origin and header checks; return its data
  through `_json()` or `_event()` so it is redacted. If remote sources should answer it too, add it to `FORWARD_GET`
  in `orca_board/sources.py` and to `GET_ENDPOINTS` in `orca-panel/src/relay.ts` (`tests/test_sources.py` checks
  they agree).
- A new static file has to be added to `STATIC_FILES` in `server.py`; nothing else is served.
- A new inline `<script>` or `<style>` block is hashed automatically; inline event handlers (`onclick=`), `style=`
  attributes and external URLs are blocked by the policy and rejected by `tests/test_security.py`.
