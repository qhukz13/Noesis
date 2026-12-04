# Noesis — open engineering questions

Status: Working notes, not an approval queue · Updated: 2026-11-29

[Accepted direction](../decisions/ADR-005-PERSONAL-PROJECT.md) · [Backlog](../planning/BACKLOG.md)

Settled: personal daily-editor purpose, standalone Code - OSS fork, Noesis name, preservation of modular architecture/security and authorization for Phase 1. Commercial validation is not required.

| Topic | Working approach | When it matters |
|---|---|---|
| Native contribution vs extension bridge | Smallest maintainable native integration; compare available APIs during playback work. | Phase 2; routine bounded choice. |
| Provider/local model | Capability-based adapter; no premature framework lock; deliberate source disclosure. | Phase 3; ask for credentials only if required. |
| Languages and retrieval | Language-neutral anchors and text fallback; optional symbol/AST adapters. | Phase 2 onward; founder's repositories drive coverage. |
| Sessions and diagrams | Local storage, safe rendering and source validation; choose simple formats. | Core experience and diagram work. |
| External-agent events | Documented output/events or filesystem/Git snapshots, never private reasoning. | Live mode. |
| Additional OSs/extensions | Add what the founder needs after local baseline. | Practical follow-up, not Phase 1 prerequisite. |
| Distribution/license/visual identity | Preserve upstream notices and branding now; revisit only if distributing/rebranding. | Outside current task. |

A genuine blocker means required credentials, unavailable dependencies, environment access or an unresolved failure that cannot reasonably be repaired within scope. Record the evidence and precise intervention needed. Ordinary implementation details should not become founder approval gates.
