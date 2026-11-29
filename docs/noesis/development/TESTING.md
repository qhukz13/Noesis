# Noesis — Validation and testing strategy

Status: Proposed implementation strategy; documentation checks completed separately · Updated: 2026-11-29

[MVP gates](../planning/MVP.md) · [Demand experiments](../research/VALIDATION.md) · [Handoff results](HANDOFF.md)

## Current phase

Only documentation has been authored. Check local Markdown links, source IDs, phase dependencies, requirement traceability, decision authority and absence of implementation. Browser/source retrieval is evidence inspection, not runtime testing. No test dependencies are needed for the foundation.

## Future layers

| Layer | Meaningful tests | Failure gate |
|---|---|---|
| Engine unit/property | Plan graph/range validation; branch return; cancellation epochs; idempotent replay; bounded cycles | No invalid action or state transition reaches UI. |
| Anchor fixtures | Insertions, deletion, rename, Unicode, duplicate symbols, dirty buffers, branch switch, symlink escape, missing Git blobs | Never silently play against a wrong/stale reference. |
| Host integration | Open/reveal, decoration cleanup, manual-navigation pause, dirty-tab preservation, safe restoration, split editors | Stop/restart leaves no orphaned state or focus stealing. |
| Provider contracts | Streams, malformed output, refusals, context limits, auth/rate-limit failures, cancellation and late events | No hidden retry/provider switch or late navigation. |
| Retrieval quality | Known entry/caller/error/test paths with gold evidence; incomplete language providers | Report missed evidence and unsupported relations; no fabricated completeness. |
| Security | Prompt injection, secret canaries, path races, arbitrary command proposals, malicious Markdown/graphs | Zero prohibited write/transmission in corpus; critical failures block release. |
| Persistence | Crash between writes, corrupt/truncated state, schema upgrade/downgrade, delete/reopen | Last-good recovery or explicit safe failure; no silent data reinterpretation. |
| Accessibility | Keyboard-only complete flows; screen reader; zoom/contrast/motion; focus return | Every essential action and evidence state available without mouse/color. |
| Performance | G5/G6 on declared pilot hardware/corpus; cold/warm and failed cases | Report distributions, not a single successful demo. |
| Packaging | Clean profile/install/uninstall, endpoint trace, required extensions, platform artifact provenance | Build success alone does not establish redistribution readiness. |
| Product | EXP-002 blinded task score, false beliefs, time and retention transfer; EXP-003 return behavior | No efficacy claim from satisfaction alone. |

Use public or explicitly consented sanitized repositories. Gold claims must be reviewed against frozen source by a maintainer/independent reviewer. Keep a held-out task set to reduce prompt/fixture overfitting. Log model/adapter/source versions and cost, avoiding raw source in operational telemetry. Explain every exclusion and report failures and attrition.

Run affected upstream tests for native changes; add targeted integration tests for user-visible behavior. Do not clone upstream’s entire suite merely to test documentation. Phase 1 determines executable build/test commands from the chosen revision; this foundation intentionally does not invent them.

Release gate: no unresolved critical disclosure/write defects, repeatable relevant tests, compatible session migrations, documented limitations and an owner for updates. Review modes must test unchanged context and omitted changed files; diagram/live modes add their own threat and provenance cases only if accepted.
