# Noesis — Phase 4: Codebase understanding and retrieval

Status: Engineering plan; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Improve feature-level evidence coverage and freshness. User value: explanations follow dependencies and failure paths instead of only selected text.

## Scope

Incremental source index, provider/AST/lexical evidence comparison, dependency provenance and source-to-step invalidation within pilot scope.

## Dependencies

Phase 3 baseline and a gold/held-out retrieval corpus; source consent/exclusions already implemented.

## Tasks

P4-001: index cache keys and invalidation; compare lexical plus language-service retrieval against optional parsers. Add caller/test/error evidence and explicit unknown dynamic relations. Consider embeddings only after measured retrieval need.

## Deliverables

Retrieval benchmark, selected strategy ADR, stale-cache tests, supported-language/corpus limits and coverage reporting.

## Acceptance criteria

ENG-004 freshness checks on representative fixtures; evidence misses and unsupported relations visible; changed dependencies invalidate affected claims. No claim of complete runtime graph.

## Testing

Gold/held-out tasks, rename/move/branch-change cases, duplicate symbols, missing language provider, large/excluded files and malicious path changes.

## Risks

Dynamic behavior, stale provider state, resource use and overfitting to a small set of repositories.

## Non-goals

No universal polyglot graph, execution tracing, cloud index or full architecture viewer.

## Definition of Done

Retrieval quality and resource results documented; chosen strategy justified; Phase 5 can use it without hidden completeness assumptions.
