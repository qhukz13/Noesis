# Noesis — Architecture overview

Status: Proposed · Updated: 2026-11-29

[Index](../README.md) · [Fork facts](VSCODE_FORK.md) · [Agent](AGENT_SYSTEM.md) · [Engine](WALKTHROUGH_ENGINE.md) · [Security](SECURITY.md)

## Design intent

Keep the reasoning system separate from the presentation state machine. A model proposes explanations and source references; deterministic code decides whether references are admissible, which UI action is allowed, and whether the user still wants it. A model never receives an unrestricted editor command executor.

Confirmed foundations: Code - OSS uses layered services and a separate extension host; its editor core is Monaco [S33]. Extensions expose useful UI integration but not arbitrary workbench DOM access [S35]. The inspected IPC service supports channel registration and access [S39]. These facts support the decomposition below; the proposed processes and package names are not an implemented upstream API.

## Component boundaries

| Component | Placement proposal | Responsibility / boundary |
|---|---|---|
| Presentation contribution | Isolated native workbench contribution | Focus overlay, anchored explanation, keyboard commands, accessible reading view, navigation lease, state restoration. Use existing editor services; do not fork Monaco internals initially. |
| Walkthrough service | Workbench service with narrow serializable interface | Own session state and validated navigation; model cannot mutate state directly. |
| Engine and schema | Independent TypeScript module, placement chosen in Phase 2 | Plan validation, step/branch transitions, anchor resolution, persistence migration. No UI or provider dependency. TypeScript aligns with host; not a framework decision. |
| Workspace adapter | Bundled extension or host adapter | Read bounded files and editor snapshots; query registered symbol/definition providers; expose data, not arbitrary commands. Test placement tradeoff in Phase 2. |
| Retrieval/index worker | Out of UI thread | Lexical search and dependency hints, incremental cache, exclusions. No repository execution. |
| Agent coordinator | Isolated worker/utility service behind typed IPC | Context budgets, tool policy, provider streaming, plan validation and repair. Dedicated process is a proposal, not an assumed sandbox. |
| Provider adapters | Independent interfaces | Auth/capability handling and model transport; no provider/framework locked. |
| Session store | Local application data keyed by workspace identity | Atomic snapshots/journal, migration, delete and recovery. Not silently written into repository. |
| Diagram view | Restricted renderer after core playback | Source-linked graph with safe typed nodes/edges, text equivalent; no arbitrary generated HTML. |

Bundled extensions reduce upstream patch size but need an explicit bridge to native UI. Direct internal services reduce bridge friction but couple more tightly to upstream. Phase 2 must document why each native change cannot reasonably use an existing extension mechanism. Forking does not require every feature to be native.

```mermaid
flowchart LR
  U[Developer] --> UI[Native presentation]
  UI --> S[Walkthrough service]
  S --> E[Deterministic engine]
  E --> DB[(Local session store)]
  S --> P[Permission and tool policy]
  P --> A[Agent coordinator]
  A --> R[Retrieval worker]
  R --> W[Workspace snapshots and symbol adapter]
  W --> F[(Source and Git objects)]
  A --> M[Provider adapter]
  M --> L[Approved local or remote model]
  A --> V[Plan and reference validator]
  V --> E
  E --> UI
```

## Data lifecycle

Capture selection/scope and versioned source snapshots; preview source disclosure; authorize endpoint and budget; retrieve bounded evidence; generate a plan; validate structure, references and policy; show plan for user acceptance; execute one user-driven step; persist local state. Recheck source version on each display. Changes invalidate affected steps and dependent claims, not only line coordinates. Cancelled responses cannot navigate or overwrite a newer session.

## Alternatives and tradeoffs

Extension-only distribution has lower cost and is a serious alternative, but changing the founder’s fork direction requires a new decision. A chat-first product is easier to assemble but fails the founder’s presentation requirement. A fully native agent maximizes integration but makes maintenance and security isolation harder. A universal graph/vector database may help later; begin with lexical retrieval and available language services because indexing everything adds cost before quality is demonstrated.

Personal-project direction: no market gate applies. Source anchors, sessions and retrieval contracts are language-agnostic; optional language adapters may enrich semantics. Diagrams are a priority after core playback; live mode follows stable change observation.

No initial cloud backend, accounts, hosted sharing, mandatory embeddings or remote development infrastructure. Source semantics are incomplete for dynamic dispatch, generated code and reflection; surface that limit. A static dependency edge is not evidence a call occurs at runtime.

## Implementation sequence and unresolved choices

First establish a reproducible unmodified fork baseline (Phase 1). Then implement deterministic local playback/restoration (Phase 2), bounded provider integration (Phase 3), stronger retrieval (Phase 4), and refine the daily walkthrough experience (Phase 5). Prioritize diagrams on the validated navigation model after Phase 2, alongside the core work. Add change explanations and eventually live mode when snapshot handling is reliable; competitor coverage is reference, not an investment gate.

Open engineering choices: package placement, provider protocol, credential backend and local-model capability. Begin on the founder’s machine; additional platforms and distribution follow need. See [central questions](../notes/OPEN_QUESTIONS.md); resolve routine choices within authorized work; ask only when information/access or scope actually requires it.
