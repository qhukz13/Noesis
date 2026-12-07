# Noesis — Phase 1: Fork and development environment

Status: Engineering plan; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Establish whether a maintainable standalone host can be built and used by the pilot audience. User value: a familiar editor that can actually run their essential workflow.

## Scope

Pristine pinned upstream source, development build/launch, distribution inventory and essential-extension matrix. Pilot platform proposed as Linux x64.

## Dependencies

Explicit current user authorization for P1-001. Use existing Noesis checkout and its pinned toolchain. No commercial prerequisite.

## Tasks

P1-001: inspect the existing Noesis checkout and verified origin, evaluate its recorded revision as the candidate baseline, record SHA/license/toolchain and obtain a pristine development build. Record relevant environment and compatibility limitations; full extension/distribution inventory is a later practical follow-up. Propose isolated product directories; no explanation feature yet.

## Deliverables

Reproducible setup notes, exact commands and hardware, baseline revision, isolated-profile launch evidence and observed compatibility limitations. A full extension/distribution compatibility matrix is P1-002 follow-up. The existing Noesis checkout keeps upstream README/AGENTS content intact beneath labeled project entry points.

## Acceptance criteria

ENG-001: actual build and launch verified; an external blocker is recorded as incomplete, not acceptance; no assumed Microsoft Marketplace entitlement. Separate source success from public packaging readiness.

## Testing

Build and launch checks appropriate to the revision, editor open/save on a disposable fixture, log review and shutdown. Full network tracing and extension compatibility inventory remain follow-ups when needed. No user repositories modified.

## Risks

Native build failures, memory/disk requirements, unavailable package feeds, licensing constraints, signing costs and future merge burden.

## Non-goals

No provider integration, native walkthrough UI, marketplace spoofing, commercial release or automatic mass extension migration.

## Definition of Done

P1-001 environment, installation, build and launch evidence recorded; no source feature/rebranding changes. Stop here. A genuine unresolved prerequisite leaves Phase 1 blocked, not complete.

Current result: P1-001 complete on 2026-11-29; [build record](../../development/BUILD.md) documents successful builds, UI edit/save and shutdown plus unverified areas. No feature implementation begun.
