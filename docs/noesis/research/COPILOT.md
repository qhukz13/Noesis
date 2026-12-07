# Copilot in Noesis (COP-01)

Authorized 2026-12-05. Source investigation by the worker; real-app activation results below were supplied by the orchestrator. The worker did not launch Noesis or sign in.

## Cause and fix

The observed missing entry in **Developer: Show Running Extensions** is explained by initial disablement, not a scanner exclusion. `src/vs/platform/environment/common/environmentService.ts:117` resolves the built-in directory to `extensions` beside the application output (unless explicitly overridden); `src/vs/platform/extensionManagement/node/extensionsScannerService.ts:33` passes it to the scanner. `src/vs/platform/extensionManagement/common/extensionsScannerService.ts:442` scans that directory and `:613` visits every child directory, including Copilot. The separate `:451` dev scan of `.build/builtInExtensions` supplements this with downloaded product entries; Copilot does not need an entry in `product.builtInExtensions`.

`src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts:162` runs a profile migration that disables the default Chat extension when chat setup is incomplete (also invoked when computing enablement after profile switches). Thus a fresh profile scans Copilot but prevents activation despite `extensions/copilot/package.json:80` declaring `onStartupFinished` and `:90` pointing to `dist/extension`. The fix skips this migration for gallery-free products such as Noesis. It does not enable extensions explicitly disabled by the user, bypass `chat.disableAIFeatures`, or change policy, trust or proposed-API checks. Existing profiles already disabled by the old migration need the explicit Enable step below.

No product or scanner change is required. Copilot is a system extension (`extensionsScannerService.ts:725`); built-ins retain their declared proposed APIs under `src/vs/workbench/services/extensions/common/extensionsProposedApi.ts:116`. No third-party exemption is added. Its manifest has no `extensionKind` restriction preventing desktop activation. `product.json:91` retains the upstream IDs and `:245` already lists Copilot Chat in `builtInExtensionsEnabledWithAutoUpdates`.

Setup does **not** unconditionally download Copilot: `src/vs/workbench/contrib/chat/browser/chatSetup/chatSetupController.ts:171` signs in before `:609` calls install. `src/vs/workbench/contrib/extensions/browser/extensionsWorkbenchService.ts:2833` finds the installed built-in and returns it for the existing product allowlist; `:2796` then enables it. No gallery lookup is needed on that path, so no setup patch is necessary.

Packaged builds already handle Copilot separately: `build/lib/extensions.ts:74` specifies its esbuild script, `:214` its packaged dependencies, and `:370` excludes it from the generic extension batch. This is not a runtime exclusion. `:595` packages it separately; `build/gulpfile.extensions.ts:285` exposes `compile-copilot-extension-build`, and `build/gulpfile.vscode.ts:637` includes that task in local product builds. `build/gulpfile.vscode.ts:170` takes `.build/extensions` into the product. The same enablement fix applies there provided the Copilot bundle was packaged; no build change is needed. A pipeline that skips that task must supply `.build/extensions/copilot` before packaging.

After activation, `extensions/copilot/src/extension/conversation/vscode-node/languageModelAccess.ts:279` registers vendor `copilot`; `src/vs/workbench/api/browser/mainThreadLanguageModels.ts:98` bridges registration into the native language model service. Loading the provider alone does not establish that an authenticated account has usable models.

## Founder sign-in and verification

1. Build the client and Copilot bundle, then launch with extensions enabled. The workspace must be trusted before Copilot activates: choose **Trust** in the Restricted Mode banner or open **Manage Workspace Trust** and trust the workspace if you trust its contents. For a profile previously used before this fix, open Extensions (`Ctrl+Shift+X`), search `@builtin copilot`, select **GitHub Copilot Chat**, and choose **Enable** if disabled. Reload if requested. Ensure **Chat: Disable AI Features** is off if you intend to use Copilot.
2. Open the **Accounts** menu and choose **Sign in to use GitHub Copilot...** (`chatSetupContributions.ts:380`). Choose GitHub in the setup flow and complete the browser authorization yourself; accept any Copilot plan/service terms only if you agree. No agent needs credentials or tokens.
3. If browser return fails, open User Settings (`Ctrl+,`), search `github-authentication.preferDeviceCodeFlow`, enable it, and retry sign-in. Follow the authentication extension's browser/device-code prompts. Do not copy credentials into logs or this document.
4. Open **Developer: Show Running Extensions** and confirm `GitHub.copilot-chat`. In the integrated native Noesis model picker, select a model from vendor `copilot`, then exercise Explain through provider `languageModel`, with its existing source-disclosure consent.

The dev authentication flow remains unverified. `product.json:37` uses `code-oss`; `extensions/github-authentication/src/common/env.ts:9` excludes that callback scheme from supported desktop clients. `extensions/github-authentication/src/flows.ts:212` disallows unsupported clients for the URL-handler flow, `:290` defines the local-server flow, and `:389` permits unsupported clients and no client secret for device code. `:617` filters flows by client, host and available configuration; `:655` honors the device-code preference. Source availability is not proof that OAuth callbacks, GitHub device authorization, entitlement, model discovery or real Explain requests succeed in this dev build.

## Validation and licensing

The orchestrator verified these real-app results with fresh profiles, a dev build and extensions enabled:

- Base `1b520cd`, trusted workspace (`--disable-workspace-trust`): GitHub Copilot was not running.
- Fix `0175cf37c45`, trusted workspace: **GitHub Copilot 0.77.0** was running, with activation taking approximately two seconds. This confirms the enablement fix is necessary for the observed case.
- Fix `0175cf37c45`, untrusted workspace (Restricted Mode): Copilot appeared under `@builtin` but was greyed out and not running. `extensions/copilot/package.json` declares no `capabilities.untrustedWorkspaces`; upstream Restricted Mode disablement is preserved.

Added regression coverage for gallery-free pre-setup enablement and explicit disablement; retained coverage of the gallery-backed profile migration. The worker checked the diff, but this worktree has no `node_modules`; typecheck, lint, transpile, unit and unit-browser are delegated to the orchestrator's runtime validation, not claimed as passed here. Dev real-app activation is verified as above; packaged output, sign-in, entitlement, model discovery and model responses remain unverified.

`extensions/copilot/LICENSE.txt:1` is MIT, copyright Microsoft; retain its copyright/permission notice and dependency notices. No Copilot source or legal notices were changed. The source license does not grant service entitlement: GitHub Copilot service terms and any subscription/free-plan agreement are the founder's to accept.
