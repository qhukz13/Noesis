# Noesis — engineering handoff

Updated: 2026-12-12 · **Current milestone: v0.2.2 Product Identity (02-C Accent)**

[CURRENT_TASK](CURRENT_TASK.md) is the scope authority.

## Where things are

- **`main`:** `f3322811a02`, the merge commit of release PR [#1](https://github.com/qhukz13/Noesis/pull/1) (`orch/integration` → `main`), merged 2026-12-07. First Noesis release in `main`. Its tree is identical to the gated integration head `c34165715d4`.
- **Tags:** annotated `noesis-v0.2.1` → `f3322811a02`. `noesis-v0.1` and `noesis-v0.2` (`ad941fc45ec`) are unchanged integration checkpoints.
- **`orch/integration`:** active integrated development; worker branches are `orch/t-*` (see [RELEASING](RELEASING.md)).
- **Repository:** standalone `qhukz13/Noesis`; the old fork is renamed `qhukz13/Noesis-fork`.

## Verified result

Orchestrator-reported full gate on `c34165715d4` (2026-12-07), not re-run by this documentation worker: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain real-app e2e 6/6 (including the SEC-01 workspace-override attack scenario) and walkthrough real-app e2e 10/10 passed.

**Real model (manual founder check):** the founder ran Explain with Noesis end to end with GitHub Copilot (model "Auto", vendor `copilot`) in the real app, on 2026-12-06 on a local preview build and on 2026-12-07 on exact revision `c34165715d4`, producing a correct walkthrough of the selected code. There is no automated real-model test; automated tests use the fixture provider. Only Copilot "Auto" was exercised; the OpenAI-compatible adapter is still untested against a real endpoint. [TESTING](TESTING.md) retains historical coverage and commands.

## How to repeat the real-model check

Manual, by the founder (agents need no credentials or tokens; see [COPILOT](../research/COPILOT.md#founder-sign-in-and-verification)):

1. Launch Noesis with extensions enabled and trust the workspace (Copilot does not run in Restricted Mode).
2. Sign in to GitHub in Noesis Chat (Accounts → **Sign in to use GitHub Copilot...**).
3. Run **Noesis: Select Explain Model** and choose Copilot "Auto". This writes user settings only.
4. Select code, run **Explain with Noesis**, answer the question/depth steps, and send once when the disclosure consent asks.

**Security history — settings scope (present at `noesis-v0.2`, fixed in v0.2.1 by SEC-01, released in `main`):** at `ad941fc45ec` no `noesis.explain.*` setting was registered (no `registerConfiguration` call), so a trusted workspace's `.vscode/settings.json` could choose the provider and endpoint; remote endpoints still required consent naming the host. The supplied v0.2 checkpoint fact list overstated application-scope enforcement. SEC-01 registers every key with `ConfigurationScope.APPLICATION` (`common/explainConfiguration.contribution.ts`) and routes every reader through `readExplainSetting` (`common/explainSettings.ts`), which ignores workspace, folder and in-memory values. `test/common/explainSettings.test.ts` checks registration, scope, types, enum, defaults and bounds of every key and that workspace/folder values are ignored for every key; Explain e2e scenario f runs an attacker `.vscode/settings.json` and expects the user-selected fixture, no consent and no attacker request (the orchestrator runs the e2e after integration). See [settings](../../../src/vs/workbench/contrib/noesisExplain/README.md#settings). Preserve bounded context, best-effort redaction, consent and the read-only compiler/validator boundary.

## Next work

**NA-05 done, on `orch/integration` only (`bd78a466d04`, 2026-12-07; not yet in `main` or any tag, goes to `main` in the next release PR):** `test/noesis/e2e/native.e2e.mjs` with the test extension `test/noesis/fixtures/native/lm-vendor-extension` (finalized `vscode.lm` API, vendor `noesis-e2e`, no network). Orchestrator run in the real built app, on the task commit and on the merged integration tree: scenarios g–k all passed — g: in-process `noesis-fixture` vendor via **Noesis: Select Explain Model** writing user settings, no consent; h: extension vendor, consent dialog shown, Cancel → 0 provider requests; i: consent Send once → preview and all 3 steps while the provider streamed 4 text + 2 data parts (data dropped in the real app), exactly 1 request, system+user roles, no tools; j: cancelling a hanging request → no preview, no error, provider observed cancellation; k: workspace copies byte-identical. Not covered: `thinking` parts (not in the finalized extension API; unit tests only); GitHub Copilot is deliberately excluded (`VSCODE_SKIP_BUILTIN_EXTENSIONS`); still no automated real-model test.

**v0.2.2 Product Identity is authorized.** BRAND-01 (brand assets and kit documentation) and BRAND-03a (platform icons and in-app mark) are complete on `orch/integration`. See [CURRENT_TASK](CURRENT_TASK.md) for the approved workstreams and the performance and keyring authorizations.

No second chat system, custom plugin system or marketplace. Manual VSIX exists, but no gallery is configured and Open VSX is not configured or tested. See [RELEASING](RELEASING.md) for release merges and cleanup.

## Pending founder decisions

Decided 2026-12-05: AI provider = GitHub Copilot; commit identity = founder email; repository independence = standalone `qhukz13/Noesis` (old fork renamed `qhukz13/Noesis-fork`). On 2026-12-12 the founder approved **02-C Accent** as the Noesis identity and primary logo.

- **Worktree/branch cleanup.** The founder still needs to run the cleanup scripts. Grouped deletion proposals require explicit founder approval under [RELEASING](RELEASING.md#task-cleanup).
- **Branding release merge.** “Wait for founder approval before merging the branding release into main.”

## Demo

Command Palette -> "Noesis: Open Walkthrough" -> order-flow.walkthrough.json -> Start -> Next/Previous with the buttons under the highlighted code -> Pause/Resume -> click elsewhere in the code (pauses) -> Stop (restores the editor that was active at Start).

Stale demo: open stale.walkthrough.json and go to step 2; or edit a cited file while playing, undo, press "Re-check Source". Invalid demo: open any invalid-*.walkthrough.json -> notification with the issue code.

## Known limitations

- No branches/follow-ups, persistence or diagrams.
- On Linux without an OS keyring, GitHub sign-in persistence across restarts requires an alternative password store. Under KR-01, the dev launcher defaults to `--password-store=basic` with a `NOESIS_PASSWORD_STORE` override.
- Only Copilot "Auto" has been exercised with a real model; no automated real-model test; OpenAI-compatible adapter untested against a real endpoint.
- Live Mode is not implemented.
- Walkthrough-opened tabs stay open after Stop (founder decision).
- Highlight removal can lag ~0.65 s in unfocused/automated windows (paint latency; e2e waits up to 2 s).
- Emoji glyph missing in the system font, rendering as a box.
- Verified on Void Linux X11 only; no screen-reader test yet.
- Plans are untrusted JSON validated strictly.
- Noesis-authored files currently carry the upstream Microsoft copyright header; authorship is an open question for the founder. Keep upstream legal notices.

See [open questions](../notes/OPEN_QUESTIONS.md) for copyright authorship (the provider choice there is now decided: GitHub Copilot).

## Worker/task log

NW-00b docs sync: codex-ui. NW-01 contract: claude-core. NW-04/04c fixtures: codex-ui (Antigravity was out of quota). NW-02 engine: claude-core; NW-02b completion: codex-ui after claude-core hit its usage limit. NW-03 UI: codex-ui. NW-05 harness: claude-core; NW-05b fixes: antigravity-infra via Claude Sonnet 5.5 High; NW-05c: codex-ui. Reviews: codex-ui, claude-core, antigravity-infra.
