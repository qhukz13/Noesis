# Noesis — Smallest standalone MVP

Status: Proposed; not approved for implementation · Updated: 2026-11-29

[Requirements](../product/PRODUCT_SPEC.md) · [Experiments](../research/VALIDATION.md) · [Roadmap](ROADMAP.md)

## Proposition and boundaries

A developer opens a local TypeScript/JavaScript project in a standalone Code - OSS-derived build, selects a function or asks about one feature, previews a bounded plan, follows source-linked steps, asks a follow-up and returns to work. The product must improve understanding against ordinary AI chat and remain competitive with the best existing tour extension. The fork itself is a founder constraint; its user value is unproven.

Recommended pilot envelope: Linux x64, one local workspace root, TS/JS first, up to 5,000 eligible text files and 100 MB eligible source; bounded retrieval, not full ingestion. Pilot reference machine: 4 CPU cores and 16 GB RAM, with model/endpoint/network reported separately. These are engineering test targets requiring approval and measurement, not demonstrated capacity. Unknown or larger workspaces get explicit limits, not silent “complete analysis.”

Included: REQ-001–010 and NFR-001–008. Local session save/replay, one level of visible follow-up branching initially, selectable depth, ordinary source links and accessibility. One selected remote provider adapter plus a protocol-compatible local endpoint feasibility check; a second provider is a contract test, not a launch promise. Human-authored fixture plans are used before generation exists.

Excluded: REQ-011–014, full PR service integration, autonomous edits, shell, code execution, team/cloud accounts, publishing/sharing, full architecture graphs, live external-agent hooks, voice and adaptive long-term learner profiling. A minimal dependency view is textual source links, not a diagram subsystem. Standard editor editing remains available to the user.

## Acceptance gates (all Proposed)

| Gate | Criterion | How measured |
|---|---|---|
| G0 problem/approval | EXP-001 pain and trial-task threshold met; founder accepts scope, budget and platform; separate authorization to implement. | Interview log and explicit decision record. No threshold currently met by collected user evidence. |
| G1 host baseline | Reproducible clean build/launch and essential-extension compatibility documented; no unintended Microsoft service dependence. | Phase 1 clean-profile checks and artifact manifest. |
| G2 interaction | All core flows work without a model: next/previous, pause/resume, branch/return, restore, delete/reopen. | Deterministic fixture and integration tests. |
| G3 reference safety | 100% invalid/out-of-root/stale fixtures flagged; zero silent ambiguous relocations. At least 95% usable references in a separate 50-task pilot set. | Fixture corpus plus manual source audit; valid references do not certify claim truth. |
| G4 permissions | Zero source/index writes or unauthorized outbound source in the adversarial test corpus. | Hash/index comparison, network capture and canary tests. This is a test result, not a proof of no possible vulnerability. |
| G5 responsiveness | Local step transition p95 ≤150 ms; Stop clears lease/owned decorations ≤250 ms; no late navigation. First valid generated step p95 ≤15 s on chosen pilot endpoint, excluding explicit rate-limit outages reported separately. | At least 100 local transitions and 50 generation tasks; failures/timeouts reported, not dropped. |
| G6 resource budget | Initial overhead target ≤250 MB above clean host at rest after fixture load; maximum source/model/tool budgets enforced. | Same host/profile, process RSS comparison; revise only with recorded rationale. |
| G7 quality/value | EXP-002 accuracy, baseline and harm gates; EXP-003 repeat-use signal. | Blind scoring, paired distributions, failure and attrition reporting. |
| G8 pilot readiness | Keyboard/screen-reader/high-contrast checks pass, recovery works, no known critical privacy/write defects, installation and uninstall verified. | Focused Phase 5 stabilization checklist. |

If model latency fails but local playback is sound, profile retrieval/generation before broadening features. If comprehension matches chat or an existing extension, do not hide that result behind faster generation. Stop or reconsider positioning. Pilot completion is not public-release readiness; Phase 9 applies before a general release.

## Success metric definitions

Comprehension score: EXP-002 rubric points out of 10, graded blind. Correct-task time: elapsed wall time until correct rubric completion, with 30-minute timeout and failure count shown separately. Critical false belief: a wrong claim that would cause an unsafe maintenance/review decision, adjudicated by two reviewers where possible. Return use: a second voluntary real-task session on another day within 14 days, excluding scheduled researcher attendance. Useful-session cost: measured provider and attributable operating cost divided by sessions meeting the task rubric; zero successes must be reported rather than dividing away failures.

No baseline results exist. Do not convert proposed thresholds into claimed benefits or lock launch pricing from them.
