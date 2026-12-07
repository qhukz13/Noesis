# Noesis — Demand and product validation

> Historical/reference material: preserved from the original commercial framing. ADR-005 supersedes its development/investment gates. Interviews, monetization experiments and market validation are optional and do not block Noesis development. The primary criterion is usefulness as the founder’s daily editor.

Status: Proposed · Updated: 2026-11-29

[Market evidence](MARKET_RESEARCH.md) · [MVP gates](../planning/MVP.md) · [Testing](../development/TESTING.md)

No interviews, user trials, payments or benchmark runs have occurred. The numbers below are proposed decision thresholds, not findings or statistical power claims. Obtain consent before recruiting, recording source, collecting usage or charging. The documentation task does not authorize outreach.

## EXP-001 — incident interviews before feature pitching

Recruit 12 working TypeScript/JavaScript developers who use agents weekly, including maintainers/reviewers and people new to a codebase. Ask for the last confusing change, what they did, time spent, consequences, frequency, tools, who would approve another editor, and which essential extensions/remote workflows they need. Ask to see a sanitized example where permitted. Avoid “would you use this?” and do not conflate junior status with incompetence.

Proposed gate: at least 8 describe a concrete relevant incident in the last two weeks and at least 5 volunteer a real trial task. Record disconfirming answers and current successful alternatives. If this fails, revisit segment/use case before building. Selection is purposive, not population-representative.

## EXP-002 — comparative comprehension trial

Use 12–18 participants initially for discovery, not a definitive significance claim. Three conditions: ordinary AI chat with source links, the best suitable existing tour tool, and the proposed editor interaction. For the first interaction test use pre-authored equivalent content; then run an end-to-end generated-content test. This separates presentation value from model quality.

Assign matched unfamiliar feature tasks across different repositories, randomize/counterbalance condition order, avoid repeating a participant’s same task, balance prior language experience and record prior familiarity. Freeze repository commits, task instructions, model/version, context and time budget. Blind the grader to condition. Include unsuccessful sessions and timeouts, not just completers.

Score a 0–10 rubric: entry point (2), cross-file data/control flow (2), error/edge path (2), correct maintenance location (2), and limits/assumptions (2). Use independently verified reference answers. Track time to a correct answer (timeouts capped at 30 minutes and separately reported), critical false beliefs, source navigation failures, and confidence-minus-accuracy calibration. Add a delayed transfer task after 48–72 hours where feasible; do not call immediate recall “retention.”

Proposed go signal: median paired score at least 2/10 above chat, no lower median than the strongest tour baseline, and no more critical false beliefs than either. Time cannot worsen by more than 10% at comparable accuracy. Small pilot results require uncertainty reporting, distributions and replication, not a market-wide claim. If equal to an extension, investigate fork value rather than declaring victory over chat alone.

## EXP-003 — switching and repeat use

Offer the limited standalone build to 10 eligible trial users after technical safety gates. Count installation failures, missing essential extensions, tasks completed without help, abandonment reasons and whether users return on another day within 14 days. Proposed signal: 7 complete a real task and 5 return voluntarily. Distinguish research-session attendance from voluntary use. If they value tours but refuse the fork, propose distribution reconsideration to founder.

## EXP-004 — willingness to pay and economics

After useful trials, offer a clearly described paid pilot, provisionally testing $10 and $20 per individual/month or a team package priced after buyer interviews. These are experimental offers, not recommended launch prices. No deceptive checkout or automatic charge. Track actual commitments and fulfilled payments separately from interest. A small number of paid pilots validates further discovery, not a sustainable business.

Record inference tokens, retries, latency, support minutes, packaging/security-update work and abandoned generations per completed useful session. Model contribution margin as collected revenue minus inference, hosting, payment fees and attributable support; include fork maintenance in operating costs. Establish acceptable margin and acquisition payback with the founder after real costs exist. No TAM/SAM/SOM estimate is justified from this research.

## EXP-005 — reliability and explanation harm

Build a consent-safe fixture corpus with verified flow answers, intentional stale references, misleading comments, missing providers and incorrect model claims. Test whether visible source badges encourage overtrust. Count structurally valid references separately from semantically supported claims. Compare neutral “source located” labels with “verified” wording; the latter must never imply behavior has been proven.

Decision owner: founder. Research owner: next assigned researcher. Report recruitment funnel, exclusions, raw anonymized scores, failures and limitations. Stop a trial on source disclosure, unintended write, or a severe misleading explanation. Revisit product scope if comprehension does not improve after one focused repair cycle.
