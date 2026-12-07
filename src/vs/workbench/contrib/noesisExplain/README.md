# Explain with Noesis (`noesisExplain`)

v0.2 "Explain with Noesis": turn a selection and a question into a source-linked walkthrough.

## Status: wired

The whole pipeline is wired. `browser/noesisExplain.contribution.ts` registers the provider registry, `IExplainService` and `IExplainConsentService` (all `InstantiationType.Delayed`). It also imports the two contributions that do the rest: `common/providers/explainProviders.contribution.ts` registers the `openaiCompatible`, `fixture` and `languageModel` providers and the conditional `noesis-fixture` native vendor (`WorkbenchPhase.BlockRestore`), and `browser/ui/explainUi.contribution.ts` registers the commands and the editor context menu entry.

**No provider is configured by default.** `noesis.explain.provider` defaults to `none`. With `none` the service fails with `noProvider` before it reads anything. Noesis ships no credentials, API keys or default endpoints.

| File | Contents |
| --- | --- |
| `common/explain.ts` | Depths and budgets, request, progress, result, error and issue codes, setting keys and defaults, command ids, secret and consent keys |
| `common/explainSettings.ts` | `readExplainSetting`: the only reader of `noesis.explain.*` settings; ignores workspace, folder and in-memory values |
| `common/explainConfiguration.contribution.ts` | Registers every `noesis.explain.*` setting with `ConfigurationScope.APPLICATION` |
| `common/explainContext.ts` | `IExplainContext`: the disclosed file windows (`F1`, `F2`, …) |
| `common/explainContextCollector.ts` | Bounded, read-only collection of the context: exclusions, windows, budgets, redaction, content hash |
| `common/explainRedaction.ts` | Best-effort secret redaction (see [Known limitations of redaction](#known-limitations-of-best-effort-redaction)) |
| `common/explainPrompt.ts` | Builds the system and user prompt from the request and the context |
| `common/explainDraftPlan.ts` | Draft plan schema (the only thing a model may return) and the strict, pure `parseExplainDraftPlan` |
| `common/explainPlanCompiler.ts` | Draft + the same context → validated walkthrough plan JSON |
| `common/explainConsent.ts` | `IExplainConsentService` and the remembered-consent entries |
| `common/explainProvider.ts` | `IExplainModelProvider` (text in, text out), `IExplainPrompt`, `ExplainProviderError`, `IExplainProviderRegistry` |
| `common/explainProviderRegistry.ts` | The provider registry |
| `common/explainService.ts` | `IExplainService` (interface) |
| `common/providers/openAICompatibleProvider.ts` | `openaiCompatible`: Chat Completions over `IRequestService` |
| `common/providers/fixtureProvider.ts` | `fixture`: returns a file's content verbatim, no network |
| `common/providers/explainProviderLimits.ts` | `EXPLAIN_MAX_RESPONSE_BYTES` (1 MiB) |
| `common/providers/languageModelProvider.ts` | `languageModel`: bridge to the native `ILanguageModelsService` |
| `common/providers/nativeFixtureVendor.ts` | `noesis-fixture` native test vendor (registered only while the fixture file setting is set) |
| `common/providers/explainProviders.contribution.ts` | Registers the three providers and the native fixture vendor |
| `browser/explainServiceImpl.ts` | `ExplainService`: collect → consent → generate → parse → compile |
| `browser/explainConsentService.ts` | Consent dialog and remembered consent in profile storage |
| `browser/ui/explainUi.contribution.ts` | Commands, editor context menu entry, progress and error notifications |
| `browser/noesisExplain.contribution.ts` | Service registrations and the settings, providers and UI contribution imports |

`IWalkthroughService.openPlanFromText` (in `noesisWalkthrough`) opens the compiled plan in memory. It uses the same validator, limits and load generation as `openPlan`.

### Commands

| Command id | Title (category Noesis) | Notes |
| --- | --- | --- |
| `noesis.explain.explainSelection` | Explain with Noesis | Command Palette, and the editor context menu when the editor's file is in a workspace folder. Asks for an optional question (at most 2000 characters) and a depth (Overview, Standard, Deep), shows cancellable progress and opens the result as a walkthrough preview. |
| `noesis.explain.setApiKey` | Set API Key for Explain Provider | Password input. An empty value deletes the stored key. |
| `noesis.explain.revokeConsent` | Revoke Remote Disclosure Consent | Forgets every remembered consent. |
| `noesis.explain.selectModel` | Select Explain Model | Chooses the default native model (see [Choosing a model](#choosing-a-model)). The id is defined in `browser/ui/explainUi.contribution.ts` (`EXPLAIN_SELECT_MODEL_COMMAND_ID`). |

Only one explanation runs at a time. Starting another while one runs asks whether to keep or replace the running one; replacing cancels it.

## Settings

Every key, default and bound comes from `ExplainSettings` and `ExplainSettingDefaults` in `common/explain.ts`; the clamping is done by the code that reads the value. All of them are **application scoped**: set them in your user settings, not in a workspace (see below).

| Key | Default | Bounds and behaviour |
| --- | --- | --- |
| `noesis.explain.provider` | `none` | `none`, `openaiCompatible`, `fixture` or `languageModel`. A non-string value counts as `none`. An unknown id gives `noProvider`. A request with `modelId` uses `languageModel` whatever this says. |
| `noesis.explain.languageModel.id` | none (empty) | Required for `languageModel` unless the request has a `modelId`. A native model identifier as listed by `IExplainService.getLanguageModels`. |
| `noesis.explain.openaiCompatible.baseUrl` | none (empty) | Required for `openaiCompatible`. `http` or `https` only. Trailing `/` are removed; the request goes to `<baseUrl>/chat/completions`. An unparsable or ambiguous URL (whitespace, control characters, backslashes, a percent-encoded authority, a malformed port) gives `noProvider`. |
| `noesis.explain.openaiCompatible.model` | none (empty) | Required for `openaiCompatible`; sent as `model`. |
| `noesis.explain.fixture.responseFile` | none (empty) | Required for `fixture`. Absolute, or relative to the first workspace folder. |
| `noesis.explain.maxContextBytes` | 65536 (64 KiB) | Floored and clamped to 4096 (4 KiB) … 262144 (256 KiB). A non-number uses the default. It only lowers a depth's budget: the effective total is `min(depth budget, setting)`. |
| `noesis.explain.requestTimeoutMs` | 60000 (60 s) | Floored and clamped to 1000 … 600000 (10 min). A non-number uses the default. Exceeding it gives `timeout`. |

Depth budgets (`ExplainDepthBudgets`, UTF-8 bytes of disclosed text):

| Depth | Max steps | Max context | Max files | Max per file | Max output tokens |
| --- | --- | --- | --- | --- | --- |
| `overview` | 3 | 32 KiB | 4 | 16 KiB | 2048 |
| `standard` (default) | 5 | 64 KiB | 8 | 24 KiB | 4096 |
| `deep` | 8 | 128 KiB | 16 | 32 KiB | 8192 |

With the default `maxContextBytes` of 64 KiB, `deep` is capped at 64 KiB of context; raise the setting to use its full 128 KiB.

**The API key is not a setting.** It is stored only in `ISecretStorageService` under the key `noesis.explain.openaiCompatible.apiKey` (`EXPLAIN_API_KEY_SECRET`) and set or cleared with `noesis.explain.setApiKey`.

**Application scope is enforced (SEC-01, v0.2.1).** A workspace must never choose where its own source is sent, so:

- `common/explainConfiguration.contribution.ts` registers **every** key of `ExplainSettings` with `ConfigurationScope.APPLICATION`, with the types, enum, defaults and bounds above and localized descriptions (the `vs/workbench/contrib/noesisExplain` i18n entry). The keys appear in the Settings UI under **Noesis Explain**. Application settings can only be set in the default profile's user settings (or by policy); the configuration service ignores them in workspace (`.vscode/settings.json`, `.code-workspace`) and folder settings.
- Defense in depth: every reader goes through `readExplainSetting` (`common/explainSettings.ts`). It uses `IConfigurationService.inspect` and takes, in the configuration service's own order, the policy value, then the user value (remote, then local), then the application (default profile) value, then the registered default. It **never** uses `workspaceValue`, `workspaceFolderValue` or `memoryValue`, so even a scope regression or an unregistered key cannot be redirected by a repository.
- `test/common/explainSettings.test.ts` fails if any `ExplainSettings` key is unregistered, not application scoped, or has the wrong type, enum, default or bound, and proves for every key that workspace and folder values are ignored. The Explain e2e (scenario f) runs the real app with an attacker `.vscode/settings.json` and checks that the fixture is still used without consent.

At the `noesis-v0.2` checkpoint (`ad941fc45ec`) the keys were not registered and were read with `getValue`, so a trusted workspace's `.vscode/settings.json` could choose the provider and endpoint (remote endpoints still required consent naming the host). That gap is fixed by SEC-01 in v0.2.1.

## Provider setup

### `fixture`

For demos and e2e runs. It returns the content of `noesis.explain.fixture.responseFile` verbatim and ignores the prompt. It makes **no network calls**, is always local (no consent) and has no endpoint.

```jsonc
"noesis.explain.provider": "fixture",
"noesis.explain.fixture.responseFile": "fixtures/explain-response.json" // absolute, or relative to the first workspace folder
```

- The file is read with a 1 MiB limit (`EXPLAIN_MAX_RESPONSE_BYTES`); a larger file gives `responseTooLarge`.
- An empty setting, a missing or unreadable file, or a relative path with no workspace folder open gives `noProvider`.
- The content must still be a valid draft plan: it goes through the same parser and compiler as model output.

### `openaiCompatible`

Any server that implements the OpenAI Chat Completions API (for example a local model server or a hosted service).

```jsonc
"noesis.explain.provider": "openaiCompatible",
"noesis.explain.openaiCompatible.baseUrl": "http://127.0.0.1:11434/v1",
"noesis.explain.openaiCompatible.model": "<model name>"
```

Then, if the server needs a key, run **Noesis: Set API Key for Explain Provider**. Without a key the request is sent without an `Authorization` header.

- **Request:** `POST <baseUrl>/chat/completions` through `IRequestService` with `model`, a system and a user message, `max_tokens` from the depth budget, `temperature: 0` and `stream: false`. The answer is `choices[0].message.content`. `response_format` is not sent.
- **Local or remote:** the host is taken after the last `@` of the authority (as URL parsers do). `localhost`, `127.0.0.0/8` and `::1` (`[::1]`) are loopback and count as **local: no consent**. Every other host, including LAN addresses and look-alikes such as `127.0.0.1.example.com`, is **remote and needs consent** before anything is sent.
- **http and the API key:** `http` to a remote host is allowed (e.g. a LAN server), but the key is sent as `Authorization: Bearer …` **only over `https` or to a loopback host**. Over cleartext `http` to a remote host the request is sent without the key.
- **No redirects:** `followRedirects: 0`. A 3xx (or an opaque redirect reported as status 0) is an `httpStatus` failure, so the prompt is never re-sent to another host.
- **Exactly one request per explanation, no retries.** Right before dispatch the service compares the provider instance, its remoteness, and the endpoint **origin and model** with the state consent was given for. If any of these changed (e.g. while the consent dialog was open), nothing is sent and consent is evaluated again (at most three times, then `consentDenied`); only one request is ever made. The origin includes scheme, host and port (default ports are omitted). Paths are not distinguished.
- **Limits:** a response body over 1 MiB (checked against `Content-Length` and while reading) gives `responseTooLarge`. The timeout is `noesis.explain.requestTimeoutMs`.
- **Errors:** a non-2xx status gives `httpStatus`. At most 64 KiB of the error body is read; its `error.message` (if the body is JSON) is kept with control characters removed, the API key replaced by `[redacted]`, and cut to 200 characters. A best-effort prompt-echo filter drops the message if it contains one of the prompt's 24-character windows, sampled every 8 characters; shorter quotations, and some longer ones that match no sampled window exactly, can still appear in the message. Transport errors give `network` with at most a short error code, never the URL. The request service logs the host only (`logUrl: false`).

### `languageModel` (native models, v0.2.1)

Session-bound models with `targetChatSessionType` (including agent-host / Copilot CLI models) are excluded from Explain's model list and rejected before consent or a request.

This provider uses a model from the editor's own language model service (`ILanguageModelsService`), such as a model contributed by an extension. See [SECURITY](../../../../../docs/noesis/architecture/SECURITY.md#native-ai-integration) and [ADR-006](../../../../../docs/noesis/decisions/ADR-006-NATIVE-AI-BRIDGE.md).

```jsonc
"noesis.explain.provider": "languageModel",
"noesis.explain.languageModel.id": "<native model identifier>"
```

- **Choosing a model:** `IExplainService.getLanguageModels(token)` lists the selectable models: identifier, vendor, vendor display name, providing extension id, model name and whether the model is remote. Listing resolves the native model list, which may activate the extensions that provide models. `IExplainRequest.modelId` overrides the model for one explanation and selects this provider. Before anything is read, the configured or requested model is checked against the current model list. A model that is unknown, removed, not user-selectable or has no providing extension gives `noProvider`.
- **Request:** `sendChatRequest(modelId, undefined, [system, user], {}, token)`. It carries the same two text messages as `openaiCompatible`, with no tools and no other options. The depth's output token budget is not passed, because native options are provider-specific. Streamed text parts are joined. The 1 MiB limit (`EXPLAIN_MAX_RESPONSE_BYTES`, UTF-8) is checked while streaming. Cancellation or the timeout stops reading and cancels the native request. `data` parts (provider metadata, e.g. GitHub Copilot's `stateful_marker` and `usage`) and `thinking` parts (model reasoning) are dropped: they add no text and are never parsed, interpreted, executed, logged or forwarded. They do not count toward the text limit but have their own bound: more than 1 MiB of dropped payload or more than 10,000 dropped parts (`EXPLAIN_MAX_DROPPED_PARTS`) gives `responseTooLarge`. A tool call or any other part type gives `malformedOutput`; nothing is executed. See ADR-006 (2026-12-07). Provider error messages are not forwarded, because they can quote the request: failures are `requestFailed`, or `noProvider` if the model has disappeared. Only the provider error's class name is retained for diagnostic logging.
- **Local or remote:** **every native model is remote and needs consent**, except the `noesis-fixture` model while Noesis' own in-process vendor serves it. The consent dialog title names the vendor's display name. The dialog lists the vendor, the providing extension, the model name and identifier, and the files. Remembered consent is bound to the workspace folder, the origin `lm:<vendor>/<extension id>` (lower-cased) and the model identifier. The pre-dispatch check therefore catches a change of vendor, extension or model.
- **`noesis-fixture` vendor:** registered with `deltaLanguageModelChatProviderDescriptors` + `registerLanguageModelProvider` only while `noesis.explain.fixture.responseFile` is set. It is not registered if another party already owns the vendor. It offers one model, `noesis-fixture/explain`, and streams the fixture file in 4 chunks, checking cancellation between chunks. Use it to exercise the native path without credentials:

  ```jsonc
  "noesis.explain.provider": "languageModel",
  "noesis.explain.languageModel.id": "noesis-fixture/explain",
  "noesis.explain.fixture.responseFile": "fixtures/explain-response.json"
  ```

#### Choosing a model

- **Default model:** run **Noesis: Select Explain Model**. It lists `getLanguageModels()` in a quick pick: the model name, the vendor, and the providing extension with "Remote: Noesis asks before sending code" or "Local test model". The current default is marked and preselected. Accepting writes `noesis.explain.languageModel.id` and sets `noesis.explain.provider` to `languageModel`, both in **user** settings (`ConfigurationTarget.USER`, never the workspace). Escape changes nothing. If no model is available, a notification explains that models come from installed extensions (installed manually from a VSIX) and that the `fixture` and `openaiCompatible` providers remain available.
- **Per explanation:** when the provider is `languageModel` and more than one model is available, **Explain with Noesis** adds a step after the depth. Its first, preselected item is "Use default model (<name>)"; choosing another model sets `IExplainRequest.modelId` for that explanation only and writes no settings. Escape cancels the explanation.
- **Loading models:** extension activation can take time. Cancel the loading notification to stop either flow without changing settings or starting an explanation.
- **Unknown or removed model:** the `noProvider` notification shows the service's explanation and additionally offers **Select Model** when the provider is `languageModel` or the request had a `modelId`.
- **Request failure:** `requestFailed` keeps its own message and also offers **Select Model** for native-model requests. Model selection reads user-controlled settings through `readExplainSetting`, ignoring workspace, folder and in-memory overrides.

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

The collector discloses `F1`, the selection (or cursor line) plus 15, 30 or 60 surrounding lines by depth, and `F2…`, the heads (at most 80, 150 or 300 lines) of files named by relative imports **inside the disclosed F1 window** (JS/TS `import … from './x'`, `import('./x')`, `require('./x')`, Python `from .x import`), resolved lexically below the workspace folder. An open, possibly unsaved, editor buffer is preferred over the file on disk.

## Trust boundary

**Model output is untrusted data.** It is never executed, interpreted as instructions or used to choose files, commands or URIs. Text in it that looks like instructions (prompt injection) is shown as text and nothing else.

The draft can only name a context file id (`F1`) and 1-based inclusive line numbers, as shown in the line-numbered context, plus titles and claim text. It has **no fields** for hashes, ranges, step ids, URIs, paths, workspace roots, commands or the `next` chain. Unknown properties are rejected. The parser checks types, lengths, counts, positive integer lines, `startLine <= endLine` and the total input size. Its only leniency is surrounding whitespace and one enclosing markdown code fence.

**Trusted code (the compiler)** produces everything else:

- It maps each file id and its lines to the **same snapshot that was sent** (`IExplainContext.files`). It never re-reads the file. A file id that is not in the context is `unknownFile`. Lines outside the disclosed window are `lineOutOfRange`.
- It checks each `quote` against the disclosed text of the cited lines and drops claims that do not match (`quoteMismatch`).
- It computes the walkthrough `contentHash` (SHA-256, taken at collection from the snapshot the window came from) and the zero-based UTF-16 ranges from the unredacted window.
- It assigns step ids and the `next` chain in draft order, uses root `"."` for the request's workspace folder and keeps at most the depth's `maxSteps` (`tooManySteps`).
- It drops invalid items and reports them as `IExplainIssue`s. If no step survives, the result is `noValidSteps`.
- It runs `validateWalkthroughPlan` on the result. `openPlanFromText` validates the plan again. Each step's anchors are re-verified against the live document at playback, so an edit after the explanation makes the step stale instead of showing a wrong range.

A verified location shows where a claim points. It does not prove the claim is correct. `inference` claims stay labelled as inferences, and the UI says that source matching does not verify the explanation.

## Disclosure and consent

- **What is sent** (`common/explainPrompt.ts`): a fixed system message (role, trust rules, draft schema; no workspace content) and a user message with
  - the user's **question**, verbatim as a JSON string (trimmed, cut to 2000 characters; `Explain the selected code.` if empty);
  - the depth and its step maximum, the selection's line range in `F1`, and the list of file ids;
  - for each context file: its id, its **workspace-relative path** and line window, and its line-numbered, redacted text.

  **The question is not redacted** and is not counted in the context byte budget, and it is not shown in the consent dialog: do not paste secrets into it. Only the file windows are bounded by the depth budget and `noesis.explain.maxContextBytes`, exclude sensitive files and are redacted (best effort).
- **The consent dialog shows** the full origin, the model, each file's id, relative path, line range and bytes, the total bytes and redaction count, and a note that redaction is best effort. It does **not** show the question, the per-file redaction counts or the exclusions. The full disclosure summary (files, line windows, bytes, per-file and total redaction counts, and exclusion counts by reason, with no content) is returned with the result (`IExplainResult.disclosure`) and in progress events from `awaitingConsent` on.
- **Excluded without reading their content:** paths matched by `files.exclude` (including `when` sibling clauses and excluded ancestor folders); any `.git` or `node_modules` segment; file names starting with `.env` or `id_`, ending in `.pem` or `.key`, or containing `secret` or `credential`; symbolic links; paths outside the workspace folder.
- **Size limit (2 MiB), checked differently per source:** an open editor buffer is preferred over the file on disk, so its size decides. For a file with **no open buffer**, the stat size is checked before reading and a file over 2 MiB is not read (the read itself is also limited to 2 MiB). For an **open buffer**, the text is read from the model first and then excluded (`tooLarge`) if its UTF-8 size is over 2 MiB; such text is read but not disclosed. Binary content (a NUL byte, or invalid UTF-8 in a file read from disk) is likewise excluded after reading. If the selected file itself is excluded the result is `contextEmpty`.
- A provider is **remote** unless its endpoint host is loopback (`localhost`, `127.0.0.0/8`, `::1`); `fixture` is always local. Native models (`languageModel`) are always remote, except Noesis' own `noesis-fixture` model. Before anything is sent to a remote provider the user must confirm a dialog ("Send code to <host>?") that lists the full origin, the model, the files with line ranges and bytes, the totals, and a note that redaction is best effort. The choices are **Send once**, **Always for this workspace** and **Cancel**. Cancelling gives `consentDenied`, and nothing is sent.
- **Always for this workspace** remembers the consent for one workspace folder, one endpoint origin (scheme, host, port) and one model, in profile storage for this machine only (`noesis.explain.remoteConsent`, `StorageScope.PROFILE`, `StorageTarget.MACHINE`; never per workspace, never synced). A change of any of the three asks again. Default ports are omitted from the normalised origin. Paths are still not distinguished. Old host-only entries are ignored, requiring consent again, and the next save rewrites the list in the new format. `noesis.explain.revokeConsent` forgets every remembered consent.
- The provider and endpoint state (provider instance, remoteness, origin and model) is read again after collection and checked again synchronously right before the request; a change of any of these re-evaluates consent. Paths are not part of this check.

## Secrets

The API key lives **only** in `ISecretStorageService`, under `noesis.explain.openaiCompatible.apiKey`, and is set with `noesis.explain.setApiKey`. It is never stored in settings. It is not written to plans or logs, and it is replaced by `[redacted]` in a provider's error message before that message is shown.

## Known limitations of best-effort redaction

`common/explainRedaction.ts` runs on every disclosed file after the name-based exclusions. It is a heuristic, **not** a guarantee. **Treat the consent dialog as the real control**: read which files and lines are about to be sent before you send them to a remote provider. Redaction preserves the line count; each redacted range becomes `[REDACTED]`.

**Covered:**

- **Private-key PEM blocks:** `-----BEGIN … PRIVATE KEY-----` … `-----END … PRIVATE KEY-----` (including `RSA`, `EC`, `OPENSSH`, `ENCRYPTED` and `PGP PRIVATE KEY BLOCK`). Multiline blocks are hidden line by line up to the END marker; several blocks on one line (e.g. in a string with `\n` escapes) are each redacted. A standalone BEGIN marker (outside any string) without an END hides everything to the end of the file. A BEGIN marker inside a string that is open at the end of its line is handled by the open-string rule below instead: hiding stops at the string's closing delimiter, even if no END marker follows.
- **Token prefixes** (on a word boundary):
  - `sk-` + at least 20 characters (OpenAI-style, including `sk-proj-` and `sk-ant-`);
  - GitHub `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` + at least 20, and `github_pat_` + at least 20;
  - AWS access key ids `AKIA` / `ASIA` + 16 upper-case letters or digits;
  - Slack `xoxa-`, `xoxb-`, `xoxp-`, `xoxo-`, `xoxs-`, `xoxr-` + at least 10;
  - Google API keys `AIza` + 35.
- **Secret-named assignments:** a name containing `password`, `passwd`, `secret`, `token` or `api_key` / `api-key` / `apikey` (case-insensitive, with any prefix or suffix such as `DB_PASSWORD` or `tokenValue`, and an optionally quoted key as in JSON), followed by `=`, `:` or `:=` (an optional type annotation such as `secret: string = …` is skipped), followed directly by a **quoted string**. The whole value is replaced, whatever it contains. Quotes may be `"`, `'`, `` ` `` (template strings) or triple `"""` / `'''`; escaped quotes and other quote kinds inside the value belong to it.
- **Multiline secret strings:** a secret-named value whose string is not closed on its line is hidden to the end of that line, on every following line, and up to the closing delimiter of the same kind.
- **Fail-closed open-string rule:** a string that is still open at the end of a line becomes secret if it is secret-named or contains a BEGIN marker (also when the marker appears on a later line of a string opened by a non-secret line). Hiding ends at the string's closing delimiter; only if that delimiter never comes is everything to the end of the file hidden.

**Not covered (examples, not an exhaustive list):**

- Secrets without a recognised name or prefix: bare values, `const k = "…"`, secrets in comments, URLs with embedded credentials (`https://user:pass@host`), connection strings, JWTs, AWS secret access keys, and most other providers' formats (e.g. Stripe's `sk_live_…`, which uses an underscore, and Azure keys).
- Other secret names: `auth`, `credential`, `private_key`, `access_key`, `pwd`, `bearer` and so on, unless the name also contains one of the keywords above.
- Unquoted values: `.properties`, YAML `password: hunter2`, shell `PASSWORD=hunter2`, INI and similar.
- Values that do not start with a quote right after the operator: Python `f"…"`, `r"…"`, `b"…"`, function calls, concatenations (`"ab" + "cd"`) or values split across variables.
- Encodings: base64, hex, URL-encoding, escapes or any other transformation of a secret.
- Assignments whose whitespace around the operator or type annotation exceeds 64 characters, and private-key markers that are not exactly in the `-----BEGIN … PRIVATE KEY-----` form.
- Sensitive files whose names are not in the exclusion list (e.g. `.npmrc`, `.netrc`, `*.p12`, `*.pfx`, kubeconfig) unless `files.exclude` covers them.

The redaction count in the disclosure summary shows how many ranges were hidden, not whether any secret was missed.

## Read-only

The explanation path reads documents and workspace files and nothing else. It runs no shell commands and no git. It writes no files and performs no edits. It executes no editor commands or tools. Providers receive text and return text, with no tools. The compiled plan is opened in memory with `openPlanFromText`; it is not written to disk. Remembered consent and the API key are written only by the user's explicit choice in the consent dialog or the Set API Key command.

## Testing

| Location | Runner | Covers |
| --- | --- | --- |
| `test/common/**` | Node unit tests (also run in Electron) | Settings registration and application scope (`explainSettings.test.ts`), draft parser, provider registry, providers including the native bridge and fixture vendor against a real `LanguageModelsService` (`test/common/providers/`), collector, compiler, prompt and redaction (`test/common/core/`) |
| `test/browser/**` | Electron renderer tests | Service and consent service, native model end to end (`test/browser/core/`), UI (`test/browser/ui/`) |

The orchestrator validates this module with its own helper, which lives outside this repository (orchestrator tooling):

```bash
noesis-check.sh typecheck lint transpile unit unit-browser
```

Without the helper, the runners from [TESTING](../../../../../docs/noesis/development/TESTING.md) apply with a `noesisExplain` glob, e.g. `--runGlob '**/noesisExplain/test/{common,node}/**/*.test.js'` for Node and `--runGlob '**/noesisExplain/test/browser/**/*.test.js'` for `./scripts/test.sh`.
