# Noesis — Phase 6: Git diff and generated-change explanations

Status: Engineering plan; see current state for completion · Updated: 2026-11-29

[Phase index](README.md) · [Backlog](../BACKLOG.md) · [Engineering acceptance](../MVP.md)

## Objective and user value

Help reviewers understand behavior changes and remaining uncertainty. User value: a readable review path through a pinned change.

## Scope

Local commit/working-diff snapshots, before/after references, change coverage and attributed intent; optional later PR read integration.

## Dependencies

Stable core walkthrough and snapshot handling. Reuse retrieval and read-only policy; no demand approval.

## Tasks

POST-001: define comparison semantics, changed-line coverage and untouched context; handle rename/deletion/untracked files; evaluate against Cursor/Sourcegraph and current review workflow.

## Deliverables

Snapshot-bound review tour, coverage report, intent labels, review evaluation and unsupported-case documentation.

## Acceptance criteria

Every in-scope changed file accounted for as explained/omitted/unresolved; stable before/after source; no staging/approval side effect or invented author intent.

## Testing

Root commit, merge-base choice, dirty index/worktree, rename/deletion, binary/submodule, new commits and adversarial generated explanations.

## Risks

Wrong comparison base, missed changes, rubber-stamping and strong incumbent competition.

## Non-goals

No automated approve/merge, certified security review, private reasoning or mandatory GitHub write integration.

## Definition of Done

Review-specific coverage/snapshot tests pass and the workflow is usable on a founder change.
