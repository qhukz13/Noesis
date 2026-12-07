# Noesis — ADR-006: Explain through the native language model service

Status: Proposed
Date: 2026-12-05
Decision owner: founder
Approval evidence: v0.2.1 "Native AI & Extension Integration" authorization (founder instruction of 2026-12-05, relayed by the orchestrator, task NA-01). It covers implementing the bridge as a proof of concept. The durable direction below is not yet confirmed.

## Context

Explain with Noesis (v0.2) reaches models only through its own HTTP providers (`openaiCompatible`) and a file `fixture`. Code - OSS already has a model infrastructure, `ILanguageModelsService` (`src/vs/workbench/contrib/chat/common/languageModels.ts`). Extensions add models to it through the `languageModelChatProviders` contribution and the stable `vscode.lm.registerLanguageModelChatProvider`. The principle for v0.2.1 is "Noesis = Code - OSS + a code comprehension layer": reuse upstream AI infrastructure, keep the Noesis trust components and add no second chat system or model registry.

## Alternatives

1. **Do nothing.** Keep the custom providers only. Every model needs its own Noesis adapter and its own API key handling.
2. **Bridge provider (chosen).** Add one `IExplainModelProvider` (`languageModel`) that calls `ILanguageModelsService.sendChatRequest`. Keep the prompt builder, parser, compiler, consent and limits.
3. **Run explanations as a chat participant or agent.** This reuses more of the chat UI but brings tools, sessions and chat history into a path that must stay read-only and bounded. It is out of scope.

## Decision

Explain gets a `languageModel` provider. It sends the existing bounded prompt (one system and one user text message, no tools) to a native model chosen by `noesis.explain.languageModel.id` or a per-request `modelId`. The custom `openaiCompatible` and `fixture` providers stay as the fallback and the internal test provider. Every native model is **remote** for consent except Noesis' in-process `noesis-fixture` test vendor. Consent is bound to the workspace folder, `lm:<vendor>/<extension id>` and the model identifier.

## Rationale and evidence

Verified in source at ad941fc:

- `ILanguageModelsService` has `getLanguageModelIds`, `lookupLanguageModel`, `getVendors`, `selectLanguageModels`, `onDidChangeLanguageModels`, `registerLanguageModelProvider`, `deltaLanguageModelChatProviderDescriptors` and `sendChatRequest` (which returns `{ stream, result }`). `registerLanguageModelProvider` throws for an unknown vendor or a vendor that already has a provider. Models are only in the cache after a resolution (`selectLanguageModels` or a provider's `onDidChange`). `sendChatRequest` routes by the cached model's `vendor` to the provider registered for that vendor.
- The extension host passes a `System` message role through to providers.
- In `extensions/copilot`, the BYOK providers (Anthropic, OpenAI, Ollama, Gemini, xAI, OpenRouter, Azure, custom OpenAI-compatible and custom endpoint) are registered only while `isClientBYOKAllowed(hasGitHubSession, copilotToken)` is true. That function returns **true when no GitHub session exists**. With a session it requires a Copilot token that is internal, individual or BYOK-enabled. So Copilot sign-in is not the gate for signed-out users; a signed-in user without a suitable Copilot token is blocked. Whether the Copilot extension is built and activated in Noesis was not verified here.
- Third-party extensions can add vendors through the stable API, without Copilot.

Option 2 reuses all of this and keeps every v0.2 guarantee. The model still returns only a draft. The trusted compiler still derives ids, ranges and hashes. Consent still precedes disclosure.

## Consequences and risks

- **Opaque destination.** An extension decides where a native request goes, so a "local" vendor such as Ollama cannot be verified and is treated as remote. Its authentication never implies consent.
- **Extension trust.** A malicious installed extension can register a vendor or a model. Consent names the vendor, the extension id and the model, and the pre-dispatch check catches a change of any of them. It cannot protect against an extension the user has already chosen to trust.
- **Output parts (decided 2026-12-07, task NA-07).** Originally tool calls, data and thinking parts were all rejected as malformed, with the note that a provider streaming such parts would not work until this was relaxed deliberately. Evidence (real app, founder machine, 2026-12-06, part types only): GitHub Copilot `copilot/auto` streams the answer as text parts and its final chunk is `text,text,data:stateful_marker,data:usage` on every request, so every Copilot explanation failed as "not a valid walkthrough". With data and thinking dropped, the same run produced a correct walkthrough that the founder verified (orchestrator `handoffs/evidence/2026-12-06/copilot-real-model-diag.log`). Under the founder's decision of 2026-12-05 to use GitHub Copilot as the AI provider for now, the policy is relaxed deliberately:
  - `data` parts (provider metadata such as usage and stateful markers) and `thinking` parts (model reasoning) are **dropped**: they contribute no text and are never parsed, interpreted, executed, logged with content or forwarded. Only their size is measured.
  - Dropped parts do not count toward the 1 MiB text limit. They have their own bound so a provider cannot stream them without limit: more than 1 MiB of dropped payload (data bytes plus UTF-8 thinking text) or more than 10,000 dropped parts gives `responseTooLarge` and stops the request.
  - `tool_use` and any unknown part type are still rejected as `malformedOutput`. Noesis still sends no tools and executes nothing from a response.
- **System role.** A provider that ignores the system message loses the draft schema. Its output then fails parsing (`malformedOutput`); nothing unsafe happens.
- **No output token budget.** The output token budget is not passed, because native options are provider-specific. The 1 MiB response limit and the request timeout still apply.
- **Unenforced setting scope.** The settings schema is still unregistered, so application scope is not enforced (see the module README).
- **Follow-up.** The model picker UI and commands are a separate task. It can use `IExplainService.getLanguageModels` and `IExplainRequest.modelId`.

## Reconsideration conditions

Revisit if upstream adds verifiable locality or data-handling metadata for models. Also revisit if providers need tools or thinking for usable explanations, or if the custom providers become redundant for daily use.

## Validation

Unit tests in `src/vs/workbench/contrib/noesisExplain/test/common/providers/languageModelProvider.test.ts` run against a real `LanguageModelsService`. They cover listing, selection by setting and by override, unknown models, streamed assembly, cancellation, the size limit, dropped data and thinking parts and their bound, rejection of tool calls and unknown parts, consent identity changes, remote classification and the conditional fixture vendor. The end-to-end tests in `test/browser/core/explainLanguageModel.test.ts` run the native fixture model through the service and the compiler to a validated plan, and exercise consent re-checks for model, extension and vendor changes. A real-app run with an extension-provided model was first done on 2026-12-06 on the founder's machine with GitHub Copilot `copilot/auto`. It failed under the original strict output rule. With data and thinking parts dropped (a local preview of the 2026-12-07 policy above), it produced a correct walkthrough that the founder verified. The evidence is in the orchestrator's `handoffs/evidence/2026-12-06/copilot-real-model-diag.log`.
