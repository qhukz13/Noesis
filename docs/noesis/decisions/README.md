# Noesis — Decision records

Status: Active decision index · Updated: 2026-11-29

[Index](../README.md) · [Open questions](../notes/OPEN_QUESTIONS.md)

Accepted means explicitly chosen by the founder or delegated decision owner, not merely recommended by an agent. Draft is incomplete exploration; Proposed is reviewable but not approved; Deprecated is retained history superseded by another record. Accepted product decisions still do not authorize deployment, commits or implementation outside the user’s current task.

| ID | Status / authority | Decision |
|---|---|---|
| [ADR-001](ADR-001-VSCODE-FORK.md) | Accepted — founder brief | Use a standalone Code - OSS fork as the chosen direction; tradeoffs remain material. |
| [ADR-002](ADR-002-ENGINE-BOUNDARIES.md) | Proposed | Separate deterministic walkthrough execution from model planning and use isolated native contributions. |
| [ADR-003](ADR-003-MVP-FOCUS.md) | Deprecated by ADR-005 | Narrow to feature comprehension for agent-using professionals; defer broad modes and gate investment. |
| [ADR-004](ADR-004-NOESIS-MIGRATION.md) | Accepted — founder migration instruction | Name the project Noesis and migrate documentation into the fork while preserving upstream guidance. |
| [ADR-005](ADR-005-PERSONAL-PROJECT.md) | Accepted — founder clarification | Personal daily editor; no commercial prerequisites; Phase 1 authorized. |
| [ADR-006](ADR-006-NATIVE-AI-BRIDGE.md) | Proposed | Explain can use native `ILanguageModelsService` models through a bridge provider; custom providers stay; every native model except the in-process fixture is remote. |

Use [ADR template](ADR_TEMPLATE.md) for consequential choices: provider/framework, distribution/license, storage, release platform, security exceptions or scope changes. Record approval date/owner when accepted. Amend factual corrections explicitly; supersede changed decisions rather than erasing history. Temporary task progress belongs in development state, not ADRs.


Use ADRs only for consequential durable changes. Routine task choices and phase completion need a short record of evidence, not another approval.
