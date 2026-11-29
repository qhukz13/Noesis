# Noesis — User journeys

Status: Proposed · Updated: 2026-11-29

[Requirements](PRODUCT_SPEC.md) · [UI details](../design/UI_SPEC.md)

## FLOW-001 — unfamiliar repository, bounded feature (MVP)

Trigger: a maintainer must change a feature they did not build. Preconditions: local workspace; eligible source; endpoint/scope consent for remote generation. Success: correctly describe entry, relevant dependencies and error path, then identify where to change behavior.

1. Open repository and ask “How does checkout validate an order?” rather than “Explain everything.” If too broad, suggest a few entry points and let the user select one.
2. Choose working-depth explanation. Preview files, source disclosure and exclusions; deny or narrow without losing the question.
3. Inspect proposed plan: request entry → validation → persistence → error return → caller consequence. See gaps such as a remote payment service.
4. Start. Each step reveals the real source and explains one relationship. Follow related evidence and return without losing progress.
5. Ask about an unfamiliar helper. Branch to its evidence, then return to the parent step. Manual exploration pauses navigation.
6. Optionally answer a teach-back question. The answer is a learning check, not a gate for using the editor.
7. Stop or finish. Restore safe prior state; save session locally. Return to the actual maintenance task.

Failure paths: missing symbol provider uses clearly labeled lexical evidence; nonexistent reference blocks that step; model failure preserves validated content; dirty edits invalidate affected claims. A repository overview is only an orientation menu, not an exhaustive generated course.

```mermaid
flowchart TD
  Q[Feature question] --> Scope[Choose entry and scope]
  Scope --> Consent{Source grant available?}
  Consent -->|No| Narrow[Narrow or cancel]
  Consent -->|Yes| Plan[Inspect plan and gaps]
  Plan --> Play[Read source step]
  Play --> Ask{Follow-up?}
  Ask -->|Yes| Branch[Bounded answer branch]
  Branch --> Play
  Ask -->|No| Next{More steps?}
  Next -->|Yes| Play
  Next -->|No| Check[Optional teach-back]
  Check --> Restore[Save and restore context]
```

## FLOW-002 — reviewing AI-generated changes (post-MVP Phase 6)

Trigger: an external agent or colleague produced a change. Preconditions: explicit base/head or working-tree snapshot, authorized diff reads; no access to private agent reasoning assumed. Success: reviewer can explain behavior changes and identify unreviewed areas or risks.

1. Choose comparison: commit pair or captured index/worktree state. Show excluded untracked/binary/generated files and total coverage.
2. Optionally provide ticket/PR text or an external agent’s summary. Label it as attributed intent; code-derived intent remains inferred.
3. Preview a behavior-ordered tour that can cross unchanged context. Show which changed hunks are included, omitted or unresolved.
4. Move through pinned before/after views, explain behavior and linked callers/tests, inspect an edge/failure path.
5. Ask “What happens if this request is retried?”; distinguish supported behavior from unknown runtime/external effects.
6. Finish with open questions and uncovered changes. Leave review/approval/staging to the user’s existing workflow. Do not announce that the PR is safe.

If the branch changes, keep historical tour pinned and label it; offer regeneration. Never reinterpret deleted lines against current source. No GitHub login or PR write integration is required for the first local diff implementation.

```text
[Review scope: base abc… → head def…] [Snapshot locked]
[Behavior groups] | before.ts / after.ts
[Current group]   | changed range + relevant unchanged context
[Evidence] [Intent: supplied PR text / inference]
[Coverage: inspected / omitted / unresolved] [Question] [Next]
```

## FLOW-003 — complex function or algorithm (MVP subset)

Trigger: selected function has non-obvious branching or state. Preconditions: source snapshot and selection. Success: explain inputs, state transitions, failure conditions and caller contract.

1. Select function → Explain selection → choose depth.
2. Preview steps: contract; important branch/state changes; dependency; failure case; return/caller effect. Do not produce one step per line by default.
3. Highlight the exact range for the current claim. Deeper detail explains the concept in context and identifies assumptions.
4. Follow a definition or ask a question, then return. If runtime behavior cannot be established statically, say so; no execution is permitted in MVP.
5. Optional transfer question: predict a different input’s path. Check against source with explicit limits.
6. Exit and restore selection. If user edits midway, pause and revalidate rather than continuing stale narration.

Future source-linked diagrams can clarify flow, but are not required to finish these MVP tasks. User-selected depth replaces persistent inferred learning profiles initially.
