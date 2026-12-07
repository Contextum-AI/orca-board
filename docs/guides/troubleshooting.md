# Troubleshooting

For anyone whose board does not start, stays empty or stops updating. Start with
`curl -s http://127.0.0.1:8510/api/health`: it shows which database the server reads and whether the schema matches.

## `port 8510 is already in use`

The server exits with status 2 when its port is taken, often by a board that is already running (check
`systemctl --user status orca-board`). Use another port: `orca-board --port 8511` or `ORCA_BOARD_PORT=8511`.

## The server exits saying the database does not exist

Exit status 1. Orca creates `~/.orca/orchestration.db` the first time you run an orchestration; run one, or point the
board at another file with `--db PATH` or `ORCA_BOARD_DB`.

## `schema_ok` is `false`

Your Orca version renamed or dropped a column the board reads. `/api/health` lists them in `missing`, and the server
warns about them at startup; the parts of the board that use them come out empty. The board is tested with Orca
1.4.274. Please [open a bug report](https://github.com/Contextum-AI/orca-board/issues/new?template=bug_report.md)
with your Orca version and the `missing` list.

## The board is empty

- No run yet: the rail is empty until Orca has run an orchestration.
- Wrong database: compare `db` in `/api/health` with the database your Orca uses.
- A run with no tasks: the tree shows only the coordinator until it dispatches.

## "Cannot reach the Orca Board server"

The page loaded but the server stopped, or a proxy is in between. The page reconnects on its own once the server is
back. Behind a proxy, make sure it does not buffer `/api/events` (see [remote access](remote-access.md)).

## `421 Misdirected Request`

The board answers only requests addressed to `127.0.0.1`, `localhost` or `[::1]` with its own port, so that other
web pages cannot read it. You see `421` when the browser uses another name or port: an SSH tunnel on a different
local port, a reverse proxy, or a VPN name. The response names the host and the fix, and the server logs the first
refusal of each host to stderr. Restart the board with that host allowed, for example
`orca-board --allow-host localhost:8511`, or set `ORCA_BOARD_ALLOWED_HOSTS=localhost:8511`; or tunnel to the same port
on both ends (`ssh -L 8510:127.0.0.1:8510`), which needs nothing. See [remote access](remote-access.md).

## `403` with "came from a page at Origin"

A web page served by something other than the board tried to read the API. If that page is the board itself behind a
proxy or tunnel name, allow the name with `--allow-host` as above. Scripts and `curl` send no `Origin` and are not
affected.

## `503 too many event streams`

At most 16 live streams (`/api/events`) can be open at once, roughly one per board tab or panel. Close spare tabs;
the page reconnects by itself when a slot frees up.

## `400 bad path` or `414`

The board serves only `/`, `/index.html`, `/vendor/d3.js` and `/api/*`. Paths with `..`, `%`-escapes or
backslashes are refused with `400`, and request lines over 2048 bytes with `414`.

## Some tabs never load or stop updating

Browsers allow about six HTTP/1.1 connections per host, and every board tab keeps one open for its live stream. With
several board tabs open, new tabs wait for a free connection. Close spare tabs, or spread them over host names that
count separately, such as `127.0.0.1` and `localhost`.

## Animations are missing

The board honours your system's reduced-motion setting: with it on, busy workers get a steady halo instead of a
pulse, failures do not shake, and a message shows as a ripple at its target instead of a flying particle.

Still stuck? See [SUPPORT.md](../../SUPPORT.md).
