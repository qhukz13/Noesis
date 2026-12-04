# Noesis — Phase 7: Source-linked architecture exploration

Status: Engineering plan; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Make important structural relationships inspectable. User value: see how a feature connects without an unreadable global graph.

## Scope

Bounded source-linked diagrams and text relationship list, node navigation and evidence types.

## Dependencies

Validated engine/source anchors from Phase 2; enrich with Phase 4 provenance as available. Prioritize small useful diagrams alongside core refinement; Phase 6 is not required.

## Tasks

POST-002: define graph grammar and safety limits; compare simple flow/sequence views; implement source validation and text equivalent; test incremental invalidation.

## Deliverables

Safe diagram view, accessible alternative, relation provenance and evidence of benefit over linked text.

## Acceptance criteria

All nodes navigate through anchor validator; unsupported/inferred edges labeled; malicious markup rejected; keyboard/text workflow equivalent.

## Testing

XSS/remote image/click directive payloads, large graphs, stale nodes, ambiguous symbols, accessibility and measured user comprehension.

## Risks

Persuasive but false architecture, graph clutter, render cost and accidental external content loading.

## Non-goals

No full automatic enterprise architecture model, arbitrary HTML or externally fetched diagram resources.

## Definition of Done

Security, accessibility and value checks pass; unsupported relations documented; no launch based only on attractive diagrams.
