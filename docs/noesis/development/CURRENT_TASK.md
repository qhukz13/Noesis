# Noesis — current task

Status: **Active development — milestone "Noesis v0.1 — Interactive Walkthrough Prototype"** · Updated: 2026-12-04

## Authorization

On 2026-12-04 the founder instructed active development of milestone **Noesis v0.1 — Interactive Walkthrough Prototype**. This supersedes the earlier "stopped before feature implementation" state recorded after Phase 1 (P1-001 complete, see [BUILD.md](BUILD.md)). Work proceeds as tasks NW-01 … NW-06 in the [v0.1 plan](V01_PLAN.md). Commits are made by the orchestrator on task branches; **no push and no merge to `main`** are authorized.

## Milestone scope (in)

- Noesis builds and launches; the developer opens a local repository.
- Load a predefined fixture walkthrough plan (`*.walkthrough.json`, no LLM).
- The editor navigates to real files/ranges; code is highlighted; an anchored explanation is shown.
- Next/previous, pause/stop. Stop removes owned decorations and restores editor control.
- Invalid plans and stale/missing references are handled safely (never highlight a guessed range).

## Out of scope

Branches/follow-ups, session persistence, diagrams, LLM/provider integration, network access, new dependencies, product rebranding. Upstream Code - OSS changes stay minimal and isolated (a single workbench import line plus the i18n resource entry).

## Current state

NW-01 (interface contract and compiling skeleton under `src/vs/workbench/contrib/noesisWalkthrough/`) is in progress; NW-02 (engine/service) and NW-03 (presentation/commands) build on it in parallel. Backlog items P2-001 and P2-002 are in progress. No market/customer/monetization approval is a prerequisite.
