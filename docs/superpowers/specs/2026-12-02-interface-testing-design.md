# Interface testing for docked and floating layouts

## Intent

Tauride's layout has many combinations: docked or floating editors and tracers, the
Workspace Explorer and Debug panels, language bar, status bar and editor toolbars,
maximised panes, and windows that remember their positions. Most layout bugs only
appear in one of those combinations: a stale empty column, an editor that no longer
fills its pane, focus going to the wrong window, a floating window left behind. Today
one file, `test/window-layout.js`, checks layout, and only for a single editor while
the window is resized. The goal is to catch layout regressions automatically before a
person sees them, across the combinations that users actually reach.

## Goals

- A model of the layout states, and of the actions that move between them.
- Checks that every reachable state must pass.
- A generated test that walks many action sequences through the real app. Each
  sequence comes from a fixed seed, so any failure replays exactly.
- A smaller set of hand-written tests that perform the real mouse gestures:
  - dragging tabs and splitters;
  - the maximise and close buttons;
  - native window resize and move.
- Every test runs in the existing AVA and WebDriver harness (`npm test`), on all
  three platforms where native input is available.

## Non-goals

- Visual or pixel comparison. Geometry and DOM checks are enough and do not break
  when fonts or themes change.
- Browser-only Ride. The layout code is shared, but this work tests only the Tauri
  app.
- Testing GoldenLayout itself, apart from how Ride uses it.

## Anti-goals

- **Flaky tests.** A test that fails at random gets ignored, and then it is worse
  than having no test. Every wait must be for a condition, never a fixed sleep.
- **Run time.** The default `npm test` run must not grow by more than a few
  minutes. Long random walks run only when asked (`RIDE_LAYOUT_WALK=<count>`).

## The layout model

### States

A state records:

- The preferences `floating`, `floatSingle`, `editWinsRememberPos`, `wse`, `dbg`,
  `lbar`, `sbar` and `showEditorToolbar`.
- The open editors and tracers, and whether each one is docked or floating.
- Which pane, if any, is maximised.
- The size of the main window.

### Actions

- **Open an editor.**
  - Run `)ED name`, then wait until its Monaco editor has text focus, as
    `test/window-layout.js` does.
  - The walk runs with `indentOnOpen` off, so an asynchronous `ReplyFormatCode` cannot
    change the text after the check has read it.
- **Open a tracer.**
  - Define a fixture function with `⎕FX`, set `⎕STOP` on a line, and run it.
  - Sessions start with `SINGLETRACE=1`, so a second stop reuses the open tracer
    (`UpdateWindow`) and does not open a new pane. The model records this.
  - Closing a tracer leaves the function suspended. The model tracks `⎕SI` and
    clears it with `→` when it needs a clean stack.
- **Close one pane.** Close it with Escape (`EP`), `QT`, the tab's close button, or
  Close All Windows (`CAW`).
  - The walk never edits text before closing a pane. A modified editor would open a
    Save? dialog.
- **Toggle any preference** listed under States.
  - Changing `floating` or `floatSingle` affects only editors opened afterwards.
  - Open editors stay where they are, and the model records this.
- **Maximise or restore a pane.**
- **Resize the main window, or a floating window.**
  - A new size must leave room for every open pane. The minimum width counts the
    Workspace Explorer (200 px) and Debug panel (300 px) when they are open.
- **Switch focus** to the session, an editor or a tracer.
  - The Workspace Explorer and the Debug panel are not targets, because the Debug
    panel cannot take focus.
- **Reconnect.**
  1. Open the new session window first, with
     `D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe })`, as
     `test/session-lifecycle.js` does.
  2. Wait until the new session is ready.
  3. Close the old session window and switch WebDriver to the new window.

  Closing the last session window first would end the app on Linux and Windows
  (`src-tauri/src/win.rs`). In a new session, the Workspace Explorer and Debug
  panel open after a 500 ms timer; the walk waits for them.

Actions run through the app's own API: `D.prf.*`, the `D.ide` methods, the
GoldenLayout API, and WebDriver window commands.

### Windows and panes

- Floating windows are pooled.
  - A hidden floating window is created in advance when `floating` is on.
  - When a floating window's last editor closes, the window is hidden, not
    destroyed. It stays in `D.pwins` and in WebDriver's window list.
  - With `floatSingle`, several editors share one floating window.
- Every floating window runs its own `D.IDE({ floating: 1 })`.
  - The real `D.Ed` and its GoldenLayout live in the floating webview.
  - The main window's `D.ide.wins` holds `IPC_WindowProxy` stubs for those editors.
- The checks look only at visible panes:
  - When a pane is maximised, only the maximised stack is visible.
  - Otherwise, only the active tab of each stack is visible.
  - An inactive tab must be hidden (`display: none`). It is not measured.
- Helper windows (Preferences, dialogs, Status, About, `3500⌶`) are not floating
  editor windows and are left out of the floating set.

### Checks for every state

1. **Layout** (visible panes only)
   - The IDE fills the viewport and leaves no empty column or row.
   - Every visible editor, tracer and session pane is at least 100 × 100 px.
   - The Workspace Explorer and Debug panel are narrow by design. They need only a
     positive width and the full height of their column.
   - No two visible panes overlap. A maximised stack covers the others, so it is the
     only pane measured.
2. **Editors** (visible panes only)
   - Monaco's layout size matches its parent.
   - The model text and selection of every open editor are unchanged unless an
     action changed them.
3. **Bookkeeping**
   - Every open editor and tracer appears in all three of these:
     - the main window's `D.ide.wins`;
     - the GoldenLayout components of the main window and the visible floating
       windows;
     - the visible native windows.
   - Every hidden pooled window has no `D.ide.wins` entries and no GoldenLayout
     components.
   - The status bar, language bar and editor toolbars are present exactly when their
     preferences are set, with these exceptions:
     - The Workspace Explorer and Debug panel exist only in the main window.
     - Inline inspection windows always hide the editor toolbar.
     - The HTML menu bar (23 px) exists only on Windows and Linux.
4. **Focus**
   - After an action that opens or focuses a pane, `document.activeElement` is inside
     that pane. The exception is a tracer opened by a stop: the interpreter reports
     `HadError`, and Ride returns focus to the session once the tracer has mounted.
   - When the last floating editor closes, focus returns to the main window's session,
     both in the DOM and at the OS level.
   - In the floating case, the OS focus is on that pane's window.
     - This uses the existing `ui_test_window_state` (`app.getWindowState()`).
     - Its macOS `focused` value is changed to use the same test as
       `ui_tests::focused`: the app is active and the window is its key window.
     - Under Xvfb there is no window manager, so the OS focus checks are skipped.
       The DOM focus checks still run.
   - The focus checks run before the session checks, which can move focus.
5. **Session**
   - The session still runs a line, so `1+1` gives `2`, and the output appears in the
     session.
   - When floating windows are open, a command from a floating window must reach the
     main window. The walk uses `BXQ`, which writes to the session, or a `=SILEX` menu
     entry that increments a workspace counter.
     - It does not use PF keys that insert text, which would break check 2.
   - These checks run after any action that changes the layout, and on every fifth
     step. They do not run after every preference toggle.
6. **Teardown**
   - When all floating panes have closed, no floating window is still visible.
   - When a session closes, every floating window that belonged to it is destroyed,
     including the hidden pooled ones.
   - After the app quits, the interpreters that this test started have all exited.
     - The test tracks them by PID and start time, extending `test/_processes.js`.
     - It uses `D.remoteIdentification.pid`, and a test-only command that lists the
       PIDs `proc.rs` spawned.
     - It works on Windows as well as Unix.
     - It runs in the harness teardown for every UI test.
     - It never scans the machine for `dyalog +s`. The developer's own sessions look
       the same, and orphaned processes are not always re-parented to PID 1.
7. **Remembered position** (`editWinsRememberPos`)
   - Move and resize the single floating window `D.pwins[0]`, close it, and reopen an
     editor.
   - When the preference is on, the window comes back with the same position and
     size. When it is off, it comes back with the defaults.
   - The position and size are saved asynchronously when the window closes. The check
     waits for the saved values to appear before it reopens the editor.

## Approaches

| Approach | What it gives | What it costs |
|---|---|---|
| Hand-written tests for each combination | Easy to read | Never keeps up with how many combinations there are |
| Model and random walk only | Broad coverage | Misses bugs in the gestures themselves (drag targets, hit areas) |
| **Model and random walk, plus native-gesture tests** (chosen) | Broad coverage, and real input for the gestures | Needs new native mouse commands |

## Decisions

- **The model module.** The model, the generator and the checks live in a plain
  module, `test/_layout.js`, so they can be unit-tested in `tests-node/` without a
  display.
- **Reading every window.** A collector switches WebDriver to the main window and to
  each visible floating window in turn. It reads that window's own `D.ide`, its
  GoldenLayout and its Monaco editors, and then switches back.
- **The random walk.** `test/layout-walk.js` runs the generated sequences.
  - The default run has 6 seeds of 25 actions each. Each seed gets its own app and
    interpreter.
  - A pairwise covering array of about 8 rows. It covers the window mode and five
    other preferences:
    - The window mode takes three values: docked, floating with one window, and
      floating with many windows (`floating` combined with `floatSingle`).
    - The other five are `wse`, `dbg`, `lbar`, `sbar` and `showEditorToolbar`.
    - The rows run in one app.
    - Between rows, the test closes every pane, clears `⎕SI` and resets the
      preferences.
    - Each row opens an editor and a tracer, and then runs the checks.
  - The whole default run must take 5 minutes or less.
  - When a step fails, the test prints the seed, the sequence of actions and the
    state.
  - `RIDE_LAYOUT_WALK=<count>` runs more seeds. Each of them calls `t.timeout()`,
    because AVA's default limit is 60 seconds.
- **The new gesture commands.** They are added to `src-tauri/src/ui_tests.rs` next to
  `ui_test_keys` and `ui_test_move_to`.
  - `ui_test_click(x, y)` and `ui_test_drag(from, to, steps)` are each atomic. There
    are no separate press and release commands.
  - Each command uses one `Enigo` and holds the input lock for the whole gesture. It
    releases the mouse button even when the gesture fails.
  - On macOS, the drag steps are paced off the AppKit main thread, so AppKit and
    WebKit can process every intermediate event.
  - Before the drag work starts, a check confirms that enigo, with the button held,
    produces `kCGEventLeftMouseDragged` on macOS and not `MouseMoved`. If it produces
    `MouseMoved`, the command posts the dragged events through Core Graphics itself.
  - The commands share the enigo adapter. Only the coordinate mapping differs between
    platforms.
- **Coordinates.**
  - DOM gestures use coordinates relative to the webview, the same frame as
    `getBoundingClientRect()`.
  - Gestures on the title bar or a window edge use coordinates relative to the outer
    window frame. A test-only query returns the outer frame and the webview inset, so
    no test hardcodes a title-bar height.
  - On Windows, the frame excludes the invisible DWM resize border.
- **Where gestures run.**
  - Gestures inside the webview run on all three platforms: tab drag, splitter drag,
    and the maximise and close buttons.
  - The tab-into-a-stack gesture drops onto an editor stack's tab header, never the
    session's: Ride hides the session stack's header, so it has no header drop zone.
  - While the only tab of a stack is held, GoldenLayout has removed that stack, so
    drop points on the remaining stack are computed from the whole layout's rect.
  - Dragging the title bar or a window edge runs on macOS and Windows only, because
    Xvfb has no window manager.
- **The gesture tests.** `test/layout-gestures.js` holds them. They reuse the checks
  from `test/_layout.js`.
- **Failures are bugs.** A failing check is treated as a bug, never written into the
  test as expected behaviour.
  1. Each bug becomes its own issue.
  2. A minimal reproducer becomes its own `test.failing` test, with the issue number.
  3. The random-walk seed that found the bug stays active.
  4. The fix turns the reproducer into a passing regression test.

## Left to the builder

- How states are represented, and how actions are weighted.
- How the random walk is shrunk to a smaller failing case, if that turns out to be
  needed.
- The exact pixel tolerances. The existing tests use 2 px for sizes and 5 px for
  edges.
