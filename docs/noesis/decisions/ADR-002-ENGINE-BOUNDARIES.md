# Noesis — ADR-002: Deterministic execution, separate model planning

Status: Proposed · Date: 2026-11-29
The founder explicitly retains this modular architecture proposal in ADR-005. Concrete integration details remain engineering choices within authorized tasks.

## Context

A generated explanation may be invalid, stale or malicious. Presentation must remain controllable and recoverable. REQ-004/006 and NFR-001/005 cannot depend on a model obeying a prompt.

## Alternatives

Let a general agent execute editor commands; implement everything in an extension; embed all orchestration in native UI; or separate engine, source adapter, provider coordinator and native presentation. The first is unsafe for this scope; the second remains a useful baseline; the third increases coupling.

## Recommended decision and rationale

Use [architecture boundaries](../architecture/OVERVIEW.md): deterministic plan/session engine, validated read capabilities, provider abstraction and isolated native UI. This supports fixture-first testing, late-response rejection and source validation without requiring a selected LLM framework. Precise process/package placement remains to be tested.

## Consequences and risks

More interfaces and IPC validation; potential duplication of host capabilities; source hashes do not prove semantic truth. Avoid unnecessary native changes and avoid calling a worker process a sandbox. Enforce permissions outside the model.

## Reconsideration and validation

Phase 2 should compare extension/native mechanisms and measure integration complexity. Revise placement if the bridge adds more maintenance cost than isolated internal services. Use a short ADR only if a consequential boundary changes; routine placement decisions do not require a new approval.
