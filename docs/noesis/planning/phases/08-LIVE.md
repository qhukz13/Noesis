# Noesis — Phase 8: Live explanations and external agents

Status: Engineering plan; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Offer explanations of observed changes without interrupting work. User value: understand new behavior after agent activity while retaining control.

## Scope

Explicit opt-in file/event observation, coalesced changes and attributed external summaries through documented interfaces.

## Dependencies

Stable core UI and documented external interface/privacy boundary; Phase 6 snapshot handling for diff explanations. No demand gate.

## Tasks

POST-003: choose a documented adapter; define snapshot/event ordering and lost-event recovery; queue explanations instead of auto-navigation; preserve agent provenance.

## Deliverables

One supported adapter, capability/permission documentation, replayable event tests and interruption evaluation.

## Acceptance criteria

No access to private reasoning, no automatic external-agent launch, no navigation while user types, clear source of every rationale claim.

## Testing

Concurrent edits, interrupted streams, duplicate/out-of-order/lost events, cancellation, workspace switches and unauthorized endpoint calls.

## Risks

API churn, attention overload, sensitive transcript exposure and wrongly attributing intent.

## Non-goals

No universal agent support, screen scraping of private reasoning or autonomous code changes.

## Definition of Done

Integration reliability and usefulness demonstrated; user can disable it fully; support/compatibility boundary documented.
