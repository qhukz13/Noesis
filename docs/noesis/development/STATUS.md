# Noesis — current state

Updated: 2026-12-07 · **v0.2.1 released to `main` (`noesis-v0.2.1` → `f3322811a02`)**

v0.2.1 Native AI & Extension Integration is the first Noesis release in `main`. Release PR [#1](https://github.com/qhukz13/Noesis/pull/1) (`orch/integration` → `main`) was merged with merge commit `f3322811a02` on 2026-12-07; annotated tag `noesis-v0.2.1` points to it, and its tree is identical to the gated integration head `c34165715d4`. The earlier tags `noesis-v0.1` and `noesis-v0.2` remain integration checkpoints and are unchanged.

## Verified

- **Full gate on `c34165715d4` (2026-12-07):** `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain real-app e2e 6/6 (including the SEC-01 workspace-override attack scenario) and walkthrough real-app e2e 10/10 passed.
- **Real model (manual):** the founder ran Explain with Noesis end to end with GitHub Copilot (model "Auto", vendor `copilot`) in the real app, on 2026-12-06 on a local preview build and on 2026-12-07 on exact revision `c34165715d4`, and got a correct walkthrough of the selected code. This is a manual founder check, not an automated test.

Included in v0.2.1: native `languageModel` bridge (NA-01), SEC-01 application-scoped Explain settings, COP-01 in-tree Copilot Chat without a gallery, NA-06 session-bound model exclusion and honest `requestFailed` errors, NA-02c model selection, NA-07 dropping of `data`/`thinking` parts. See [CHANGELOG](../../../CHANGELOG.md).

## Not verified

- No automated real-model test; automated tests use the fixture provider. The native-path real-app e2e is NA-05 (next).
- Only Copilot "Auto" has been exercised with a real model. The OpenAI-compatible adapter is untested against a real endpoint.
- On Linux without an OS keyring the GitHub sign-in does not persist across restarts (VS Code's `--password-store=basic` is a user choice, not a Noesis default).
- No gallery is configured; Open VSX is unconfigured and untested. Verification is limited to Void Linux X11; no screen-reader test yet.
- Product branding is still Code - OSS (later task). Live Mode is not implemented.

## Next

NA-05: automated real-app e2e of the native `languageModel` path with a local fixture language-model vendor. [CURRENT_TASK](CURRENT_TASK.md) defines authorization and security constraints.

See [TESTING](TESTING.md), [HANDOFF](HANDOFF.md) and [release workflow](RELEASING.md).
