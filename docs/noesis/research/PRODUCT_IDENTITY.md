# BR-01 — Product identity audit (v0.2.2 "Product Identity")

Authorized by founder decision 2026-12-07 ("Noesis v0.2.2: Product Identity"). This is the **analysis step only**: no source, `product.json` or asset changes; no builds were run. Source audit of the checkout on branch `orch/t-99cc5aa2-br-01-product-identity-audit-classify-ev` (base `8329deb4e66`). Citations are repository-relative `path:line`. Statements about Electron/Chromium, GitHub or Microsoft VS Code behaviour that cannot be read from this checkout are marked **(external, unverified)**. This builds on [EXTENSIONS_AND_PRODUCT](EXTENSIONS_AND_PRODUCT.md) §5 and [COPILOT](COPILOT.md).

**Classification key**

| Class | Meaning |
| --- | --- |
| **1 SAFE** | Visual branding. No observed consumer uses the value as an identity, key, path or compatibility input. |
| **2 COMPAT** | Product identity change. Moves files, changes an OS registration or is visible to extensions or services. Needs the named compatibility tests. |
| **3 RISKY** | Can break authentication, extensions, the native AI path or existing user data. Preserve the value, or change it only through a dedicated, tested step with explicit approval. |

## 1. How the product configuration is resolved

- **Source of truth:** `product.json:1`–250 and `package.json:2`–3 (`name: code-oss-dev`, `version: 1.149.0`).
- **Dev launch (`scripts/code.sh`)**
  - `code.sh:41` sets `VSCODE_DEV=1`.
  - `src/vs/platform/product/common/product.ts:44`–50 then appends ` Dev` to `nameShort` and `nameLong`, and `-dev` to `dataFolderName` and `serverDataFolderName`. `sharedDataFolderName` is **not** suffixed.
  - `version` comes from `package.json` (`product.ts:56`–59).
- **Packaged build:** `build/gulpfile.vscode.ts:201`–211 stamps `commit`, `date`, `version` (plus `-<quality>` if a non-stable quality is set, `:178`–183) and `copilotVersions` into the shipped `product.json`. It also rewrites the app `package.json` `name` to `nameShort` (`:185`–186) and, on Linux, `desktopName` to `<applicationName>.desktop` (`:188`–190).
- **Web fallback:** hard-coded defaults in `product.ts:79`–105 (web only; not used by the desktop app).
- **Noesis code has no product-identity dependency.**
  - `src/vs/workbench/contrib/noesisExplain` and `noesisWalkthrough` do not import `IProductService` or `product.js`. They do not read `appName` or `uriScheme` either. The only hit is a test mock: `noesisExplain/test/common/providers/languageModelTestUtils.ts:41`.
  - The native bridge keys consent on `lm:<vendor>/<extensionId>` (`noesisExplain/common/providers/languageModelProvider.ts:32`–33). It uses no product name.

## 2. Identifier inventory

| # | Identifier | Current value | Defined | Important consumers | Class |
| --- | --- | --- | --- | --- | --- |
| 1 | `nameLong` | `Code - OSS` (dev: `Code - OSS Dev`) | `product.json:3`, dev suffix `product.ts:47` | **Window title** `${appName}`: `windowTitle.ts:418`, fallback `:251`, `:276`.<br>**About** title: `platform/dialogs/electron-browser/dialog.ts:49`, `workbench/browser/parts/dialogs/dialog.ts:70`.<br>**Menu** "About {0}": `menubar.ts:412`.<br>**`vscode.env.appName`**: `localProcessExtensionHost.ts:532` → `extHost.api.impl.ts:434`.<br>**Linux packaging**: `.desktop` `Name=`, AppStream `<name>` and MIME comment (`gulpfile.vscode.linux.ts:55`, `:64`, `:70`).<br>**Electron/platform names**: `productAppName` (`build/lib/electron.ts:159`), macOS URL-type name (`:248`), Windows `FileDescription`/`ProductName` (`gulpfile.vscode.ts:542`, `:547`).<br>**Other text**: CLI help `cli.ts:95`, telemetry setting text `telemetryService.ts:293`, MCP User-Agent `extHostMcp.ts:900`.<br>**Extensions**: see §3. | **2** |
| 2 | `nameShort` | `Code - OSS` (dev: `Code - OSS Dev`) | `product.json:2`, dev `product.ts:46` | **Packaged user-data dir**: `src/mainImpl.ts:60` → `userDataPath.ts:79`–105, giving `~/.config/Code - OSS`. Dev ignores it (`userDataPath.ts:47`–48 forces `code-oss-dev`).<br>**Electron app name** via package.json `name` (`gulpfile.vscode.ts:185`, `build/lib/electron.ts:274`), which also names the OS keyring "Safe Storage" entry **(external, unverified)**.<br>**Crash reporter** `productName`: `mainImpl.ts:565`.<br>**macOS executable**: `electron.ts:162`, `scripts/code.sh:21`.<br>**Windows**: VisualElements and AppX exe names (`gulpfile.vscode.ts:430`, `:459`).<br>**Server registry path**: `serverServices.ts:312`.<br>**Agent-host label mapping**: `missionControlHost.ts:276`–278 maps exactly `Code - OSS` / `Code - OSS Dev` to `VS Code OSS`. | **3** (packaged data + keyring) |
| 3 | `applicationName` (executable) | `code-oss` | `product.json:4` | **Linux binary**: `.build/electron/code-oss` (`electron.ts:253`), launched by `scripts/code.sh:24`–25, which all Noesis e2e harnesses use (`test/noesis/e2e/native.e2e.mjs:223`).<br>**deb/rpm**: install path `/usr/share/code-oss/code-oss`, plus completion and MIME file names (`gulpfile.vscode.linux.ts:43`, `:59`, `:72`, `:79`, `:83`, `:224`).<br>**bin wrapper**: `gulpfile.vscode.ts:466`–469.<br>**Linux package.json** `desktopName`: `gulpfile.vscode.ts:189`.<br>**CLI messages**: `cli.ts:94`, `:263`.<br>**GitHub `X-Client-Application`** = `code-oss/<version>`: `platform/github/common/githubRequestMetadata.ts:23`–31.<br>**Snap**: desktop name `gulpfile.vscode.linux.ts:293`. | **2** |
| 4 | Window title template | `${dirty}${activeEditorShort}…${profileName}${separator}${appName}` | `windowTitle.ts:47`; setting `window.title` `workbench.contribution.ts:933` | User setting can override; `appName` = `nameLong` (`windowTitle.ts:418`). The e2e harness only reads `document.title` (`native.e2e.mjs:388`). | **1** (via `nameLong`) |
| 5 | About dialog | Title `nameLong`. Body lines: `Version` (`productService.version` + setup target), `Commit`, `Date`, `Electron`, `ElectronBuildId`, `Chromium`, `Node.js`, `V8` (`process.versions`), `@github/copilot` and `@microsoft/copilot-sdk` (`copilotVersions`), `OS`. | `dialog.ts:17`–53 (native); web `workbench/browser/parts/dialogs/dialog.ts:55`–70; remote lines `workbench/common/dialogs.ts:15`–47; native box `electron-browser/parts/dialogs/dialogHandler.ts:78` | `copilotVersions` comes from the build stamp (`gulpfile.vscode.ts:208`) or, in dev, from `package.json` (`product.ts:62`–66). Commit and date are `Unknown` in dev. See §5 for adding Noesis lines. | **1** (text only; do **not** repurpose `version`) |
| 6 | `version` / `date` / `commit` | `1.149.0` (from `package.json:3`); stamped at build | `package.json:3`; `gulpfile.vscode.ts:203`–207 | **Engine check** `engines.vscode`: `extensionManagementService.ts:133`, `:153`.<br>**`vscode.version`**: `localProcessExtensionHost.ts:524`–527 → `extHost.api.impl.ts:2037`.<br>**Copilot `Editor-Version: vscode/<version>`**: `extensions/copilot/src/platform/env/vscode/envServiceImpl.ts:107`, `env/common/envService.ts:151`.<br>**GitHub client metadata**: `githubRequestMetadata.ts:30`.<br>**Copilot reads `commit`/`date`** from `appRoot/product.json`: `copilot/.../loggingActions.ts:80`, `:651`; `microsoftExperimentationService.ts:59`.<br>**Copilot requires `^1.149.0`**: `extensions/copilot/package.json:25`. | **3** — preserve |
| 7 | App icon assets | **Linux**: `resources/linux/code.png` (1024² PNG), `resources/linux/rpm/code.xpm` (1024² XPM).<br>**macOS**: `resources/darwin/code.icns`, plus 28 file-type `.icns`.<br>**Windows**: `resources/win32/code.ico` (16/32 px), `code_70x70.png`, `code_150x150.png`, `sessions.ico`, file-type `.ico`, `inno-*.bmp`.<br>**Web/server**: `resources/server/code-192.png`, `code-512.png`, `favicon.ico`.<br>**In-workbench logo**: `src/vs/workbench/browser/media/code-icon.svg`; editor watermark `letterpress-{light,dark,hcLight,hcDark}.svg`. | files | **Dev launch and tarball window icon on Linux**: always `appRoot/resources/linux/code.png` (`platform/windows/electron-main/windows.ts:233`–234), packaged at `gulpfile.vscode.ts:352`.<br>**deb/rpm/snap**: `code.png` is installed as `pixmaps/<linuxIconName>.png` (`gulpfile.vscode.linux.ts:74`–75, `:195`–196, `:300`–301); rpm `.xpm` (`:227`).<br>**macOS**: `electron.ts:163`. **Windows**: `electron.ts:254`; dev only `windows.ts:237`.<br>**`code-icon.svg`**: titlebar, banner, getting started, update tooltip, walkthrough (`titlebarpart.css:330`, `bannerpart.css:33`, `gettingStarted.css:9`, `updateTooltip.css:42`, `walkThroughPart.css:116`). | **1** (replace file contents, keep file names) |
| 8 | Linux `.desktop` template | `Name=@@NAME_LONG@@`, `Comment=Code Editing. Redefined.`, `Icon=@@ICON@@`, `StartupWMClass=@@DESKTOP_NAME@@`, `MimeType=application/x-@@NAME@@-workspace`, `Keywords=vscode;`. URL handler: `MimeType=x-scheme-handler/@@URLPROTOCOL@@`. | `resources/linux/code.desktop:1`–28, `code-url-handler.desktop:1`–12 | Filled only by the deb/rpm/snap tasks (`gulpfile.vscode.linux.ts:48`–61, `:169`–182, `:283`–297). **Neither the dev launch nor the `VSCode-linux-x64` tarball installs any `.desktop` file.** | **1** text; **2** `StartupWMClass` / `MimeType` |
| 9 | `linuxDesktopName` (WM class / Wayland app id) | `com.visualstudio.CodeOSS` | `product.json:31` | **Runtime**: `app.setDesktopName()` is called only if `/usr/share/applications/<linuxDesktopName>.desktop` exists, or under Snap (`mainImpl.ts:70`–78). Otherwise Electron's default class applies **(external, unverified; derived from the app name)**.<br>**Packaging**: `.desktop` file names and `StartupWMClass` (`gulpfile.vscode.linux.ts:25`, `:49`, `:57`); AppStream id (`:65`–67). | **2** |
| 10 | `linuxIconName` | `code-oss` | `product.json:32` | `Icon=` and pixmap filename (`gulpfile.vscode.linux.ts:60`, `:75`); snap (`:296`). No runtime consumer. | **1** (must match the shipped pixmap) |
| 11 | AppStream metainfo | `<url>`: code.visualstudio.com; summary and description: "Visual Studio Code …"; screenshot from code.visualstudio.com | `resources/linux/code.appdata.xml:1`–18 | Installed as `usr/share/appdata/<linuxDesktopName>.appdata.xml` (`gulpfile.vscode.linux.ts:63`–67). | **1** (id part via `linuxDesktopName` is **2**) |
| 12 | `dataFolderName` | `.vscode-oss` (dev `.vscode-oss-dev`) | `product.json:5`, `product.ts:48` | **Extensions dir** `~/<dataFolderName>/extensions`: `environmentService.ts:153`.<br>**`argv.json`** (holds `password-store` and crash-reporter id): `:107`.<br>**`policy.json`**: `:280`.<br>**Agent sandbox temp**: `agentHostSandboxEngine.ts:88`.<br>**Windows copilot shim**: `gulpfile.vscode.ts:439`. | **3** (data split, see §4) |
| 13 | User-data dir | Packaged `~/.config/Code - OSS`; **dev `~/.config/code-oss-dev`** (hard-coded) | `userDataPath.ts:44`–105 | Precedence: `VSCODE_PORTABLE` → `VSCODE_APPDATA` → `--user-data-dir` → platform default (`userDataPath.ts:51`–72). Holds settings, `globalStorage` (incl. encrypted secrets), workspaceStorage, History, Backups and logs. | **3** |
| 14 | `sharedDataFolderName` | `.vscode-oss-shared` (no dev suffix) | `product.json:6` | `appSharedDataHome`: `environmentService.ts:168`. Already created by dev runs (`docs/noesis/development/BUILD.md:97`). | **2** |
| 15 | Extensions dir | `~/.vscode-oss[-dev]/extensions` | `environmentService.ts:136`–154 | Override order: `--extensions-dir` → `VSCODE_EXTENSIONS` → portable. Builtins (incl. Copilot) live in the app, not here (`:117`–124). | **3** (via 12) |
| 16 | `urlProtocol` | `code-oss` | `product.json:37` | **`vscode.env.uriScheme`**: `localProcessExtensionHost.ts:534` → `extHost.api.impl.ts:437`, `asExternalUri` `:481`.<br>**URL service**: `urlService.ts:46`; workbench `services/url/electron-browser/urlService.ts:58`.<br>**OS registration**: Windows `electronUrlListener.ts:57`; macOS `electron.ts:246`–250; Linux only through the deb/rpm URL-handler `.desktop` (`electronUrlListener.ts:25`).<br>**Copilot upgrade redirect**: `chatSetup.ts:139`–140, `chatSetupContributions.ts:740`.<br>**Agent-session deep links**: `app.ts:1098`–1117. Profile links: `userDataProfile.ts:78`.<br>**GitHub/Microsoft auth callbacks**: §3.3. | **3** |
| 17 | `darwinBundleIdentifier` (+ profile UUIDs) | `com.visualstudio.code.oss` | `product.json:28`–30 | `electron.ts:164`; policy profiles `build/lib/policies/render.ts:228`. Not built by Noesis (Linux only). | **2** (defer) |
| 18 | Windows ids | `win32MutexName` `vscodeoss`, `win32AppUserModelId` `Microsoft.CodeOSS`, four AppId GUIDs, `win32DirName`, `win32NameVersion`, `win32RegValueName`, `win32ShellNameShort`, tunnel mutexes | `product.json:7`, `:17`–27 | Mutex: `app.ts:1823`–1827, `main.ts:561`–566. AUMID: `app.ts:716`. Installer: `build/gulpfile.vscode.win32.ts:67`–103. AppX: `gulpfile.vscode.ts:454`–458. Not built by Noesis. | **2** (defer; new GUIDs if ever built) |
| 19 | `serverApplicationName` / `serverDataFolderName` | `code-server-oss` / `.vscode-server-oss` (dev `-dev`) | `product.json:14`–15, `product.ts:49` | Remote data dir `server.main.ts:41`; server bin names `gulpfile.reh.ts:410`, `:427`; dev containers `devContainerAgentHostService.ts:486`, `:873`. | **2** (unused today) |
| 20 | `tunnelApplicationName` | `code-tunnel-oss` | `product.json:16` | `code tunnel` subcommand `cli.ts:56`–80. The Rust CLI takes its names from build-time env (`cli/src/constants.rs:57`–80, `:105`) and is not built here. | **2** (unused) |
| 21 | Distribution metadata | `licenseName` MIT, `licenseUrl` / `serverLicenseUrl` → microsoft/vscode `LICENSE.txt`, `licenseFileName`, `reportIssueUrl` → microsoft/vscode issues. **Absent**: `documentationUrl`, `releaseNotesUrl`, `quality`, `updateUrl`. | `product.json:8`–10, `:33`–34 | License action `helpActions.ts:268`; issue reporter `issueService.ts:56`, `:73`, `:157` (also used for builtin-extension issues); docs `helpActions.ts:149`; release notes `update.ts:55`, `:192`; `quality` gates proposed API and many defaults (`agentHostStarter.config.contribution.ts:158`–491, `extensionsProposedApi.ts:37`). AppStream `@@LICENSE@@` (`gulpfile.vscode.linux.ts:66`). | `reportIssueUrl` **1**; license fields **preserve**; `releaseNotesUrl` and `quality` **2** (keep absent) |
| 22 | `appHost` / `agentsTelemetryAppName` | `desktop`; sessions window `agents` | `product.json:38` | `localProcessExtensionHost.ts:533` → `vscode.env.appHost` (`extHost.api.impl.ts:436`). Used in GitHub-auth User-Agent (`githubServer.ts:269`). | **3** — preserve |
| 23 | Telemetry / crash | No `enableTelemetry`, `aiConfig`, `crashReporter`, `appCenter` | (absent) | Telemetry off without `enableTelemetry` (`telemetryUtils.ts:101`). Crash reporter is local only; `companyName` falls back to `Microsoft` (`mainImpl.ts:565`–575). | **preserve absent** |
| 24 | Build artifacts | `package.json` name `code-oss-dev`; gulp tasks `vscode-linux-x64[-min][-ci]`; output `../VSCode-linux-x64`; deb dir `<applicationName>-<arch>`; server `vscode-reh-*` | `package.json:2`; `gulpfile.vscode.ts:604`, `:620`; `gulpfile.vscode.linux.ts:41`, `:43`, `:337`–357; `gulpfile.reh.ts:543` | `package.json` `name` is the **dev Electron app name** (keyring, **external, unverified**). Folder and task names are build-internal. | **1** in principle, but **preserve** (upstream build files; merge cost) |
| 25 | Electron metadata | `companyName: 'Microsoft Corporation'`, `copyright: 'Copyright (C) 2026 Microsoft…'`, HelpBook `VS Code HelpBook` | `build/lib/electron.ts:160`–167 | macOS/Windows binary metadata. | **preserve** (legal notice; not in scope) |
| 26 | `defaultChatAgent` | Copilot IDs, provider ids (`github`, `github-enterprise`, …), scopes, commands, entitlement/token URLs | `product.json:90`–158 | Chat setup, entitlements and default account (see [EXTENSIONS_AND_PRODUCT §4](EXTENSIONS_AND_PRODUCT.md)): `chatEntitlementService.ts:463`, `defaultAccount.ts:98`, `:1127`. Upgrade redirect uses `chatExtensionId` + `urlProtocol` (`chatSetup.ts:140`). | **3** — preserve verbatim |
| 27 | `trustedExtensionAuthAccess`, `builtInExtensionsEnabledWithAutoUpdates` | `GitHub.copilot-chat` for `github`/`github-enterprise`; `vscode.github-authentication` for `microsoft` | `product.json:159`–169, `:245`–247 | Auth-session trust `authenticationAccessService.ts:50`; Copilot enablement (COP-01, [COPILOT](COPILOT.md)). | **3** — preserve |
| 28 | Extension ids and setting keys | `vscode.github-authentication`, `GitHub.copilot-chat`; `noesis.explain.*` | extension manifests; `noesisExplain/common/explain.ts:291`–332 | Secret keys, settings, consent: §3.5. `vscode` is the builtin **publisher**, not the product name. | **3** — preserve |

## 3. Risk analysis by area

### 3.1 Extension host API (`vscode.env.appName`, `uriScheme`, `appHost`, `version`)

All four values are injected once per extension host (`localProcessExtensionHost.ts:524`–534) and exposed unchanged (`extHost.api.impl.ts:434`–437, `:2037`).

**`appName`**. These are the in-tree consumers that branch on its value:

| Consumer | Behaviour today | With `Noesis` |
| --- | --- | --- |
| Copilot activation gate `extensions/copilot/src/extension/extension/vscode/extension.ts:44`–49 | `isStableVsCode` is false because the name contains `OSS`. | `isStableVsCode` becomes true. Activation is blocked only if `packageJSON.isPreRelease`, which the builtin manifest does not set: no `isPreRelease` in `extensions/copilot/package.json`. **Expected harmless; must be verified** (Copilot running after rename). |
| Copilot chat participant icon `conversation/vscode-node/chatParticipants.ts:105`–107 | Insiders icon | Stable `vscode` icon (cosmetic). |
| Copilot completions `readableName` `completions-core/.../config.ts:123` | Sent as editor info | `Noesis` sent as editor info (telemetry-like metadata). |
| Copilot CLI lockfile/info `chatSessions/copilotcli/vscode-node/lockFile.ts:52`, `tools/getVscodeInfo.ts:17` | — | Informational only. |
| GitHub-auth User-Agent `githubServer.ts:269`, `:343`, `:387`, `gitHubAccount.ts:37` | Sent | Sent; also PAT description `flows.ts:555` and loopback page `app_name` `node/authServer.ts:101`. Informational only. |

**`uriScheme`**: see §3.3. It also feeds the Copilot completions `devName` (`completions-core/.../config.ts:113`) and the GitHub-auth experiment population (`github-authentication/src/common/experimentationService.ts:18`–33). There, `code-oss` maps to `Team`; any other value falls to `default` → `Public`. Telemetry is disabled anyway (row 23).

**`appHost`**: unchanged by branding; keep.

### 3.2 Extension engine compatibility

- **What is compared:** `engines.vscode` against `IProductService.version` and `date` (`extensionManagementService.ts:153`).
- **Copilot:** requires `^1.149.0` (`extensions/copilot/package.json:25`). Copilot also sends `Editor-Version: vscode/<vscode.version>` to the Copilot service (`envServiceImpl.ts:107`, `envService.ts:151`).
- **GitHub client metadata:** `X-Client-Application` carries `<applicationName>/<version>` (`githubRequestMetadata.ts:30`).
- **Consequence:** setting `version` to `0.2.2` would make every VSIX with `engines.vscode ^1.x` fail to install. It would misreport the editor to Copilot/GitHub and break the Copilot engine range.
- **Rule:** `version` stays the upstream Code - OSS version. The Noesis version must be a **separate** field (§5).

### 3.3 GitHub authentication and `urlProtocol`

- **No client secret, so redirect flows are excluded.** `extensions/github-authentication/src/config.ts:17`–19 has a client id (`01ab8ac9400c4e429b23`) and **no client secret**. `getFlows` drops every flow with `supportsNoClientSecret: false` (`flows.ts:641`–643). That excludes the **local-server** (`:304`) and **URL-handler** (`:210`) flows.
- **`code-oss` is not a supported client.** It is commented out of `VALID_DESKTOP_CALLBACK_SCHEMES` (`common/env.ts:8`–20), so this build is an "unsupported client" (`flows.ts:645`–651).
- **Result for github.com in a local extension host:** the available flows are **device code** (`flows.ts:389`–455), which uses no callback URI, and **PAT** (`:525`–537). `github-authentication.preferDeviceCodeFlow` only reorders them (`:655`–660).
- **So `urlProtocol` is not on the current GitHub sign-in path.**
  - The callback `${uriScheme}://vscode.github-authentication/did-authenticate` is still computed (`githubServer.ts:191`) but not used by these flows.
  - Renaming `code-oss` → `noesis` keeps the client "unsupported", so the flows stay the same.
  - **Do not** add `noesis` to `VALID_DESKTOP_CALLBACK_SCHEMES`. That would remove PAT (`flows.ts:536`) and gain nothing without a secret.
- **Redirect endpoints are fixed** to `https://vscode.dev/redirect` (`githubServer.ts:24`–25, `:131`–152). They do not depend on product identity.
- **Microsoft auth** builds `${uriScheme}://vscode.microsoft-authentication` callbacks (`extensions/microsoft-authentication/src/node/authProvider.ts:246`, `:384`). It is not on the Noesis/Copilot path. GitHub-via-Entra relies on the `microsoft` trust entry (`product.json:166`–168).
- **Copilot sign-in** = GitHub session (above) + entitlement URLs from `defaultChatAgent`. The only Copilot redirect into the app is the **upgrade-plan success URL** `${urlProtocol}://GitHub.copilot-chat/upgrade-success` (`chatSetup.ts:139`–140, handler `chatSetupContributions.ts:739`–744).
  - On Linux that URL reaches the app only if a `x-scheme-handler/<urlProtocol>` desktop entry is installed (`code-url-handler.desktop:12`). The dev launch and the tarball install none, so it already does not round-trip today.
- **Pre-existing:** Copilot's getting-started command hard-codes `vscode`/`vscode-insiders` (`copilot/.../getting-started/vscode-node/commands.ts:16`–17), regardless of `urlProtocol`.
- **Verdict:** class **3**, but for deep links and OS-registration collisions rather than GitHub sign-in. Rename it in Step B together with a URL-handler entry, and test both sign-in and a deep link.

### 3.4 Copilot: what it reads from product identity

| Requirement | Source | Branding impact |
| --- | --- | --- |
| `defaultChatAgent.*` (IDs, provider ids, scopes, URLs, commands) | `product.json:90`–158 | Must stay verbatim. |
| `trustedExtensionAuthAccess`, `builtInExtensionsEnabledWithAutoUpdates` | `product.json:159`–169, `:245` | Must stay. |
| `version` ≥ 1.149.0 (`engines`, `Editor-Version`) | `package.json:3`, `copilot/package.json:25` | Must stay. |
| `commit`, `date` from `appRoot/product.json` | `loggingActions.ts:80`, `:651`–684; `microsoftExperimentationService.ts:59` | Diagnostics only; unaffected. |
| `appName` contains `OSS`/`Insiders` | `extension/vscode/extension.ts:44` | §3.1; verify activation. |
| `INTEGRATION_ID = 'code-oss'` | `copilot/src/platform/endpoint/common/licenseAgreement.ts:12` | A Copilot-internal constant, **not** read from product.json. Do not change: it identifies the integration to the Copilot API **(external, unverified)**. |
| Copilot `uriScheme` | `envServiceImpl.ts:67`, `copilotDebugCommandContribution.ts:300` | Debug deep link and telemetry metadata only. |

No in-tree Copilot code compares `nameShort`, `applicationName` or `dataFolderName`.

### 3.5 Secret storage naming

- **Key names are product-independent.**
  - Extension secrets: `JSON.stringify({extensionId, key})` (`mainThreadSecretState.ts:90`–91), prefixed `secret://` (`platform/secrets/common/secrets.ts:19`–26).
  - GitHub session: service id `github.auth` (`github-authentication/src/github.ts:231`–235), giving `{"extensionId":"vscode.github-authentication","key":"github.auth"}` (`secrets.ts:82`–84).
  - Noesis API key: `noesis.explain.openaiCompatible.apiKey` (`noesisExplain/common/explain.ts:325`).
  - No keyring service name is built from `nameShort`, `applicationName` or `urlProtocol`. The exception is web: `${urlProtocol}.loginAccount` (`authenticationService.ts:35`, `code/browser/workbench/workbench.ts:242`), which is not used by desktop.
- **Storage location depends on the product.**
  - Ciphertext lives in `StorageScope.APPLICATION`, i.e. `<user-data>/User/globalStorage/state.vscdb` (`secrets.ts:203`–222). The shared scope is used only on Windows (`secrets.ts:122`–124).
  - Encryption is Electron `safeStorage` (`encryptionMainService.ts:18`–67). On Linux its key lives in the OS keyring under an entry named from the **Electron app name**. That name is packaged `nameShort` (`gulpfile.vscode.ts:185`) or dev `code-oss-dev` (`package.json:2`) **(external, unverified)**.
  - `--password-store` is persisted in `argv.json` under `dataFolderName` (`secretStorageService.ts:79`–80, `encryptionMainService.ts:27`).
- **Consequence:** changing `nameShort` (packaged) or `package.json` `name` (dev) can make previously stored secrets undecryptable **even if the data files are copied**. Expect to sign in again to GitHub and re-enter the Explain API key; no data is corrupted.

### 3.6 User settings and data

What a renamed build would **not see** (left in place, not migrated, not deleted):

| Rename | Packaged path left behind | Dev path left behind | Contents |
| --- | --- | --- | --- |
| `nameShort` | `~/.config/Code - OSS/` | none: dev is hard-coded to `~/.config/code-oss-dev` (`userDataPath.ts:47`–48) | `User/settings.json`, which includes `noesis.explain.provider`, `noesis.explain.languageModel.id` (model selection, `explain.ts:293`–305) and other `noesis.explain.*` settings.<br>Also: `keybindings.json`, `snippets/`, profiles, `globalStorage/state.vscdb` (encrypted secrets: GitHub session, Explain API key; Copilot and other extension global state), `workspaceStorage/`, `History/` (local history), `Backups/` (unsaved/hot-exit files), logs, `CachedExtensionVSIXs/`.<br>Noesis remote-disclosure consent is profile storage (`explainConsentService.ts:20`), so it is lost and **re-prompted** (fails safe). |
| `dataFolderName` | `~/.vscode-oss/` | `~/.vscode-oss-dev/` | `extensions/` (user-installed VSIX extensions, not builtins/Copilot), `argv.json` (`password-store`, crash-reporter id, runtime flags), `policy.json`, agent sandbox temp. |
| `sharedDataFolderName` | `~/.vscode-oss-shared/` | same | `sharedStorage/state.vscdb` (cross-app shared state). |
| `package.json` `name` (dev) | — | keyring entry | Safe Storage key **(external, unverified)**. |

**Rules:**

- Noesis must not migrate, copy, overwrite or delete any of these without founder approval.
- A rename starts with a fresh profile. An optional manual copy is a founder action, documented, not automated.
- Noesis e2e harnesses are unaffected because they always pass isolated `--user-data-dir` / `--extensions-dir` (`native.e2e.mjs:230`–248).

### 3.7 Native model selection

- **Settings are already Noesis-named and product-independent.** `noesis.explain.languageModel.id` holds a native model identifier such as a `copilot` vendor model. Settings are application-scoped (SEC-01; `explain.ts:284`–306).
- **Consent origin** is `lm:<vendor>/<extensionId>` (`languageModelProvider.ts:32`–33).
- **Effect of branding:** none, apart from the data-location effect in §3.6.
- **Fixture vendor:** `noesis-fixture` / `noesis.explain-fixture` (`nativeFixtureVendor.ts:23`) is unaffected.

## 4. Coexistence with VS Code and other Code - OSS builds

| Location | Microsoft VS Code **(external, unverified)** | This build, packaged | This build, dev (`scripts/code.sh`) |
| --- | --- | --- | --- |
| User data | `~/.config/Code` | `~/.config/Code - OSS` | `~/.config/code-oss-dev` |
| Extensions / argv | `~/.vscode/` | `~/.vscode-oss/` | `~/.vscode-oss-dev/` |
| Shared data | `~/.vscode-shared`, by analogy | `~/.vscode-oss-shared/` | `~/.vscode-oss-shared/` (not suffixed) |
| URL scheme | `vscode` | `code-oss` | `code-oss` (not registered on Linux) |
| Remote server data | `~/.vscode-server` | `~/.vscode-server-oss` | `~/.vscode-server-oss-dev` |

- **VS Code:** Noesis never reads or writes Microsoft VS Code's `~/.vscode` or `~/.config/Code`, because every identifier above differs.
- **Real collision risk is other Code - OSS-based builds.**
  - Any other Code - OSS dev checkout on the machine shares `~/.config/code-oss-dev`, `~/.vscode-oss-dev` and `~/.vscode-oss-shared`.
  - Other OSS distributions commonly use `~/.vscode-oss` for extensions **(external, unverified, e.g. VSCodium)**.
  - The `code-oss` scheme can be claimed by whichever build registered last.
- **Identifiers that must become Noesis-unique to isolate Noesis:** `dataFolderName`, `sharedDataFolderName`, `nameShort` (packaged user data), `urlProtocol`, `linuxDesktopName`, `applicationName`, `serverDataFolderName`.
- **Dev builds stay on `code-oss-dev`** unless `userDataPath.ts:47`–48 is changed (an upstream file) or `--user-data-dir` is passed. Recommendation: keep the upstream file and use a Noesis launcher/desktop entry that passes `--user-data-dir`.

## 5. About dialog: adding Noesis identity concisely

**Proposed text:**

```
Noesis 0.2.2 (commit …)
Based on Code - OSS 1.149.0 · © Microsoft Corporation, MIT
Electron … / Chromium … / Node.js … / V8 … / OS …
```

**Implementation (Step A):**

- Add an optional `noesisVersion` to `IProductConfiguration` (`src/vs/base/common/product.ts`) and to `product.json`.
- In `createNativeAboutDialogDetails` (`dialog.ts:28`–42), and in its web twin (`workbench/browser/parts/dialogs/dialog.ts:55`–70), prepend `Noesis: {noesisVersion}` and relabel `Version:` as `Code - OSS: {version}`. Both lines only when `noesisVersion` is set, so the upstream behaviour is unchanged otherwise.
- The title follows `nameLong`.
- Keep the Copilot runtime/SDK lines; they help support.
- Do not edit copyright strings (`electron.ts:160`–161), licence files or source headers.

## 6. Recommended ordered change list for v0.2.2

### Step A — safe visual and name changes (implementable now)

| # | Change | Where | Test |
| --- | --- | --- | --- |
| A1 | `nameLong` → `Noesis` (dev shows `Noesis Dev`) | `product.json:3` | Window title and About title show Noesis.<br>**Copilot still activates** (Developer: Show Running Extensions shows `GitHub.copilot-chat`), because of the `appName` gate in §3.1.<br>Explain e2e, native e2e and walkthrough e2e. |
| A2 | Replace icon **contents**, keeping file names: `resources/linux/code.png` (1024²), `rpm/code.xpm`, `src/vs/workbench/browser/media/code-icon.svg`, `letterpress-*.svg`; optionally `resources/server/*`, `darwin/code.icns`, `win32/code*.{ico,png}` | files in row 7 | Dev window/taskbar icon (`windows.ts:234`), titlebar and Welcome logo. |
| A3 | About dialog Noesis lines + `noesisVersion` field | §5 | About shows Noesis version and the Code - OSS version. Copy button output. Unit test for the details builder if one exists or is added. |
| A4 | `reportIssueUrl` → Noesis repository issues | `product.json:34` | Help → Report Issue opens the Noesis repo. |
| A5 | Desktop/AppStream text: `Comment=`, `Keywords=`, AppStream summary, description, URL and screenshot. Prefer Noesis-owned copies over editing the upstream templates where practical. | `resources/linux/code.desktop:3`, `:13`; `code.appdata.xml:7`–17 | Only affects deb/rpm; inspect the generated files. |
| A6 | Optional founder-local desktop entry in `~/.local/share/applications/`: `Name=Noesis`, `Exec=<checkout>/scripts/code.sh --user-data-dir … --extensions-dir …`, `Icon=<path to new png>`, `StartupWMClass=` set to the observed WM class | outside repo, documentation only | Launch from the app menu, then `xprop WM_CLASS` (X11) or `app_id` (Wayland) to set `StartupWMClass`. The taskbar groups the window under the Noesis icon. |

Step A leaves every data path, scheme, ID, version and service contract unchanged.

### Step B — identity changes (each needs approval and the named tests)

**Order:** B1 → B2 → B3 → B4. Ship each as one PR with a fresh profile; do **not** migrate data.

| # | Change | Effect | Required tests |
| --- | --- | --- | --- |
| B1 | `dataFolderName` `.noesis`, `sharedDataFolderName` `.noesis-shared` | Packaged and dev extensions dir, `argv.json` and shared storage move to `~/.noesis[-dev]`, `~/.noesis-shared`. | Fresh-profile launch; confirm nothing new appears under `~/.vscode-oss*` (with `--user-data-dir`).<br>Install a VSIX and confirm it activates.<br>Builtins and Copilot still listed.<br>Explain, native and walkthrough e2e. |
| B2 | `nameShort` `Noesis` (packaged user data `~/.config/Noesis`; Electron app name and keyring entry change) | Packaged profile starts fresh; secrets need re-entry. Dev unaffected (hard-coded `code-oss-dev`). | **Packaged build**: GitHub sign-in round trip (device code) → Accounts shows the user → restart → session persists (keyring decrypt).<br>Copilot model listing in **Select Explain Model** shows `copilot` models.<br>Explain with a Copilot model (founder, manual).<br>Set and use the Explain API key; restart; key persists.<br>`missionControlHost.ts:278` label becomes `Noesis` (cosmetic). |
| B3 | `applicationName` `noesis`; `linuxIconName` `noesis`; `linuxDesktopName` reverse-DNS chosen by the founder | Binary `.build/electron/noesis`. **Re-run `node build/lib/electron.ts` / preLaunch first**, otherwise `scripts/code.sh` (and e2e with `VSCODE_SKIP_PRELAUNCH=1`) fail. deb/rpm names, `StartupWMClass`, `X-Client-Application: noesis/1.149.0`. | `scripts/code.sh` launch.<br>All three e2e harnesses.<br>Packaged deb/rpm install: menu entry, icon, WM grouping.<br>GitHub sign-in round trip (metadata header change).<br>Copilot model listing. |
| B4 | `urlProtocol` `noesis` + install a URL-handler entry (`x-scheme-handler/noesis`) for the founder launch | `vscode.env.uriScheme` = `noesis`. Deep links, Copilot upgrade redirect, Microsoft-auth callbacks. | `xdg-open 'noesis://GitHub.copilot-chat/upgrade-success'` reaches the running app.<br>GitHub sign-in round trip (still device code/PAT; confirm the flow list is unchanged).<br>Copilot sign-in and model listing.<br>An extension calling `vscode.env.asExternalUri(noesis://…)`. |
| B5 (defer) | `serverApplicationName`, `serverDataFolderName`, `tunnelApplicationName`, `darwinBundleIdentifier`, all `win32*` ids (new GUIDs) | Remote/macOS/Windows only; not built today. | Only when those targets are built: remote connect, installer and update. |

### Step C — intentionally preserve

| Identifier | Reason |
| --- | --- |
| `version`, `date`, `commit` semantics (`package.json:3`, build stamp) | Extension engine checks, Copilot `^1.149.0`, Copilot `Editor-Version`, GitHub client metadata (§3.2). The Noesis version goes in a separate field. |
| `defaultChatAgent` (entire object) | Copilot setup, entitlement, token and commands contract (§3.4). |
| `trustedExtensionAuthAccess`, `builtInExtensionsEnabledWithAutoUpdates` | Copilot auth trust and enablement (COP-01). |
| Extension IDs `vscode.github-authentication`, `GitHub.copilot-chat`; GitHub client id; redirect URLs; `VALID_DESKTOP_CALLBACK_SCHEMES` | Secret keys and auth trust are keyed on them. The GitHub OAuth app is registered upstream; adding `noesis` as a supported client removes PAT without enabling any flow (§3.3). |
| Copilot `INTEGRATION_ID = 'code-oss'` | Copilot API integration identity, independent of product.json. |
| `noesis.explain.*` setting, secret and storage keys | Already Noesis-named; SEC-01 tests depend on them. |
| `quality` (absent), `updateUrl`, `releaseNotesUrl`, telemetry/crash fields (absent) | Adding them changes proposed-API rules, setting defaults, update and telemetry behaviour. |
| `appHost` / `agentsTelemetryAppName` | Extension-visible host identity; unrelated to branding. |
| Licence fields (`licenseName`, `licenseUrl`, `licenseFileName`), `LICENSE.txt`, `ThirdPartyNotices.txt`, copyright headers, Electron `companyName`/`copyright` (`electron.ts:160`–161) | Legal notices must be retained (MIT); out of scope. |
| Gulp task names, `VSCode-linux-*` folder, `package.json` name `code-oss-dev` | Build-internal. Renaming conflicts with upstream merges; the dev `name` also keys the dev keyring entry. |
| `userDataPath.ts:47`–48 dev `code-oss-dev` | Upstream file. Isolate dev profiles with `--user-data-dir` in the Noesis launcher instead. |
| Existing user data under `~/.config/Code - OSS`, `~/.config/code-oss-dev`, `~/.vscode-oss*` | No migration, overwrite or deletion without founder approval. |

## 7. Summary

- **Visual branding is cheap and safe (Step A).** The user-visible name is `nameLong` (window title, About, menus, `vscode.env.appName`). Icons are file replacements, and the Linux dev and tarball window icon is always `resources/linux/code.png`. Copilot's `appName.includes('OSS')` gate should not block a builtin extension, but must be checked once.
- **Data identity is product-driven.** `nameShort` sets the packaged user-data dir and Electron app/keyring name. `dataFolderName` sets the extensions dir and `argv.json`. Dev builds always use `~/.config/code-oss-dev` and `~/.vscode-oss-dev`. Renaming means a fresh profile and signing in again. Nothing must be migrated without approval.
- **Secret key names are product-independent.** Only their storage file and keyring entry follow the product.
- **GitHub sign-in in this build uses device code/PAT.** There is no client secret and `code-oss` is unsupported, so `urlProtocol` is not on that path. It does matter for deep links, the Copilot upgrade redirect and Microsoft-auth callbacks.
- **Never change for branding:** `version`, `defaultChatAgent`, auth trust lists, extension IDs, Copilot `INTEGRATION_ID` and licences.
- **Noesis code is identity-agnostic.** Explain, walkthrough and native-model selection have no product-name dependency.
