# Noesis changelog

These milestones are integration checkpoints, not stable releases. See the [release workflow](docs/noesis/development/RELEASING.md).

## Unreleased: v0.2.1 Native AI & Extension Integration (in progress)

- **In progress:** native language model service bridge (NA-01), Agent Host investigation (NA-04), model picker UI and extension smoke tests.
- **Security fix (SEC-01):** every `noesis.explain.*` setting is registered with application scope and read through one helper that ignores workspace and folder values, so a repository's `.vscode/settings.json` can no longer choose the Explain provider, endpoint, model or fixture file. Unit tests cover the registration and every key; the Explain e2e gains a workspace-override scenario.
- **Native output policy (NA-07):** the `languageModel` bridge now drops `data` (provider metadata) and `thinking` (reasoning) parts unread, under their own 1 MiB / 10,000-part bound, instead of failing the run; GitHub Copilot ends every answer with `data:stateful_marker` and `data:usage` (2026-12-06 evidence). Tool calls and unknown parts are still rejected. See ADR-006.
- **Planned verification:** a real AI-generated walkthrough, subject to provider availability and founder authorization; extension installation and activation.
- **Not implemented:** Live Mode. No second chat system, custom plugin system or marketplace is planned for this milestone.

## v0.2 — Explain with Noesis: AI-powered walkthrough infrastructure

Integration checkpoint `noesis-v0.2` at `ad941fc45ec` (`orch/integration`), verified 2026-12-05.

- **Verified with fixtures:** selection, question/depth, preview and three highlighted steps across two files; malformed and all-invalid response errors; byte-identical workspace; no consent prompt for the local fixture.
- **Implemented:** bounded context collection, best-effort redaction, disclosure consent, draft parsing, trusted plan compilation and read-only playback.
- **Verification:** `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain e2e 5/5 and walkthrough e2e 10/10 passed.
- **Experimental / unverified:** the OpenAI-compatible adapter has not been tested against a real endpoint. Only the deterministic fixture provider has been exercised; no real AI-generated explanation has been produced.
- **Known gap:** Explain settings were not registered, so application scope was not enforced and a trusted workspace's `.vscode/settings.json` could set the provider and endpoint (remote endpoints still required consent naming the host). Present at `noesis-v0.2`; fixed in v0.2.1 by SEC-01.

## v0.1 — Interactive Walkthrough Prototype

Integration checkpoint `noesis-v0.1`.

- **Verified:** local fixture preview and source-linked playback, cross-file navigation, previous/next, pause/resume, stop and stale/invalid reference handling.
- **Not included:** model generation, follow-up branches, persistence or diagrams. Historical verification is retained in [TESTING](docs/noesis/development/TESTING.md).
