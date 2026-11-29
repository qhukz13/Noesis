# Noesis — ADR-004: Project identity and documentation migration

Status: Accepted — explicit founder instruction · Recorded: 2026-11-29
Decision owner: founder/user
Approval evidence: the user identified `https://github.com/qhukz13/Noesis` as their Microsoft VS Code fork, selected Noesis as the documentation name, and instructed migration into the local repository without implementation, commits or pushes.

## Context and alternatives

The foundation originally used an unnamed-product namespace outside the fork. Options were to overwrite upstream root documentation, duplicate competing instructions, or preserve upstream text and add a scoped project tree. The last option satisfies the migration requirements without removing VS Code guidance.

## Decision

Use Noesis as the project name and `docs/noesis/` as its documentation namespace. Keep category directories and document responsibilities. Root NOESIS.md is the product overview; README.md and AGENTS.md gain labeled entry points above their unchanged upstream text. CLAUDE.md delegates to AGENTS.md. Root HANDOFF.md routes to the canonical self-contained development handoff. Retain the supplied foundation brief verbatim as historical evidence; its original prohibition on inventing a name is superseded by this explicit founder naming instruction.

## Rationale and consequences

Agents and humans can find Noesis material from the repository root while retaining upstream coding, cancellation, build, validation and license guidance. Existing research and proposal statuses are preserved. The local checkout now exists; this is not evidence that a build or feature works. The original foundation remains untouched outside the repository as a recovery copy.

## Risks and reconsideration

Root entry points may require reconciliation during upstream updates. Keep their additions small and preserve upstream text. If documentation grows, improve navigation without duplicating canonical specifications. Project naming does not approve logos, product.json changes, a commercial license or release branding.

## Validation

Remote, file mapping, relative links, references and unchanged upstream legal/source files are audited in [MIGRATION.md](../development/MIGRATION.md). No source code, dependencies or Git history are changed. Other architecture and MVP proposals remain unapproved.
