# Explain with Noesis (`noesisExplain`)

v0.2 "AI-powered Walkthrough": turn a selection and a question into a source-linked walkthrough. This module holds the contract (V2-01). The parallel tasks build against it: V2-02 adds the context collector, compiler and `IExplainService`, V2-03 adds the providers, and V2-04 adds the commands and UI.

| File | Contents |
| --- | --- |
| `common/explain.ts` | Depths and budgets, request, progress, result, error and issue codes, setting keys, command ids, secret and consent keys |
| `common/explainContext.ts` | `IExplainContext`: the disclosed file windows (`F1`, `F2`, …) |
| `common/explainDraftPlan.ts` | Draft plan schema (the only thing a model may return) and the strict, pure `parseExplainDraftPlan` |
| `common/explainProvider.ts` | `IExplainModelProvider` (text in, text out), `IExplainPrompt`, `ExplainProviderError`, `IExplainProviderRegistry` |
| `common/explainService.ts` | `IExplainService` (interface only) |
| `browser/noesisExplain.contribution.ts` | The provider registry singleton |

**Deferred: settings schema registration.** The setting keys, defaults and bounds are defined in `ExplainSettings` and `ExplainSettingDefaults`, but they are not yet registered with the configuration registry, so they don't appear in the Settings UI. Registering them needs localized descriptions, which means adding a `vs/workbench/contrib/noesisExplain` entry to `build/lib/i18n.resources.json`. That build file is outside V2-01's scope. Until the schema is registered, the consuming code must apply the documented defaults and bounds when it reads the values. When the schema is registered, every setting must use `ConfigurationScope.APPLICATION`.

`IWalkthroughService.openPlanFromText` (in `noesisWalkthrough`) opens the compiled plan in memory. It uses the same validator, limits and load generation as `openPlan`.

## Pipeline

```text
selection + question
  → collect  (trusted)   bounded, redacted IExplainContext; consent if remote
  → prompt   (trusted)   line-numbered windows labelled F1, F2, …
  → provider (untrusted) returns text
  → parse    (trusted)   parseExplainDraftPlan: structure only, reject on any violation
  → compile  (trusted)   draft + the SAME context → walkthrough plan JSON
  → validate (trusted)   validateWalkthroughPlan; openPlanFromText validates again
  → play                 unchanged v0.1 walkthrough path (anchors re-verified per step)
```

## Trust boundary

**Model output is untrusted data.** It is never executed, interpreted as instructions or used to choose files, commands or URIs. Text in it that looks like instructions (prompt injection) is shown as text and nothing else.

The draft can only name a context file id (`F1`) and 1-based inclusive line numbers, as shown in the line-numbered context, plus titles and claim text. It has **no fields** for hashes, ranges, step ids, URIs, paths, workspace roots, commands or the `next` chain. Unknown properties are rejected. The parser checks types, lengths, counts, positive integer lines, `startLine <= endLine` and the total input size. Its only leniency is surrounding whitespace and one enclosing markdown code fence.

**Trusted code (the V2-02 compiler)** produces everything else:

- It maps each file id and its lines to the **same snapshot that was sent** (`IExplainContext.files`). It never re-reads the file. A file id that is not in the context is `unknownFile`. Lines outside the disclosed window are `lineOutOfRange`.
- It checks each `quote` against the disclosed text of the cited lines and drops claims that do not match (`quoteMismatch`).
- It computes the walkthrough `contentHash` (SHA-256, taken at collection from the document version that the window came from) and the zero-based UTF-16 ranges from the unredacted window.
- It assigns step ids and the `next` chain in draft order, uses root `"."` for the request's workspace folder and keeps at most the depth's `maxSteps` (`tooManySteps`).
- It drops invalid items and reports them as `IExplainIssue`s. If no step survives, the result is `noValidSteps`.
- It runs `validateWalkthroughPlan` on the result. `openPlanFromText` validates the plan again. Each step's anchors are re-verified against the live document at playback, so an edit after the explanation makes the step stale instead of showing a wrong range.

A verified location shows where a claim points. It does not prove the claim is correct. `inference` claims stay labelled as inferences.

## Disclosure and consent

- Only the `IExplainContext` is sent: bounded by the depth budget and by `noesis.explain.maxContextBytes`, with sensitive files excluded and secrets redacted. The disclosure summary (files, line windows, bytes, redactions and exclusions, with no content) is shown for consent and in the result.
- A provider is **remote** unless its endpoint host is loopback (`localhost`, `127.0.0.0/8`, `::1`). Before anything is sent to a remote provider, the user must give explicit consent for that endpoint (host and model). The consent is recorded under `noesis.explain.remoteConsent`. If the endpoint changes, consent is needed again. `noesis.explain.revokeConsent` clears it. Declining it gives `consentDenied`, and nothing is sent.
- The default provider is `none`, which sends nothing. All `noesis.explain.*` settings must be **application scoped**, so a workspace cannot choose where its own source is sent.

## Secrets

The API key lives **only** in `ISecretStorageService`, under `noesis.explain.openaiCompatible.apiKey`, and is set with `noesis.explain.setApiKey`. It is never stored in settings, plans, logs, issues or error messages.

## Read-only

The explanation path reads documents and workspace files and nothing else. It runs no shell commands and no git. It writes no files and performs no edits. It executes no editor commands or tools. Providers receive text and return text, with no tools. The compiled plan is opened in memory with `openPlanFromText`; it is not written to disk.
