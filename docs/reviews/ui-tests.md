# Review: Interface Testing Design (`docs/superpowers/specs/2026-12-02-interface-testing-design.md`)

Overall, the architecture is sound: combining a deterministic seeded state-machine walk and pairwise covering array with a small set of native-gesture tests, keeping `test/_layout.js` pure so it can be unit-tested in `tests-node/`, and avoiding fixed sleeps all fit Tauride's existing harness.

The findings below cover mismatches against the current implementation and underspecified areas that should be resolved before implementation.

## 1. Contradictions with the current implementation

### 1.1 Floating-window pooling contradicts Checks §3 and §6
The spec requires:
- **Check §3 (Bookkeeping, lines 83–84):** "`D.ide.wins`, the GoldenLayout components and the floating window handles all describe the same set of windows."
- **Check §6 (Teardown, line 98):** "No floating windows are left once their panes have closed."

Tauride pools and hides floating windows rather than destroying them:
- When `D.prf.floating()` is enabled at startup, a hidden pooled window is pre-created (`src/ide.js:177`, `src/ipc.js:256-263`).
- When the last editor in a floating window closes, `src/ed.js:522-531` calls `D.wm.current().hide()`. The native `WebviewWindow` stays alive in `D.pwins` and continues to appear in WebDriver's `getWindowHandles()`.
- Under `floatSingle=1`, multiple editors share a single floating window handle (`src/ipc.js:347-370`).
- Toggling `floating` or `floatSingle` at runtime does not migrate already-open editors or destroy pooled hidden windows; it only affects editors opened afterward (`src/ide.js:916`).

**Recommendation:**
- Distinguish **visible** floating windows from **hidden pooled** windows (`D.pwins`) in Checks §3 and §6.
- Assert that open panes in `D.ide.wins` match the components across the main window and visible floating windows.
- After all floating panes close, assert that no floating window remains visible (`ui_test_window_state.visible === false`) and that every hidden pooled window has zero `D.ide.wins` entries and zero GoldenLayout components.
- After a session closes/reconnects, assert that all floating windows belonging to that session (including hidden pooled ones) are destroyed (`src-tauri/src/win.rs:130-136`).
- Exclude non-editor helper windows (`prf`, `dialog`, `status`, `About`, `3500⌶`) from the floating-editor handle set if any are opened.

### 1.2 "Reconnect" order exits the app on Linux and Windows
Line 65 specifies: "Reconnect: close the session and start a new interpreter in the same app."

In `src-tauri/src/win.rs:137-141`, destroying the last session window immediately calls `app.exit(0)` on Linux and Windows (only macOS stays running with zero session windows). Closing the session first will terminate Tauride and drop the embedded WebDriver server.

**Recommendation:**
- Open the replacement session window first (`D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe })`, matching `test/session-lifecycle.js:31-37`), wait until it is ready, then close the old session window and switch WebDriver to the new handle.
- Account for `wse` and `dbg` initializing via a 500 ms timer on a new session (`src/ide.js:635-636`).

### 1.3 Split `press` and `release` commands conflict with `ui_tests.rs`'s `Enigo` lifecycle
Lines 129–134 propose adding `press`, `release`, `click`, and `drag` commands in `src-tauri/src/ui_tests.rs`.

Two implementation issues apply:
1. **`Enigo` lifetime:** `native_input()` (`src-tauri/src/ui_tests.rs:169-175`) creates a new `Enigo` per command with `release_keys_when_dropped: true`. Splitting `press` and `release` across separate commands either drops the held button immediately on return or risks leaving the OS left mouse button stuck down if a test fails mid-gesture.
2. **Coordinate origin and macOS drag pumping:**
   - `ui_test_move_to` (`src-tauri/src/ui_tests.rs:286-338`) currently rejects coordinates outside the webview (`x < 0 || y < 0 || x >= width || y >= height`). "Relative to the window" is ambiguous between **inner/webview-relative** coordinates (where `getBoundingClientRect()` lives and the title bar has negative `y`) and **outer-frame-relative** coordinates (where title bars and resize edges live, though Windows includes an invisible DWM resize shadow border).
   - On macOS, a stepped drag must not sleep on the AppKit main thread inside `with_webview` or `run_on_main_thread`, or AppKit/WebKit cannot process intermediate drag events. Verify with `enigo 0.6.1` whether `move_mouse` while a button is held emits `kCGEventLeftMouseDragged` on macOS (some versions emit `MouseMoved`, which breaks native title-bar/edge drags and GoldenLayout drags).

**Recommendation:**
- Expose atomic `ui_test_click` and stepped `ui_test_drag` commands (single `Enigo` lifetime, holding the `INPUT` mutex, guaranteed button release on error, off-main-thread step pacing on macOS) instead of separate `press`/`release` commands.
- Make the coordinate frame explicit (webview-relative for DOM gestures, plus an outer-window coordinate helper or frame bounds query so tests do not hardcode title-bar heights or drag into the macOS menu bar).

### 1.4 Global `dyalog +s` orphan check in harness teardown is unsafe and non-portable
Lines 99–100 specify: "After the app quits, no `dyalog +s` process is left without a parent. This check goes in the harness teardown, so it runs after every UI test."

- `CLAUDE.md` (lines 61–62) notes that a developer's own Dyalog sessions look identical to `dyalog +s`. Scanning the host globally will false-fail tests whenever an unrelated `dyalog +s` process exists.
- On Linux under `systemd --user`, orphaned processes are often reparented to the user's subreaper PID rather than PID 1.
- On Windows, `ps` and `ppid == 1` do not exist, and the binary is `dyalog.exe`.

**Recommendation:**
- Track only interpreter PIDs owned by the test run—extending `test/_processes.js` (which already tracks `{ pid, started }` by PID + start time from `D.remoteIdentification.pid`) and/or exposing spawned PIDs from `src-tauri/src/proc.rs` via a test-only command—and assert those specific PIDs exit during teardown, with a Windows implementation alongside Unix.

### 1.5 Layout and Editor checks (§1–§2) break on stacked tabs, maximised panes, and small windows
- **Stacked tabs:** Opening a second docked editor (or any second editor under `floatSingle=1`) adds it as a tab in the same GoldenLayout stack (`src/ide.js:932-952`). Inactive tabs have `display: none` (`0 × 0`), so asserting `>= 100 × 100` and Monaco-matches-parent on every entry in `D.ide.wins` will fail.
- **Maximised panes:** GoldenLayout's `.lm_maximised` overlays sibling stacks via `position: absolute; z-index: 40` while underlying stacks remain in the DOM with non-zero bounding rects. A naive "no two panes overlap" check will fail whenever a pane is maximised.
- **Small windows with WSE/DBG open:** With `wse` (200 px) and `dbg` (300 px) open (`src/ide.js:617-619`), resizing the main window to `640 × 480` (as in `test/window-layout.js:66`) leaves ~140 px total for Session + Editor side-by-side (~65 px each), violating the `100 × 100` minimum.

**Recommendation:**
- Scope geometry, non-overlap, and Monaco size assertions to **currently visible active panes** (only the maximised stack when maximised; only the active tab of each visible stack otherwise, verifying inactive tabs are hidden).
- Constrain resize targets in the model so the minimum width/height accounts for open `wse` and `dbg` panels.

---

## 2. Inaccuracies and underspecified areas

### 2.1 Native focus command already exists (with platform caveats)
Lines 90–91 call for a new test-only command that reports which native window has focus.

- `ui_test_window_state` (`src-tauri/src/lib.rs:30-68`) and `app.getWindowState()` (`test/_tauri.js:331-337`) already return `focused`, `visible`, `minimized`, `width`, and `height` for every webview window.
- On macOS, `ui_test_window_state` calls `w.is_focused()`, whereas `src-tauri/src/ui_tests.rs:135-157` checks `NSApplication.isActive() && keyWindow == window` on the main thread. Align `ui_test_window_state` with `ui_tests::focused` instead of adding a duplicate command.
- On Linux under Xvfb without a window manager (mentioned on line 137), multi-window OS focus (`is_focused()` across main and floating windows) may behave differently from a real window manager. Clarify whether OS-focus checks run under Xvfb or are gated like title-bar/edge drags.

### 2.2 `D.ide` exists in floating windows
Line 114 states: "`D.ide` exists only in the main window, so a collector switches WebDriver to each floating window's handle, reads that window, and switches back."

Every floating window creates its own `new D.IDE({ floating: 1, ipc: rm })` (`src/ipc.js:12`). The collector still needs to switch WebDriver handles, but because the main window's `D.ide.wins[id]` entries for floating editors are `IPC_WindowProxy` stubs without DOM or Monaco (`src/ipc.js:374-383`), while the real `D.Ed` and local `D.ide.gl` live in the floating webview.

### 2.3 Close and tracer action edge cases
- **`)erase` does not close panes (line 60):** In Dyalog APL, `)erase` does not close an open editor and cannot erase a function on the SI stack. Replace "`)erase` plus reopen" with actual close mechanisms (`EP`/Escape, `QT`, tab close button, `CAW`/Close All Windows).
- **Modified editors on close:** Clicking the close button on a modified editor opens an `optionsDialog` ("Save? Yes/No/Cancel") in `src/ed.js:576-606`, which will hang the walk unless the model keeps editors unmodified before clicking close or explicitly handles the prompt. Also disable `indentOnOpen` (or wait for `!w.firstOpen`) so async `ReplyFormatCode` (`src/ed.js:608-632`) does not race with Check §2's text-preservation check.
- **`SINGLETRACE=1`:** `src/cn.js:590` sets `SINGLETRACE=1`, so hitting a stop in a second function reuses the existing tracer window (`UpdateWindow`) rather than opening a second tracer pane. Also, closing a tracer with Escape leaves the function suspended on `⎕SI`; the model should track or clear `⎕SI` (e.g., `→`) as needed.

### 2.4 `editWinsRememberPos` has no check
`editWinsRememberPos` appears in **Intent** and **States** (line 48), is omitted from the pairwise covering array (lines 120–124), and has no corresponding check in **Checks**. Note that `src/ipc.js:355-362,412-415` saves bounds asynchronously on close only for `D.pwins[0]`. Add an explicit check (in the walk or `layout-gestures.js`) verifying that moving/resizing `D.pwins[0]`, closing it, and reopening an editor restores its bounds when enabled and resets them when disabled.

### 2.5 Focus and Session check interactions
- **Focusable panes:** `D.DBG` has no `.focus()` handler (`src/dbg.js`, `src/ide.js:433-440`), and toggling `wse`/`dbg` deliberately restores focus via `focusMRUWin()` (`src/ide.js:620`). Specify which panes "Switch focus" targets, and explicitly verify that closing the last floating editor returns DOM and OS focus to the main window's Session.
- **Floating command vs. Check §2:** Running a text-inserting PF key from a floating window mutates the editor's model text and conflicts with Check §2, while `=SILEX` runs silently without session output. Specify an observable, non-mutating check (such as `=SILEX` incrementing a workspace counter or `BXQ` writing to the session) and run Focus checks before any Session check that could alter focus.
- **Chrome per window/platform:** Note in Check §3 that `wse` and `dbg` exist only in the main window, inline inspection windows always hide the editor toolbar (`style/less/layout/tracer.less:12`), and the 23 px HTML menu bar is present only on Windows and Linux (`src/ide.js:531-532`).

### 2.6 Runtime budget and AVA `--timeout=60s`
- A pairwise covering array over $3^1 \times 2^5$ requires roughly 6–8 rows. With 6 walk seeds and one fresh app + interpreter per AVA test (lines 117–126), `layout-walk.js` alone performs ~12–14 cold startups, plus `layout-gestures.js`.
- Running `settled()` (400 ms stability window), multi-window WebDriver handle switches, `1+1`, and a floating IPC command after every single action (`6 × 25 = 150` steps) risks exceeding the 5-minute budget and hitting `tools/test-tauri.js:39`'s `--timeout=60s` (especially under `RIDE_LAYOUT_WALK=<count>`).

**Recommendation:**
- Run covering-array rows within 1–2 app instances (resetting preferences and open panes between rows) rather than 6–8 cold startups.
- Run heavier interpreter round-trip checks (`1+1`, floating command) on layout-changing or periodic steps rather than every trivial preference toggle.
- Call `t.timeout(...)` explicitly when `RIDE_LAYOUT_WALK` is set.

### 2.7 `test.failing` on a 25-step random walk
Lines 142–145 state that a failing case is marked `test.failing` with the issue number until fixed. Marking an entire 25-step walk seed `test.failing` hides any bugs introduced in later steps of that seed, and multiple seeds may hit the same underlying bug.

**Recommendation:** Extract a minimal reproducer as a dedicated `test.failing` test with the issue number so the random-walk seeds remain active for discovering other regressions.

---

## 3. Summary of recommended edits to the spec

1. Update **Checks §3 & §6** to account for pooled hidden floating windows (`D.pwins`), and correct the `D.ide` description on line 114.
2. Update **Reconnect** to open the new session window before closing the old one.
3. Scope **Checks §1 & §2** to visible active panes (accounting for stacked tabs, `.lm_maximised`, and minimum window size with WSE/DBG open).
4. Replace `press`/`release` with atomic `click`/`drag` commands, specify coordinate origin (webview vs. outer window), and keep macOS drag stepping off the main thread.
5. Reuse and align `ui_test_window_state` for native focus instead of adding a duplicate command, and specify Linux/Xvfb focus expectations.
6. Replace the global `dyalog +s` teardown scan with per-test owned-PID tracking (extending `test/_processes.js` and `proc::Procs`).
7. Clean up the close/tracer actions (remove `)erase`, handle `SINGLETRACE=1` and `onClose` save prompts), add a check for `editWinsRememberPos`, and tighten the runtime/timeout strategy for covering-array rows and `RIDE_LAYOUT_WALK`.
