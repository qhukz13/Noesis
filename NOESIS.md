# Noesis — code comprehension editor

Status: Draft foundation; founder review pending · Updated: 2026-11-29

**AI writes code. Humans should still understand it.**

This is the documentation foundation for Noesis, a standalone editor based on a fork of Microsoft’s Code - OSS. It contains research, proposed product boundaries, architecture, UX, validation experiments and a gated development plan. The founder has created the Noesis fork and local checkout. No Noesis feature implementation, prototype, build validation or model integration has been performed.

**Recommendation: narrow and validate.** Comprehension is a real engineering problem, but interactive AI code tours already exist. A standalone editor business and willingness to switch remain unproven. Start with one task: help a working developer understand an unfamiliar feature well enough to explain its behavior and identify where a change belongs. Compare against ordinary AI chat **and** existing tour extensions.

## Start here

1. [Executive findings](docs/noesis/research/MARKET_RESEARCH.md) and [competitors](docs/noesis/research/COMPETITORS.md).
2. [Proposed MVP and decision gates](docs/noesis/planning/MVP.md).
3. [Product requirements](docs/noesis/product/PRODUCT_SPEC.md) and [architecture](docs/noesis/architecture/OVERVIEW.md).
4. [Current state](docs/noesis/development/STATUS.md), [current task](docs/noesis/development/CURRENT_TASK.md), [handoff](docs/noesis/development/HANDOFF.md).
5. [Full documentation index](docs/noesis/README.md), [agent instructions](AGENTS.md), [decisions](docs/noesis/decisions/README.md).

Noesis is the founder-selected project name. The local repository origin is `https://github.com/qhukz13/Noesis`; the checkout is based on commit `f37e18ef4e3ac13a1500ee8c7ef7c580aa032496`. Upstream documentation and legal notices are preserved. No commits or pushes were made during migration.

## Authority

The supplied [foundation prompt](docs/noesis/research/FOUNDATION_BRIEF.md) is the founder brief. The later founder instruction names the project Noesis and authorizes this documentation migration; historical “no final name” wording is superseded. Its remaining binding constraints are captured in the product specification and accepted founder ADRs so this foundation can later move independently. Research observations are dated and sourced; specifications and commercial choices remain Proposed unless explicitly accepted. See [open decisions](docs/noesis/notes/OPEN_QUESTIONS.md).
