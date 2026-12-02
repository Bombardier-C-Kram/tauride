# Testing Review: Overall Coverage and Gaps

This review examines Tauride's full test footprint—`tests-node/`, `src-tauri/` Rust tests, `test/` AVA/WebDriver UI tests, `tools/tauride-mcp/`, `tools/zf-smoke.js`, and `.github/workflows/tauri.yml`—and identifies where testing needs strengthening.

## Current test footprint

| Layer | Runner / Location | Runs in CI | Requires Dyalog |
|---|---|---|---|
| Node unit/regression | `npm run test:unit` (`tests-node/*.js`, 32 files) | Linux only (`zf` job) | No |
| Rust unit/integration | `cargo test --lib --features ui-tests` (`src-tauri/src/`) | Linux, macOS, Windows | No |
| Tauri UI tests | `npm test` (`test/*.js`, 30 files) | Linux only: 3 `test:connection` cases + `startup-failure.js` | Yes (except connection/startup subset) |
| Agent CLI / MCP | `node --test tools/tauride-mcp/test.js` (28 tests) + manual `e2e.js` | Linux only (`test.js`); `e2e.js` not in CI | `e2e.js` only |
| Browser-only (ZF) smoke | `node tools/zf-smoke.js _/zf` | Linux only (`zf` job) | No |
| Static checks | `.eslintrc.json` (installed), `cargo clippy` | Not in CI | No |

Recent features (silent execute, inline tracing, output menus, error help, companion providers, macOS native menus, Unix process reaping) have strong targeted regressions. The gaps below are structural.

---

## 1. Core Rust modules with zero tests (~1,800 LOC)

Rust unit/integration tests currently cover `companion.rs` (plus `claude.rs` and `command.rs`), `menu.rs`, `proc.rs` (Unix only), `winstate.rs`, `dialog.rs`, `native_services.rs`, and `ui_tests.rs`. Seven core modules have no Rust tests:

- **`src-tauri/src/net.rs` (343 lines):** Custom `rustls` `ChainOnly` verifier (`pinned` self-signed certs, CN extraction via `x509_parser`), TCP client/server lifecycle, and stream teardown. Security-sensitive and testable against loopback listeners.
- **`src-tauri/src/agent.rs` (444 lines):** Unix domain socket lifecycle, single-client `busy` refusal, and Windows loopback TCP auth (`tcp_auth_ok`, `TCP_UNAUTHORIZED` / `TCP_BUSY` half-close drain, `.port` file creation and cleanup).
- **`src-tauri/src/transcript.rs` (156 lines):** Batched JSONL appends, 32 MB rotation to `<path>.1`, descriptor reopen after write failure, and `transcript_status`.
- **`src-tauri/src/sync.rs` (101 lines):** Synchronous `fs_op` bridge (`readFile`, `writeFile`, `appendFile`, Unix `mode`, `stat`, `readdir`, `mkdir`, `unlink`, `rmdir`, `rename`, and Node-style error code mapping).
- **`src-tauri/src/ssh.rs` (221 lines):** `russh` authentication fallback order (private key, passphrase, password, keyboard-interactive), `exec`, `forwardOut`, and `forwardIn`.
- **`src-tauri/src/win.rs` (175 lines) and `src-tauri/src/lib.rs` (355 lines):** `SESSION_SPAN` ID math (`label_of`, `id_of`, `session_of`, `is_session_window`), `local_file` (`ridefile://` percent-decoding, Windows `/C:/...` drive prefix stripping, MIME lookup), and `sync_args` body/query parsing.

In addition, tests in `src-tauri/src/proc.rs:368`, `src-tauri/src/companion/claude.rs:399`, and `src-tauri/src/companion/command.rs:261` are gated by `#[cfg(all(test, unix))]`, leaving Windows process termination (`TerminateProcess` / `taskkill`) and Windows companion execution untested.

---

## 2. CI and cross-platform blind spots

In `.github/workflows/tauri.yml`:
- `npm run test:unit` and `node --test tools/tauride-mcp/test.js` run only in the `zf` job on `ubuntu-24.04`—never on macOS or Windows.
- Tauri UI checks (`npm run test:connection` and `test/startup-failure.js`) run only on `ubuntu-24.04` under Xvfb. The macOS and Windows jobs build the test binary and run `cargo test --lib`, then run no JS or UI tests.
- Neither `eslint` (configured in `.eslintrc.json`) nor `cargo clippy` runs in CI or `package.json`.

`tests-node/processes.js` runs its POSIX cases only on `darwin` and `linux`. Most of the skips below are written as `['darwin', 'linux'].includes(process.platform) ? test : test.skip`, not as an explicit `win32` check, but the effect is the same.

Platform skips also leave Windows and non-macOS UI paths under-tested even during local runs:
- **Skipped on `win32`:** `tests-node/ui-harness.js` (9 tests), `tests-node/build.js`, `test/session-lifecycle.js`, `test/lazy-connection.js`, `test/lazy-helpers.js`, `test/startup-failure.js`, and `test/error-help.js`.
- **macOS-only (`darwin`):** `test/mac-session-close.js`, `test/mac-shortcuts.js`, `test/menu-actions.js`, `test/native-menu-routing.js`, `test/native-services.js`, `test/preferences-select-all.js`, plus `nativeTest` blocks in `clear-visible-history.js`, `inline-tracing.js`, `output-menus.js`, and `diagnostic-text.js`.

By comparison, the HTML menu bar used on Windows and Linux (`src/menu.js:73-210`), non-macOS keyboard shortcuts, and GTK/Win32 native dialogs have little automated verification.

---

## 3. Missing middle layer: a fake RIDE-protocol interpreter

There is currently a wide gap between fast, heavily mocked `tests-node/` tests and full `npm test` runs that require a licensed Dyalog installation. Because CI has no Dyalog binary, none of the IDE, editor, tracer, floating-window, layout, or agent-pairing UI tests run in GitHub Actions.

A small loopback fake interpreter implementing the `xxxxRIDE[...]` wire protocol (mirroring the fake companion servers in `src-tauri/tests/fixtures/`) would enable automated CI runs across Linux, macOS, and Windows for:
- TCP connect, TLS (with test certificates), Listen + Respawn, and disconnect/reconnect recovery (`src/cn.js` + `src-tauri/src/net.rs`).
- IDE boot, editor and tracer lifecycle, floating windows, layout checks, WSE/DBG panels, `3500⌶` (`ridefile://`), and `=SILEX`.
- End-to-end agent socket and MCP tests without needing a live Dyalog installation.

Real Dyalog runs would then verify interpreter-specific behavior rather than carrying the entire app-shell regression load.

---

## 4. Untested core compatibility and frontend modules

- **`tauri/shim.js` (1,005 lines):** The Node/Electron compatibility layer is only exercised indirectly or via small macOS-menu and native-service slices. Core shims (`fs`, `path` on Windows vs POSIX, `net`, `tls`, `child_process`, `ssh2`, `node-ipc`, `querystring`, `ridesync://` vs `http://ridesync.localhost` error propagation, and `RIDE_JS` loading) have no dedicated unit suite.
- **`src/cn.js` (1,232 lines):** Length-prefixed `xxxxRIDE` framing (split and coalesced TCP chunks), TLS subject/CN verification, Listen/Respawn, SSH tunnel/start, favorites validation/persistence, and interpreter discovery are mostly untested outside four connection-screen form tests in `test/cn.js`.
- **Workspace Explorer and Debug panels (`src/wse.js`, `src/bonsai.js`, `src/dbg.js`, `src/listview.js`):** No dedicated unit or UI tests for `TreeList` expansion/deduplication, click-to-edit, value tips, SI stack selection, or thread switching.
- **Preferences UI (`src/prf_col.js` 576 lines, `src/prf_shc.js` 232 lines, `src/prf_wins.js`, `src/prf_lyt.js`, `src/prf_code.js`, `src/prf_menu.js`, `src/prf.js`):** Colour scheme editing/import/export, shortcut and layout validation, menu DSL fallback on syntax errors, and `prefs.json` persistence/coercion have minimal coverage.
- **Window management and floating IPC (`src/wm.js`, `src/ipc.js`):** `WindowRect` off-screen clamping, `appUrl` / `ridefile://` translation, Wayland min/max resize queuing (`resizeShown`), and multi-session isolation (`SESSION_SPAN`) have few direct tests.

---

## 5. Fragile source-slicing in `tests-node/`

Of 32 files in `tests-node/`:
- **26** load frontend or shim code with `vm.runIn*`.
- **22** slice arbitrary blocks out of `src/*.js` or `tauri/shim.js` via `text.indexOf(...)` / `slice(...)` (for example, `tests-node/mac-native-menu.js:47-109`, `tests-node/inline-menu.js`, `tests-node/output-menu.js`, and `tests-node/native-services.js`).

Source-slicing breaks on routine edits, tests extracted fragments against mocked closures rather than real module wiring, and misses boundary bugs. Continuing the pure-module extraction pattern already used by `src/agent_core.js`, `src/silex.js`, `src/error_context.js`, `src/error_help.js`, and `src/help_local.js`—starting with `cn.js` framing, `wm.js` URL/bounds helpers, `prf.js`, and `shim.js`—will make unit tests both stronger and less fragile.

---

## 6. Zero-footprint browser smoke test (`tools/zf-smoke.js`)

`tools/zf-smoke.js` checks static page boot, missing asset 404s, Session tab + HTML menu presence, Monaco worker startup, and `:Select` folding, without opening a WebSocket. Browser-only traffic (`src/init.js`'s WebSocket queue), executing a line, opening an editor, and `localStorage` preference persistence are untested in CI. Attaching a fake WebSocket RIDE server in `zf-smoke.js` would cover browser-mode interaction in the existing `zf` job.

---

## 7. Agent / MCP end-to-end coverage

`tools/tauride-mcp/test.js` (28 tests against a fake socket) runs in CI on Linux, covering the CLI and MCP client well. However, `tools/tauride-mcp/e2e.js` is a standalone manual Unix-only script (`ps`/signals), is not exposed via `package.json` or CI, and has no Windows `.port`/token-auth E2E counterpart.

---

## 8. Work already in progress

#191 adds systematic layout tests:

- A seeded model of docked and floating panes, the Workspace Explorer and Debug panels, maximised panes, and window preferences.
- Invariant checks across the main window and every floating window.
- A seeded random walk, plus a pairwise matrix of preferences.
- Native click and drag commands, used by gesture tests.

It also changes the UI test teardown:

- Teardown checks that the interpreters the app started have exited, tracked by PID and start time.
- `test/_processes.js` now works on Windows through PowerShell. The Windows path has only been tested with stubs so far.

These tests need a real interpreter, so CI still does not run them (see §3).

## 9. Constraints the recommendations must account for

- **Lint and clippy need cleanup before CI can enforce them.**
  - `npx eslint src tauri` reports 2,150 errors today, about 1,780 of them auto-fixable.
  - Running ESLint in CI needs either a cleanup pass first, or a baseline that fails only on new problems.
  - Clippy has known findings (#167).
- **A hand-written fake interpreter would drift from the real one.**
  - Layout and tracer behaviour depend on the exact order of interpreter messages. For example, whether a tracer opened by a stop takes focus depends on how a `HadError` counter interacts with `OpenWindow` and `SetHighlightLine` (`src/ide.js`).
  - A fake that gets this wrong lets tests pass against behaviour the real Dyalog never shows.
  - A fake suits connection, TLS and framing tests, where the protocol is simple and stable. It should replay transcripts recorded from real sessions with `RIDE_LOG`, re-recorded when the Dyalog version changes.
  - For IDE and layout tests, a real Dyalog in Linux CI is better, if its licence allows CI use.
- **macOS runners are scarce.**
  - The macOS job for PR #189 sat queued for 15 minutes without getting a runner and was cancelled.
  - Keep macOS CI to fast jobs. Run the interpreter UI suite locally, or on a self-hosted runner.
- **There are no coverage numbers.**
  - The gaps in §1 and §4 are estimated from line counts.
  - Running `npm run test:unit` under `c8` would show which code is actually untested.
- **Security boundaries come first.**
  - Within §1, `net.rs` (certificate pinning) is a security boundary that every remote session crosses, and it is easy to test against loopback.
  - `agent.rs` (Windows TCP authentication) is also a security boundary. It belongs to agent pairing, which may be removed, so it is tested with that feature (#209) or goes with it.
  - They should lead the Rust work.

## Recommended priority order

Agent pairing and Explain Last Error may be removed. Their tests are kept separate and come last (#209), so the features and their tests can be lifted out cleanly. The Rust glue that every session depends on is to be comprehensively tested, and every unit suite is to run in CI on all three platforms. The order below follows from that, §8 and §9. Issues are under epic #203.

| Priority | Action | Issue |
|---|---|---|
| 1 | Run `npm run test:unit` on macOS and Windows in CI | #192 |
| 2 | Rust tests for the network glue: `net.rs` (TLS pinning, TCP) and `ssh.rs` | #193 |
| 3 | Rust tests for the remaining glue: `sync.rs`, `win.rs`, `lib.rs`, Windows paths in `proc.rs`, and the gaps in `dialog.rs`, `menu.rs`, `winstate.rs` and `native_services.rs` | #194 |
| 4 | Rust (`cargo llvm-cov`) and JavaScript (`c8`) coverage in CI, as the measure for priorities 2 and 3 | #199 |
| 5 | `cargo clippy` in CI, not blocked on the `companion.rs` findings (#167) | #198 |
| 6 | The interpreter UI suite in Linux CI with a real Dyalog if the licence allows, otherwise a fake interpreter that replays recorded transcripts | #195, #196 |
| 7 | An ESLint baseline that fails only on new problems | #197 |
| 8 | Remove unnecessary Windows skips; add tests for the HTML menu and non-Mac shortcuts | #200 |
| 9 | Extract pure modules from `cn.js`, `wm.js`, `shim.js` and the preferences, and test them directly; add tests for the Workspace Explorer and Debug panel | #201 |
| 10 | Browser-only Ride against a fake WebSocket server in `zf-smoke.js` | #202 |
| 11 | Only if the features stay: agent pairing (`agent.rs`, `transcript.rs`, `tools/tauride-mcp`) and Explain Last Error (`companion.rs`, `error_help.js`) | #209 (with #167, #168) |

### Original order

| Priority | Action | Impact |
|---|---|---|
| 1 | Build a fake RIDE-protocol interpreter (TCP + WebSocket) for CI | Unlocks cross-OS CI UI tests for connections, IDE/editors/tracers, layout, agent pairing, and browser ZF interaction without Dyalog |
| 2 | Add Rust tests for `net.rs`, `agent.rs`, `transcript.rs`, `sync.rs`, `win.rs`, and `lib.rs` | Covers TLS verification, Windows/Unix agent auth, transcript rotation, sync FS bridge, and `ridefile://` |
| 3 | Run `npm run test:unit`, `tools/tauride-mcp/test.js`, `eslint`, and `cargo clippy` across all three OSes in CI | Catches Windows/macOS JS and static regressions before merge |
| 4 | Remove unnecessary `win32` skips (`test/_processes.js`, `tests-node/ui-harness.js`) and add HTML-menu / non-Mac shortcut tests | Closes the Windows and Linux parity gap |
| 5 | Add direct tests for `tauri/shim.js`, `src/cn.js` framing/transports, WSE/DBG, and Preferences by extracting pure modules | Covers large untested subsystems and reduces `indexOf`-sliced `vm` test fragility |
