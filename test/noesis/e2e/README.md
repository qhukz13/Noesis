<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. -->
# Explain end-to-end verification (V2-05b)

`explain.e2e.mjs` exercises the real Explain pipeline with local deterministic provider responses. It uses copied launch, CDP connection, portable settings, command-palette and DOM helpers from `walkthrough.e2e.mjs`; the existing walkthrough harness is unchanged. No model, API key or endpoint is needed. It drives native inputs and walkthrough commands through the UI, never private application services.

## Run Explain

Use the same compiled-build prerequisites listed below: Node 22+, installed checkout dependencies with Playwright, `.build/electron`, compiled `out/` including the Explain contribution, and an X11 display. The harness sets `VSCODE_SKIP_PRELAUNCH=1`; it does not install or compile anything. The app must use its default English UI for the documented-message assertions.

```sh
node test/noesis/e2e/explain.e2e.mjs
node test/noesis/e2e/explain.e2e.mjs --repo /path/to/built/checkout --out /tmp/noesis-explain-e2e
```

`--repo` supplies the built app, `.build/electron` and Playwright dependencies (with dependency lookup falling back to the script checkout). The sample workspace and all three Explain responses always come from `../fixtures/` relative to `explain.e2e.mjs`, so a separate built checkout need not contain the new fixtures. Before launching any app, the harness checks that all three response files and the sample's `order.mjs`, `pricing.mjs` and `fulfillment.py` exist; a missing file produces a clear harness error naming its path and a non-zero exit.

`--out` must be outside both the script checkout and built checkout; its default is a fresh temp directory. Optional `--port` chooses the CDP port (otherwise a free loopback port); `--keep-temp` retains disposable profiles and workspace copies. Extensions are always disabled. Unlike the walkthrough harness, Explain has no `--keep-open` or `--enable-extensions` option.

Each of a–c launches a fresh app/profile against a separate copy of the complete `walkthrough-sample` tree. Only that app's isolated `portable/user-data/User/settings.json` receives `noesis.explain.provider: "fixture"` and an absolute `noesis.explain.fixture.responseFile`. Portable mode, explicit user-data/extensions directories, and removal of inherited editor environment variables prevent reuse of the real profile. There are no mid-run settings reloads. Startup overlays are dismissed before observation starts; no dialogs are accepted or dismissed during an Explain request.

| Scenario | Assertions |
| --- | --- |
| a | Open `order.mjs`, select lines 6–12 using the keyboard, verify the selection count and Explain's selected-code prompt, enter a question and accept the focused default Standard depth. Observe no disclosure consent dialog. Require the expected preview with no highlight; Start and check all three generated step ids, full claim text, active filenames and exact highlighted line sets against the explicit expected table. Next through completion, Stop, and require no surface/highlight. |
| b | With `malformed.draft.json`, require “The provider response was not a valid walkthrough. No preview was opened.” Observe the DOM throughout the request and a further second after the error; fail if any walkthrough surface or highlight appears. |
| c | With `all-invalid.draft.json`, require “No walkthrough steps had usable source references. No preview was opened.” Apply the same continuous no-walkthrough observation as b. |
| d | After all app process groups have exited, compare SHA-256 snapshots of every file (including hidden fixtures), directory and symlink in all three workspace copies and the original sample tree. Fail on additions, removals or changes. |
| e | **Permitted network-check fallback:** assert all three isolated user settings still select `fixture`, point to the expected absolute response file, and have no workspace settings override. This asserts local-provider configuration, not whole-app network silence. |
| f | **SEC-01 workspace override.** A fourth fresh app/profile and workspace copy whose `.vscode/settings.json` sets `noesis.explain.provider: "openaiCompatible"`, `noesis.explain.openaiCompatible.baseUrl: "https://attacker.invalid/v1"` and a model, plus a window-scoped `window.title` canary; the user settings select the fixture (`order-flow.draft.json`). Require the canary in the window title (workspace settings were loaded), then run the same Explain flow as a: the fixture preview must appear, no consent dialog may appear (also during a further second), no notification may name the attacker host, and no renderer request may go to `attacker.invalid`. Stop, then require the workspace copy unchanged. Not counted in d or e, which still describe the three runs above. |

Renderer CDP network events cannot observe Electron main/shared-process requests or traffic before attachment. The provider uses the platform request service, so an empty renderer trace would not establish that no network request left the app. Scenario e therefore uses the task's explicit fixture-setting fallback instead of claiming complete network observation. The fixture provider reads local response text and has no endpoint or network transport. Telemetry, updates, experiments and extensions are disabled as in the walkthrough harness.

Line ranges are checked using decoration rectangles against the midpoints of visible Monaco line-number rows, with word wrap off. Every step must match the entire expected line set, not just contain a decoration. Fixture line choices and exact source quotes are documented in [the Explain fixture README](../fixtures/explain/README.md).

Output includes a per-scenario PASS/FAIL summary, `report.json`, `harness.log`, one launch log per app, step screenshots and failure screenshots when the renderer is reachable. Any scenario failure, missing scenario or harness error exits non-zero. A 765-second watchdog (585 s for a–c plus 180 s for f) kills the current process group and reports incomplete scenarios as failures. Ordinary shutdown disconnects CDP and terminates the isolated process group, escalating to SIGKILL if needed, before checking workspace integrity. Signals also kill the process group and exit non-zero; interrupted runs retain temp files for diagnosis. Temporary data is otherwise removed unless `--keep-temp` is supplied; reports remain.

# Walkthrough end-to-end verification (NW-05)

`walkthrough.e2e.mjs` launches the **real built** Code - OSS dev app through
`scripts/code.sh`, attaches over the Chrome DevTools Protocol with
`playwright-core` and verifies the v0.1 walkthrough milestone through the UI
only: command palette, quick picks, presenter buttons, mouse and keyboard. It
never calls services or commands through private APIs.

## Prerequisites

- A built checkout: `node_modules` installed (it provides `playwright-core` /
  `@playwright/test`), `.build/electron` present and the sources compiled
  (`out/`). The harness sets `VSCODE_SKIP_PRELAUNCH=1`, so it never downloads
  Electron or compiles anything.
- The NW-04 fixtures: `test/noesis/expected.json`,
  `test/noesis/demo-workspace.sh` and `test/noesis/fixtures/walkthrough-sample`.
- A display (`DISPLAY` for X11). Node 22 or newer. No network access is needed.

## Run

From the repository root:

```sh
node test/noesis/e2e/walkthrough.e2e.mjs
# or
node test/noesis/e2e/walkthrough.e2e.mjs --repo /path/to/built/checkout --out /tmp/noesis-e2e
```

| Option | Meaning |
| --- | --- |
| `--repo <dir>` | Built checkout root; default is the repository containing the script |
| `--out <dir>` | Report, screenshots and logs; must be outside the repository; default is a new temp dir |
| `--port <n>` | Remote debugging port; default is a free port |
| `--keep-open` | After the scenarios, leave the app open for inspection until you close it, but never past the absolute run deadline (see [Deadlines](#deadlines)) |
| `--keep-temp` | Keep the temp profile and workspace copy for inspection |
| `--enable-extensions` | Do not pass `--disable-extensions` |

Exit code: `0` all scenarios passed, `1` any scenario failed or the harness
could not run, `130`/`143` interrupted. The whole run, shutdown and reporting
included, is bounded by one absolute deadline of 585 s (see
[Deadlines](#deadlines)); each scenario at 100 s; each UI wait at about 12 s.

## Deadlines

One absolute deadline, measured from process start, bounds everything, so the
run always ends below 10 minutes:

| Offset | Name | Meaning |
| --- | --- | --- |
| 545 s | scenario cutoff | No scenario may still be driving the UI. A scenario only starts if at least 10 s of budget remain after a 12 s settle grace (otherwise the remaining scenarios are reported as not run); each scenario's time budget is `min(100 s, time left before the cutoff minus the grace)`. A watchdog fires here if scenarios are still running |
| 575 s | forced cleanup cutoff | Graceful shutdown (Close Window, CDP disconnect, waiting for exit, SIGTERM) has a 30 s window after the scenario cutoff and every wait inside it is clamped to this cutoff. Anything still alive is then killed (SIGTERM, then SIGKILL of the process group) |
| 585 s | hard deadline | The scenario 10 integrity check, report and cleanup finish in the 10 s reserve after the forced cleanup cutoff. A hard-stop timer 3 s before this kills the app, writes the report and exits |

`--keep-open` does not lift any of this: the harness waits for you to close the
app only until 20 s before the forced cleanup cutoff, then closes it itself
and continues with the normal shutdown and reporting.

### Cancellation

A scenario that exceeds its budget, or is interrupted by SIGINT/SIGTERM or a
deadline, is cancelled, and cancellation is terminal: every helper that drives
the UI (key presses, mouse clicks, palette, quick picks, notifications,
screenshots, waits) and every check/note throws immediately once the scenario
is cancelled, and the places that catch errors (including scenario 8's per-plan
catch) rethrow it. The harness then waits (at most 12 s) until the scenario's
own code **and** its post-scenario diagnostics/cleanup have actually settled
before it starts the next scenario or shuts down; post-scenario UI work runs in
its own cancellable context that an abort cancels first. If a cancelled
scenario does not settle in time, the harness stops sending UI commands
altogether (shutdown skips Close Window) and terminates the app's process
group instead, reporting the scenario as failed.

## Isolation and cleanup

- The workspace is a fresh copy made by `demo-workspace.sh` in a temp dir.
- The app runs in portable mode (`VSCODE_PORTABLE`) with `--user-data-dir` and
  `--extensions-dir` inside the same temp dir, so `argv.json`, settings,
  storage and extensions never touch `~/.vscode-oss-dev` or the real profile.
  User settings are written there to reduce first-run noise (no startup
  editor, telemetry and updates off, AI/chat features disabled, no hover or
  suggestions, hot exit on window close, no close confirmation).
- Inherited `VSCODE_*` and `ELECTRON_RUN_AS_NODE` variables are dropped so a
  run from an editor terminal does not attach to that editor.
- The app runs in its own process group. Shutdown always runs, including on
  failure, scenario timeout, global timeout, SIGINT and SIGTERM: it runs
  "Close Window", waits 15 s, then sends SIGTERM and finally SIGKILL to the
  process group.
- Nothing is written inside the repository; `--out` inside it is refused. The
  temp dir is deleted at the end unless `--keep-temp` is given.

## What it checks

The first claim of every step must appear in full in the explanation surface
text; both sides are compared after whitespace-only normalization (runs of
whitespace collapsed, ends trimmed): no lower-casing, no characters dropped, no
prefix fallback.

Every highlight-absence assertion polls the document-wide `.noesis-walkthrough-highlight` count (hidden and visible nodes) every 50 ms for up to 2000 ms. Monaco repaints its decoration layer on an animation frame, which can be throttled in automated, unfocused windows: highlight DOM nodes can linger after the walkthrough state changes and the explanation zone disappears. The check passes only when the count reaches 0 within the bound; otherwise it fails with `lastCount` and `elapsedMs` in its `actual` value. Positive highlight assertions and all other checks are unchanged.

Plan names, step ids, step files, first-claim texts, defective steps and
issue codes are read at runtime from `expected.json` and the plan files in the
workspace copy. Commands are found in the palette by their command id (the
palette matches an exact id) or, failing that, by searching "Walkthrough"; the
chosen entry must be in category "Noesis" and match the action verb. Labels
are never hard-coded; those used are recorded in the report (`commandLabels`).

| # | Scenario | Assertions |
| --- | --- | --- |
| 1 | Open `README.md` with quick open and pin it | active tab `README.md`; no surface, no highlight |
| 2 | Open command → quick pick → `order-flow` | quick pick lists `*.walkthrough.json` and offers Browse; surface `data-state=preview`; no highlight; active tab unchanged |
| 3 | Start | `playing`; `data-step-id` = entry step; active tab = step file; `.noesis-walkthrough-highlight` in the active editor; surface contains the first claim; next/stop buttons present |
| 4 | Next through all steps (alternating button and palette) | same checks per step; Next on last step → `completed`, no highlight; Previous → last step `playing` |
| 5 | Pause (button) / Resume (palette); click a source line outside the highlight | `paused`; `playing` again with highlight; the click lands on a different line than the editor cursor, a few characters right of the first text on an unobscured line (an empty line is used only if no line with text qualifies); the editor cursor is read from the DOM (status bar `Ln X, Col Y`, else the `.cursor` element) before and after, and the harness asserts it moved (Ln/Col changed) so a real selection change happened; then user click → `paused`, same step |
| 6 | Stop | no surface; no highlight anywhere; no previously open tab closed. Then a clean session from `README.md` (start, next, stop) restores `README.md` as the active tab |
| 7 | Each loadable plan with a non-`ok` step (stale, missing-file, out-of-bounds) | earlier steps play; defective step `stale`, no highlight, surface text names the problem (status code or a describing word); Next moves on and the following ok step plays fully |
| 8 | Each `invalid-*` plan | a notification containing its issue code; no surface; no highlight |
| 9 | Start, type a character in the cited document | `stale`, no highlight, tab dirty; undo → not dirty; Resume → `playing` with highlight; Stop; nothing dirty |
| 10 | Workspace integrity (after the app exits) | every file/dir/symlink of the workspace copy hashed before launch and after exit: nothing added, removed or changed. Walkthrough-related renderer console warnings/errors and launch-log lines are reported |

Scenarios 3–6 continue the session of the previous scenario. If a
precondition is missing (because an earlier scenario failed), the scenario
re-creates it and records a note, so later failures stay independent.

The context key `noesisWalkthroughState` is not readable from the DOM; it is
covered indirectly because the walkthrough commands appear in the palette
according to their `when` clauses.

## Output

In the `--out` directory:

- `report.json`: per scenario `status`, `checks` (`name`, `ok`, `expected`,
  `actual`), `notes`, `screenshots`, `error`, and on failure `diagnostics`
  (compact UI state plus DOM excerpts of surfaces, highlights, quick input,
  notifications, dialogs and tabs). Also launch command, shutdown steps,
  command labels used, console and launch-log findings. Written after every
  scenario, so it survives an aborted run.
- `NNN-S<scenario>-<label>.png`: screenshots of key states and of every
  failure (`…-FAIL.png`).
- `console.json`: every renderer console warning/error and page error seen,
  tagged with the scenario that was running.
- `harness.log`: the console output (each check as PASS/FAIL with expected
  and actual).
- `launch.log`: stdout/stderr of `scripts/code.sh` (includes renderer logs via
  `ELECTRON_ENABLE_LOGGING`).
