# Noesis — engineering handoff

Updated: 2026-12-05 · **v0.2 checkpoint `noesis-v0.2` at `ad941fc45ec` (`ad941fc`, orch/integration)**

The founder authorized **v0.2.1 Native AI & Extension Integration** on 2026-12-05, plus repository identity documentation, changelog and release workflow. [CURRENT_TASK](CURRENT_TASK.md) is the scope authority. `noesis-v0.1` and `noesis-v0.2` are integration checkpoints, not stable releases.

## Verified result

The orchestrator verified exact revision `ad941fc45ec` on 2026-12-05: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain real-app e2e 5/5 and walkthrough real-app e2e 10/10 passed. Explain covered selection → question/depth → preview → three highlighted steps across two files, malformed/all-invalid response errors, a byte-identical workspace and no consent prompt for the local fixture.

Only the deterministic fixture provider has been exercised. **Real-model integration is unverified; no real AI-generated explanation has been produced.** The OpenAI-compatible adapter is untested against a real endpoint. These are orchestrator-reported results for the checkpoint, not new runs by this documentation worker. [TESTING](TESTING.md) retains historical coverage and commands.

**Security gap — settings scope (present at `noesis-v0.2`, fixed in v0.2.1 by SEC-01):** at `ad941fc45ec` no `noesis.explain.*` setting was registered (no `registerConfiguration` call), so a trusted workspace's `.vscode/settings.json` could choose the provider and endpoint; remote endpoints still required consent naming the host. The supplied v0.2 checkpoint fact list overstated application-scope enforcement. SEC-01 registers every key with `ConfigurationScope.APPLICATION` (`common/explainConfiguration.contribution.ts`) and routes every reader through `readExplainSetting` (`common/explainSettings.ts`), which ignores workspace, folder and in-memory values. `test/common/explainSettings.test.ts` checks registration, scope, types, enum, defaults and bounds of every key and that workspace/folder values are ignored for every key; Explain e2e scenario f runs an attacker `.vscode/settings.json` and expects the user-selected fixture, no consent and no attacker request (the orchestrator runs the e2e after integration). See [settings](../../../src/vs/workbench/contrib/noesisExplain/README.md#settings). Preserve bounded context, best-effort redaction, consent and the read-only compiler/validator boundary.

## Next work

NA-01: thin bridge through `ILanguageModelsService`, retaining Noesis collection, budgets, redaction, consent, draft schema, trusted compiler, validator and engine. Add native model selection/model picker UI. NA-04: investigate Agent Host. Run extension install/activation smoke tests; manual VSIX exists, but no gallery is configured and Open VSX is not configured or tested.

A real AI-generated walkthrough remains subject to provider availability and founder authorization. No second chat system, custom plugin system or marketplace. Live Mode is not implemented; product branding is a later small task. See [RELEASING](RELEASING.md) for founder-approved stable merges and cleanup.

## Pending founder decisions

- **Real provider path:** authorize a native Code - OSS language model provider if available, or a real endpoint for the existing OpenAI-compatible adapter. Confirm provider/model availability, required credentials and source disclosure before use. Neither path has produced a verified real-model walkthrough. The previous handoff recorded no local model runtime or API credentials on the machine; development subscriptions do not establish API access.
- **Git identity:** confirm the identity agents should use for commits; this worker leaves commits to the orchestrator.
- **Repository independence:** decide whether to detach the repository from its upstream fork relationship. No detachment is performed here.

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

See [open questions](../notes/OPEN_QUESTIONS.md) for provider choice and copyright authorship.

## Worker/task log

NW-00b docs sync: codex-ui. NW-01 contract: claude-core. NW-04/04c fixtures: codex-ui (Antigravity was out of quota). NW-02 engine: claude-core; NW-02b completion: codex-ui after claude-core hit its usage limit. NW-03 UI: codex-ui. NW-05 harness: claude-core; NW-05b fixes: antigravity-infra via Claude Sonnet 5.5 High; NW-05c: codex-ui. Reviews: codex-ui, claude-core, antigravity-infra.
