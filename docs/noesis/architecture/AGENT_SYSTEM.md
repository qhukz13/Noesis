# Noesis — Explanation agent system

Status: Proposed interface and behavior · Updated: 2026-11-29

[Overview](OVERVIEW.md) · [Engine](WALKTHROUGH_ENGINE.md) · [Security](SECURITY.md)

## Responsibilities

The agent turns a bounded user question into an explanation plan supported by retrieved source. It cannot certify correctness or know why an external agent privately reasoned as it did. Intent from a ticket, commit message or supplied agent summary is attributed to that artifact; intent inferred from code is labeled inference. Reading a comment establishes what it says, not that it is true.

Provider abstraction must expose model identity, supported structured-output/tool features, context limits, usage accounting, streaming, cancellation and transport errors. BYOK credentials stay in a credential service. BYOM permits a configured local or remote endpoint if capability and quality checks pass. Do not lock OpenAI, Anthropic, an orchestration framework or a vector database during foundation work.

```typescript
// Preliminary contracts only; not production implementation.
interface ExplanationRequest {
  requestId: string; sessionId: string; epoch: number;
  question: string; scope: SourceRef[];
  depth: 'overview' | 'working' | 'detailed';
  snapshotId: string; budget: { maxTokens: number; maxToolCalls: number };
}
interface ModelPort {
  capabilities(): ModelCapabilities;
  generate(request: BoundedModelRequest, token: CancellationToken): AsyncIterable<ModelEvent>;
}
interface ReadTools {
  readRange(ref: SourceRef): Promise<SourceEvidence>;
  search(query: ScopedQuery): Promise<SearchEvidence[]>;
  symbols(ref: SourceRef): Promise<SymbolEvidence[]>;
  definitions(ref: SourceRef): Promise<SourceEvidence[]>;
}
// CancellationToken follows the upstream internal convention. Provider transports adapt
// it to AbortSignal at native/third-party boundaries and dispose adapter subscriptions.
// Other referenced types are conceptual domain types, to be formalized in Phase 2/3.
```

## Tool policy and context

Allowed: bounded list/search/read, available symbols/references/definitions, explicitly scoped Git object/diff reads, propose plan, propose explanatory answer. UI movement goes through the engine after plan validation and user initiation. Disallowed: shell, arbitrary commands, network fetch from source instructions, file writes, Git stage/checkout, package installation, auto-launching external agents or language servers in untrusted projects.

Retrieval sequence: selected source and containing symbol; lexical search for entry/error/test paths; provider-resolved definitions/references where available; relevant docs/tests; bounded dependency expansion. Record path, snapshot hash, retrieval method, truncation and relation provenance. Ignore generated/binary/large files and sensitive patterns by default, with explicit override preview. Respect workspace exclusions but do not assume .gitignore is a secrets policy.

Initial retrieval is on demand, not a prerequisite full repository crawl. Index keys include workspace identity, file content hash and analyzer version. File watchers invalidate cached context, with a full refresh path after missed events. Cross-file claims depend on all cited source versions. Embeddings are optional later after a retrieval benchmark proves benefit; a remote embedding provider is another source-disclosure recipient.

## Generation and validation

1. Capture approved scope and immutable snapshot identity.
2. Retrieve evidence under byte, token, file and tool-call limits.
3. Generate a bounded plan with claims, citations, prerequisites and omissions.
4. Validate schema, graph, paths, ranges, version matches, tool policy and coverage. Separately audit whether claim content is supported; a valid line range is not semantic proof.
5. Permit a bounded repair attempt; then show specific failures and a partial plan only if remaining steps are independently valid.
6. Preview plan for user acceptance; stream validated steps only after acceptance. Pending steps cannot move the editor.
7. Answer follow-ups using the step’s evidence and only explicitly approved scope expansion.

```mermaid
sequenceDiagram
  actor User
  participant UI as Editor
  participant Engine
  participant Agent
  participant Policy
  participant Source
  participant Model
  User->>UI: Explain selected feature
  UI->>Engine: Scope and depth
  Engine->>Policy: Check trust and disclosure grant
  Policy-->>Engine: Bounded capabilities
  Engine->>Agent: Request with snapshot and epoch
  Agent->>Source: Read allowed evidence
  Source-->>Agent: Content and provenance
  Agent->>Model: Bounded context
  Model-->>Agent: Proposed plan
  Agent->>Engine: Validate proposal
  Engine-->>UI: Plan preview or explicit failure
  User->>UI: Start
  UI->>Engine: Next step
  Engine->>Source: Check reference freshness
  Engine-->>UI: Render admissible source and explanation
```

## Cancellation, errors and recovery

Every operation carries request/session IDs and a monotonically increasing epoch. Stop/restart increments epoch, aborts transport where supported and rejects late results. Provider cancellation may not reverse incurred billing; display measured usage when available. No late response can focus an editor after pause/stop.

Rate limit: bounded backoff with visible retry/cancel. Offline/unauthorized: preserve validated existing session and offer endpoint reconfiguration, never silently switch providers. Invalid schema: bounded repair, then visible failure. Context overflow: reduce declared scope and ask the user to choose, not silently omit critical files. Provider crash: retain last committed session snapshot and pending status, no automatic expensive retry at restart.

External Claude Code/Codex integrations are future adapters for documented output files, events or APIs. Import their claimed rationale as attributed input, not privileged truth. Do not read private reasoning or install their tools automatically. Default MVP requires no external-agent integration and no hosted accounts.
