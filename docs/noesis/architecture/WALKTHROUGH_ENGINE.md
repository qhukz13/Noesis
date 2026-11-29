# Noesis — Structured walkthrough engine

Status: Proposed design contract · Updated: 2026-11-29

[Agent](AGENT_SYSTEM.md) · [UI](../design/UI_SPEC.md) · [Tests](../development/TESTING.md)

## Domain model

A **plan** is a versioned explanation graph. A **step** is a focused source-backed claim or small group of claims. A **session** is a user’s progress, branch stack and presentation state. An **anchor** identifies evidence in a specific source snapshot. A **branch** is a follow-up path returning to a saved parent step; it is not a Git branch. Stable IDs survive edits within a plan revision; revised meaning requires a revision, not silent replacement.

```typescript
// Preliminary schema vocabulary, not a compiled implementation.
type SourceRef = {
  workspaceRootId: string; relativePath: string;
  snapshot: { kind: 'buffer' | 'git'; contentHash: string;
              commit?: string; documentVersion?: number };
  range: { startLine: number; startColumn: number;
           endLine: number; endColumn: number };
  symbol?: { language: string; qualifiedName: string; kind: string };
  contextHash?: string;
};
type Claim = {
  text: string; basis: 'source-observation' | 'documented-intent' | 'inference';
  evidence: SourceRef[]; limitations: string[];
};
type WalkthroughPlan = {
  schemaVersion: 1; id: string; revision: number; title: string;
  scope: SourceRef[]; coverageGaps: string[]; entryStepId: string;
  steps: Array<{ id: string; title: string; primary: SourceRef;
    claims: Claim[]; related: SourceRef[]; requires: string[];
    next?: string; diagramId?: string }>;
};
type Session = {
  id: string; planId: string; planRevision: number; epoch: number;
  currentStepId: string; completedStepIds: string[];
  branchStack: Array<{ planId: string; revision: number; stepId: string }>;
  state: 'preview' | 'playing' | 'paused' | 'stale' | 'stopped' | 'completed';
};
```

Range convention: zero-based UTF-16 positions, end exclusive, matching the intended host coordinate model; adapters must convert to/from 1-based human display and verify actual host APIs. Paths are normalized relative paths within a stable root identity, not arbitrary URIs. Hash the exact source bytes/normalized editor snapshot under a declared encoding policy; dirty buffers carry a version and content hash, not just a Git commit. Git anchors require a resolvable blob; source from a provider response is never used as editor code.

## Validation and anchor resolution

Reject duplicate IDs, missing entry/next/dependency targets, prerequisite cycles, invalid coordinates, oversized plans and forbidden URI schemes. MVP plans are linear ordered steps plus separate branch plans; a general directed graph is a future schema extension. Require prerequisites to precede the step and reject unreachable steps. No diagram reference is allowed unless its sanitized graph exists in the same validated plan bundle.

Resolution order: exact root/path + content hash; then candidate relocation by symbol and context hashes; then user-assisted repair. Exact snapshot match permits display. A moved-range candidate with matching text still may have changed meaning because callers changed: label relocation and revalidate dependent claims. Ambiguous matches never silently select the nearest line. If deleted or unsupported, show the old explanation as historical with its snapshot identity, offer skip or regenerate, and avoid current-source highlighting.

Maintain a source-to-step dependency map for invalidation. A change to a cited file or a retrieved dependency invalidates affected claims; other steps may remain available. Index generation/version stamps avoid using stale analyzer output. Multi-root identity and symlink containment prevent a relative path from escaping the allowed workspace. File rename, branch switch and unsaved edits are separate tested cases.

```mermaid
stateDiagram-v2
  [*] --> Preview
  Preview --> Playing: user starts validated plan
  Playing --> Paused: pause or manual navigation
  Paused --> Playing: user resumes
  Playing --> Stale: source mismatch
  Paused --> Stale: source mismatch
  Stale --> Preview: regenerate or confirm repaired plan
  Playing --> Completed: last step done
  Playing --> Stopped: stop
  Paused --> Stopped: stop
  Stale --> Stopped: stop
  Completed --> Preview: revisit
  Stopped --> Preview: reopen saved session
```

## Presentation execution

The executor receives typed intents (`reveal`, `highlight`, `showExplanation`, `clear`) produced by engine state, not model-specified command IDs. A navigation lease belongs to one active session per editor group. Manual selection/file navigation pauses the lease; background generation never takes it back. Previous/next do not call a model. Repeated commands are idempotent or ordered by epoch. Branching saves parent view, asks a scoped question, presents a validated answer, then returns exactly to the parent step.

Capture editor group, active URI, selection, scroll, focus and opened-by-session tabs before playback. On stop restore surviving editor positions and remove owned decorations. Never close a dirty tab, undo user edits, overwrite newer user navigation or restore a stale selection into a changed document without validation. Offer a return-to-start action when automatic restoration would conflict with later user activity.

## Persistence, sharing and diagrams

Local application storage contains versioned plan/session metadata with atomic replacement and last-known-good recovery. Persist after meaningful state transitions; debounce nonessential scroll events. Do not retain raw source by default: hashes and refs are enough for freshness, but explanations can still contain confidential snippets. Store credential references separately; apply retention/deletion policy. Missing old Git blobs mean a tour is unavailable historically, not permission to reinterpret it on current code.

Reopen performs schema migration and reference checks before replay. Unknown newer schemas open as non-executable data with a clear message. Export/share is post-MVP: explicit preview of source excerpts, repository identity and metadata, strip secrets/absolute paths, bind to commit and perform recipient access checks outside the artifact. Import treats every field as untrusted and never runs embedded actions.

Future diagrams use typed nodes/edges with SourceRefs, relation kind and evidence basis. Render a strict limited grammar and text equivalent. Click a node through the same navigation validator. Static relation and inferred runtime path must look and read differently. No autonomous external links, scripts or Mermaid click directives.
