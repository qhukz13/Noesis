# Noesis — engineering roadmap

Status: Personal-project roadmap · Updated: 2026-12-05

[Phases](phases/README.md) · [Backlog](BACKLOG.md) · [Practical MVP](MVP.md)

Success is a useful daily editor for the founder. Phases express technical dependencies, not business or approval gates. Routine engineering decisions within an authorized task do not require another approval or ADR.

## Milestones

| Milestone | State | Scope |
|---|---|---|
| v0.1 — Interactive Walkthrough Prototype | Done, checkpoint `noesis-v0.1` | Deterministic source-linked playback. |
| v0.2 — Explain with Noesis | Done, checkpoint `noesis-v0.2` at `ad941fc45ec` | AI-powered walkthrough infrastructure; fixture-verified pipeline only. Real-model integration unverified. |
| v0.2.1 — Native AI & Extension Integration | In progress | Native language model bridge, model picker, Agent Host investigation and extension smoke tests. |
| v0.3 — Interactive understanding | Next, planned | Follow-up questions, explanation branching and source-linked diagrams. |

Checkpoints are verified integration revisions, not stable releases. No real AI-generated explanation has been produced yet. [CURRENT_TASK](../development/CURRENT_TASK.md) defines current authorization; Live Mode is not implemented and product branding is a later small task.

## Longer-term phases

| Phase | Outcome | Dependency |
|---|---|---|
| 0 | Foundation and current personal-project direction | Complete; market research retained as reference. |
| 1 | Build and launch the existing unmodified Code - OSS host | Complete on founder’s Void Linux host; UI edit/save and clean shutdown verified. |
| 2 | Deterministic interactive walkthrough and source-linked explanations | Working host. |
| 3 | Bounded model-generated explanations and follow-up questions | Stable playback and explicit source/provider configuration. |
| 4 | Better language-agnostic retrieval, optional semantic adapters and freshness | Basic evidence retrieval from Phase 3. |
| 5 | Dependable daily use, session recovery and accessibility | Working walkthrough pipeline; iterate from founder feedback. |
| 7 | Source-linked diagrams | Engine/source references; can begin after Phase 2 and mature alongside 3–5. Prioritized before broad review integration. |
| 6 | Snapshot-bound explanations of local Git/agent changes | Stable engine/retrieval; no PR service required. |
| 8 | Live explanations of coding-agent changes | Reliable snapshots/change observation from Phase 6; preserve user control. |
| 9 | Ongoing stabilization and optional distribution | Practical need; no commercial launch requirement. |

Phase IDs remain stable for existing references; numeric order does not force diagrams behind review. Implement only the scope authorized in [CURRENT_TASK](../development/CURRENT_TASK.md), without market prerequisites.
