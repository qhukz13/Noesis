# Noesis changelog

`noesis-v0.1` and `noesis-v0.2` are integration checkpoints on `orch/integration`. `noesis-v0.2.1` is the first release merged into `main`. See the [release workflow](docs/noesis/development/RELEASING.md).

## Unreleased

Integrated on `orch/integration`; not yet in `main` or any tag (goes to `main` in the next release PR).

- **Native-path real-app e2e (NA-05, `orch/integration` `bd78a466d04`):** `test/noesis/e2e/native.e2e.mjs` plus the test extension `test/noesis/fixtures/native/lm-vendor-extension` (finalized `vscode.lm` API, vendor `noesis-e2e`, no network). Orchestrator run in the real built app (2026-12-07, on the task commit and on the merged integration tree): scenarios g–k all passed — g: in-process `noesis-fixture` vendor via **Noesis: Select Explain Model** writing user settings, no consent; h: extension vendor, consent dialog shown, Cancel → 0 provider requests; i: consent Send once → preview and all 3 steps while the provider streamed 4 text + 2 data parts (data dropped in the real app), exactly 1 request, system+user roles, no tools; j: cancelling a hanging request → no preview, no error, provider observed cancellation; k: workspace copies byte-identical.
- **Not covered by NA-05:** `thinking` parts (not in the finalized extension API; unit tests only); GitHub Copilot is deliberately excluded (`VSCODE_SKIP_BUILTIN_EXTENSIONS`). Still no automated real-model test.

## v0.2.1 — Native AI & Extension Integration

Released 2026-12-07: release PR [#1](https://github.com/qhukz13/Noesis/pull/1) (`orch/integration` → `main`) merged with merge commit `f3322811a02`; annotated tag `noesis-v0.2.1` points to it. Its tree is identical to the gated integration head `c34165715d4`.

- **Verified (full gate on `c34165715d4`, 2026-12-07):** `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain real-app e2e 6/6 (including the SEC-01 workspace-override attack scenario) and walkthrough real-app e2e 10/10 passed.
- **Real model, manual check:** the founder ran Explain with Noesis end to end with GitHub Copilot (model "Auto", vendor `copilot`) in the real app, first on 2026-12-06 on a local preview build, then on 2026-12-07 on exact revision `c34165715d4`, and got a correct walkthrough of the selected code. There is no automated real-model test; automated tests use the fixture provider.
- **Native bridge (NA-01):** Explain can use a model from the editor's own language model service (`languageModel` provider), keeping Noesis' context collection, budgets, redaction, consent, draft schema, trusted compiler and validator. A local `noesis-fixture` vendor exercises the native path without credentials.
- **Security fix (SEC-01):** every `noesis.explain.*` setting is registered with application scope and read through one helper that ignores workspace and folder values, so a repository's `.vscode/settings.json` can no longer choose the Explain provider, endpoint, model or fixture file. Unit tests cover the registration and every key; the Explain e2e has a workspace-override scenario.
- **GitHub Copilot (COP-01):** the in-tree GitHub Copilot Chat extension loads without an extension gallery. It requires a trusted workspace and GitHub sign-in inside Noesis.
- **Session-bound models (NA-06):** models bound to agent chat sessions are not offered and are rejected before consent or a request. Native request failures are reported honestly as `requestFailed`; only the provider error's class name is kept for diagnostics.
- **Model selection (NA-02c):** **Noesis: Select Explain Model** writes the default model to user settings; Explain adds a per-explanation model step when more than one model is available; native failures offer **Select Model**.
- **Native output policy (NA-07):** the `languageModel` bridge drops `data` (provider metadata) and `thinking` (reasoning) parts unread, under their own 1 MiB / 10,000-part bound, instead of failing the run; GitHub Copilot ends every answer with `data:stateful_marker` and `data:usage` (2026-12-06 evidence). Tool calls and unknown parts are still rejected. ADR-006 and SECURITY are updated.
- **Investigations (docs only):** Agent Host (NA-04) and product/extension compatibility (NA-03).
- **Not verified / limitations:** only Copilot "Auto" has been exercised with a real model. The OpenAI-compatible adapter is still untested against a real endpoint. On Linux without an OS keyring the GitHub sign-in does not persist across restarts (VS Code's `--password-store=basic` is a user choice, not a Noesis default). Product branding is still Code - OSS. Live Mode is not implemented.

## v0.2 — Explain with Noesis: AI-powered walkthrough infrastructure

Integration checkpoint `noesis-v0.2` at `ad941fc45ec` (`orch/integration`), verified 2026-12-05.

- **Verified with fixtures:** selection, question/depth, preview and three highlighted steps across two files; malformed and all-invalid response errors; byte-identical workspace; no consent prompt for the local fixture.
- **Implemented:** bounded context collection, best-effort redaction, disclosure consent, draft parsing, trusted plan compilation and read-only playback.
- **Verification:** `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain e2e 5/5 and walkthrough e2e 10/10 passed.
- **Experimental / unverified:** the OpenAI-compatible adapter has not been tested against a real endpoint. At this checkpoint only the deterministic fixture provider had been exercised and no real AI-generated explanation had been produced (first produced in v0.2.1).
- **Known gap:** Explain settings were not registered, so application scope was not enforced and a trusted workspace's `.vscode/settings.json` could set the provider and endpoint (remote endpoints still required consent naming the host). Present at `noesis-v0.2`; fixed in v0.2.1 by SEC-01.

## v0.1 — Interactive Walkthrough Prototype

Integration checkpoint `noesis-v0.1`.

- **Verified:** local fixture preview and source-linked playback, cross-file navigation, previous/next, pause/resume, stop and stale/invalid reference handling.
- **Not included:** model generation, follow-up branches, persistence or diagrams. Historical verification is retained in [TESTING](docs/noesis/development/TESTING.md).
