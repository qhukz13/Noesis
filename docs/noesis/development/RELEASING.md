# Noesis — branching and releases

## Permanent strategy

- `main`: stable releases.
- `orch/integration`: active integrated development.
- `orch/t-*`: isolated worker task branches in orchestrator-managed worktrees.
- `noesis-v*`: milestone tags. An integration checkpoint marks a verified integration revision; a stable release is a merge into `main` approved by the founder. `noesis-v0.1` and `noesis-v0.2` are checkpoints.
- `sync/upstream-<date>`: temporary upstream synchronization branches.

No GitFlow. Never force-push or move published tags.

## Release workflow

1. Verify the exact integrated revision. Run full compile, typecheck, lint, transpile, Node and Electron unit suites, Explain e2e and walkthrough e2e using the in-repo commands in [TESTING](TESTING.md#v02-verified-results). Record the revision and results.
2. Update release notes in [CHANGELOG](../../../CHANGELOG.md), distinguishing verified, experimental and planned behavior.
3. The orchestrator creates the release PR from `orch/integration` to `main`.
4. Obtain explicit founder approval to merge. Use a merge commit, never squash; never force-push or move published tags.
5. Verify the resulting stable revision and update status, handoff and release documentation with its actual results.

## Task cleanup

Propose branch/worktree deletion only when all conditions hold: the task is COMPLETED or CANCELLED; all commits are contained in `orch/integration` with no unique commits; the worktree is clean; no worker is active; and reports/logs are preserved. Group cleanup proposals for review. Deletion requires explicit founder approval. Never delete active, failed, blocked or unintegrated branches.

## Upstream synchronization

Use `origin` for `qhukz13/Noesis` and `upstream` for `microsoft/vscode`, with upstream push disabled. Fetch upstream, create `sync/upstream-<date>` from `orch/integration`, and merge a selected upstream tag or commit there. Resolve conflicts, run the full regression suites above, review, then integrate into `orch/integration`.

Never merge upstream directly into `main` or synchronize during an active milestone without a plan. Keep Noesis changes isolated to minimize conflicts; retain upstream legal notices.
