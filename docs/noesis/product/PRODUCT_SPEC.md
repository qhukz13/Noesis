# Noesis — Product specification

Status: Proposed except FND constraints · Updated: 2026-11-29

[Vision](VISION.md) · [MVP scope and thresholds](../planning/MVP.md) · [Flows](USER_FLOWS.md)

## Current direction

Noesis serves its founder as a daily personal editor. ADR-005 supersedes commercial validation gates; the requirements below remain an engineering design. Core source/session contracts are language-agnostic. Priorities are walkthroughs, source-linked explanations, diagrams and eventually live agent-change explanations.

## Authority and scope

FND-001: standalone editor based on microsoft/vscode Code - OSS, founder decision (ADR-001).
FND-002: comprehension over generation; editor-native presentation.
FND-003: explanation agent read-only by default; no implementation in Phase 0.
FND-004: provider/framework, commercialization and broad modes are not preselected. The founder has selected the project name Noesis; binary branding and release identity remain future work (ADR-004).

Research findings are in MARKET_RESEARCH.md; this document owns requirements, not evidence or task state. Every requirement below is Proposed. Practical engineering acceptance is canonical in MVP.md; security policy details are canonical in SECURITY.md.

## Functional requirements

| ID | Requirement | Verification / scope |
|---|---|---|
| REQ-001 | Start from a selection, symbol or feature question; confirm bounded scope and desired depth. | Selection and question flows on pilot corpus; MVP. |
| REQ-002 | Preview an ordered plan with source-backed steps and explicit coverage gaps. | User can reject/adjust before playback; MVP. |
| REQ-003 | Open actual source, reveal/highlight relevant range, and anchor concise explanation nearby. Optional dimming never hides text. | Cross-file keyboard walkthrough; MVP. |
| REQ-004 | Previous/next, pause, resume, revisit, stop and restoration of prior editor state. | Deterministic state transition and restoration tests; MVP. |
| REQ-005 | Ask a question about the current step, branch to an answer and return to parent location. | Single branch stack initially; MVP. |
| REQ-006 | Resolve references against snapshots; label unresolved/stale content and suspend misleading playback. | Insert/delete/rename/dirty-buffer fixtures; MVP. |
| REQ-007 | Persist local sessions, reopen without model calls and delete them. | Restart/recovery and deletion tests; MVP. |
| REQ-008 | Show model endpoint, approved source scope, exclusions and cancellation; bound usage. | Denied tool and network-consent tests; MVP. |
| REQ-009 | Separate source observation, documented intent and inference. | Rubric and citation audit; MVP. |
| REQ-010 | Supply minimal file/symbol/search context with provenance; explain degraded language support. | Language-neutral file/range fixtures plus optional semantic-provider checks; MVP. |
| REQ-011 | Explain commit/working diff with pinned base/head and changed-line coverage; no approve/stage action. | Phase 6; post-MVP. |
| REQ-012 | Render source-linked diagrams with text alternative and evidence types. | Phase 7; priority following initial playback, alongside core refinement. |
| REQ-013 | Observe external changes through explicit integration contracts, never private reasoning. | Phase 8; post-MVP. |
| REQ-014 | Export/import/share inspectable tours without credentials or automatic execution. | After local MVP, security review required. |

## Non-functional requirements

NFR-001: zero source or Git-index mutations by explanation capabilities; enforced outside the model.
NFR-002: explicit source transmission consent, secret exclusions and local credential protection.
NFR-003: responsive editor and immediate local stop; performance gates in MVP.md.
NFR-004: keyboard operability, screen-reader text order, high contrast, reduced motion and non-color state cues.
NFR-005: structured errors and recoverable session persistence; no silent semantic relocation.
NFR-006: isolated upstream contributions and reproducible builds before pilot distribution.
NFR-007: telemetry off by default for the product; audit inherited network behavior and never collect code, prompts or paths as usage events.
NFR-008: bounded memory/context and incremental invalidation; report truncated coverage instead of claiming repository completeness.

## Outcomes and modes

Primary outcome: a developer can correctly explain a feature and identify a safe maintenance location. Leading indicators: task completion, correct source navigation and voluntary return use. Guardrails: false beliefs, data exposure, unwanted navigation, interruption and model cost. Completion clicks alone do not measure comprehension.

Walkthrough is the first usable milestone. Learning includes user-selected depth and optional teach-back. Source-linked diagrams follow validated playback and are prioritized alongside core refinement. Review/change snapshots provide the foundation for eventual live coding-agent explanations; no demand-validation gate applies. No broad agent editing, autonomous terminal, cloud collaboration or full-repository exhaustive explanation.
