# Noesis — Phase 1: Fork and development environment

Status: Proposed phase; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [MVP gates](../MVP.md)

## Objective and user value

Establish whether a maintainable standalone host can be built and used by the pilot audience. User value: a familiar editor that can actually run their essential workflow.

## Scope

Pristine pinned upstream source, development build/launch, distribution inventory and essential-extension matrix. Pilot platform proposed as Linux x64.

## Dependencies

G0 acceptance and explicit implementation authorization; founder confirms pilot constraints; the Noesis destination is already established. Read upstream instructions at the chosen revision.

## Tasks

P1-001: inspect the existing Noesis checkout and verified origin, evaluate its recorded revision as the candidate baseline, record SHA/license/toolchain and obtain a pristine development build. P1-002: inventory endpoints/branding/licensing, test essential TS/JS extensions, measure build resource cost. Propose isolated product directories; no explanation feature yet.

## Deliverables

Reproducible setup notes, exact commands and hardware, baseline revision, clean-profile launch evidence, compatibility matrix and risks. The existing Noesis checkout keeps upstream README/AGENTS content intact beneath labeled project entry points.

## Acceptance criteria

G1: build and launch reproducible; required extension/license failures recorded; no assumed Microsoft Marketplace entitlement. Separate source success from public packaging readiness.

## Testing

Upstream baseline smoke/tests appropriate to revision, editor open/save on disposable fixture, clean-profile network trace, extension inventory and shutdown. No user repositories modified.

## Risks

Native build failures, memory/disk requirements, unavailable package feeds, licensing constraints, signing costs and future merge burden.

## Non-goals

No provider integration, native walkthrough UI, marketplace spoofing, commercial release or automatic mass extension migration.

## Definition of Done

P1-001/002 evidence accepted, blockers resolved or scope narrowed, task/state docs updated and Phase 2 authorized. Do not treat build success as demand validation.
