# Noesis — Open questions and decision queue

Status: Active; unresolved unless explicitly changed · Updated: 2026-11-29

[Index](../README.md) · [ADRs](../decisions/README.md)

This is the canonical decision queue. “Blocking” identifies the work blocked, not a reason to interrupt completion of the foundation. All recommendations below remain proposals.

| ID / type | Question and alternatives | Tradeoff / recommendation | Owner and blocked work |
|---|---|---|---|
| OQ-001 Blocking | Proceed with narrow validation, broader product, pivot or stop? | Recommend validation-first; no standalone-business evidence yet. | Founder; blocks implementation investment. |
| OQ-002 Blocking | Confirm initial professional feature task, or prioritize review/student learning? | Feature task reduces initial complexity; review may recur more but has direct incumbent tours. | Founder with interviews; MVP approval. |
| OQ-003 Blocking | Pilot OS, language, repository limits and resource/time budget? | Recommend Linux x64 local TS/JS for feasibility; could exclude real demand. Confirm participant fit before locking. | Founder; Phase 1/pilot recruitment. |
| OQ-004 Blocking at Phase 3 | Which provider/endpoint, source-retention terms, local-model quality and spend cap? | Evaluate actual structured-output/cancel/quality behavior; BYOK first is a hypothesis. | Technical owner + founder; remote integration. |
| OQ-005 Blocking at distribution | Product license, business model, visual/release branding and redistribution approval? (Project name Noesis is settled.) | Open engine may help adoption; commercial team service adds support obligations. Do not choose license from upstream alone. | Founder + qualified distribution reviewer; public release. |
| OQ-006 Research | Will users switch and which essential extensions are missing? | Compare actual installation/task completion against incumbent setups. | Research owner; EXP-003 and platform decision. |
| OQ-007 Research | Are reliable explanations better than best existing tours? | Blind task scores and false beliefs; test identical content before generated output. | Research owner; EXP-002. |
| OQ-008 Research | Will individuals/teams pay and at what real operating margin? | Actual paid pilots and measured support/model/fork costs; no TAM claim. | Founder/research; commercialization. |
| OQ-009 Non-blocking foundation | Native contribution vs bundled extension responsibilities? | Use smallest native seam; Phase 2 spike decides placement, not a complete rewrite. | Technical owner; ADR-002 acceptance. |
| OQ-010 Non-blocking foundation | Session retention default and export metadata? | Local-only initially, user-visible deletion; choose retention during privacy review. | Product/security owner; persistence polish. |
| OQ-011 Research | How robust are current competitor drift/branching/agent-control features? | Hands-on authorized sandbox evaluation; public descriptions alone insufficient. | RES-002/003. |
| OQ-012 Future | Remote/Windows/macOS support and extension rights? | Expand only with participant demand and tested distribution; no inherited parity promise. | Founder/technical owner; future platform work. |
| OQ-013 Future | Team sharing and knowledge ownership? | Git artifacts vs hosted service; permission/redaction and maintenance ownership differ. | Product/security; REQ-014/team offer. |
| OQ-014 Future | Live adapter contracts and narrated/diagram UX? | Use documented outputs; queue changes; measure interruption and accuracy before expansion. | Product/technical; Phases 7–8. |

No decision is waiting on a minor preference needed to finish these documents. Noesis identity and documentation destination are settled in ADR-004. The latest authorized work is the completed documentation migration task; further execution needs a new task instruction and any applicable decisions above.
