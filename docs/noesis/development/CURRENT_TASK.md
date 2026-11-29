# Noesis — current task

Status: Documentation commit/push authorized; no implementation authorized · Updated: 2026-11-29
Task ID: FND-012 (follows completed migration FND-011)

## Authorization

Latest user instruction: save and push the new documentation as a separate commit. Scope: the migrated Noesis documentation and its root entry points only. Stage that explicit set, create one documentation commit and push it to origin/main. No implementation or source changes are authorized. The migration scope below records the preceding completed task.

The user requested migration of the existing foundation into their local Noesis fork, project naming updates, preservation of upstream guidance/licenses, agent entry points, link/path audit and a self-contained handoff. Explicit limits: no VS Code source changes, no implementation, no commit/push, retain originals until verified, and stop after migration.

## Scope and acceptance

All 45 foundation documents are mapped into the repository; category hierarchy and research findings are preserved. Noesis identity and current repository state supersede the original unnamed/no-checkout assumptions. Upstream README/AGENTS content is retained, upstream Copilot instructions and legal notices remain unchanged, and no source code is touched. The canonical handoff contains every requested section. Exact checks and remaining limitations are recorded in [MIGRATION.md](MIGRATION.md). Originals remain unchanged even after verification.

## Exact next implementation task — specified, not authorized

**P1-001: Verify and pin the existing Noesis Code - OSS checkout as a reproducible Linux x64 development baseline, then build and launch the unmodified host.**

After founder review of G0, platform and budget and a new implementation instruction:

1. Read root AGENTS.md, its linked upstream instructions, the Noesis handoff and Phase 1 specification. Inspect Git status; preserve this uncommitted documentation and any later user work.
2. Use the existing local Noesis repository and reverify origin. Evaluate observed HEAD `f37e18ef4e3ac13a1500ee8c7ef7c580aa032496` as the candidate; record and approve a baseline revision without silently switching branches/resetting the tree or creating another fork.
3. Read `.nvmrc`, `package.json`, `pnpm-lock.yaml`, upstream contribution/build instructions and any relevant scoped instructions at that revision. Record actual toolchain prerequisites; do not rely on remembered versions. Install only necessary dependencies under the new task's authorization.
4. Build and launch Code - OSS with no Noesis feature patches. Record exact commands, OS/hardware, elapsed time, failures and baseline smoke results. Follow upstream task reuse and targeted-validation guidance.
5. Document source-distribution/extension compatibility concerns for P1-002 and update affected state and handoff files.

Acceptance: reproducible clean baseline build/launch; revision/toolchain and relevant smoke evidence recorded; no walkthrough/provider feature implementation; upstream legal notices/source preserved; existing documentation changes retained. No commit/push/publish or product branding changes unless separately authorized. A revision record is not proof of redistribution readiness.

The recommended immediate non-implementation step remains authorization of EXP-001 incident interviews and RES-002 competitor evaluation. Migration completion does not approve the MVP, architecture or implementation task.
