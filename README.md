# Noesis

**AI writes code. Humans should still understand it.**

Noesis is a code editor built on Code - OSS, focused on interactive AI-powered code comprehension.

## Overview and philosophy

Noesis is a personal engineering project intended to become the founder's daily editor. Explanations belong beside the source: navigate at your own pace, inspect the evidence, and keep control of the editor. A valid source location does not prove that an explanation is correct.

## Working features

- **v0.1 — Interactive Walkthrough Prototype:** preview local plans, follow highlighted steps across files, move backward and forward, pause/resume, and stop. Freshness checks prevent stale references from being highlighted.
- **v0.2 — Explain with Noesis:** selection → question and depth → walkthrough preview → source-linked playback. The pipeline is verified with a deterministic fixture provider, including malformed and all-invalid response errors. Fixture output is not AI-generated.
- **v0.2.1 — Native AI & Extension Integration:** Explain through the editor's native language model service, with **Noesis: Select Explain Model**; the in-tree GitHub Copilot Chat extension loads without a gallery (trusted workspace and GitHub sign-in inside Noesis required); application-scoped Explain settings (SEC-01).

## Status

**v0.2.1 is the first Noesis release in `main`:** merge commit `f3322811a02` (PR #1, 2026-12-07), tag `noesis-v0.2.1`, tree identical to the gated integration head `c34165715d4`. Full gate on `c34165715d4`: full compile with 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain e2e 6/6 and walkthrough e2e 10/10 passed. `noesis-v0.1` and `noesis-v0.2` remain integration checkpoints.

**Real model: manually verified, not automated.** The founder ran Explain with Noesis end to end with GitHub Copilot (model "Auto") in the real app on 2026-12-06 (local preview build) and 2026-12-07 (exact revision `c34165715d4`), producing a correct walkthrough of the selected code. Automated tests use the fixture provider only. See [verification](docs/noesis/development/TESTING.md) and [changelog](CHANGELOG.md).

## Screenshots

Real app captures from the e2e harness at `ad941fc45ec`; the app retains its Code - OSS identity.

![Local walkthrough showing a highlighted source step and inline navigation](docs/noesis/media/v02-walkthrough.png)

*v0.1 walkthrough playback at the v0.2 checkpoint, using a local fixture plan.*

![Explain fixture result showing the first of three source-linked steps](docs/noesis/media/v02-explain-fixture.png)

*Explain with Noesis: deterministic fixture response compiled into a walkthrough, not AI-generated output.*

## Planned / not yet working

- **NA-05 (done on `orch/integration`, not yet in `main`):** automated real-app e2e of the native language model path with a local test vendor passes; it goes to `main` in the next release PR. Still no automated real-model test.
- **v0.3 — Interactive understanding:** follow-up questions, explanation branching and source-linked diagrams. Awaiting founder direction; not yet authorized.
- Live Mode is not implemented. Product branding is a later small task.

See the [roadmap](docs/noesis/planning/ROADMAP.md) and [current authorization](docs/noesis/development/CURRENT_TASK.md).

## Build and launch

Use the pinned toolchain and host prerequisites in [BUILD](docs/noesis/development/BUILD.md). After dependency setup, its verified sequential build lanes are:

```bash
corepack pnpm run build-fast --client-only
corepack pnpm run gulp transpile-extensions compile-extension-media
corepack pnpm -C extensions/copilot run compile
./scripts/code.sh --user-data-dir /tmp/noesis-demo/profile --extensions-dir /tmp/noesis-demo/extensions
```

Fast build lanes transpile; they are not a full typecheck. BUILD records the full-compile workaround and walkthrough demo commands. Launch verification is limited to Void Linux X11.

## Extension compatibility

Manual VSIX installation exists. No extension gallery is configured; Open VSX is not configured or tested. The in-tree GitHub Copilot Chat extension is verified to activate in a trusted workspace; compatibility with other particular extensions is not yet established. See the [extension audit](docs/noesis/research/EXTENSIONS_AND_PRODUCT.md).

## AI providers and limitations

No provider, endpoint or credentials are configured by default. The fixture provider reads a deterministic local response without network access. An OpenAI-compatible provider exists but is untested against a real endpoint. Native models come from installed extensions; only GitHub Copilot "Auto" has been exercised, manually. On Linux without an OS keyring the GitHub sign-in does not persist across restarts (VS Code's `--password-store=basic` is a user choice, not a Noesis default).

Explain uses bounded context and best-effort redaction. **Known gap at `noesis-v0.2`:** Explain settings were not registered, so application scope was not enforced and a trusted workspace's `.vscode/settings.json` could set the provider and endpoint (remote endpoints still required consent naming the host). **Fixed in v0.2.1 by SEC-01:** every `noesis.explain.*` setting is registered application-scoped and read through a helper that ignores workspace and folder values; see [settings](src/vs/workbench/contrib/noesisExplain/README.md#settings).

Every non-loopback endpoint requires explicit disclosure consent, remembered only for the workspace folder + origin (scheme/host/port) + model and revocable. API keys stay in secret storage and are sent only over HTTPS or to loopback. The adapter makes one request, follows no redirects and limits responses to 1 MiB. Redaction is not a guarantee; the question itself is not redacted. See [provider and security details](src/vs/workbench/contrib/noesisExplain/README.md) and the checkpoint record in [HANDOFF](docs/noesis/development/HANDOFF.md).

## Architecture

Noesis adds native workbench contributions to Code - OSS. The context collector feeds a provider that returns untrusted draft claims. A trusted compiler derives UTF-16 ranges, SHA-256 hashes, step IDs and the next-step chain; the validator and walkthrough engine check and present the result. The explanation path is read-only: no shell, file writes, Git operations or editor-command execution. See the [architecture overview](docs/noesis/architecture/OVERVIEW.md).

## Documentation

[Project overview](NOESIS.md) · [Documentation index](docs/noesis/README.md) · [Status](docs/noesis/development/STATUS.md) · [Handoff](docs/noesis/development/HANDOFF.md) · [Release workflow](docs/noesis/development/RELEASING.md)

## Upstream acknowledgement

Built on Microsoft's [Code - OSS](https://github.com/microsoft/vscode), available under the MIT license. Noesis is not affiliated with or endorsed by Microsoft. “Visual Studio Code” is Microsoft's distribution of Code - OSS with Microsoft-specific customizations and its own product license.

The upstream [Microsoft Open Source Code of Conduct](https://opensource.microsoft.com/codeofconduct/) remains applicable.

## License

Copyright (c) Microsoft Corporation. All rights reserved. Upstream copyright notices are retained.

See [LICENSE.txt](LICENSE.txt) for the MIT license and [ThirdPartyNotices.txt](ThirdPartyNotices.txt) for third-party notices.
