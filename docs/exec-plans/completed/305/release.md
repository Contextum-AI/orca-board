# 305 / release: task note

Podwatch v0.4.7, the "release: v0.4.7" PR prepared for the Orca plugin directory's code review. Plan:
[`../305.md`](../305.md).

## Done

1. d3 bundle readable. `dev/d3/build.mjs` turns minification off by name (`minifyWhitespace`, `minifyIdentifiers`,
   `minifySyntax` all false) and lays out esbuild's output with Prettier 3.10.1 (pinned exactly in
   `dev/d3/package.json` and the lock file, default settings). esbuild's `absWorkingDir` is the script's own folder,
   so the module comments and the file are the same from any working directory (they differed before between
   `dev/d3` and the repository root). Licence banner kept, plus a line naming the build tools. CI's rebuild check
   runs unchanged (`cd dev/d3 && npm ci --ignore-scripts && node build.mjs`, then `git diff --exit-code`).
   Result: `d3.js` 177,386 bytes (was 161,584), 6276 lines, longest line 147 characters (was 1012).
2. `orca_board/redact.json` and `orca-panel/shared/redact.json`: one pattern per line, `json.load` of old and new
   equal.
3. Names: the plugin README is titled Podwatch ("the Orca plugin of Orca Board"); the worker's no-`node:sqlite` log
   line starts `Podwatch:`; the relay's messages say "The Orca Board server is not running at …" and "Check that an
   Orca Board server runs there"; the compact panel's callout says "board server not reachable" (local source:
   "cannot read this desktop's runs"); protocol.ts's header; the page's console warnings (`Podwatch:`), no-server
   text ("Cannot reach the Orca Board server.") and setup card ("Start the Orca Board server on this computer"),
   changed in `orca_board/static/index.html` and re-synced (in Orca the empty board now says "No board source
   answers."; see the review fixes below). Troubleshooting guides follow. README test paths fixed
   (`tests/plugin/`).
4. `orca-panel/ACCESS.md` (linked from the plugin README). The local reader now checks the schema against
   `REQUIRED_COLUMNS` before the first data query on a connection: a missing table or column gives a 503 naming it,
   from every endpoint but health, with no data query run; a failed check is repeated on the next request. A locked
   file has its own message. `tests/plugin/access.test.ts` (7 tests, fixture only).
5. Version 0.4.7 in `orca_board/__init__.py` (pyproject reads it) and `orca-panel/orca-plugin.json`; CHANGELOG
   `[0.4.7] - 2026-12-07` with compare links. No `orca-catalog.json` change.
6. Verified locally:
   - `python3 -m pytest tests/test_plugin_folder.py -q`: 5 passed.
   - `PYTHON=python3 node --test 'tests/plugin/**/*.test.ts'`: 159 passed (161 after the review fixes).
   - d3 rebuild check as CI runs it: `git diff --exit-code -- orca_board/static/vendor/` clean, `sync_plugin.py
     --check` clean.
   - Also: `tests/test_security.py`, `tests/test_xplat.py`, `tests/test_redact_data.py` (affected by the page, d3 and
     redact.json): passed.
   - `orca plugin validate orca-panel`: ok.
   - `orca plugin test orca-panel` cannot run on this headless host (Orca's plugin runtime files are missing; the
     plugin README says so). `src/panel.test.tsx` has only string updates.

### `orca plugin inspect orca-panel`

```
local.board-panel 0.4.7 (trusted-worker)
  Runs its own code in a separate Node.js process on the Orca host, with your user account’s access to that machine.
  - Read and change the plugin's own settings
  - Read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, and get notified when they change
  - Open and rename your workspaces, hide projects from the sidebar or show them again, focus their terminals, open their files in Orca, and run its built-in commands
  adds panels: Podwatch
  adds panels: Podwatch (compact)
  adds customEditors: Podwatch
  Loading or enabling it needs --approve <fingerprint>; Orca prints the fingerprint.
Content hash: 5bd541d3dfafb3c2ad0a33e517bd71f5bbb31e79535b2b3839a69c8e3861d099 (65 files, 1075941 bytes)
```

After the review fixes (the first push had 2967dedb…, 1,069,037 bytes). 0.4.6 was 64 files, 1,039,502 bytes.
Limits: 80 files, 1.5 MB.

### Largest files and their longest lines

| File | Bytes | Lines | Longest line |
|---|---|---|---|
| `shared/static/vendor/d3.js` | 177,386 | 6276 | 147 characters (line 1695, a template literal) |
| `shared/static/index.html` | 166,686 | 3064 | 266 characters (line 828, hand-written) |
| `assets/icon.png` | 112,392 | (image) | |
| `src/local/board.ts` (largest text file after those) | 28,704 | 680 | 158 characters (line 626) |

## Review fixes (independent review of #33, five P1 findings, "mergeable after P1 fixes")

| Finding | Commit | Fix |
|---|---|---|
| P1-1 schema check cached per connection | `fix(local): check the schema in every read transaction…` | The check runs inside every read transaction, before its first data query (never cached). Fixture test on one open reader: compatible 200, a column dropped by another connection 503 with no reopen and nothing prepared but `table_columns.sql`, repaired 200. ACCESS.md scopes the guarantee to a genuine Orca schema of ordinary tables (names are checked, not object kinds or rowids). Also rewords the mismatch and locked texts (part of P1-2). |
| P1-2 503 and recovery | `fix(orca-panel): recover the views after a 503…` | Compact watcher asks the panel to re-read after a local stream reconnects (test in `relay.test.ts`); the board's `checkHealth` clears the badge and runs again on loss and recovery of data; ACCESS.md documents advisory `/api/health` and `/api/sources` and the open-stream behaviour. |
| P1-3 remote compact errors | `fix(orca-panel): a board server's error in the compact panel stays as in 0.4.6` | The error body is read only for the local source; a remote error is 0.4.6's status + fix, at once (test: a stalled remote body answers within 1 s). |
| P1-4 network inventory | `docs(orca-panel): network inventory as the code does it` | Initial-URL checks, default redirect following, the full fallback condition, `EVENTS_PARAMS`, the setup help as an external link. |
| P1-5 access inventory | `docs(orca-panel): access inventory with what is kept, logged and not redacted` | WAL sidecars, data rows vs metadata, redaction order and scope (cap first, values not keys, initial SSE error unscrubbed, 8-character generic rule), a section on localStorage, the persisted compact run choice, the Show in Orca diagnostic line and the database path in health. Includes the P2 rowid/json_each note. |
| P2 (few lines) | `chore(orca-panel): neutral no-data text in Orca…` | "No board source answers." in Orca (browser keeps "Cannot reach the Orca Board server."), the browser-only stale warning keeps "Orca Board:", the compact address hint only for failed board servers. |

P2 notes left as notes (not done, per the fix-pass scope):
- `access.test.ts` checks that each documented column is named in its file, not that every used column is
  documented (an omitted or misattributed column would pass); the spy's table regex covers the observed SQL shapes.
- The locked case is tested by its message only; a real fixture lock or an injected busy error would test the path.
- A mismatch that starts while a stream is open is only seen by the board on its next snapshot (documented in
  ACCESS.md; the stream keeps pinging).

Checks after the fixes: Node plugin tests 161 passed; `tests/test_plugin_folder.py`, `test_security.py`,
`test_xplat.py` 77 passed; `sync_plugin.py --check` clean; d3 rebuild as CI runs it clean; `orca plugin validate`
ok; inspect as above.

## Re-check fixes (lap 2, re-check of 69e7d8e)

The re-check confirmed P1-1 and P1-3 fixed and P1-4 and P1-5 adequate, and left three small items, fixed in one commit:

- The board's schema badge: `scheduleReconnect`'s catch now runs `checkHealth()` on the first failure
  (`if (!apiDown)`), as `focusRun` does (`orca_board/static/index.html`, re-synced).
- ACCESS.md section 3: the sentence "Only someone who controls a server the user listed can do that." is gone.
- ACCESS.md section 5: everything listed is kept locally; the compact run choice, when it names a run on a board
  server, is sent back to that source as `run=<run id>` in its `/api/snapshot` and `/api/events` requests.

Checks: `sync_plugin.py --check` clean, `tests/test_plugin_folder.py` 5 passed, Node plugin tests 161 passed.

## Next (the owner's decision, after the directory maintainers answer)

- Merge the PR (rebase-merge), then tag the version commit: `git tag -a v0.4.7 -m v0.4.7 && git push origin v0.4.7`.
- At the tagged commit, `orca plugin release-entry orca-panel` for a second PR "release: add the 0.4.7 catalog
  entry", the same shape as PR #31. Not done here.

## Decisions

- Prettier with its defaults rather than esbuild's `lineLimit` or any wrap width: formatter output, not a column
  number. It adds a pinned dev dependency of the build only; nothing ships but the output.
- The schema check covers every endpoint but `/api/health`, which keeps reporting `schema_ok` and `missing` the way
  the server does. Health's own error text stays SQLite's, as the server's.
- `/api/sources` still reports a local source with a schema mismatch as live (its health answers); the 503 on the
  data endpoints is what marks it down in the views. Documented as advisory in ACCESS.md (review P1-2).
- Review P1-1: recheck in every transaction rather than keying a cache to `PRAGMA schema_version`, because that
  would need SQL outside the shared files (or a PRAGMA read the read-only tests forbid); the cost is ten
  `pragma_table_info` lookups per request and per 1 s poll.
- Review P1-1: the guarantee is scoped in ACCESS.md to a genuine Orca schema rather than checking object types and
  rowids, which would need new SQL.
- Review P1-2: the compact re-read after a reconnect is for the local source only, as the review asked; a board
  server's stream keeps its 0.4.6 behaviour.
