# Noesis v0.1 — Interactive Walkthrough Prototype plan

Status: **v0.1 complete on `066441e` (orch/integration)** · Updated: 2026-12-04

[Current task](CURRENT_TASK.md) · [Walkthrough engine](../architecture/WALKTHROUGH_ENGINE.md) · [UI spec](../design/UI_SPEC.md) · [Security](../architecture/SECURITY.md) · [Phase 2](../planning/phases/02-PLAYBACK.md)

Authorized by the founder on 2026-12-04. The v0.1 scope was deterministic fixture playback with validated references, anchored explanations and next/previous/pause/resume/stop; no branches/follow-ups, persistence, diagrams or model generation. [CURRENT_TASK](CURRENT_TASK.md) now authorizes v0.2. This document summarizes the shared contract (NW-01) and the task graph. The code in `src/vs/workbench/contrib/noesisWalkthrough/` is the authoritative contract; this summary must not diverge from it.

## Module layout and ownership

| File | Content | Owner |
|---|---|---|
| `common/walkthroughPlan.ts` | Plan format v1 types, limits, plan issue codes, anchor status codes | NW-01 (Core) |
| `common/walkthrough.ts` | Session states, view model, command ids, context key, DOM hooks | NW-01 (Core) |
| `browser/walkthroughService.ts` | `IWalkthroughService` + decorator, behavioural guarantees | NW-01 (Core) |
| `browser/walkthroughServiceImpl.ts` | `registerSingleton`'d implementation | NW-02 (Core) |
| `browser/walkthroughUi.contribution.ts` | Presenter, commands, context key | NW-03 (UI) |
| `browser/noesisWalkthrough.contribution.ts` | Imports the two files above | NW-01 |

`common/` has no browser or node imports. Upstream changes: one import line in `src/vs/workbench/workbench.common.main.ts` and one entry in `build/lib/i18n.resources.json`. Contract changes after NW-01 require coordination between Core and UI.

## Plan format v1

JSON files named `*.walkthrough.json`, conventionally in `.noesis/walkthroughs/`:

```text
{ schemaVersion: 1, id, revision (int >= 1), title, scope: SourceRef[], coverageGaps: string[], entryStepId,
  steps: [{ id, title, primary: SourceRef,
            claims: [{ text, basis: source-observation | documented-intent | inference, evidence: SourceRef[], limitations: string[] }],
            related: SourceRef[], requires: string[], next? }] }
SourceRef = { workspaceRootId, relativePath, snapshot: { kind: "buffer", contentHash: "sha256:<64 lowercase hex>" },
              range: { startLine, startColumn, endLine, endColumn } }
```

- `workspaceRootId`: name of an open workspace folder, or `"."` for the folder containing the plan file.
- `contentHash`: SHA-256 of the UTF-8 bytes of the document text with BOM removed and CRLF/CR normalised to LF.
- `range`: zero-based, UTF-16 columns, end exclusive, non-empty.
- Linear only: `entryStepId` + `next` chain reaches every step exactly once; every `requires` id precedes the step. `diagramId`, branches, snapshot kind `git` and unknown schema versions are rejected.
- Limits: plan file 256 KiB; 1–50 steps; any string 4000 chars; 8 claims per step; 16 refs per step (primary + related + evidence); 32 scope refs; 32 coverage gaps; source file 2 MiB.

**Plan issue codes** (plan not loaded): `parse-error`, `schema`, `unsupported-version`, `duplicate-id`, `missing-target`, `cycle`, `unreachable-step`, `prerequisite-order`, `invalid-range` (negative/non-integer/empty/reversed), `forbidden-path` (absolute, backslash, `.`/`..`/empty segments, URI scheme/drive), `limit-exceeded`.

**Anchor status codes** (per step, checked on every display; all refs of the step must be `ok`): `ok`, `missing-file`, `hash-mismatch`, `range-out-of-bounds`, `symlink` (any path segment below the root is a symbolic link), `unknown-root`, `too-large`, `unreadable`.

## Session and view model

States: `preview`, `playing`, `paused`, `stale`, `completed`. "Stopped" is `view === undefined`.

View (plain data): `state`, `planId`, `planTitle`, `coverageGaps`, `stepIndex`, `stepCount`, `stepId`, `stepTitle`, `claims`, `relativePath`, `range` (1-based `IRange`, only when verified), `anchor { status, message? }`, `canGoNext`, `canGoPrevious`.

Service: `onDidChange: Event<void>`, `view`, `editor: ICodeEditor | undefined`, `openPlan(resource, token) → {ok: true} | {ok: false, issues: {code, message, path?}[]}`, `start()`, `next()`, `previous()`, `pause()`, `resume()`, `stop()`.

## Behavioural guarantees

1. `openPlan` success → `preview`; nothing navigates until `start()`. Opening another plan first stops the current session. Failure leaves any current session untouched.
2. `editor` is defined only while that editor shows the verified current step's resource; before `onDidChange` fires for a verified step the service has opened and revealed it. The presenter owns all visuals (decorations, annotation, controls), clears them whenever `editor` or `view` is undefined or `editor` changes, and never changes selection or the active editor itself.
3. The service owns navigation and restoration. A user-initiated selection change or switching away from the step's editor pauses (`paused`; `editor` undefined if the step's resource is no longer shown there). Scrolling and focusing the annotation do not pause.
4. `next` on the last step → `completed` (`editor` undefined). `previous` from `completed` → last step, `playing`. `next`/`previous` from `paused` or `stale` move and revalidate. `resume` revalidates and re-reveals.
5. Any failed anchor → `stale`: `range` and `editor` undefined; never highlight a guessed range. Previous/next/stop remain available. An edit to a cited document while `playing`/`paused` makes the step `stale`.
6. `stop` cancels pending work, sets `view` undefined and restores the editor/view state captured at `start()` if the user has not taken navigation over since; never closes tabs, modifies documents or restores into a changed document. Late async results after stop or a newer action have no effect (epoch).

## UI contract

- Commands: `noesis.walkthrough.open` (optional plan URI argument), `.start`, `.next`, `.previous`, `.pause`, `.resume`, `.stop`.
- Context key: `noesisWalkthroughState` = `''` or the current state.
- DOM hooks: every presenter surface (annotation or non-editor notice, including preview/stale/completed) has class `noesis-walkthrough-surface` with `data-state` and `data-step-id`; buttons carry `data-noesis-action="start|next|previous|pause|resume|stop"`; highlighted source uses decoration class `noesis-walkthrough-highlight`.

## Completed task log

NW-00b docs sync: codex-ui. NW-01 contract: claude-core. NW-04/04c fixtures: codex-ui (Antigravity was out of quota). NW-02 engine: claude-core; NW-02b completion: codex-ui after claude-core hit its usage limit. NW-03 UI: codex-ui. NW-05 harness: claude-core; NW-05b fixes: antigravity-infra via Claude Sonnet 5.5 High; NW-05c: codex-ui. Reviews: codex-ui, claude-core, antigravity-infra.

NW-06: completion documentation and v0.2 authorization (codex-ui). Backlog mapping: NW-02 implements [P2-001](../planning/BACKLOG.md); NW-03 implements P2-002. Both are complete for v0.1.

## Results

**v0.1 complete on `066441e` (orch/integration)**. Verified on integrated revision `066441e` (2026-12-05): NW-01 + NW-04c fixtures + NW-02b engine head `995f09e` + NW-03 UI head `6058ee3` + NW-05/05b/05c harness. Full client typecheck, contribution oxlint and fast transpile pass. Node unit tests: 100 passing; Electron renderer tests: 31 passing, 0 failing; fixture oracle: 22 passing; real-app e2e: 10/10 scenarios pass. See [TESTING](TESTING.md) for exact commands, scenario coverage and verification limits.

Full compile: `gulp compile` finished with 0 errors (2.17 min). The Copilot extension compile (`pnpm -C extensions/copilot run compile`) passed. `pnpm run compile` itself is not usable here because a nested pnpm v11.8.0 is on PATH; the gulp entry point was run directly under Node 24.22.3.

Real-app testing found and fixed preview-tab replacement (now pinned opening), decorations left on previous models when an editor group switches tabs (now bound to the owning model), async races (generation/epoch for load, verify, open, restore), UTF-8 byte-accurate size limits, and user navigation cancellation of pending movement while paused. NW-02b final head `995f09e` ensures user keyboard/mouse selection pauses playback even when no editor was open at Start.

## Demo

Command Palette -> "Noesis: Open Walkthrough" -> order-flow.walkthrough.json -> Start -> Next/Previous with the buttons under the highlighted code -> Pause/Resume -> click elsewhere in the code (pauses) -> Stop (restores the editor that was active at Start).

Stale demo: open stale.walkthrough.json and go to step 2; or edit a cited file while playing, undo, press "Re-check Source". Invalid demo: open any invalid-*.walkthrough.json -> notification with the issue code.

## Known limitations

- No branches/follow-ups, persistence, diagrams or model generation in v0.1.
- Walkthrough-opened tabs stay open after Stop (founder decision).
- Highlight removal can lag ~0.65 s in unfocused/automated windows (paint latency; e2e waits up to 2 s).
- Emoji glyph missing in the system font, rendering as a box.
- Verified on Void Linux X11 only; no screen-reader test yet.
- Plans are untrusted JSON validated strictly.
- Noesis-authored files currently carry the upstream Microsoft copyright header; authorship is an open question for the founder. Keep upstream legal notices.
