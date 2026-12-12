# Noesis — current task

Updated: 2026-12-12 · **v0.2.2 Product Identity**

## Authorization

### v0.2.2 Product Identity

The orchestrator relayed the founder’s 2026-12-12 message “NOESIS — Founder Approval: Visual Identity Implementation”:

> The approved identity is **Concept 02-C Accent**, together with its associated visual identity system, application icons, typography, monochromatic dark theme and product design references.
>
> The design exploration phase is officially closed. Your task is now to implement the approved design into Noesis.

The product name is Noesis and the primary logo is 02-C Accent. The direction is “Intellectual Minimalism”: dark, restrained, predominantly monochromatic, with the approved desaturated steel-blue accent and wordmark. Use Inter Medium where specified. The tagline is “AI writes code. Humans should still understand it.” See the [brand kit](../design/branding/BRAND_KIT.md).

Authorized workstreams:

- Asset ingestion and tokens, product identity and configuration, and application icons and platform integration.
- Noesis Dark theme as the default for new installations, preserving explicit user theme choices.
- Walkthrough visual integration. “Only style functionality that currently exists”.
- Welcome screen and About dialog, README with real screenshots, compatibility and performance validation, and release preparation.

No alternative logos or redesign. The illustrative follow-up question input, model selector and path visualization are outside this approval. Do not blindly replace VS Code, Code - OSS or Microsoft strings. Preserve licences and attribution and do not migrate user data.

> Wait for founder approval before merging the branding release into main.

Completed on `orch/integration`: BRAND-01 (assets in `resources/noesis/brand/` and the brand kit documentation) and BRAND-03a (platform icons and in-app mark). Earlier BR-01 through BR-05 covered the identity audit, `nameLong` Noesis, About lines, `.noesis` data folders and dev launcher.

### Performance initiative and keyring

- **2026-12-07/08:** Make Noesis measurably more efficient than upstream on the reference laptop (i5-4210M, 7.7 GB, HD 4600). Start with low-risk optimizations and measure A/B in the same build mode. No Rust rewrite.
- **2026-12-08:** “go ahead with PERF-04 and PERF-06” authorizes a realistic re-baseline and Agent Host on demand.
- **2026-12-12:** “yes with the copilot start only on first use” authorizes Copilot activation on first use (PERF-07).
- **2026-12-08:** “I allow you to enable --password-store=basic and other things with keyring” authorizes KR-01. The dev launcher passes `--password-store=basic` by default, with a `NOESIS_PASSWORD_STORE` override.

## Authorization history

Founder decisions of 2026-12-05, relayed by the orchestrator: release PRs into `main` are authorized after the full gate; the AI provider is GitHub Copilot. v0.2.1 was merged into `main` on 2026-12-07 (PR [#1](https://github.com/qhukz13/Noesis/pull/1), merge commit `f3322811a02`, tag `noesis-v0.2.1`, tree identical to gated `c34165715d4`). Full gate on `c34165715d4` (2026-12-07): `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain real-app e2e 6/6 (including the SEC-01 workspace-override attack scenario) and walkthrough real-app e2e 10/10 passed. Real model: manual founder runs with GitHub Copilot "Auto" (2026-12-06 local preview build, 2026-12-07 exact revision `c34165715d4`); no automated real-model test; the OpenAI-compatible adapter is still unverified against a real endpoint. See [STATUS](STATUS.md).

**NA-05 is done** on `orch/integration` (`bd78a466d04`, 2026-12-07): native-path real-app e2e scenarios g–k all passed with a local test vendor (`noesis-e2e`, no network); not yet in `main` or any tag (goes to `main` in the next release PR). Not covered: `thinking` parts (unit tests only), GitHub Copilot (deliberately excluded); still no automated real-model test. See [STATUS](STATUS.md).

**2026-12-07 authorization record (superseded for product identity):** “**Next: no new feature task is authorized.** Candidates awaiting founder direction: product branding (direction undecided) and v0.3 Interactive understanding. Neither is authorized; do not start either without an explicit founder decision.”

## Security rules

Treat model output and workspace content as untrusted data. Models return draft claims only; trusted code derives UTF-16 ranges, SHA-256 hashes, IDs and the next chain. The explanation path stays read-only: no shell, writes, Git operations or editor commands. Preserve bounded context and best-effort redaction.

Application-scoped settings are a required security rule: workspace settings cannot redirect requests to an unauthorized endpoint. **SEC-01 enforces it and is released in `main` (v0.2.1):** every `noesis.explain.*` setting is registered with `ConfigurationScope.APPLICATION` and read only through a helper that ignores workspace and folder values, with unit tests per key and an Explain e2e workspace-override scenario. (At the `noesis-v0.2` checkpoint, 2026-12-05, this was not enforced.) Model selection writes user settings only. See [settings](../../../src/vs/workbench/contrib/noesisExplain/README.md#settings).

Require explicit consent for every non-loopback endpoint and every native model other than the local fixture vendor; remember it only per workspace folder + origin + model, with revocation. Keep API keys only in secret storage and send them only over HTTPS or to loopback. Preserve no redirects, one request and the 1 MiB response limit. Native `data`/`thinking` parts are dropped unread under their own bound; tool calls and unknown parts are rejected (ADR-006). Location validity does not establish explanation correctness. Never treat development subscriptions as API access or send workspace context without the required authorization and disclosure consent.

## Out of scope

v0.3 Interactive understanding remains unauthorized. No second chat system, custom plugin system or marketplace. Live Mode is not implemented. Vector indexing, embeddings, diagrams, autonomous editing, cloud accounts and collaboration remain outside this milestone.

## Pending founder decisions

The founder still needs to run the worktree cleanup scripts and approve the branding release merge into `main`. See [HANDOFF](HANDOFF.md#pending-founder-decisions). Grouped branch/worktree deletions require explicit founder approval under [RELEASING](RELEASING.md).

## Recent authorizations

**COP-01 (authorized 2026-12-05, released in v0.2.1).** Founder decision, relayed by the orchestrator: "For AI provider lets go with Github copilot for now". COP-01 authorized minimal source, build/lib and product.json changes to load the in-tree GitHub Copilot Chat extension without a gallery, plus investigation and sign-in documentation. The founder signs in inside Noesis; Explain uses the native `languageModel` bridge and vendor `copilot`. No token access, Microsoft Marketplace endpoints, Copilot source fork or proposed-API relaxation for third-party extensions; preserve upstream licenses.
