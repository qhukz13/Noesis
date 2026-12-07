# Noesis — engineering backlog

Status: Current personal-project priorities · Updated: 2026-12-07

[Current task](../development/CURRENT_TASK.md) · [Roadmap](ROADMAP.md)

| ID | Priority | Work | State / technical dependency |
|---|---|---|---|
| FND-010 / FND-011 / FND-012 | Complete | Foundation, migration and separate docs publication | Published in c8678e0d2a3; historical work. |
| DOC-001 | P0 | Adopt personal daily-editor direction and remove commercial prerequisites | Updated in current task. |
| P1-001 | P0 | Verify toolchain, install dependencies, build and launch existing host | Complete; pinned install/build, X11 launch, UI edit/save and shutdown verified. See STATUS/BUILD. |
| P1-002 | Later | Check extensions/platform compatibility needed by founder | Practical follow-up; not a commercial distribution gate for P1-001. |
| P2-001 | P0 | Implement small validated fixture plan/session engine and source-linked playback | Complete for v0.1 on `066441e` (orch/integration) (NW-01/NW-02/NW-02b); see [v0.1 plan](../development/V01_PLAN.md). |
| P2-002 | P0 | Native explanation UI, navigation ownership, pause/stop/restoration | Complete for v0.1 on `066441e` (orch/integration) (NW-03). |
| P3-001 | P0 | Provider-independent interface, one provider adapter, bounded workspace context and explicit remote disclosure consent | Complete: fixture-verified in v0.2 (`noesis-v0.2`); provider decided (GitHub Copilot) and native bridge released in v0.2.1. OpenAI-compatible adapter untested against a real endpoint. |
| P3-002 | P0 | Model-generated plans, strict validation and trusted reference resolution, read-only explanation agent; retain deterministic fixture playback | Complete in v0.2.1: real AI walkthrough verified manually by the founder with GitHub Copilot "Auto" (2026-12-06 preview build, 2026-12-07 on `c34165715d4`); no automated real-model test. |
| REL-v0.2.1 | Complete | Release v0.2.1 into `main` | PR [#1](https://github.com/qhukz13/Noesis/pull/1) merged 2026-12-07 as merge commit `f3322811a02`, tag `noesis-v0.2.1`; its tree is identical to the gated integration head `c34165715d4`. Gate on `c34165715d4`: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 267 Node and 136 Electron unit tests passed; Explain real-app e2e 6/6; walkthrough real-app e2e 10/10. |
| NA-01 | Complete | Native bridge through `ILanguageModelsService`, local `noesis-fixture` vendor | Released in v0.2.1 (`noesis-v0.2.1`, `main` `f3322811a02`). |
| NA-03 / NA-04 | Complete | Investigations: product/extension compatibility; Agent Host (docs only) | In v0.2.1. |
| SEC-01 | Complete | Application-scoped Explain settings; workspace/folder values ignored | Released in v0.2.1. |
| COP-01 | Complete | In-tree GitHub Copilot Chat loads without a gallery (trusted workspace and GitHub sign-in inside Noesis required) | Released in v0.2.1. |
| NA-06 | Complete | Exclude session-bound (agent chat) models; honest `requestFailed` errors | Released in v0.2.1. |
| NA-02c | Complete | Noesis: Select Explain Model (user settings), per-explanation model step, Select Model on native failures | Released in v0.2.1. |
| NA-07 | Complete | Drop native `data`/`thinking` parts under caps; ADR-006 and SECURITY updated | Released in v0.2.1. |
| NA-05 | Complete | Automated real-app e2e of the native `languageModel` path with a local test vendor (`noesis-e2e`): Select Explain Model, consent, NA-07 parts, cancellation; no network, no real provider | On `orch/integration` `bd78a466d04` (2026-12-07), not yet in `main` or any tag. Scenarios g–k passed in the real built app. Not covered: `thinking` parts (unit tests only), GitHub Copilot (excluded); no automated real-model test. |
| P4-001 | P1 | Incremental freshness and language-agnostic retrieval with optional symbol adapters | Working basic retrieval; no mandatory vector database. |
| P5-001 | P1 | Local sessions, recovery, keyboard/accessibility and daily-use repairs | Working core flows. |
| POST-002 | P1 | Source-linked diagrams and accessible text relationships | Validated source/navigation model; prioritize alongside core refinement. |
| POST-001 | P2 | Explain pinned local Git/agent changes | Snapshot/coverage handling; foundation for live mode. |
| POST-003 | P2 | Live explanations using documented coding-agent outputs/change events | Stable snapshot/diff handling; no private reasoning. |
| POST-004 | Later | Export/import tours if founder needs it | Privacy-safe schema and explicit export. |
| DEBT-001 / DEBT-002 | Ongoing | Keep upstream integration small; maintain schema/cache compatibility | Address observed maintenance issues. |
| REL-001 | Optional | Packaging/signing/distribution beyond local use | Only when wanted; no commercial prerequisite. |

RES-001/002/003 and EXP-001–005 remain reference ideas in the preserved research. Customer interviews, monetization, willingness-to-pay and comparative cohort experiments are optional and not blockers. Useful reliability fixtures from those experiments can inform ordinary engineering tests. Market validation is not a prerequisite. [CURRENT_TASK](../development/CURRENT_TASK.md) defines current scope and exclusions; the provider decision (GitHub Copilot) was made on 2026-12-05.
