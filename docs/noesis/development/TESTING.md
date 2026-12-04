# Noesis — practical verification

Updated: 2026-12-04 · Integrated revision: INTEGRATED_REVISION_TBD

[MVP](../planning/MVP.md) · [Build record](BUILD.md) · [Handoff](HANDOFF.md)

## v0.1 verified results

The orchestrator supplied these verified results for the tree NW-01 + NW-04c fixtures + NW-02b engine head `960424d` + NW-03 UI head `6058ee3` + NW-05/05b/05c harness. They are not new test runs by the documentation worker.

| Check | Result |
|---|---|
| Full client typecheck (`tsc -p src/tsconfig.json --noEmit --skipLibCheck`) | Pass |
| oxlint on the contribution | Pass |
| Fast transpile (`node build/next/index.ts transpile`) | Pass |
| Node unit tests (`test/common`) | 100 passing |
| Electron renderer tests (`test/browser`, `scripts/test.sh`) | 27 passing |
| Fixture oracle (`node --test test/noesis/fixtures.test.mjs`) | 22 passing |
| Real-app e2e | 10/10 scenarios pass |

Full compile: INTEGRATED_FULL_COMPILE_TBD

The orchestrator is running the full upstream compile (`pnpm run compile`); its result remains pending.

Real-app e2e used Code - OSS on X11, Playwright over CDP, an isolated profile and a disposable workspace copy. Verified coverage:

- Open/preview; Start/highlight/explanation.
- Next through 5 steps over 3 files (JS + Python), completed state and Previous.
- Pause/Resume and user click pauses (cursor moved Ln1,Col1 -> Ln2,Col5).
- Stop removes surfaces/highlights and restores the start editor; no pre-existing tab closed.
- Stale/missing-file/out-of-bounds steps never highlighted.
- Six invalid plans rejected with their issue codes.
- Edit -> stale -> undo -> Re-check Source -> playing.
- Workspace files unchanged.

Real-app testing found and fixed preview-tab replacement (now pinned opening), decorations left on previous models when an editor group switches tabs (now bound to the owning model), async races (generation/epoch for load, verify, open, restore), UTF-8 byte-accurate size limits, and user navigation cancellation of pending movement while paused.

## Exact launch and test commands

```bash
export PATH=$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH
# in a checkout of orch/integration with dependencies installed (e.g. ~/Projects/noesis-worktrees/_build)
node build/next/index.ts transpile
WS=$(bash test/noesis/demo-workspace.sh)
VSCODE_SKIP_PRELAUNCH=1 ./scripts/code.sh "$WS" --user-data-dir /tmp/noesis-demo/profile --extensions-dir /tmp/noesis-demo/extensions
# tests
node --test test/noesis/fixtures.test.mjs
node node_modules/mocha/bin/mocha.js test/unit/node/index.ts --delay --ui=tdd --exit --runGlob '**/noesisWalkthrough/test/{common,node}/**/*.test.js'
VSCODE_SKIP_PRELAUNCH=1 ./scripts/test.sh --runGlob '**/noesisWalkthrough/test/browser/**/*.test.js'
node test/noesis/e2e/walkthrough.e2e.mjs --out /tmp/noesis-e2e
```

## Known limitations

- No branches/follow-ups, persistence, diagrams or model generation in v0.1.
- Walkthrough-opened tabs stay open after Stop (founder decision).
- Highlight removal can lag ~0.65 s in unfocused/automated windows (paint latency; e2e waits up to 2 s).
- Emoji glyph missing in the system font, rendering as a box.
- Verified on Void Linux X11 only; no screen-reader test yet.
- Plans are untrusted JSON validated strictly.
- Noesis-authored files currently carry the upstream Microsoft copyright header; authorship is an open question for the founder. Keep upstream legal notices.

Use targeted checks for changed behavior; do not rerun builds for documentation edits. Review facts, relative links and documentation-only scope; the runtime runs `git diff --check` after review.
