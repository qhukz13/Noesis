# Noesis — Prioritized backlog

Status: Proposed backlog; documentation task completed · Updated: 2026-11-29

[Roadmap](ROADMAP.md) · [Current task](../development/CURRENT_TASK.md)

Priority is ordering, not authorization. Done means its scoped deliverable exists; it does not imply the product hypothesis is validated. Proposed items require task authorization. Blocked items list their actual predecessor or decision.

| ID | Priority / class | Task | State / dependency | Acceptance owner/source |
|---|---|---|---|---|
| FND-010 | P0 foundation | Research and produce linked foundation; audit it | Done, founder review pending | Foundation brief; HANDOFF validation |
| FND-011 | P0 documentation | Migrate foundation into Noesis, reconcile upstream instructions and audit handoff | Done; originals retained, no implementation | MIGRATION.md and current user request |
| FND-012 | P0 documentation | Save migrated docs as one separate commit and push to origin/main | Authorized; verify publication against Git history | Explicit subsequent user instruction |
| RES-001 | P0 research | Run incident interviews and identify eligible trial repositories | Proposed; outreach not authorized here | EXP-001 |
| RES-002 | P0 research | Hands-on comparison of Adaptive, VibeTour/MCP Walkthrough and chat | Proposed; install only in isolated test environment when authorized | Competitor capability/quality matrix and failure cases |
| DEC-001 | P0 decision | Accept/revise MVP, pilot scope, budget and commercial experiment | Pending founder; depends on research review | OQ-001/002/003 |
| EXP-001 | P0 experiment | Concrete pain and trial-task evidence | Proposed; RES-001 | VALIDATION.md |
| P1-001 | P0 MVP host | Verify/pin existing Noesis checkout and establish pristine Linux development baseline | Blocked: G0 and explicit implementation authorization | Phase 1 spec; first implementation task |
| P1-002 | P0 MVP host | Inventory distribution endpoints, licenses and essential extensions | Blocked: P1-001 | Phase 1 compatibility/risks report |
| P2-001 | P0 MVP core | Typed fixture plan validator and deterministic session engine | Blocked: Phase 1 | REQ-002/004/006/007 |
| P2-002 | P0 MVP UI | Native annotation, navigation lease and restoration | Blocked: P2-001 | REQ-003/004, NFR-004 |
| P3-001 | P0 MVP agent | Provider interface, bounded tools and source disclosure | Blocked: Phase 2 + OQ-004 | REQ-008/009, security tests |
| P3-002 | P0 MVP agent | Minimal lexical/provider retrieval and validated generation | Blocked: P3-001 | REQ-001/002/010 |
| P4-001 | P1 MVP context | Incremental invalidation and source-to-claim dependency mapping | Blocked: Phase 3 | REQ-006/010 |
| P5-001 | P1 MVP experience | Follow-up branch, depth, library, crash recovery and accessibility | Blocked: Phases 2–4 | REQ-005/007, G8 |
| EXP-002 | P1 experiment | Compare measured comprehension and harm | Blocked: suitable fixtures; generated arm after Phase 5 | VALIDATION.md |
| EXP-003 | P1 experiment | Measure fork switching and voluntary return | Blocked: G1–G6/G8 safety and usability gates | VALIDATION.md |
| EXP-004 | P1 experiment | Paid-pilot and actual session-cost test | Blocked: useful trials and authorized offer | VALIDATION.md |
| EXP-005 | P0 experiment | Reference/claim reliability and explanation-harm corpus | Proposed design; execution after engine exists | VALIDATION.md |
| RES-003 | P1 research | Verify unclear competitor prices/licenses and benchmark current review tours | Proposed | SOURCES retrieval limitations |
| DEBT-001 | P1 maintenance | Track upstream patch/conflict and security-update cost | Future recurring obligation; not existing code debt | VSCODE_FORK.md |
| DEBT-002 | P2 maintenance | Review schema migrations and cache invalidation complexity | Future risk, no implementation debt yet | Engine compatibility tests |
| POST-001 | P2 feature | Local Git diff tour with pinned before/after | Blocked: Phase 5 + renewed review demand | REQ-011; Phase 6 |
| POST-002 | P2 feature | Source-linked diagrams | Blocked: Phase 4/5 + approved use case | REQ-012; Phase 7 |
| POST-003 | P3 feature | External agent/live-change adapters | Blocked: provenance contract + demand | REQ-013; Phase 8 |
| POST-004 | P2 feature | Explicit tour export/import/sharing | Blocked: privacy review | REQ-014 |
| REL-001 | P1 release | Signed packages, updates, security response and public documentation | Blocked: selected feature set + Phase 5 value | Phase 9 |

No tasks are In Progress at handoff. Future execution should move one authorized item into CURRENT_TASK.md with concrete evidence-based acceptance criteria, then update only affected documents.
