# Noesis — engineering backlog

Status: Current personal-project priorities · Updated: 2026-12-04

[Current task](../development/CURRENT_TASK.md) · [Roadmap](ROADMAP.md)

| ID | Priority | Work | State / technical dependency |
|---|---|---|---|
| FND-010 / FND-011 / FND-012 | Complete | Foundation, migration and separate docs publication | Published in c8678e0d2a3; historical work. |
| DOC-001 | P0 | Adopt personal daily-editor direction and remove commercial prerequisites | Updated in current task. |
| P1-001 | P0 | Verify toolchain, install dependencies, build and launch existing host | Complete; pinned install/build, X11 launch, UI edit/save and shutdown verified. See STATUS/BUILD. |
| P1-002 | Later | Check extensions/platform compatibility needed by founder | Practical follow-up; not a commercial distribution gate for P1-001. |
| P2-001 | P0 | Implement small validated fixture plan/session engine and source-linked playback | Complete for v0.1 on `066441e` (orch/integration) (NW-01/NW-02/NW-02b); see [v0.1 plan](../development/V01_PLAN.md). |
| P2-002 | P0 | Native explanation UI, navigation ownership, pause/stop/restoration | Complete for v0.1 on `066441e` (orch/integration) (NW-03). |
| P3-001 | P0 | Provider-independent interface, one provider adapter, bounded workspace context and explicit remote disclosure consent | Next: v0.2 AI-powered Walkthrough, authorized 2026-12-04; real provider/endpoint/key decision pending. |
| P3-002 | P0 | Model-generated plans, strict validation and trusted reference resolution, read-only explanation agent; retain deterministic fixture playback | Next under v0.2; depends on provider/read policy. See [current scope](../development/CURRENT_TASK.md). |
| P4-001 | P1 | Incremental freshness and language-agnostic retrieval with optional symbol adapters | Working basic retrieval; no mandatory vector database. |
| P5-001 | P1 | Local sessions, recovery, keyboard/accessibility and daily-use repairs | Working core flows. |
| POST-002 | P1 | Source-linked diagrams and accessible text relationships | Validated source/navigation model; prioritize alongside core refinement. |
| POST-001 | P2 | Explain pinned local Git/agent changes | Snapshot/coverage handling; foundation for live mode. |
| POST-003 | P2 | Live explanations using documented coding-agent outputs/change events | Stable snapshot/diff handling; no private reasoning. |
| POST-004 | Later | Export/import tours if founder needs it | Privacy-safe schema and explicit export. |
| DEBT-001 / DEBT-002 | Ongoing | Keep upstream integration small; maintain schema/cache compatibility | Address observed maintenance issues. |
| REL-001 | Optional | Packaging/signing/distribution beyond local use | Only when wanted; no commercial prerequisite. |

RES-001/002/003 and EXP-001–005 remain reference ideas in the preserved research. Customer interviews, monetization, willingness-to-pay and comparative cohort experiments are optional and not blockers. Useful reliability fixtures from those experiments can inform ordinary engineering tests. Market validation is not a prerequisite. [CURRENT_TASK](../development/CURRENT_TASK.md) defines v0.2 scope and exclusions; the real provider/endpoint/key decision remains pending.
