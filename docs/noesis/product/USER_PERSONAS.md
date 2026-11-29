# Noesis — Audiences and jobs

Status: Proposed segmentation · Updated: 2026-11-29

[Research](../research/MARKET_RESEARCH.md) · [Experiments](../research/VALIDATION.md)

These are recruitment hypotheses, not fictional interview results. Frequency and purchasing assessments require EXP-001/004.

| Segment | Job / pain | Likely frequency | Alternatives / switching cost | Payment evidence and recommendation |
|---|---|---|---|---|
| AI-first professional developers | Understand generated or unfamiliar behavior before owning it | Potentially daily | Agent chat/diffs; moderate-to-high editor migration cost | Existing paid assistants are adjacent spend, not proof of incremental payment. Primary recruitment pool. |
| Junior professionals | Learn codebase and concepts while delivering safely | Potentially frequent | Mentor, docs, chat; some employer tool constraints | Learning study supports concern, not purchase. Include without positioning as remedial. |
| Senior maintainers | Trace unfamiliar feature and validate assumptions | Task-driven | Search, debugger, colleagues; established workflows | Time and review responsibility may create value; time savings unmeasured. Preferred initial persona within professional pool. |
| Reviewers | Understand intent, behavior changes and affected paths | Per review | Git diff, CodeRabbit, Cursor/Sourcegraph tours | Paid review products establish a budget category, not this product’s demand. Secondary mode. |
| Open-source contributors | Find a first safe change and project conventions | Episodic | README, issues, maintainer, public wiki/tours | Individual willingness unknown; free distribution and public validation candidates. |
| Students | Learn concepts and execution | Course-driven | Python Tutor, exercises, teacher, chat | Low purchase capacity is a hypothesis; education procurement differs. Not initial business audience. |
| Engineering teams | Reduce repeated explanation and preserve knowledge | Onboarding/handoffs | Pairing, docs, recorded demos | Team buyer may fund shared ownership; no buyer interview yet. Later paid-pilot candidate. |
| Companies with complex codebases | Transfer cross-service knowledge under privacy rules | Persistent but varied | Enterprise search, internal platforms | Larger potential budgets come with security/procurement cost; not MVP scope. |

Primary persona: a professional maintaining an unfamiliar TypeScript/JavaScript feature, already comfortable coding, using agents but accountable for the result. Initial job: “When I need to change this feature, help me trace entry, state, dependencies and failure paths so I can name the correct change location and explain consequences.”

Exclude from the first cohort: requirements for air-gapped enterprise deployment, unsupported remote development, enormous polyglot monorepos, or full beginner curricula. Record these exclusions so successful pilots are not generalized to everyone.
