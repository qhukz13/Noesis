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

Default allowed operations: read approved source, render validated annotations, maintain local session data. No source modifications, staging, commits, shell, arbitrary network tools or automated acceptance of generated changes. Normal user editing in the editor remains possible and invalidates affected explanation state.

## Accuracy and incident response

A source-resolved badge means the location exists at a version; it is not a security or correctness guarantee. Label inferred claims and incomplete coverage. Do not reproduce private reasoning from external agents; use only documented accessible outputs. Explanations must not replace tests or human accountability.

On disclosure or unintended write: stop the session, revoke ongoing capability grants, retain minimal consent-safe diagnostics, inform the user of known impact and block release until a regression case and repair are verified. Do not silently send incident artifacts. A public security contact, dependency update process and responsible disclosure policy become release requirements in Phase 9.

Webview controls follow upstream guidance [S37]; release licensing/redistribution work is separate in [fork research](VSCODE_FORK.md).
