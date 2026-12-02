# Interface Testing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Test Tauride's docked and floating layouts systematically. A seeded random
walk drives the layout through the app's own API, and a set of native mouse-gesture
tests uses real input. Every state is checked by the same invariants.

**Architecture:**

- **`test/_layout.js`** is a pure module with no WebDriver and no DOM. It holds:
  - the seeded random generator and the pairwise covering array;
  - the layout model and the generator of actions;
  - the invariant checks, which run over a plain snapshot object.
- **`test/_layout_driver.js`** works through WebDriver. It reads every window into a
  snapshot and performs actions in the app.
- **`test/layout-walk.js`** and **`test/layout-gestures.js`** combine the two.
- **Rust test commands** are added behind the `ui-tests` feature:
  - mouse click and drag;
  - a query for the outer window frame;
  - a list of the interpreter processes the app spawned;
  - a fix to how `ui_test_window_state` reports focus on macOS.

**Tech Stack:** Node 22, AVA, WebdriverIO (Tauri's embedded WebDriver), Rust (Tauri
2, enigo 0.6.1, objc2 on macOS), and `node:test` for the unit tests.

**Spec:** `docs/superpowers/specs/2026-12-02-interface-testing-design.md`

## Global Constraints

- Work on one branch, `191-interface-testing`, created from an up-to-date `main`.
  Do not stack branches.
- Commit messages are a short imperative summary followed by a body that says why.
  They contain no attribution lines and never mention AI or Claude. Never use
  `--no-verify`.
- After editing `src/`, `tauri/shim.js` or Rust, rebuild the test binary with
  `npm run test:build`, or let `npm test` build it.
- Rust test commands live behind `#[cfg(feature = "ui-tests")]` and are registered in
  `src-tauri/src/lib.rs` next to `ui_tests::ui_test_move_to`. Ordinary builds must
  not contain them.
- Platform behaviour is gated with `cfg` in Rust and `process.platform` in tests.
  Shared paths in Rust are not edited for a single platform's behaviour.
- No fixed sleeps. Every wait polls a condition with `waitUntil` and has a timeout
  message.
- The default run of `test/layout-walk.js` plus `test/layout-gestures.js` takes 5
  minutes or less on the macOS development machine.
- Pixel tolerances: 2 px for sizes and 5 px for edges, as in
  `test/window-layout.js`.
- The walk uses `indentOnOpen(0)` and never edits text before it closes a pane.
- Clean up when the work is done: run `cargo clean` in `src-tauri/`, and remove the
  worktree after merging.

## Review Focus

1. **A stuck mouse button after a failed drag** leaves the developer's desktop
   unusable. Task 5 tests that the button is released on every error path.
2. **A Save? dialog or other modal opening during a walk** hangs it until the
   60-second timeout. Task 4 makes the driver fail immediately and say which dialog
   is open.
3. **A coordinate mismatch on a Retina display, or with a second monitor**, sends a
   gesture to the wrong place. Task 5 checks the frame query against the size
   WebDriver reports, and Task 7 clicks a known element and asserts that it was the
   one hit.
4. **The app exiting on reconnect (Linux and Windows)** drops the WebDriver
   connection mid-walk. Task 4's reconnect opens the new session before it closes
   the old one, and a unit test asserts the order.
5. **Interpreters left behind after a worker crash** pollute later tests and the
   developer's machine. Task 3's teardown tracks the interpreters by PID and start
   time, and it never kills a process it did not start.

---

### Task 1: The pure layout model

**Files:**
- Create: `test/_layout.js`
- Test: `tests-node/layout-model.js`

**Interfaces:**
- Produces:
  - `rng(seed: number) -> () => number`. A deterministic generator (mulberry32)
    that returns values in [0, 1).
  - `coveringArray(factors: {[name]: any[]}) -> object[]`. Every pair of values of
    every two factors appears in at least one row. Use a greedy construction, and
    sort the factor names so the output is deterministic.
  - `MODES = ['docked', 'floatSingle', 'floatMany']`.
  - `modePrefs(mode) -> { floating, floatSingle }`.
  - `initialModel(prefs) -> Model`. A model holds:
    - `prefs`;
    - `panes`, a list of `{ id, kind: 'editor'|'tracer', name, floating: bool }`;
    - `maximised`, a pane id or `null`;
    - `size`, `{ width, height }`;
    - `si`, the number of suspended functions;
    - `step`.
  - `minSize(model) -> { width, height }`. The minimum width is
    `200 * wse + 300 * dbg + 220 * columns`. `columns` is 1 for the session, plus 1 when
    any docked editor is open. Docked tracers stack in a column, so they add height,
    not width. The minimum height is 400.
  - `nextAction(model, random) -> Action`. It picks only actions that are valid in
    the current model. An action has a `type`, one of:
    - `openEditor`;
    - `openTracer`;
    - `close`, with a `via` of `'EP'|'QT'|'button'|'CAW'`;
    - `togglePref`, with a `name`;
    - `maximise`;
    - `restore`;
    - `resize`, with a `target` of `'main'` or a pane id;
    - `focus`;
    - `reconnect`.
  - `apply(model, action) -> Model`. Returns a new model and does not change the
    old one. It follows these rules:
    - A pane opened while `floating` is on is floating, and stays so after the
      preference changes.
    - With `SINGLETRACE`, a second `openTracer` reuses the open tracer and
      increments `si`.
    - Closing a tracer leaves `si` unchanged.
    - `reconnect` clears `panes` and `si`.
  - `walk(seed, steps) -> Action[]`.
  - `heavyStep(action, index) -> bool`. True when the session checks should run
    after this action: for layout-changing actions (open, close, maximise, restore,
    resize, reconnect, or toggling `floating`, `wse` or `dbg`), and on every fifth
    step.
  - `check(snapshot, model, previous) -> string[]`. Returns one message for each
    broken invariant, covering spec checks 1 to 6. It returns no messages when the
    snapshot is consistent. The snapshot's shape is defined in Task 4 and is
    repeated here as a JSDoc typedef.

- [ ] **Step 1: Write the failing tests** in `tests-node/layout-model.js`.

  | Test | What it asserts |
  |---|---|
  | `rng is deterministic` | `rng(7)` called 5 times gives the same list twice. `rng(8)` gives a different list. |
  | `coveringArray covers every pair` | For `{mode: MODES, wse:[0,1], dbg:[0,1], lbar:[0,1], sbar:[0,1], showEditorToolbar:[0,1]}`, every pair of values is present, and there are 10 rows or fewer. |
  | `walk is reproducible` | `deepEqual(walk(3, 25), walk(3, 25))`. |
  | `walk never resizes below minSize` | Over 200 seeds, every `resize` action is at least `minSize` of the model it applies to. |
  | `floating toggle does not move open panes` | Open an editor while docked, toggle `floating`, and the pane still has `floating: false`. |
  | `SINGLETRACE reuses tracer` | Two `openTracer` actions give one tracer pane and `si === 2`. |
  | `reconnect clears panes` | After `reconnect`, `panes` is empty and `si === 0`. |
  | `check flags overlap of visible panes` | A hand-built snapshot with two overlapping visible panes gives a message containing `overlap`. With one of them maximised, there is no message. |
  | `check ignores inactive tabs but requires them hidden` | An inactive tab with zero size gives no message. An inactive tab with `display` other than `none` gives a message containing `inactive tab visible`. |
  | `check exempts wse/dbg from 100px minimum` | A WSE pane 60 px wide gives no message. An editor pane 60 px wide gives a message containing `too small`. |
  | `check requires pooled windows to be empty` | A hidden pooled window with one GoldenLayout component gives a message containing `pooled`. |
  | `check chrome per platform` | With `platform: 'darwin'`, a snapshot with no HTML menu bar gives no message. With `platform: 'linux'`, the same snapshot gives a message containing `menu bar`. |

- [ ] **Step 2: Run it and confirm it fails.** Run `node --test tests-node/layout-model.js`. Expected: FAIL with `Cannot find module '../test/_layout'`.

- [ ] **Step 3: Implement `test/_layout.js`** with the exports listed under Interfaces. It must have no dependencies outside the Node core modules.

- [ ] **Step 4: Run the tests and confirm they pass.** Run `node --test tests-node/layout-model.js`, then `npm run test:unit`. Expected: every test passes.

- [ ] **Step 5: Commit** `test/_layout.js` and `tests-node/layout-model.js`, with the message "Add a seeded layout model and invariant checks for UI tests".

### Task 2: Report focus on macOS the same way native input does

**Files:**
- Modify: `src-tauri/src/ui_tests.rs`. Make `focused` `pub`.
- Modify: `src-tauri/src/lib.rs`, in `ui_test_window_state`.

**Interfaces:**
- Produces: `ui_test_window_state(...).focused` is `ui_tests::focused(&w)` on macOS,
  meaning the app is active and the window, or its sheet, is the key window. On the
  other platforms it is unchanged (`w.is_focused()`).

- [ ] **Step 1: Write the failing test.** Add the test `floating editor window reports native focus` to `test/window-layout.js`.
  1. Turn on `floating`, open an editor, and wait until `getWindowState()` shows a visible window other than the main one with `focused === true`.
  2. Assert that the main window has `focused === false`.
  3. Then focus the main window with `D.wm.main().focus()` and wait for the reverse.
  4. On Linux, if `process.env.DISPLAY` is set and no window manager is running (`!process.env.RIDE_TEST_WM`), call `t.pass()` and return early.

- [ ] **Step 2: Run it and check the result.** Run `npm test -- test/window-layout.js --match="*native focus*"`. Expected on macOS: FAIL, or flaky because `is_focused` lags. If it passes reliably, keep the test and still make the change, so both focus reports use one definition.

- [ ] **Step 3: Implement the change** in `ui_test_window_state`: `#[cfg(target_os = "macos")] let focused = ui_tests::focused(&w).await?;`, and on the other platforms `w.is_focused()`.

- [ ] **Step 4: Run the test and confirm it passes.** Run the same command. Expected: PASS.

- [ ] **Step 5: Commit** with the message "Report macOS window focus as key window of the active app".

### Task 3: Teardown checks only the interpreters the test owns

**Files:**
- Modify: `src-tauri/src/proc.rs`. Add `pub fn spawned_pids(&self) -> Vec<u32>` to
  `Procs`. It returns each running spawned PID and its descendants. Reuse the
  `pgrep -P` tree on Unix. On Windows, use the PIDs alone, because `taskkill /T`
  already covers the descendants.
- Modify: `src-tauri/src/ui_tests.rs`. Add the command
  `ui_test_spawned_pids(app) -> Vec<u32>` and register it in `lib.rs`.
- Modify: `test/_processes.js`. Make `identity(pid)` work on Windows through
  PowerShell: `Get-Process -Id <pid> | Select-Object -ExpandProperty StartTime`, with
  the output formatted as `o`. A missing process returns `null`.
- Modify: `test/_tauri.js`. In `TauriApplication`:
  - After start, record the owned processes with
    `this.owned = await Promise.all(pids.map(processes.track))`. Refresh the list
    with `refreshOwned()`, which `test/_layout_driver.js` calls after each
    reconnect.
  - In `cleanup()`, after the quit, call `processes.waitForExit` for each owned
    process. On a timeout, call `processes.cleanup` and then throw
    `Interpreter <pid> outlived the app`.
- Test: `tests-node/processes.js`, which already exists. Extend it.

**Interfaces:**
- Produces:
  - `app.owned: {pid, started}[]`.
  - `app.refreshOwned(): Promise<void>`.
  - `processes.identity(pid)` works on all three platforms.

- [ ] **Step 1: Write the failing unit tests.**
  - `identity uses PowerShell on win32`: stub `execFile`, set `process.platform` to `win32`, and assert that the command is `powershell` and the arguments contain `Get-Process -Id 1234`.
  - `teardown error names surviving pid`: use a stub app whose owned process never exits, and assert that the rejection message matches `/Interpreter 4321 outlived the app/`.

- [ ] **Step 2: Run them and confirm they fail.** Run `node --test tests-node/processes.js`. Expected: FAIL.

- [ ] **Step 3: Implement** the changes in `proc.rs`, `ui_tests.rs`, `_processes.js` and `_tauri.js` as listed under Files. If `run` and `platform` are not already injectable in `_processes.js`, make them injectable so the unit tests can stub them.

- [ ] **Step 4: Run the tests and confirm they pass.**
  - `node --test tests-node/processes.js` passes.
  - `npm test -- test/session-lifecycle.js test/se.js` passes, with no new errors.
  - Afterwards, `ps -axo pid,ppid,command | grep 'dyalog +s'` shows no new process with a parent PID of 1.

- [ ] **Step 5: Commit** with the message "Check in UI test teardown that the app's own interpreters exit".

### Task 4: The snapshot collector and the action driver

**Files:**
- Create: `test/_layout_driver.js`
- Create: `test/layout-walk.js`. This task adds only the smoke test.

**Interfaces:**
- Consumes: Task 1's `check`, `apply` and `heavyStep`. Task 3's `app.refreshOwned`.
  The existing `app.getWindowState()`.
- Produces:
  - `collect(app) -> Snapshot`. A snapshot holds:
    - `platform`;
    - `windows: [{ label, visible, focused, pooled, width, height, ide: { gl, panes, wins, activeElementPane, chrome } }]`.
      For each window, the collector switches WebDriver to its handle, reads that
      window's `D.ide`, and switches back to the main window.
    - Each entry in `panes` is `{ id, kind, active, display, rect, monaco: {width, height}|null, text, selection }`.
    - `chrome` is `{ lbar, sbar, toolbar, menuBar, wse, dbg }`, each present or
      absent.
    - `pooled` is true when the window is hidden and its label is a floating
      window's label (`D.pwins`).
    - Helper windows are left out, matched by the label prefixes the app uses for
      Preferences, dialogs, Status, About and `3500⌶`. Read those prefixes from
      `src/wm.js`.
  - `perform(app, model, action) -> Promise<void>`. Performs the action and waits
    for its effect:
    - `openEditor`: `)ED` the fixture, then wait for `hasTextFocus` in the target
      window.
    - `openTracer`: `⎕FX` a fixture, set `⎕STOP`, run it, then wait for the tracer
      pane.
    - `close`: dispatch `EP`, `QT` or `CAW` with `D.commands`, or click
      `.lm_close_tab` through WebDriver.
    - `togglePref`: call `D.prf[name].toggle()`.
    - `maximise` and `restore`: call `stack.toggleMaximise()` on the GoldenLayout
      stack.
    - `resize`: call `setWindowRect`.
    - `focus`: call `D.ide.wins[id].focus()`.
    - `reconnect`: open the new session, wait until it is ready, close the old
      window, switch to `w<id>`, then call `app.refreshOwned()`.
  - `assertNoModal(app)`. Throws `Unexpected dialog: <title>` when a visible window,
    or a `.dialog` element inside the main window, is open. `perform` calls it after
    every action.
  - `settle(app, model) -> Snapshot`. Calls `collect` repeatedly until two snapshots
    400 ms apart are equal, with a 10-second timeout.
  - `sessionCheck(app, model) -> string[]`. Runs `1+1` and checks that `2` appears
    in the session. When floating windows are open, it also runs `BXQ` from one of
    them and checks that the session shows the result.

- [ ] **Step 1: Write the failing tests.**
  - In `tests-node/layout-model.js`, add `reconnect order`: with a fake `app` that
    records calls, `perform(app, model, {type: 'reconnect'})` calls `newSession`
    before it closes the old window.
  - In `test/layout-walk.js`, add the UI test `smoke: each action type passes the
    checks`. It starts from `initialModel` with all preferences off. It performs one
    action of each type in a fixed order. After each one it calls
    `t.deepEqual(check(await settle(app, m), m, prev), [])`.

- [ ] **Step 2: Run them and confirm they fail.**
  - `node --test tests-node/layout-model.js` fails on `reconnect order`.
  - `npm test -- test/layout-walk.js` fails with a missing module.

- [ ] **Step 3: Implement `test/_layout_driver.js`.** Collect each window's data in
  a single `execute` call. Make `perform` for `reconnect` take its `client` as an
  argument, so the unit test can stub it.

- [ ] **Step 4: Run the tests and see them pass, or file the bugs they find.**
  - `npm test -- test/layout-walk.js` should pass.
  - If a check fails because of a real bug in Ride, follow the spec:
    1. Open an issue for the bug.
    2. Add a minimal reproducer as `test.failing('#<n> …')` in
       `test/layout-regressions.js`.
    3. Change the smoke test to avoid that path, citing the issue number.

- [ ] **Step 5: Commit** with the message "Add a layout snapshot collector and action driver for UI tests".

### Task 5: Native click, drag and frame query

**Files:**
- Modify: `src-tauri/src/ui_tests.rs`
- Modify: `src-tauri/src/lib.rs`, to register the commands.
- Modify: `test/_utils.js`, to add the helpers `click`, `drag` and `frame`.

**Interfaces:**
- Produces these Rust commands:
  - `ui_test_click(window, x: f64, y: f64, frame: Option<String>)`. The `frame` is
    `"webview"` (the default) or `"outer"`.
  - `ui_test_drag(window, from: [f64;2], to: [f64;2], steps: u32, frame: Option<String>)`.
    Each step is 16 ms apart. `steps` is between 1 and 200.
  - `ui_test_frame(window) -> { outer: {x, y, width, height}, inset: {left, top}, scale }`.
    All values are logical points. On Windows, `outer` excludes the invisible DWM
    resize border, using `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)`.
- Behaviour:
  - Each command takes `INPUT.lock()` for the whole gesture and uses one `Enigo`.
  - A guard releases the left button on drop, so every `?` path releases it.
  - Webview coordinates must fall inside the webview; outer coordinates must fall
    inside the outer frame. Anything else is an error, as in `ui_test_move_to`.
  - The webview-to-screen mapping is moved out of `ui_test_move_to` into
    `fn to_screen(window, x, y, frame) -> Result<(i32, i32), String>`, and all three
    commands use it.
  - On macOS, only the coordinate conversion runs on the main thread. The steps are
    paced from the async task with `tokio::time::sleep`, never by sleeping on the
    main thread.
- Produces these JS helpers in `test/_utils.js`:
  - `click(client, element)` and `clickAt(client, x, y, frame)`;
  - `drag(client, fromElement|point, toElement|point, { steps, frame })`;
  - `frame(client)`.

- [ ] **Step 1: Check what enigo sends on macOS.** Write a scratch test, not committed, that installs a `CGEventTap` listen-only tap. While the left button is held, run `Enigo::move_mouse`, and record the event types. If the types are `kCGEventLeftMouseDragged`, use enigo for the moves. Otherwise, post `CGEvent::new_mouse_event(LeftMouseDragged)` directly in the macOS branch. Record the result in the commit body.

- [ ] **Step 2: Write the failing tests.** Create `test/native-pointer.js` with `tfw.init({ src: 'se', interpreter: true })`.

  | Test | What it does and asserts |
  |---|---|
  | `click hits the element under the point` | Inject a 40×40 button at a known position with an `onclick` counter, click it, and assert that the counter is `1`. |
  | `drag delivers intermediate moves` | Inject a div that records `pointermove` events while the button is held. Drag across it with `steps: 20`, and assert that there are at least 10 moves and that `buttons === 1` on each. |
  | `failed drag releases the button` | Drag to `[1e9, 1e9]` and expect a rejection. Then click the button from the first test and assert that the counter goes up, which proves the button is not stuck down. |
  | `frame matches webdriver window rect` | Compare `frame(client).outer.width` with `(await client.getWindowRect()).width`, within 2 px. Assert that `inset.top` is greater than 0 on macOS and Windows. |

- [ ] **Step 3: Run them and confirm they fail.** Run `npm test -- test/native-pointer.js`. Expected: FAIL, because the command `ui_test_click` does not exist.

- [ ] **Step 4: Implement** the commands, the shared `to_screen` and the JS helpers.

- [ ] **Step 5: Run the tests and confirm they pass.** Run `npm test -- test/native-pointer.js test/mac-shortcuts.js`. Expected: every test passes, and the existing `ui_test_move_to` users still pass.

- [ ] **Step 6: Commit** with the message "Add native click, drag and frame query for UI tests".

### Task 6: The random walk and the covering array

**Files:**
- Modify: `test/layout-walk.js`
- Modify: `package.json`. Add `"test:layout": "node tools/test-tauri.js test/layout-walk.js test/layout-gestures.js"`.

**Interfaces:**
- Consumes: Task 1's `walk`, `coveringArray`, `heavyStep` and `check`. Task 4's
  `perform`, `settle` and `sessionCheck`.

- [ ] **Step 1: Write the tests.**
  - `covering array rows`: one AVA test, one app, every row in turn.
    1. Set the row's preferences.
    2. Open the editor fixture and the tracer fixture.
    3. Run `check` and `sessionCheck`.
    4. Reset: `CAW`, clear the stack with `→` until `⎕SI` is empty, and restore the
       default preferences.
    5. Call `t.timeout(15000 * rows)`.
  - `walk seed <s>`: one test for each of the seeds `[1, 2, 3, 5, 8, 13]`, each with
    25 steps. On a failure, the assertion message contains:
    - `seed=<s>`;
    - the step index;
    - `JSON.stringify(actions.slice(0, i + 1))`;
    - the check messages.
  - Extra seeds: when `RIDE_LAYOUT_WALK=<n>` is set, add `n` more seeds, starting at
    100. Each of those tests calls `t.timeout(5000 * steps)`.
  - `remembered position`: covers spec check 7.
    1. Turn on `floating` and `floatSingle`.
    2. For `editWinsRememberPos` set to 1 and then 0: open an editor, `setWindowRect`
       the floating window to `(300, 250, 700, 500)`, close it with `EP`, and wait
       until `D.prf.editWins()` reflects the new position and size.
    3. Reopen the editor and compare its window rect within 5 px. With the
       preference on, it matches the saved rect. With it off, it matches the
       defaults from `D.prf.editWins.getDefault()`.

- [ ] **Step 2: Run them.** Run `npm run test:layout -- --match="walk*" --match="covering*" --match="remembered*"`. Expected: every test passes, or each failure is triaged as in Task 4, Step 4.

- [ ] **Step 3: Time the run.** The covering array and the six seeds together must take 4 minutes or less, leaving time for the gesture tests. If they take longer, cut the steps per seed before cutting seeds.

- [ ] **Step 4: Commit** with the message "Run seeded layout walks and a pairwise preference matrix in the UI suite".

### Task 7: Native gesture tests

**Files:**
- Create: `test/layout-gestures.js`

**Interfaces:**
- Consumes: Task 5's `click`, `drag` and `frame`. Task 4's `settle`. Task 1's
  `check`.

- [ ] **Step 1: Write the tests.** After every gesture, assert that `check(...)` returns `[]`.

  | Test | Gesture | What it asserts |
  |---|---|---|
  | `drag editor tab beside session` | Drag the editor's `.lm_tab` to the right 25% of the session stack. | The two panes are side by side and both are visible. |
  | `drag editor tab into a stack` | Drag a second editor's tab out of the editors' stack and back onto the first editor's tab header. The session's header is hidden (`header.position(false)` in `src/ide.js`), so it has no header to drop onto. | There is one stack with two tabs. The inactive tab is hidden. |
  | `drag splitter` | Drag `.lm_splitter` 100 px. | Both panes change size by about 100 px, and Monaco fits. |
  | `maximise and restore buttons` | Click `.lm_maximise` twice. | Only the maximised stack is visible, then the layout is back as before. |
  | `close button on unmodified editor` | Click `.lm_close_tab`. | No dialog appears, and the pane is gone from all three bookkeeping sources. |
  | `title bar drag moves floating window` | Drag the floating window by its title bar (outer frame, `y = inset.top / 2`) 150 px. | The window rect has moved by about 150 px, and the content is unchanged. Runs only on `darwin` and `win32`; otherwise `t.pass()`. |
  | `edge drag resizes main window` | Drag the bottom-right corner, 2 px inside the outer frame, by (+120, +80). | The window has grown, and `check` passes. Runs only on `darwin` and `win32`. |

- [ ] **Step 2: Run them.** Run `npm run test:layout -- test/layout-gestures.js`. Expected: every test passes, or each failure is triaged as in Task 4, Step 4.

- [ ] **Step 3: Commit** with the message "Test GoldenLayout and window gestures with native pointer input".

### Task 8: Documentation and the final run

**Files:**
- Modify: `tauri/README.md`, in the Tests section. Add:
  - `npm run test:layout`;
  - `RIDE_LAYOUT_WALK`;
  - how to replay a failing seed with `--match="walk seed <s>"`;
  - the platforms each gesture test runs on;
  - the teardown check on owned interpreters.
- Modify: `CLAUDE.md`, only if a new environment variable needs listing beside the
  others. `RIDE_LAYOUT_WALK` does.

- [ ] **Step 1: Write the documentation.** Describe the current behaviour only, with no history.

- [ ] **Step 2: Run everything.**
  - `npm run test:unit` passes.
  - `npm test` passes, apart from any test marked `test.failing`, which AVA reports as
    known failures.
  - Afterwards, there is no orphaned `dyalog +s`.

- [ ] **Step 3: Commit** with the message "Document layout walk and gesture tests".

- [ ] **Step 4: Clean up.** Run `cargo clean` in `src-tauri/`.

- [ ] **Step 5: Ask the user** before merging into `main`, and again before pushing. Then ask the Linux and Windows sessions to run `npm run test:layout`. Their reports arrive as pasted messages.
