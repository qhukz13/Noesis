# Noesis documentation index and ownership

Status: Active navigation · Updated: 2026-12-04

[Project overview](../../NOESIS.md) · [Agent rules](../../AGENTS.md) · [Claude entry](../../CLAUDE.md)

Read overview → STATUS → CURRENT_TASK → HANDOFF → MVP → relevant spec. Documents describe a proposed product, not an implemented application. Facts are dated and sourced; recommendations are Proposed. ADR-001 records the founder-accepted fork direction; ADR-004 records the founder-selected Noesis identity and documentation migration. ADR-005 supersedes the former commercial MVP framing while retaining the modular architecture proposal.

## Current direction

[ADR-005](decisions/ADR-005-PERSONAL-PROJECT.md) establishes Noesis as a personal daily editor and authorizes Phase 1. Market research and original commercial experiments are preserved references, not development gates. Read [BUILD](development/BUILD.md) for actual setup/build/launch evidence. Keep documentation proportional: update affected specs and concise state; no ritual approvals or ADR for routine choices.

## Single sources of truth

Requirement meaning belongs to PRODUCT_SPEC; practical engineering acceptance belongs to MVP; historical experiment protocols remain reference material in VALIDATION; task state belongs to BACKLOG/CURRENT_TASK; durable decisions belong to ADRs; uncertainties belong to OPEN_QUESTIONS. Cross-links and short contextual summaries are allowed; do not maintain competing definitions. Source register IDs S01–S42 resolve to the research register.

Terminology: plan = explanation structure; step = focused claim/evidence; session = user progress and presentation state; anchor = snapshot-bound source location; branch = follow-up explanation, not Git branch. The engine owns detailed semantics.

## Product

| Document | Responsibility |
|---|---|
| [VISION](product/VISION.md) | Purpose, value proposition and principles |
| [PRODUCT_SPEC](product/PRODUCT_SPEC.md) | Canonical founder constraints and proposed requirement IDs |
| [USER_PERSONAS](product/USER_PERSONAS.md) | Segment comparison and initial job |
| [USER_FLOWS](product/USER_FLOWS.md) | User journeys and failure paths |

## Research

| Document | Responsibility |
|---|---|
| [MARKET_RESEARCH](research/MARKET_RESEARCH.md) | Evidence synthesis, market verdict and business hypotheses |
| [COMPETITORS](research/COMPETITORS.md) | Dated capability, pricing, license and adoption comparison |
| [VALIDATION](research/VALIDATION.md) | Demand/efficacy experiments and scoring protocol |
| [SOURCES](research/SOURCES.md) | Canonical URLs, dates, inspection scope and retrieval limits |

## Architecture

| Document | Responsibility |
|---|---|
| [OVERVIEW](architecture/OVERVIEW.md) | Component ownership, boundaries and data flow |
| [VSCODE_FORK](architecture/VSCODE_FORK.md) | Upstream facts, distribution constraints and operating costs |
| [AGENT_SYSTEM](architecture/AGENT_SYSTEM.md) | Model/tool/retrieval orchestration and cancellation |
| [WALKTHROUGH_ENGINE](architecture/WALKTHROUGH_ENGINE.md) | Canonical plan/session/anchor semantics and persistence |
| [SECURITY](architecture/SECURITY.md) | Threat boundaries, permissions and privacy controls |

## Design

| Document | Responsibility |
|---|---|
| [DESIGN_PHILOSOPHY](design/DESIGN_PHILOSOPHY.md) | Interaction principles without branding choices |
| [UI_SPEC](design/UI_SPEC.md) | Editor presentation, action behavior and accessibility |
| [COMPONENTS](design/COMPONENTS.md) | UI component inputs, outputs and lifecycle contracts |

## Planning

| Document | Responsibility |
|---|---|
| [MVP](planning/MVP.md) | Canonical MVP inclusion/exclusion and quantitative gates |
| [ROADMAP](planning/ROADMAP.md) | Phase sequence and investment dependencies |
| [BACKLOG](planning/BACKLOG.md) | Stable task IDs, priority and actionable state |
| [README](planning/phases/README.md) | Ten phase objectives, scope, acceptance and Definition of Done |

## Development state

| Document | Responsibility |
|---|---|
| [STATUS](development/STATUS.md) | Current implemented state and milestones |
| [CURRENT_TASK](development/CURRENT_TASK.md) | Current authorization and exact next implementation task |
| [V01_PLAN](development/V01_PLAN.md) | v0.1 walkthrough prototype contract summary and task graph |
| [HANDOFF](development/HANDOFF.md) | Latest validation, unresolved issues and continuation |
| [TESTING](development/TESTING.md) | Practical engineering verification |
| [BUILD](development/BUILD.md) | Actual environment, commands, failures and build/launch evidence |
| [MIGRATION](development/MIGRATION.md) | Migration mapping, preservation and consistency audit |

## Decisions and notes

| Document | Responsibility |
|---|---|
| [README](decisions/README.md) | Decision authority and ADR index |
| [ADR_TEMPLATE](decisions/ADR_TEMPLATE.md) | Reusable decision structure |
| [OPEN_QUESTIONS](notes/OPEN_QUESTIONS.md) | Canonical owner/alternative/blocking decision queue |
| [IDEAS](notes/IDEAS.md) | Uncommitted possibilities, not requirements |

## Maintenance rules

Every substantive change updates only affected specifications and current state. Keep status/date near the top; use Draft, Proposed, Accepted or Deprecated for document/decision maturity, and separate task completion states. Cite unstable facts with access/publication dates; update the source register when observations change. Use relative links for project navigation and stable IDs for requirements, experiments, tasks and decisions.

These documents live in `docs/noesis/` within the Noesis fork. Preserve upstream instructions and legal notices. The [original founder brief](research/FOUNDATION_BRIEF.md) is retained verbatim as historical evidence; subsequent accepted decisions supersede its original naming constraint. See the [migration audit](development/MIGRATION.md) for path mapping and preservation checks. Never depend on conversation memory to identify authorization.
