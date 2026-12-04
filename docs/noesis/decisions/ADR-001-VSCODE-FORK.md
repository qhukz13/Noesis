# Noesis — ADR-001: Standalone Code - OSS fork

Status: Accepted — founder decision · Recorded: 2026-11-29
Decision owner: founder/user
Approval evidence: supplied foundation brief explicitly chooses a standalone editor based on microsoft/vscode and requires respecting that direction. This does not authorize implementation during foundation work.

## Context and alternatives

The editor must be the explanation surface. Options: standalone Code - OSS fork; VS Code extension; browser/repository viewer; new editor built on Monaco. The fork is the founder’s chosen option, not a conclusion proven by market research.

## Decision

Plan a standalone Code - OSS fork, keeping product changes isolated and preserving upstream documentation. The founder subsequently created the Noesis fork and selected its name (ADR-004). The existing checkout revision is recorded, but is not yet an approved/tested implementation baseline.

## Rationale

A fork permits coherent native presentation and control over the editor experience. Existing extensions demonstrate that many desired interactions do not require a fork, so deep integration alone is not evidence users will switch. See [competitive evidence](../research/COMPETITORS.md).

## Consequences and risks

Own builds, native dependencies, updates, signing, security response, branding and redistribution. MIT source licensing is distinct from Microsoft’s distribution and restricted Marketplace access. Essential extensions/remote workflows may be unavailable. Review [fork research](../architecture/VSCODE_FORK.md) for sourced constraints; no legal clearance is claimed.

## Reconsideration conditions

Revisit with founder if essential pilot workflows cannot be supported, maintenance cost exceeds capacity, or experiments show users prefer an existing extension with equal comprehension benefit. An agent must not silently pivot distribution.

## Validation

Phase 1 build/launch and practical compatibility checks support personal use. EXP-003 switching research is optional historical material, not a prerequisite (ADR-005). See the current build record for actual results.
