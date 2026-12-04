# Noesis — Phase 3: Model and agent integration

Status: Engineering plan; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Generate bounded, evidence-linked walkthrough plans from user questions. User value: useful explanations without manually authoring tours.

## Scope

Provider interface, one selected adapter, explicit source-disclosure flow, minimal lexical/symbol retrieval, tool budgets, structured validation and cancellation.

## Dependencies

Phase 2 stable engine; deliberate provider/source configuration, approved source corpus. Minimal retrieval is included here; Phase 4 is a refinement.

## Tasks

P3-001: capability policy, credential storage and model contract. P3-002: retrieve bounded evidence, generate/repair plans and expose omissions. Add request epochs and late-response rejection. Evaluate local endpoint feasibility without promising universal model quality.

## Deliverables

Adapter contract, end-to-end generated walkthrough, request/error diagnostics without sensitive payloads, usage record and security fixtures.

## Acceptance criteria

ENG-005 permission checks and practical responsiveness observations; no model-supplied arbitrary command, source write or silent provider switch; malformed plans fail visibly.

## Testing

Provider contract simulations and selected real-endpoint tests; prompt injection/canaries, scope denial, rate limit, cancellation, invalid JSON and context overflow.

## Risks

Fluent wrong claims, unpredictable cost/latency, provider retention terms and quality degradation on smaller local models.

## Non-goals

No provider/framework lock-in beyond the tested adapter, hosted billing, broad external-agent integration or all-repo indexing.

## Definition of Done

Generation is bounded and recoverable, source provenance inspectable, pilot costs measured and remaining quality gaps assigned.
