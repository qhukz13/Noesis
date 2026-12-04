# Noesis — Phase 2: Editor interaction proof of concept

Status: Proposed phase; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Test whether controlled source presentation improves the experience before relying on model output. User value: navigate a short explanation without losing place.

## Scope

Fixed local fixture plans, schema validation, next/previous/pause/stop, one branch/return, highlighting, anchored text and safe editor restoration. Accessibility begins now.

## Dependencies

Phase 1 host baseline. ADR-002 boundary reviewed; inspect exact editor/extension APIs at selected revision.

## Tasks

P2-001: formalize schema and deterministic session state. P2-002: isolated workbench contribution and minimal bridge; implement navigation ownership and cleanup. Create stale-reference and dirty-buffer fixtures. Measure whether native APIs are actually needed.

## Deliverables

Runnable deterministic walkthrough on public fixtures, contract documentation, tests, UI tradeoff ADR and local interaction timings.

## Acceptance criteria

ENG-002–004; no model call required; stop clears state, branches return correctly, manual navigation pauses, stale or forbidden refs cannot play. Basic keyboard/screen-reader path works.

## Testing

Engine property/unit tests plus host integration for focus, selection, split editors and disposal; source/index hashes unchanged by explanation actions.

## Risks

Overlay occlusion, focus stealing, conflicting keybindings, coupling to upstream internals and misleading source badges.

## Non-goals

No LLM, vector database, full architecture diagrams, remote workspace support or source editing agent.

## Definition of Done

Deterministic flows pass, limitations documented, UI/engine seam reviewed and subsequent generation work separately authorized.
