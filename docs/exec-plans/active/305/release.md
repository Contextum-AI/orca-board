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
   changed in `orca_board/static/index.html` and re-synced. Troubleshooting guides follow. README test paths fixed
   (`tests/plugin/`).
4. `orca-panel/ACCESS.md` (linked from the plugin README). The local reader now checks the schema against
   `REQUIRED_COLUMNS` before the first data query on a connection: a missing table or column gives a 503 naming it,
   from every endpoint but health, with no data query run; a failed check is repeated on the next request. A locked
   file has its own message. `tests/plugin/access.test.ts` (7 tests, fixture only).
5. Version 0.4.7 in `orca_board/__init__.py` (pyproject reads it) and `orca-panel/orca-plugin.json`; CHANGELOG
   `[0.4.7] - 2026-12-07` with compare links. No `orca-catalog.json` change.
6. Verified locally:
   - `python3 -m pytest tests/test_plugin_folder.py -q`: 5 passed.
   - `PYTHON=python3 node --test 'tests/plugin/**/*.test.ts'`: 159 passed.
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
Content hash: 2967dedbeae2340df150cd78ee7aa8c7ec9221a0f911226323bea4df9935754d (65 files, 1069037 bytes)
```

0.4.6 was 64 files, 1,039,502 bytes. Limits: 80 files, 1.5 MB.

### Largest files and their longest lines

| File | Bytes | Lines | Longest line |
|---|---|---|---|
| `shared/static/vendor/d3.js` | 177,386 | 6276 | 147 characters (line 1695, a template literal) |
| `shared/static/index.html` | 166,138 | 3058 | 266 characters (line 828, hand-written) |
| `assets/icon.png` | 112,392 | (image) | |
| `src/local/board.ts` (largest text file after those) | 28,704 | 680 | 158 characters (line 626) |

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
  data endpoints is what marks it down in the views.
