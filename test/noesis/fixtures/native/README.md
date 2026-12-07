<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. -->
# Native Explain e2e fixtures (NA-05)

Used only by [`test/noesis/e2e/native.e2e.mjs`](../../e2e/native.e2e.mjs). See the [e2e README](../../e2e/README.md#native-languagemodel-end-to-end-verification-na-05) for the scenarios.

## `lm-vendor-extension/`

A minimal test extension, plain CommonJS JavaScript with no build step and no dependencies. It uses only the finalized `vscode.lm` API (`src/vscode-dts/vscode.d.ts`) and declares no `enabledApiProposals`. The harness loads it with `--extensionDevelopmentPath` next to `--disable-extensions`: extensions under development are never disabled (`filterEnabledExtensions` in `src/vs/workbench/services/extensions/common/abstractExtensionService.ts`), every other installed extension stays disabled, and the portable profile's extensions directory is empty.

- **Identity:** extension `noesis-e2e.lm-vendor-extension`; it contributes `languageModelChatProviders` vendor `noesis-e2e` (display name "Noesis E2E Vendor") and registers it with `vscode.lm.registerLanguageModelChatProvider`. It offers one model, id `explain` (native identifier `noesis-e2e/explain`), named "Noesis E2E Model", with no tool calling.
- **Answer:** the content of the file in `NOESIS_E2E_LM_RESPONSE` (the harness passes `../explain/order-flow.draft.json`, the same draft as Explain e2e scenario a). It is streamed as four text parts; the last two are followed directly by two `LanguageModelDataPart`s, `stateful_marker` and a usage-like JSON part (`usage`), mirroring the final GitHub Copilot chunk `text,text,data:stateful_marker,data:usage` recorded in ADR-006. **No thinking part is sent:** `LanguageModelThinkingPart` is proposed API, not finalized, so dropping thinking parts stays covered by unit tests only.
- **Modes** (`NOESIS_E2E_LM_MODE`): `answer` (default) as above; `hang` sends one partial text part and then waits for cancellation, at most 90 s.
- **Record** (`NOESIS_E2E_LM_RECORD`, a path in the harness `--out` directory): JSON with counts and flags only, never message content: activation, model-info and chat request counts, completed requests, for the last request the message count, roles, content part kinds and whether tools were offered, the number of text and data parts sent, whether cancellation was observed and whether `hang` timed out.

The extension never opens a network connection. It reads only the response file and writes only the record file. It is not packaged or shipped.
