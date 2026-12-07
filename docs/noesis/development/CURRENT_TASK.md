# Noesis — current task

Updated: 2026-12-07 · v0.2.1 released to main (`noesis-v0.2.1` → f3322811a02)

## Authorization

Founder decisions of 2026-12-05, relayed by the orchestrator: release PRs into `main` are authorized after the full gate; the AI provider is GitHub Copilot. v0.2.1 was merged into `main` on 2026-12-07 (PR [#1](https://github.com/qhukz13/Noesis/pull/1), merge commit `f3322811a02`, tag `noesis-v0.2.1`, tree identical to gated `c34165715d4`). Full gate on `c34165715d4` (2026-12-07): `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain real-app e2e 6/6 (including the SEC-01 workspace-override attack scenario) and walkthrough real-app e2e 10/10 passed. Real model: manual founder runs with GitHub Copilot "Auto" (2026-12-06 local preview build, 2026-12-07 exact revision `c34165715d4`); no automated real-model test; the OpenAI-compatible adapter is still unverified against a real endpoint. See [STATUS](STATUS.md).

**Next authorized task: NA-05.** An automated real-app e2e of the native `languageModel` path using a local fixture language-model vendor, covering **Noesis: Select Explain Model**, consent behaviour and cancellation. No network and no real provider. No product branding, `product.json` or Live Mode work is authorized by NA-05.

## Security rules

Treat model output and workspace content as untrusted data. Models return draft claims only; trusted code derives UTF-16 ranges, SHA-256 hashes, IDs and the next chain. The explanation path stays read-only: no shell, writes, Git operations or editor commands. Preserve bounded context and best-effort redaction.

Application-scoped settings are a required security rule: workspace settings cannot redirect requests to an unauthorized endpoint. **SEC-01 enforces it and is released in `main` (v0.2.1):** every `noesis.explain.*` setting is registered with `ConfigurationScope.APPLICATION` and read only through a helper that ignores workspace and folder values, with unit tests per key and an Explain e2e workspace-override scenario. (At the `noesis-v0.2` checkpoint, 2026-12-05, this was not enforced.) Model selection writes user settings only. See [settings](../../../src/vs/workbench/contrib/noesisExplain/README.md#settings).

Require explicit consent for every non-loopback endpoint and every native model other than the local fixture vendor; remember it only per workspace folder + origin + model, with revocation. Keep API keys only in secret storage and send them only over HTTPS or to loopback. Preserve no redirects, one request and the 1 MiB response limit. Native `data`/`thinking` parts are dropped unread under their own bound; tool calls and unknown parts are rejected (ADR-006). Location validity does not establish explanation correctness. Never treat development subscriptions as API access or send workspace context without the required authorization and disclosure consent.

## Out of scope

No second chat system, custom plugin system or marketplace. Live Mode is not implemented. Product branding is a later small task. Vector indexing, embeddings, diagrams, autonomous editing, cloud accounts and collaboration remain outside this milestone.

## Pending founder decisions

Worktree/branch cleanup and branding direction remain open. See [HANDOFF](HANDOFF.md#pending-founder-decisions). Grouped branch/worktree deletions require explicit founder approval under [RELEASING](RELEASING.md).

## Recent authorizations

**COP-01 (authorized 2026-12-05, released in v0.2.1).** Founder decision, relayed by the orchestrator: "For AI provider lets go with Github copilot for now". COP-01 authorized minimal source, build/lib and product.json changes to load the in-tree GitHub Copilot Chat extension without a gallery, plus investigation and sign-in documentation. The founder signs in inside Noesis; Explain uses the native `languageModel` bridge and vendor `copilot`. No token access, Microsoft Marketplace endpoints, Copilot source fork or proposed-API relaxation for third-party extensions; preserve upstream licenses.
