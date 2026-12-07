# Noesis — current task

Updated: 2026-12-05 · **v0.2 checkpoint `noesis-v0.2` at `ad941fc45ec` (`ad941fc`, orch/integration)**

## Authorization

Founder instructions of 2026-12-05, relayed by the orchestrator: v0.2 is checkpointed; begin **v0.2.1 Native AI & Extension Integration**; give the repository a Noesis README, changelog and release workflow. These tags are integration checkpoints, not stable releases. This V2-07 worker task is documentation only; the orchestrator handles commits. No source, `product.json` or product branding changes are authorized by V2-07.

## Verified checkpoint

The orchestrator verified exact revision `ad941fc45ec` on 2026-12-05: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain real-app e2e 5/5 and walkthrough real-app e2e 10/10 passed. Explain covered selection → question/depth → preview → three highlighted steps across two files, malformed/all-invalid response errors, a byte-identical workspace and no consent prompt for the local fixture.

Only the deterministic fixture provider has been exercised. **Real-model integration is unverified; no real AI-generated explanation has been produced.** The OpenAI-compatible adapter is untested against a real endpoint. See [TESTING](TESTING.md).

## v0.2.1 objectives

- Reuse native Code - OSS AI infrastructure through `ILanguageModelsService` with a thin native bridge (NA-01).
- Preserve the Noesis context collector, budgets, redaction, consent, draft schema, trusted compiler, validator and walkthrough engine; retain deterministic fixture playback.
- Add native model selection and model picker UI; investigate Agent Host (NA-04).
- Produce a real AI-generated walkthrough only subject to provider availability and founder authorization.
- Smoke-test extension installation and activation. Manual VSIX exists; no gallery is configured and Open VSX remains unconfigured and untested.

## Security rules

Treat model output and workspace content as untrusted data. Models return draft claims only; trusted code derives UTF-16 ranges, SHA-256 hashes, IDs and the next chain. The explanation path stays read-only: no shell, writes, Git operations or editor commands. Preserve bounded context and best-effort redaction.

Application-scoped settings are a required security rule: workspace settings cannot redirect requests to an unauthorized endpoint. At `noesis-v0.2` this was **not enforced** (settings were unregistered, so a trusted workspace's `.vscode/settings.json` could choose the provider and endpoint; remote endpoints still required consent naming the host). **SEC-01 (v0.2.1)** fixes it: every `noesis.explain.*` setting is registered with `ConfigurationScope.APPLICATION` and read only through a helper that ignores workspace and folder values, with unit tests per key and an Explain e2e workspace-override scenario. See [settings](../../../src/vs/workbench/contrib/noesisExplain/README.md#settings).

Require explicit consent for every non-loopback endpoint; remember it only per workspace folder + origin (scheme/host/port) + model, with revocation. Keep API keys only in secret storage and send them only over HTTPS or to loopback. Preserve no redirects, one request and the 1 MiB response limit. Location validity does not establish explanation correctness. Never treat development subscriptions as API access or send workspace context without the required authorization and disclosure consent.

## Out of scope

No second chat system, custom plugin system or marketplace. Live Mode is not implemented. Product branding is a later small task. Vector indexing, embeddings, diagrams, autonomous editing, cloud accounts and collaboration remain outside this milestone.

## Pending founder decisions

Choose the real provider path, authorize its use and any required source disclosure; confirm Git identity for agent commits; decide repository independence (fork detachment). See [HANDOFF](HANDOFF.md#pending-founder-decisions). Stable release merges and grouped branch/worktree deletions require explicit founder approval under [RELEASING](RELEASING.md).

## COP-01 (authorized 2026-12-05)

Founder decision, relayed by the orchestrator: "For AI provider lets go with Github copilot for now". COP-01 authorizes minimal source, build/lib and product.json changes to load the in-tree GitHub Copilot Chat extension without a gallery, plus investigation and sign-in documentation. The founder signs in inside Noesis; Explain uses the native `languageModel` bridge and vendor `copilot`. No token access, Microsoft Marketplace endpoints, Copilot source fork or proposed-API relaxation for third-party extensions; preserve upstream licenses. The orchestrator commits and validates the work.
