# Noesis — practical verification

Status: Engineering guidance · Updated: 2026-11-29

[MVP](../planning/MVP.md) · [Build record](BUILD.md) · [Handoff](HANDOFF.md)

Phase 1: verify repository/toolchain, install the pinned dependencies, build, launch in an isolated development profile and inspect actual runtime evidence. Record failures honestly. Build success, process startup and a usable workbench are distinct observations. Do not claim launch from a successful version command alone.

Future feature checks should cover the behavior changed: schema/path/range validation; next/previous/pause/stop; source invalidation; dirty-tab preservation; branch return; cancellation/late responses; local session recovery; keyboard and accessible reading; bounded retrieval; prompt injection and source-disclosure controls. Diagrams require safe rendering and node-to-source validation; live mode requires snapshot consistency and non-disruption.

Use a few representative founder tasks and public/sanitized fixtures; add a regression case when a real issue appears. Test more than one language for the language-neutral navigation contract. Report unsupported semantics. Formal cohort studies and benchmark thresholds from historical research are optional, not release gates.

Follow upstream targeted-test/build guidance. Do not duplicate builds/watchers or run broad suites merely for documentation edits. Record environment and exact commands so another agent can reproduce the outcome. Credentials and private source must not enter committed logs. Check relative links and git diff --check for documentation changes.
