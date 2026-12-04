# Noesis v0.1 — Interactive Walkthrough Prototype plan

Status: Active · Updated: 2026-12-04

[Current task](CURRENT_TASK.md) · [Walkthrough engine](../architecture/WALKTHROUGH_ENGINE.md) · [UI spec](../design/UI_SPEC.md) · [Security](../architecture/SECURITY.md) · [Phase 2](../planning/phases/02-PLAYBACK.md)

Authorized by the founder on 2026-12-04. Scope and exclusions are in [CURRENT_TASK](CURRENT_TASK.md). This document summarizes the shared contract (NW-01) and the task graph. The code in `src/vs/workbench/contrib/noesisWalkthrough/` is the authoritative contract; this summary must not diverge from it.

## Module layout and ownership

| File | Content | Owner |
|---|---|---|
| `common/walkthroughPlan.ts` | Plan format v1 types, limits, plan issue codes, anchor status codes | NW-01 (Core) |
| `common/walkthrough.ts` | Session states, view model, command ids, context key, DOM hooks | NW-01 (Core) |
| `browser/walkthroughService.ts` | `IWalkthroughService` + decorator, behavioural guarantees | NW-01 (Core) |
| `browser/walkthroughServiceImpl.ts` | `registerSingleton`'d implementation (placeholder until NW-02) | NW-02 (Core) |
| `browser/walkthroughUi.contribution.ts` | Presenter, commands, context key (placeholder until NW-03) | NW-03 (UI) |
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

## Task graph

| Task | Work | Owner | Depends on |
|---|---|---|---|
| NW-01 | Interface contract, compiling skeleton, authorization docs | claude-core | — |
| NW-02 | Plan validation, anchor verification, session engine/service, unit tests | claude-core | NW-01 |
| NW-03 | Presentation (decorations, annotation, controls), commands, context key | codex-ui | NW-01 (parallel with NW-02) |
| NW-04 | Fixture plans/repository and verification tooling | antigravity-infra | parallel with NW-01 |
| NW-05 | End-to-end UI verification of the milestone | antigravity-infra | NW-02, NW-03, NW-04 integrated |
| NW-06 | Documentation, status and handoff | — | NW-05 |

Backlog mapping: NW-02 implements [P2-001](../planning/BACKLOG.md); NW-03 implements P2-002.
