# Noesis — practical verification

Updated: 2026-12-05 · Latest checkpoint: `noesis-v0.2` at `ad941fc45ec` (orch/integration)

[MVP](../planning/MVP.md) · [Build record](BUILD.md) · [Handoff](HANDOFF.md)

## v0.2 verified results

The orchestrator verified exact revision `ad941fc45ec` on 2026-12-05: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain real-app e2e 5/5 and walkthrough real-app e2e 10/10 passed. Explain covered selection → question/depth → preview → three highlighted steps across two files, malformed/all-invalid response errors, a byte-identical workspace and no consent prompt for the local fixture.

Only the deterministic fixture provider has been exercised. **Real-model integration is unverified; no real AI-generated explanation has been produced.** The OpenAI-compatible adapter is untested against a real endpoint. These results were supplied by the orchestrator, not rerun by the documentation worker. This is an integration checkpoint, not a stable release.

**Settings scope (SEC-01, v0.2.1):** at `noesis-v0.2` Explain settings were unregistered, so a workspace's `.vscode/settings.json` could choose the provider and endpoint. SEC-01 adds `src/vs/workbench/contrib/noesisExplain/test/common/explainSettings.test.ts` (every key registered with `ConfigurationScope.APPLICATION` with correct type/enum/default/bounds; workspace and folder values ignored for every key) and Explain e2e scenario f (attacker workspace settings; fixture preview, no consent, no renderer request to `attacker.invalid`). These are new tests; their results are reported by the orchestrator's validation of the SEC-01 commit and its post-integration e2e run, not here.

The unit, typecheck, lint and transpile results were produced by the orchestrator's validation helper, which lives outside this repository (orchestrator tooling) and is run by the orchestrator, not by workers:

```bash
noesis-check.sh typecheck lint transpile unit unit-browser
```

The real-app e2e harnesses (`test/noesis/e2e/*.e2e.mjs`) are run by the orchestrator after integration.

To reproduce locally without the helper, the in-repo commands below use the checked-in build entry points and test runners (with the build/toolchain prerequisites below and dependencies installed). They are reproduction instructions only: they are **not** the commands that produced the 239/109 results above, and they are not new verification results.

```bash
node node_modules/gulp/bin/gulp.js compile
corepack pnpm run typecheck-client
corepack pnpm run oxlint src/vs/workbench/contrib/noesisExplain src/vs/workbench/contrib/noesisWalkthrough
node build/next/index.ts transpile
node node_modules/mocha/bin/mocha.js test/unit/node/index.ts --delay --ui=tdd --exit --runGlob '**/{noesisExplain,noesisWalkthrough}/test/{common,node}/**/*.test.js'
VSCODE_SKIP_PRELAUNCH=1 ./scripts/test.sh --runGlob '**/{noesisExplain,noesisWalkthrough}/test/browser/**/*.test.js'
node --test test/noesis/fixtures.test.mjs
node test/noesis/e2e/explain.e2e.mjs --out /tmp/noesis-explain-e2e
node test/noesis/e2e/walkthrough.e2e.mjs --out /tmp/noesis-e2e
```

## v0.1 verified results

The orchestrator ran these checks on 2026-12-05 in a clean detached checkout of orch/integration `066441e00400013f09ba346634bfcd896bdbbac3` (tree `a67ba026a282fad0b9c5857c5de3ef6be8d43d94`), containing NW-01 + NW-04c fixtures + NW-02b engine head `995f09e` + NW-03 UI head `6058ee3` + NW-05/05b/05c harness. They are not new test runs by the documentation worker.

| Check | Result |
|---|---|
| Full client typecheck (`tsc -p src/tsconfig.json --noEmit --skipLibCheck`) | Pass |
| oxlint on the contribution | Pass |
| Fast transpile (`node build/next/index.ts transpile`) | Pass |
| Node unit tests (`test/common`) | 100 passing |
| Electron renderer tests (`test/browser`, `scripts/test.sh`) | 31 passing, 0 failing |
| Fixture oracle (`node --test test/noesis/fixtures.test.mjs`) | 22 passing |
| Real-app e2e | 10/10 scenarios pass |

Full compile: `gulp compile` finished with 0 errors (2.17 min). The Copilot extension compile (`pnpm -C extensions/copilot run compile`) passed. `pnpm run compile` itself is not usable here because a nested pnpm v11.8.0 is on PATH; the gulp entry point was run directly under Node 24.22.3.

Real-app e2e used Code - OSS on X11, Playwright over CDP, an isolated profile and a disposable workspace copy. Verified coverage:

- Open/preview; Start/highlight/explanation.
- Next through 5 steps over 3 files (JS + Python), completed state and Previous.
- Pause/Resume and user click pauses (cursor moved Ln1,Col1 -> Ln2,Col5).
- Stop removes surfaces/highlights and restores the start editor; no pre-existing tab closed.
- Stale/missing-file/out-of-bounds steps never highlighted.
- Six invalid plans rejected with their issue codes.
- Edit -> stale -> undo -> Re-check Source -> playing.
- Workspace unchanged: no files added, removed or modified.

The six walkthrough-related renderer errors are the expected invalid-plan notifications from scenario 8.

Real-app testing found and fixed preview-tab replacement (now pinned opening), decorations left on previous models when an editor group switches tabs (now bound to the owning model), async races (generation/epoch for load, verify, open, restore), UTF-8 byte-accurate size limits, and user navigation cancellation of pending movement while paused. NW-02b final head `995f09e` ensures user keyboard/mouse selection pauses playback even when no editor was open at Start.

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

Use targeted checks for changed behavior; do not rerun builds for documentation edits. Review facts, relative links and documentation-only scope; the runtime runs `git diff --check` before review and provides the result for the exact commit.
