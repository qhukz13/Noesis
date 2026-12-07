# Noesis — Security and privacy boundaries

Status: Proposed policy; founder read-only default retained · Updated: 2026-11-29

[Architecture](OVERVIEW.md) · [Testing](../development/TESTING.md)

Protected assets: proprietary source, secrets, local credentials, workspace integrity, user attention, session history and trust in explanations. Threat actors include malicious repository authors, compromised extensions/providers, hostile imported tours, and accidental model hallucinations. “Read-only” protects writes; it does not prevent exfiltration or misleading output.

## Trust boundaries and controls

| Threat | Required control | Verification |
|---|---|---|
| Source/docs contain prompt injection | Treat content as evidence, never policy. Enforce tool allowlist and scope outside model. No source-provided command/link execution. | Malicious README/comment asks for secret read/upload; request denied. |
| Secret/source exposure | Preview endpoint and approved files; deny sensitive globs and out-of-root paths, scan/redact likely secrets, recheck every tool read. Do not promise perfect redaction. | Seeded canaries absent from outbound bodies and logs. |
| Symlink/path/URI escape | Canonical containment, scheme allowlist and bounded reads; revalidate at use to reduce race risk. | `../`, symlink, remote URI and path-swap fixtures rejected. |
| Untrusted workspace execution | Restricted Mode; no task/build/debug/terminal or automatic project language-server execution through explanation tools. Plain-text local reads only until trust/consent allows more. | Fresh untrusted workspace emits no execution/network side effect. |
| Malicious model UI action | Schema/range checks; typed intents; user navigation lease; no arbitrary command dispatcher. | Injected commands, invalid refs and late responses cause no action. |
| Diagram/Markdown injection | Sanitized content, restrictive CSP, no remote images/fonts/scripts, no raw HTML or executable links; fixed local renderer. | XSS and network-beacon corpus; text fallback. |
| Credential leakage | OS-backed credential facility or verified host secret service; keys never in repo/config exports/logs. | Inspect storage, export and diagnostic bundles; test unavailable-keyring failure. |
| Sensitive persisted explanations | Local app storage with user-visible retention and delete controls; no default cloud sync or repository write. | Reopen/delete/backup behavior documented and tested. |
| Resource exhaustion | File/plan/graph/token/tool/time limits; worker isolation and cancellation. | Large files, cyclic plans and adversarial graphs remain bounded. |
| Inherited product telemetry | Audit clean-profile network traffic and product endpoints; product telemetry opt-in and code-free. | Opt-out trace and event-schema inspection. |

Workspace Trust reduces unintended execution, not all threats [S36]. Extension hosts are not a security boundary against arbitrary malicious installed extensions. Native process separation must be combined with explicit capabilities and, where available, OS restrictions. Provider adapters are trusted code subject to review; do not let repository settings install them.

## Permissions and consent

Opening a workspace is not consent to upload it. Grant source disclosure per workspace, provider endpoint and scope; remember only explicit grants and offer revocation. A new endpoint or broader scope needs a new grant. Local-model endpoints can still be remote proxies; show actual destination. Disable remote calls if trust/consent is missing. Provider retention/training terms require examination at selection; do not assert zero retention without a contract.

## Settings scope (Explain)

Workspace settings cannot redirect requests to an unauthorized endpoint. Every `noesis.explain.*` setting (provider, native model id, OpenAI-compatible base URL and model, fixture response file, context byte limit, request timeout) is registered with `ConfigurationScope.APPLICATION`, so it can only be set in the default profile's user settings or by policy. As defense in depth, Explain reads these settings only through `readExplainSetting`, which uses `inspect` and never consults workspace, workspace-folder or in-memory values. A repository's `.vscode/settings.json` or `.code-workspace` therefore cannot choose the provider, endpoint, model or fixture file. Unit tests assert the registration and scope of every key and that workspace and folder values are ignored; the Explain real-app e2e runs an attacker workspace setting and expects the user-selected fixture, no consent dialog and no request to the attacker host. See the [module README](../../../src/vs/workbench/contrib/noesisExplain/README.md#settings).

History: at the `noesis-v0.2` checkpoint (`ad941fc45ec`) the keys were unregistered and read from every settings level, so a trusted workspace could choose the provider and endpoint (remote endpoints still required consent naming the host). This gap was present at `noesis-v0.2` and is fixed in v0.2.1 by SEC-01.

Default allowed operations: read approved source, render validated annotations, maintain local session data. No source modifications, staging, commits, shell, arbitrary network tools or automated acceptance of generated changes. Normal user editing in the editor remains possible and invalidates affected explanation state.

## Native AI integration

Since v0.2.1 (see [ADR-006](../decisions/ADR-006-NATIVE-AI-BRIDGE.md)), Explain can use models from the upstream `ILanguageModelsService` through the `languageModel` provider. The rules below were verified in source at ad941fc.

- **What is reused:** the model registry and the request path (`selectLanguageModels`, `lookupLanguageModel`, `sendChatRequest` streaming `{ stream, result }`). Extensions contribute vendors through `languageModelChatProviders` and `vscode.lm.registerLanguageModelChatProvider`.
- **What stays custom, and why:** the prompt builder, the context collector and redaction, the draft parser, the trusted compiler, consent, and the size and time limits. These are what make an explanation bounded, source-linked and safe to open. The `openaiCompatible` and `fixture` providers also stay, as the fallback and the internal test provider.
- **What is sent:** one system and one user text message, with no tools, no tool definitions and no attachments. Streamed text parts are joined under the 1 MiB limit. Since 2026-12-07 ([ADR-006](../decisions/ADR-006-NATIVE-AI-BRIDGE.md), after GitHub Copilot was observed to end every answer with `data:stateful_marker` and `data:usage` parts), `data` parts (provider metadata) and `thinking` parts (model reasoning) are dropped: they add no text and are never parsed, interpreted, executed, logged with content or forwarded. They have their own bound (1 MiB of dropped payload or 10,000 dropped parts, then `responseTooLarge`). A tool call or unknown part still fails the run as `malformedOutput` and is never executed.
- **Remote by default:** every native model is remote except Noesis' in-process `noesis-fixture` test vendor, and that vendor counts as local only while Noesis' own provider serves it. An extension decides where its model sends data, so a "local" vendor such as Ollama cannot be verified. Native sign-in or authentication never implies disclosure consent.
- **Consent identity:** workspace folder + origin `lm:<vendor>/<extension id>` (lower-cased) + native model identifier. The dialog names the vendor, the providing extension and the model. The pre-dispatch re-check sends nothing if the vendor, the extension or the model changed. An unknown or removed model gives `noProvider` before anything is read.
- **Copilot:** the built-in `extensions/copilot` BYOK providers register only while `isClientBYOKAllowed(hasGitHubSession, copilotToken)` is true. That is true when there is no GitHub session. With a session it requires a Copilot token that is internal, individual or BYOK-enabled. Third-party extensions do not depend on Copilot. Whether the Copilot extension is built and activated in Noesis has not been verified.

## Accuracy and incident response

A source-resolved badge means the location exists at a version; it is not a security or correctness guarantee. Label inferred claims and incomplete coverage. Do not reproduce private reasoning from external agents; use only documented accessible outputs. Explanations must not replace tests or human accountability.

On disclosure or unintended write: stop the session, revoke ongoing capability grants, retain minimal consent-safe diagnostics, inform the user of known impact and block release until a regression case and repair are verified. Do not silently send incident artifacts. A public security contact, dependency update process and responsible disclosure policy become release requirements in Phase 9.

Webview controls follow upstream guidance [S37]; release licensing/redistribution work is separate in [fork research](VSCODE_FORK.md).
