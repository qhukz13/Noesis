# BR-01 — Product identity audit (v0.2.2 "Product Identity")

Authorized by founder decision 2026-12-07 ("Noesis v0.2.2: Product Identity"). This is the **analysis step only**: no source, `product.json` or asset changes, and no builds were run.

Source audit of the checkout on branch `orch/t-99cc5aa2-br-01-product-identity-audit-classify-ev` (base `8329deb4e66`). Every citation is a full repository-relative `path:line`. Statements about Electron/Chromium, GitHub, Microsoft VS Code or other distributions that cannot be read from this checkout are marked **(external, unverified)**. This audit builds on [EXTENSIONS_AND_PRODUCT](EXTENSIONS_AND_PRODUCT.md) §5 and [COPILOT](COPILOT.md).

**Classification key.** Every row has one number. Recommendations to keep a value ("preserve") are listed separately, in the Step C table of §6.

| Class | Meaning |
| --- | --- |
| **1 SAFE** | Visual branding. No observed consumer uses the value as an identity, key, path or compatibility input. |
| **2 COMPAT** | Product identity change. It moves files, changes an OS or package registration, or is visible to extensions or services. Needs the named compatibility tests. |
| **3 RISKY** | Can break authentication, extensions, the native AI path or existing user data. |

## 1. How the product configuration is resolved

**Source of truth.** `product.json:1`–250 and `package.json:2`–3 (`name: code-oss-dev`, `version: 1.149.0`).

**Dev launch.** `scripts/code.sh:41` sets `VSCODE_DEV=1`. `src/vs/platform/product/common/product.ts:44`–50 then appends:
- ` Dev` to `nameShort` and `nameLong`;
- `-dev` to `dataFolderName` and `serverDataFolderName`.

`sharedDataFolderName` is **not** suffixed. `version` is read from `package.json` (`src/vs/platform/product/common/product.ts:56`–59).

**Packaged build.** `build/gulpfile.vscode.ts:201`–211 stamps `commit`, `date`, `version` and `copilotVersions` into the shipped `product.json`. If a non-stable `quality` is set, the version gets a `-<quality>` suffix (`build/gulpfile.vscode.ts:178`–183). The same step rewrites the app `package.json`:
- `name` becomes `nameShort` (`build/gulpfile.vscode.ts:185`–186);
- on Linux, `desktopName` becomes `<applicationName>.desktop` (`build/gulpfile.vscode.ts:188`–190).

**Web fallback.** Hard-coded defaults in `src/vs/platform/product/common/product.ts:79`–105 apply only on the web.

**Noesis code has no product-identity dependency.**
- `src/vs/workbench/contrib/noesisExplain` and `src/vs/workbench/contrib/noesisWalkthrough` do not import `IProductService` or `product.js`, and do not read `appName` or `uriScheme`. The only hit is a test mock in `src/vs/workbench/contrib/noesisExplain/test/common/providers/languageModelTestUtils.ts:41`.
- Native-model consent is keyed on `lm:<vendor>/<extensionId>` (`src/vs/workbench/contrib/noesisExplain/common/providers/languageModelProvider.ts:32`–33).

## 2. Identifier inventory

| # | Identifier | Current value | Defined | Important consumers | Class |
| --- | --- | --- | --- | --- | --- |
| 1 | `nameLong` | `Code - OSS` (dev `Code - OSS Dev`) | `product.json:3`; dev `src/vs/platform/product/common/product.ts:47` | **Window title** `${appName}`: `src/vs/workbench/browser/parts/titlebar/windowTitle.ts:418`; fallback `:251`, `:276`.<br>**About title**: `src/vs/platform/dialogs/electron-browser/dialog.ts:49`, `src/vs/workbench/browser/parts/dialogs/dialog.ts:70`.<br>**Menu** "About {0}": `src/vs/platform/menubar/electron-main/menubar.ts:412`.<br>**`vscode.env.appName`**: `src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:532` → `src/vs/workbench/api/common/extHost.api.impl.ts:434`. Extensions **branch on it**, see §3.1: `extensions/copilot/src/extension/extension/vscode/extension.ts:44`–49.<br>**Linux packaging**: `.desktop`, AppStream and MIME `build/gulpfile.vscode.linux.ts:55`, `:64`, `:70`.<br>**Electron/platform names**: `productAppName` `build/lib/electron.ts:159`; macOS URL type `build/lib/electron.ts:248`; Windows version resources `build/gulpfile.vscode.ts:542`, `:547`; installer `NameLong` `build/gulpfile.vscode.win32.ts:85`.<br>**Other text**: CLI help `src/vs/code/node/cli.ts:95`; telemetry setting text `src/vs/platform/telemetry/common/telemetryService.ts:293`; MCP User-Agent `src/vs/workbench/api/common/extHostMcp.ts:900`. | **2** |
| 2 | `nameShort` | `Code - OSS` (dev `Code - OSS Dev`) | `product.json:2`; dev `src/vs/platform/product/common/product.ts:46` | **Packaged user-data dir**: `src/mainImpl.ts:60` → `src/vs/platform/environment/node/userDataPath.ts:79`–105. Dev ignores it: `src/vs/platform/environment/node/userDataPath.ts:47`–48.<br>**Electron app name / OS keyring "Safe Storage" entry**, via package.json `name` (`build/gulpfile.vscode.ts:185`, `build/lib/electron.ts:274`) **(external, unverified)**.<br>**Crash reporter**: `src/mainImpl.ts:565`.<br>**macOS executable**: `build/lib/electron.ts:162`, `scripts/code.sh:21`.<br>**Windows**: `build/gulpfile.vscode.ts:430`, `:459`; `build/gulpfile.vscode.win32.ts:86`, `:92`.<br>**Server registry path**: `src/vs/server/node/serverServices.ts:312`.<br>**Agent-host label**: `src/vs/platform/agentHost/node/missionControl/missionControlHost.ts:276`–278. | **3** |
| 3 | `applicationName` | `code-oss` | `product.json:4` | **Linux binary**: `.build/electron/code-oss` (`build/lib/electron.ts:253`), launched by `scripts/code.sh:24`–25 and so by every Noesis e2e harness (`test/noesis/e2e/native.e2e.mjs:223`).<br>**deb/rpm/snap names**: §2 row 24.<br>**Debian postinst**: adds the Microsoft apt repository and key **unless the name is exactly `code-oss`** (`resources/linux/debian/postinst.template:42`–184). The rpm equivalent is commented out (`resources/linux/rpm/code.spec.template:63`–65).<br>**bin wrapper**: `build/gulpfile.vscode.ts:466`–469.<br>**CLI**: `src/vs/code/node/cli.ts:94`, `:263`.<br>**GitHub header** `X-Client-Application: code-oss/<version>`: `src/vs/platform/github/common/githubRequestMetadata.ts:23`–31.<br>**Windows installer** `ApplicationName`: `build/gulpfile.vscode.win32.ts:99`. | **3** for deb packaging; **2** otherwise |
| 4 | Window title | Template `${dirty}${activeEditorShort}${separator}${rootName}${separator}${folderLocation}${separator}${profileName}${separator}${appName}` | `src/vs/workbench/browser/parts/titlebar/windowTitle.ts:47`; setting `window.title` `src/vs/workbench/browser/workbench.contribution.ts:933` | **(a)** Changing the title *text* through the template or the user setting: **1**.<br>**(b)** Changing the app name shown in it means changing `nameLong` (`src/vs/workbench/browser/parts/titlebar/windowTitle.ts:418`), which is **2** (row 1).<br>The e2e harness only records `document.title` (`test/noesis/e2e/native.e2e.mjs:388`). | (a) **1** / (b) **2** |
| 5 | About dialog | Title `nameLong`. Body lines: `Version` (`productService.version` + setup target), `Commit`, `Date`, `Electron`, `ElectronBuildId`, `Chromium`, `Node.js`, `V8` (`process.versions`), `@github/copilot`, `@microsoft/copilot-sdk` (`copilotVersions`), `OS` | `src/vs/platform/dialogs/electron-browser/dialog.ts:17`–53; web `src/vs/workbench/browser/parts/dialogs/dialog.ts:55`–70; remote lines `src/vs/workbench/common/dialogs.ts:15`–47 | Invoked by `src/vs/workbench/electron-browser/parts/dialogs/dialog.contribution.ts:92`–94; native box `src/vs/workbench/electron-browser/parts/dialogs/dialogHandler.ts:78`–92.<br>`copilotVersions` is stamped by `build/gulpfile.vscode.ts:208`; in dev it comes from `src/vs/platform/product/common/product.ts:62`–66. | **1** (added text lines; `version` is row 6) |
| 6 | `version` / `date` / `commit` | `1.149.0` (from `package.json:3`); date and commit stamped at build | `package.json:3`; `build/gulpfile.vscode.ts:203`–207 | **Extension engine check**: `src/vs/platform/extensionManagement/node/extensionManagementService.ts:133`, `:153`.<br>**`vscode.version`**: `src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:524`–527 → `src/vs/workbench/api/common/extHost.api.impl.ts:2037`.<br>**Copilot `Editor-Version`**: `extensions/copilot/src/platform/env/vscode/envServiceImpl.ts:107`, `extensions/copilot/src/platform/env/common/envService.ts:151`.<br>**GitHub header**: `src/vs/platform/github/common/githubRequestMetadata.ts:30`.<br>**Copilot reads `commit`/`date`**: `extensions/copilot/src/extension/log/vscode-node/loggingActions.ts:80`, `:651`–684; `extensions/copilot/src/platform/telemetry/vscode-node/microsoftExperimentationService.ts:59`.<br>**Copilot engine `^1.149.0`**: `extensions/copilot/package.json:25`. | **3** |
| 7 | App icon assets | See the asset table below this one. | files | **Linux window icon** (dev and tarball): always `<appRoot>/resources/linux/code.png` (`src/vs/platform/windows/electron-main/windows.ts:233`–234); packaged by `build/gulpfile.vscode.ts:352`.<br>**deb/rpm/snap pixmaps**: `build/gulpfile.vscode.linux.ts:74`–75, `:195`–196, `:227`, `:300`–301.<br>**macOS**: `build/lib/electron.ts:77`, `:101`, `:163`.<br>**Windows**: `build/lib/electron.ts:254`; dev only `src/vs/platform/windows/electron-main/windows.ts:237`; file-type icons `build/gulpfile.vscode.ts:317`–347; sessions window `src/vs/platform/windows/electron-main/windowImpl.ts:871`.<br>**In-app logo**: `src/vs/workbench/browser/parts/titlebar/media/titlebarpart.css:330`, `src/vs/workbench/browser/parts/banner/media/bannerpart.css:33`, `src/vs/workbench/contrib/welcomeGettingStarted/browser/media/gettingStarted.css:9`, `src/vs/workbench/contrib/update/browser/media/updateTooltip.css:42`, `src/vs/workbench/contrib/welcomeWalkthrough/browser/media/walkThroughPart.css:116`.<br>**Editor watermark**: `src/vs/workbench/browser/parts/editor/media/editorgroupview.css:143`–158. | **1** (replace contents, keep file names) |
| 8 | Linux `.desktop` templates | `Name=@@NAME_LONG@@`, `Comment=Code Editing. Redefined.`, `Icon=@@ICON@@`, `StartupWMClass=@@DESKTOP_NAME@@`, `MimeType=application/x-@@NAME@@-workspace`, `Keywords=vscode;`. URL handler: `MimeType=x-scheme-handler/@@URLPROTOCOL@@` | `resources/linux/code.desktop:1`–28; `resources/linux/code-url-handler.desktop:1`–12 | Filled only by the deb/rpm/snap tasks: `build/gulpfile.vscode.linux.ts:48`–61, `:169`–182, `:283`–297.<br>**The dev launch and the `VSCode-linux-x64` folder install no `.desktop` file.** | `Name`/`Comment`/`Keywords` **1**; `StartupWMClass`, `MimeType` **2** |
| 9 | `linuxDesktopName` (WM class / Wayland app id) | `com.visualstudio.CodeOSS` | `product.json:31` | **Runtime**: `app.setDesktopName()` runs only if `/usr/share/applications/<linuxDesktopName>.desktop` exists, or under Snap (`src/mainImpl.ts:70`–78). Otherwise Electron's default class applies **(external, unverified)**.<br>**Packaging**: `.desktop` names and `StartupWMClass`, AppStream id (`build/gulpfile.vscode.linux.ts:25`, `:49`, `:57`, `:65`–67). | **2** |
| 10 | `linuxIconName` | `code-oss` | `product.json:32` | `Icon=` and pixmap filename: `build/gulpfile.vscode.linux.ts:60`, `:75`, `:181`, `:196`, `:296`. No runtime consumer. | **1** (must match the shipped pixmap) |
| 11 | AppStream metainfo | `<url>` code.visualstudio.com; summary and description name "Visual Studio Code"; screenshot hosted on code.visualstudio.com | `resources/linux/code.appdata.xml:7`–17 | Installed as `usr/share/appdata/<linuxDesktopName>.appdata.xml` (`build/gulpfile.vscode.linux.ts:63`–67). | Text **1**; `<id>` via row 9 **2** |
| 12 | `dataFolderName` | `.vscode-oss` (dev `.vscode-oss-dev`) | `product.json:5`; `src/vs/platform/product/common/product.ts:48` | **Extensions dir**: `src/vs/platform/environment/common/environmentService.ts:153`.<br>**`argv.json`**: `src/vs/platform/environment/common/environmentService.ts:107`.<br>**`policy.json`**: `src/vs/platform/environment/common/environmentService.ts:280`.<br>**Agent sandbox temp**: `src/vs/platform/agentHost/node/copilot/agentHostSandboxEngine.ts:88`.<br>**Windows shim**: `build/gulpfile.vscode.ts:439`. | **3** |
| 13 | User-data dir | Packaged `~/.config/Code - OSS`; **dev `~/.config/code-oss-dev`** (hard-coded) | `src/vs/platform/environment/node/userDataPath.ts:44`–105 | Precedence: `VSCODE_PORTABLE` → `VSCODE_APPDATA` → `--user-data-dir` → platform default (`src/vs/platform/environment/node/userDataPath.ts:51`–72). Applied with `app.setPath` at `src/mainImpl.ts:60`–67. Contents: §3.6. | **3** |
| 14 | `sharedDataFolderName` | `.vscode-oss-shared` (no dev suffix) | `product.json:6` | `src/vs/platform/environment/common/environmentService.ts:168`.<br>`sharedStorage/state.vscdb`: `src/vs/platform/storage/electron-main/storageMainService.ts:203`, `src/vs/platform/storage/electron-main/storageMain.ts:362`–366.<br>Already created by dev runs (`docs/noesis/development/BUILD.md:97`). | **2** |
| 15 | Extensions dir | `~/.vscode-oss[-dev]/extensions` | `src/vs/platform/environment/common/environmentService.ts:136`–154 | Override order: `--extensions-dir` → `VSCODE_EXTENSIONS` → portable.<br>Builtins, including Copilot, live inside the app (`src/vs/platform/environment/common/environmentService.ts:117`–124). | **3** (follows row 12) |
| 16 | `urlProtocol` | `code-oss` | `product.json:37` | **Extension API**: `vscode.env.uriScheme` (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:534` → `src/vs/workbench/api/common/extHost.api.impl.ts:437`); `asExternalUri` `src/vs/workbench/api/common/extHost.api.impl.ts:481`.<br>**URL service**: `src/vs/platform/url/common/urlService.ts:46`, `src/vs/workbench/services/url/electron-browser/urlService.ts:58`.<br>**OS registration**: Windows `src/vs/platform/url/electron-main/electronUrlListener.ts:57`; macOS `build/lib/electron.ts:246`–250; Linux only through `resources/linux/code-url-handler.desktop:11`.<br>**Copilot upgrade redirect**: `src/vs/workbench/contrib/chat/browser/chatSetup/chatSetup.ts:139`–140, `src/vs/workbench/contrib/chat/browser/chatSetup/chatSetupContributions.ts:739`–744.<br>**Deep links**: `src/vs/code/electron-main/app.ts:1098`–1117; `src/vs/workbench/services/userDataProfile/common/userDataProfile.ts:78`.<br>**Auth callbacks**: §3.3. | **3** |
| 17 | `darwinBundleIdentifier`, `darwinProfileUUID`, `darwinProfilePayloadUUID` | `com.visualstudio.code.oss`, `47827DD9-4734-49A0-AF80-7E19B11495CC`, `CF808BE7-53F3-46C6-A7E2-7EDB98A5E959` | `product.json:28`–30 | Bundle identity `build/lib/electron.ts:164`; policy profiles `build/lib/policies/render.ts:228`. Not built for Noesis (Linux only). | **2** |
| 18 | Windows ids | See the Windows table below this one. | `product.json:7`, `:17`–27 | Installer: `build/gulpfile.vscode.win32.ts:67`–68, `:85`–103.<br>Mutex: `src/vs/code/electron-main/app.ts:1823`–1827, `src/vs/code/electron-main/main.ts:561`–566.<br>AUMID: `src/vs/code/electron-main/app.ts:716`.<br>AppX: `build/gulpfile.vscode.ts:454`–459.<br>Not built for Noesis. | **2** (new GUIDs if ever built) |
| 19 | `serverApplicationName` / `serverDataFolderName` | `code-server-oss` / `.vscode-server-oss` (dev `-dev`) | `product.json:14`–15; `src/vs/platform/product/common/product.ts:49` | `src/vs/server/node/server.main.ts:41`; `build/gulpfile.reh.ts:410`, `:427`; `src/vs/platform/agentHost/node/devContainerAgentHostService.ts:486`, `:873`. | **2** |
| 20 | `tunnelApplicationName`, `win32TunnelMutex`, `win32TunnelServiceMutex` | `code-tunnel-oss`, `vscodeoss-tunnel`, `vscodeoss-tunnelservice` | `product.json:16`, `:26`–27 | `src/vs/code/node/cli.ts:56`–80; `build/gulpfile.vscode.win32.ts:96`–98. The Rust CLI takes names from build-time env (`cli/src/constants.rs:57`–80, `:105`) and is not built here. | **2** |
| 21 | Licence metadata | `licenseName` `MIT`; `licenseUrl` and `serverLicenseUrl` → `https://github.com/microsoft/vscode/blob/main/LICENSE.txt`; `licenseFileName` `LICENSE.txt`; `serverLicense` `[]`; `serverLicensePrompt` `""` | `product.json:8`–13, `:33` | Help action `src/vs/workbench/browser/actions/helpActions.ts:246`, `:268`; licence file copied `build/gulpfile.vscode.ts:233`; AppStream/rpm `@@LICENSE@@` `build/gulpfile.vscode.linux.ts:66`, `:218`. | **1** (links and labels; licence obligations are unchanged either way) |
| 22 | Support/doc URLs | `reportIssueUrl` → microsoft/vscode issues. **Absent**: `documentationUrl`, `releaseNotesUrl`, `updateUrl` | `product.json:34` | `src/vs/workbench/contrib/issue/browser/issueService.ts:56`, `:73`, `:157`; `src/vs/workbench/browser/actions/helpActions.ts:149`; `src/vs/workbench/contrib/update/browser/update.ts:55`, `:192`. | `reportIssueUrl` / `documentationUrl` **1**; `releaseNotesUrl` / `updateUrl` **2** |
| 23 | `quality` | **Absent** | — | Version suffix `build/gulpfile.vscode.ts:179`–183; proposed-API rule `src/vs/workbench/services/extensions/common/extensionsProposedApi.ts:37`; setting defaults `src/vs/platform/agentHost/common/agentHostStarter.config.contribution.ts:158`–491; webview authority `src/vs/base/common/network.ts:275`. | **3** |
| 24 | Build and package artifacts | See the artifact table below this one. | — | — | Folder and task names **1**; package names **2**; deb with a non-`code-oss` name **3** (row 3) |
| 25 | Telemetry / crash fields | **Absent**: `enableTelemetry`, `aiConfig`, `crashReporter`, `appCenter`. Present: `agentsTelemetryAppName` `agents` | `product.json:38` | Telemetry is off without `enableTelemetry` (`src/vs/platform/telemetry/common/telemetryUtils.ts:101`, `:125`). Crash reports stay local and `companyName` falls back to `Microsoft` (`src/mainImpl.ts:565`–575). `appHost` = `agents` / `desktop` (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:533` → `src/vs/workbench/api/common/extHost.api.impl.ts:436`). | Adding telemetry/crash fields **2**; `appHost` **3** |
| 26 | Electron binary metadata | `companyName: 'Microsoft Corporation'`, `copyright: 'Copyright (C) 2026 Microsoft. All rights reserved'`, HelpBook `VS Code HelpBook` | `build/lib/electron.ts:160`–167 | macOS/Windows binary metadata. | **1** (legal text; out of scope) |
| 27 | `defaultChatAgent` | Copilot IDs, provider ids (`github`, `github-enterprise`, …), scopes, commands, entitlement/token URLs | `product.json:90`–158 | Chat setup and entitlement: `src/vs/workbench/services/chat/common/chatEntitlementService.ts:463`, `src/vs/workbench/services/accounts/browser/defaultAccount.ts:98`, `:1127`.<br>Copilot enablement: `src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts:114`–115, `:165`–198.<br>BYOK flag on native models: `src/vs/workbench/api/browser/mainThreadLanguageModels.ts:105`–115.<br>Upgrade redirect: `src/vs/workbench/contrib/chat/browser/chatSetup/chatSetup.ts:140`. | **3** |
| 28 | `trustedExtensionAuthAccess`, `builtInExtensionsEnabledWithAutoUpdates` | `GitHub.copilot-chat` for `github`/`github-enterprise`; `vscode.github-authentication` for `microsoft` | `product.json:159`–169, `:245`–247 | `src/vs/workbench/services/authentication/browser/authenticationAccessService.ts:50`; Copilot enablement (COP-01, [COPILOT](COPILOT.md)). | **3** |
| 29 | Extension ids and Noesis keys | `vscode.github-authentication`, `GitHub.copilot-chat`, LM vendor `copilot`; `noesis.explain.*` | `extensions/copilot/package.json:2`, `:11`, `:1609`–1613; `src/vs/workbench/contrib/noesisExplain/common/explain.ts:291`–332 | Secret keys, settings and consent (§3.5–3.7); LM registration (§3.8). `vscode` is the builtin **publisher**, not the product name. | **3** |
| 30 | Other `product.json` fields | `win32ShellNameShort` etc. (row 18); `serverGreeting` `[]`; `nodejsArtifactFeed` / `electronArtifactFeed` `""`; `webviewContentExternalBaseUrlTemplate` (vscode-cdn.net); `builtInExtensions` (3 ms-vscode debug extensions); `onboardingKeymaps` / `onboardingThemes`; `sessionsWindowAllowedExtensions` `[]`; `voiceWsUrl` (microsoft.com) | `product.json:11`, `:35`–36, `:39`–89, `:170`–244, `:248`–249 | `src/vs/server/node/serverServices.ts:144`; `build/gulpfile.reh.ts:130`; `build/lib/electron.ts:115`; `src/vs/workbench/services/environment/browser/environmentService.ts:243`; `src/vs/platform/extensionManagement/common/extensionsScannerService.ts:452`; `src/vs/workbench/contrib/welcomeOnboarding/browser/onboardingVariationA.ts:157`; `src/vs/workbench/services/extensions/common/extensionManifestPropertiesService.ts:237`; `src/vs/workbench/contrib/chat/browser/voiceClient/voiceEndpoint.ts:15`. | **2** (service and build inputs, not branding) |

**Icon assets (row 7).** All sizes were read with `file` and the `icns` chunk headers.

| Platform | File | Format and sizes | Used by |
| --- | --- | --- | --- |
| Linux | `resources/linux/code.png` | PNG 1024×1024, 4-bit palette | Window icon (dev and tarball); deb/rpm/snap pixmap |
| Linux | `resources/linux/rpm/code.xpm` | XPM 1024×1024 | rpm `SOURCES/<applicationName>.xpm` (`build/gulpfile.vscode.linux.ts:227`) |
| macOS | `resources/darwin/code.icns` | Chunks `ic04` 16, `ic05` 32, `ic11` 16@2x, `ic12` 32@2x, `ic07` 128, `ic13` 128@2x, `ic08` 256, `ic14` 256@2x, `ic09` 512, `ic10` 512@2x, i.e. 16–1024 px. Also 28 file-type `.icns` in `resources/darwin/` | App bundle |
| Windows | `resources/win32/code.ico` | 4 images; `file` decodes 16×16 and 32×32 at 32 bpp, the other two were not decoded | App exe |
| Windows | `resources/win32/code_70x70.png`, `code_150x150.png` | 70×70 RGBA; 150×150 2-bit palette | Start tiles; dev window icon |
| Windows | `resources/win32/sessions.ico` | 9 images, from 16×16 (PNG-encoded) up | Sessions window |
| Windows | `resources/win32/*.ico` | 26 file-type icons, e.g. `default.ico` with 9 images from 16×16 | File associations |
| Windows | `resources/win32/inno-big-{100…250}.bmp`, `inno-small-{100…250}.bmp` | e.g. big 164×314 → 410×797; small 55×55 → 138×140 | Installer artwork |
| Web/server | `resources/server/code-192.png`, `code-512.png` | Both actually 1024×1024 PNG | Web manifest |
| Web/server | `resources/server/favicon.ico` | 5 images from 16×16 | Web favicon |
| In-app | `src/vs/workbench/browser/media/code-icon.svg`; `src/vs/workbench/browser/parts/editor/media/letterpress-{light,dark,hcLight,hcDark}.svg` | SVG | Title bar, Welcome page, watermark |

**Windows identifiers (row 18).**

| Field | Value (`product.json`) |
| --- | --- |
| `win32MutexName` | `vscodeoss` (`:7`) |
| `win32DirName` | `Microsoft Code OSS` (`:17`) |
| `win32NameVersion` | `Microsoft Code OSS` (`:18`) |
| `win32RegValueName` | `CodeOSS` (`:19`) |
| `win32x64AppId` | `{{D77B7E06-80BA-4137-BCF4-654B95CCEBC5}` (`:20`) |
| `win32arm64AppId` | `{{D1ACE434-89C5-48D1-88D3-E2991DF85475}` (`:21`) |
| `win32x64UserAppId` | `{{CC6B787D-37A0-49E8-AE24-8559A032BE0C}` (`:22`) |
| `win32arm64UserAppId` | `{{3AEBF0C8-F733-4AD4-BADE-FDB816D53D7B}` (`:23`) |
| `win32AppUserModelId` | `Microsoft.CodeOSS` (`:24`) |
| `win32ShellNameShort` | `C&ode - OSS` (`:25`) |

**Build and package artifacts (row 24).**

| Artifact | Name | Source |
| --- | --- | --- |
| Dev Electron app name | `code-oss-dev` | `package.json:2` |
| Dev binary | `.build/electron/code-oss` | `build/lib/electron.ts:253`, `scripts/code.sh:24`–25 |
| Client gulp tasks | `vscode-linux-x64[-min][-ci]` | `build/gulpfile.vscode.ts:604`, `:620` |
| Client output folder | `../VSCode-linux-<arch>` | `build/gulpfile.vscode.ts:137`, `:604`; read by `build/gulpfile.vscode.linux.ts:41` |
| Debian package | Staged as `.build/linux/deb/<debArch>/code-oss-<debArch>`; package `Package: code-oss`, `Version: <version>-<revision>`; built into `deb/` with `dpkg-deb -b` (the `.deb` filename comes from these control fields, **external convention**) | `build/gulpfile.vscode.linux.ts:43`, `:101`–108, `:144`; `resources/linux/debian/control.template:1`–2. Also `Provides`/`Conflicts`/`Replaces: visual-studio-code-oss` and Microsoft maintainer and homepage: `resources/linux/debian/control.template:8`–13 |
| RPM package | `SPECS/code-oss.spec`, `Name: code-oss`, Vendor and Packager Microsoft | `build/gulpfile.vscode.linux.ts:224`, `:243`; `resources/linux/rpm/code.spec.template:1`–9 |
| Snap | `.build/linux/snap/<arch>/code-oss-<arch>`, `name: code-oss`, `title: Visual Studio Code` | `build/gulpfile.vscode.linux.ts:249`; `resources/linux/snap/snapcraft.yaml:1`–4 |
| Server folder and tasks | `vscode-reh[-web]-<platform>-<arch>` | `build/gulpfile.reh.ts:543`–560 |
| Upstream CI archive (not used by Noesis) | `builds.tar.gz` containing `VSCode-linux-<arch>`; artifact `vscode_client_linux_<arch>_archive-unsigned` | `build/azure-pipelines/linux/product-build-linux.yml:82`–92, `:144`–147 |

## 3. Risk analysis by area

### 3.1 Extension host API: `appName`, `uriScheme`, `appHost`, `version`

All four values are injected once per extension host (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:524`–534) and exposed unchanged (`src/vs/workbench/api/common/extHost.api.impl.ts:434`–437, `:2037`).

**`nameLong` is class 2, not visual.** In-tree consumers branch on `appName`:

| Consumer | Today (`Code - OSS`) | With `Noesis` |
| --- | --- | --- |
| Copilot activation gate, `extensions/copilot/src/extension/extension/vscode/extension.ts:44`–49 | `isStableVsCode` is false because the name contains `OSS` | `isStableVsCode` becomes true. Activation is then blocked only if `packageJSON.isPreRelease` is set. The builtin manifest has no `isPreRelease` (`extensions/copilot/package.json`), so this is **expected to pass, but must be tested** (B1). |
| Copilot participant icon, `extensions/copilot/src/extension/conversation/vscode-node/chatParticipants.ts:105`–107 | Insiders icon | Stable icon |
| Copilot completions `readableName`, `extensions/copilot/src/extension/completions-core/vscode-node/extension/src/config.ts:123` | Sent as editor metadata | `Noesis` is sent |
| Copilot CLI info, `extensions/copilot/src/extension/chatSessions/copilotcli/vscode-node/lockFile.ts:52`, `extensions/copilot/src/extension/chatSessions/copilotcli/vscode-node/tools/getVscodeInfo.ts:17` | Informational | Informational |
| GitHub-auth User-Agent and labels: `extensions/github-authentication/src/githubServer.ts:269`, `:343`, `:387`; `extensions/github-authentication/src/common/gitHubAccount.ts:37`; `extensions/github-authentication/src/flows.ts:555`; `extensions/github-authentication/src/node/authServer.ts:101` | Informational | Informational |

**`uriScheme`.** Besides §3.3, it is used by Copilot completions `devName` (`extensions/copilot/src/extension/completions-core/vscode-node/extension/src/config.ts:113`). It also selects the GitHub-auth experiment population: `code-oss` → `Team`, anything else → `Public` (`extensions/github-authentication/src/common/experimentationService.ts:18`–33). Telemetry is disabled anyway (row 25).

### 3.2 Extension engine compatibility

- `engines.vscode` is checked against `IProductService.version` and `date` (`src/vs/platform/extensionManagement/node/extensionManagementService.ts:153`).
- Copilot requires `^1.149.0` (`extensions/copilot/package.json:25`).
- Copilot sends `Editor-Version: vscode/<vscode.version>` to the Copilot service (`extensions/copilot/src/platform/env/vscode/envServiceImpl.ts:107`, `extensions/copilot/src/platform/env/common/envService.ts:151`).

Setting `version` to `0.2.2` would reject VSIXs that target `^1.x`. It would also misreport the editor to Copilot and GitHub, and fail Copilot's own engine range. `version` therefore stays the upstream version, and the Noesis version goes in a separate field (§5).

### 3.3 GitHub authentication and `urlProtocol`

**Which sign-in flows run today.**
- `extensions/github-authentication/src/config.ts:17`–19 contains the client id `01ab8ac9400c4e429b23` and **no client secret**.
- `getFlows` therefore drops the flows marked `supportsNoClientSecret: false` (`extensions/github-authentication/src/flows.ts:641`–643): local-server (`extensions/github-authentication/src/flows.ts:304`) and URL-handler (`extensions/github-authentication/src/flows.ts:210`).
- `code-oss` is commented out of `VALID_DESKTOP_CALLBACK_SCHEMES` (`extensions/github-authentication/src/common/env.ts:8`–20), so this build counts as an unsupported client (`extensions/github-authentication/src/flows.ts:645`–651).
- The remaining flows are **device code** (`extensions/github-authentication/src/flows.ts:389`–455, no callback URI) and **PAT** (`extensions/github-authentication/src/flows.ts:525`–537). `github-authentication.preferDeviceCodeFlow` only reorders them (`extensions/github-authentication/src/flows.ts:655`–660).

**So `urlProtocol` is not on the current GitHub sign-in path.**
- The callback URI is still computed (`extensions/github-authentication/src/githubServer.ts:191`), but only the excluded flows use it.
- A rename to `noesis` leaves the client unsupported, so the same flows run.
- Adding `noesis` to the supported list would remove PAT (`extensions/github-authentication/src/flows.ts:536`) and gain nothing without a client secret.
- The redirect endpoints are fixed to `https://vscode.dev/redirect` (`extensions/github-authentication/src/githubServer.ts:24`–25, `:131`–152).

**Where `urlProtocol` does matter.**
- **Microsoft auth:** it builds `${uriScheme}://vscode.microsoft-authentication` callbacks (`extensions/microsoft-authentication/src/node/authProvider.ts:246`, `:384`).
- **Copilot plan upgrade:** the redirect target is `${urlProtocol}://GitHub.copilot-chat/upgrade-success` (`src/vs/workbench/contrib/chat/browser/chatSetup/chatSetup.ts:139`–140). On Linux it can only reach the app through an installed `x-scheme-handler` entry (`resources/linux/code-url-handler.desktop:11`). The dev launch has no such entry, so this redirect already fails today.
- **Copilot getting-started (pre-existing issue):** the command hard-codes `vscode`/`vscode-insiders` (`extensions/copilot/src/extension/getting-started/vscode-node/commands.ts:16`–17).

### 3.4 What Copilot reads from product identity

| Requirement | Source | Branding impact |
| --- | --- | --- |
| `defaultChatAgent.*` | `product.json:90`–158 | Keep verbatim (row 27; §3.8). |
| `trustedExtensionAuthAccess`, `builtInExtensionsEnabledWithAutoUpdates` | `product.json:159`–169, `:245` | Keep. |
| `version` ≥ 1.149.0 | `package.json:3`, `extensions/copilot/package.json:25` | Keep (§3.2). |
| `commit`, `date` | `extensions/copilot/src/extension/log/vscode-node/loggingActions.ts:80`, `:651`–684; `extensions/copilot/src/platform/telemetry/vscode-node/microsoftExperimentationService.ts:59` | Diagnostics only. |
| `appName` contains `OSS` | `extensions/copilot/src/extension/extension/vscode/extension.ts:44` | §3.1; tested in B1. |
| `INTEGRATION_ID = 'code-oss'` | `extensions/copilot/src/platform/endpoint/common/licenseAgreement.ts:12` | A Copilot constant, **not** read from `product.json`. It identifies the integration to the Copilot API **(external, unverified)**. Keep. |
| `uriScheme` | `extensions/copilot/src/platform/env/vscode/envServiceImpl.ts:67`; `extensions/copilot/src/extension/onboardDebug/vscode-node/copilotDebugCommandContribution.ts:300` | Debug deep link and metadata only. |

No in-tree Copilot code compares `nameShort`, `applicationName` or `dataFolderName`.

### 3.5 Secret storage naming and decryption failure

**Key names do not depend on the product.**
- Extension secrets use the key `JSON.stringify({extensionId, key})` (`src/vs/workbench/api/browser/mainThreadSecretState.ts:90`–91), with the prefix `secret://` (`src/vs/platform/secrets/common/secrets.ts:19`–26).
- The GitHub session key is `github.auth` (`extensions/github-authentication/src/github.ts:231`–235; full key at `src/vs/platform/secrets/common/secrets.ts:82`–84).
- The Explain API key is `noesis.explain.openaiCompatible.apiKey` (`src/vs/workbench/contrib/noesisExplain/common/explain.ts:325`).
- No key is derived from a product name. The one exception is the web-only `${urlProtocol}.loginAccount` (`src/vs/workbench/services/authentication/browser/authenticationService.ts:35`, `src/vs/code/browser/workbench/workbench.ts:242`).

**Storage location and encryption identity do depend on the product.**
- Ciphertext is stored in application storage (`src/vs/platform/secrets/common/secrets.ts:203`–222). On Linux that is `<user-data>/User/globalStorage/state.vscdb` (`src/vs/platform/storage/electron-main/storageMain.ts:294`–298, `src/vs/platform/userDataProfile/common/userDataProfile.ts:196`).
- Values are encrypted with Electron `safeStorage` (`src/vs/platform/encryption/electron-main/encryptionMainService.ts:18`–67). On Linux its master key sits in the OS keyring under an entry named after the **Electron app name**: packaged `nameShort` (`build/gulpfile.vscode.ts:185`) or dev `code-oss-dev` (`package.json:2`) **(external, unverified)**.
- `--password-store` is persisted in `argv.json` under `dataFolderName` (`src/vs/workbench/services/secrets/electron-browser/secretStorageService.ts:79`–80, `src/vs/platform/encryption/electron-main/encryptionMainService.ts:27`).

**A failed decryption deletes the secret.** `SecretStorageService.get` catches any decryption error, logs it and **removes the stored ciphertext** before returning `undefined` (`src/vs/platform/secrets/common/secrets.ts:139`–160, removal at `:153`–155). The cases differ:

| Situation | Result |
| --- | --- |
| Fresh, separate profile after a rename (new `nameShort`, so a new user-data dir) | Old `state.vscdb` is never opened and is left untouched. Users sign in again to GitHub and re-enter the Explain API key. |
| Reopening or copying an existing `state.vscdb` under a different Electron app name or keyring entry, or a different `password-store` | Each secret that is read fails to decrypt and is **deleted from that database on access**. This destroys the ciphertext that the original identity could still have decrypted. |

So the no-migration rule (§3.6) is also a data-safety rule:
- Never point a renamed build at an existing profile with `--user-data-dir`.
- Never copy `globalStorage/state.vscdb` without first backing it up.
- Changing the dev `package.json` `name` has the same effect on `~/.config/code-oss-dev`, because that path is hard-coded and does not move.

### 3.6 User settings and data

A renamed build would **not see** these. They are left in place, not migrated and not deleted.

| Rename | Packaged path left behind | Dev path left behind | Contents (with layout source) |
| --- | --- | --- | --- |
| `nameShort` | `~/.config/Code - OSS/` | none: dev is hard-coded to `~/.config/code-oss-dev` (`src/vs/platform/environment/node/userDataPath.ts:47`–48) | Under `User/` (`src/vs/platform/environment/common/environmentService.ts:62`):<br>• `settings.json`, `keybindings.json`, `snippets/` (`src/vs/platform/userDataProfile/common/userDataProfile.ts:197`–200). Settings include `noesis.explain.provider` and `noesis.explain.languageModel.id` (`src/vs/workbench/contrib/noesisExplain/common/explain.ts:291`–306).<br>• `profiles/` (`src/vs/platform/userDataProfile/common/userDataProfile.ts:273`).<br>• `globalStorage/state.vscdb`: encrypted secrets and extension global state (§3.5).<br>• `workspaceStorage/` (`src/vs/platform/environment/common/environmentService.ts:92`).<br>• `History/` (`src/vs/platform/environment/common/environmentService.ts:95`).<br><br>At the user-data root:<br>• `Backups/` (`src/vs/platform/environment/electron-main/environmentMainService.ts:49`).<br>• `logs/` (`src/vs/platform/environment/common/environmentService.ts:79`–82).<br>• `CachedExtensionVSIXs/` (`src/vs/platform/environment/common/environmentService.ts:133`).<br><br>Noesis consent is profile storage (`src/vs/workbench/contrib/noesisExplain/browser/explainConsentService.ts:20`), so it is lost and asked for again (fails safe). |
| `dataFolderName` | `~/.vscode-oss/` | `~/.vscode-oss-dev/` | `extensions/` (`src/vs/platform/environment/common/environmentService.ts:153`); `argv.json` (`:107`); `policy.json` (`:280`); agent sandbox temp (`src/vs/platform/agentHost/node/copilot/agentHostSandboxEngine.ts:88`). |
| `sharedDataFolderName` | `~/.vscode-oss-shared/` | same | `sharedStorage/state.vscdb` (`src/vs/platform/storage/electron-main/storageMainService.ts:203`). |
| Electron app name (`nameShort`, or dev `package.json` `name`) | keyring entry | keyring entry | Safe Storage master key **(external, unverified)**; see §3.5 for deletion on access. |

**Rules.**
- Nothing is migrated, copied, overwritten or deleted without founder approval.
- A rename starts a fresh profile.
- Any manual copy is a documented founder action that starts with a backup.
- Noesis e2e harnesses are unaffected because they pass isolated `--user-data-dir` and `--extensions-dir` (`test/noesis/e2e/native.e2e.mjs:230`–248).

### 3.7 Native model selection (Noesis side)

- `noesis.explain.languageModel.id` stores a native model identifier. It is application-scoped and read only through the SEC-01 helper (`src/vs/workbench/contrib/noesisExplain/common/explain.ts:284`–306).
- The consent origin is `lm:<vendor>/<extensionId>` (`src/vs/workbench/contrib/noesisExplain/common/providers/languageModelProvider.ts:32`–33).
- Noesis resolves models with `lookupLanguageModel` / `selectLanguageModels` (`src/vs/workbench/contrib/noesisExplain/common/providers/languageModelProvider.ts:102`–109, `:173`, `:200`–221) and sends with `sendChatRequest` (`:141`).
- The fixture vendor `noesis-fixture` / `noesis.explain-fixture` (`src/vs/workbench/contrib/noesisExplain/common/providers/nativeFixtureVendor.ts:23`) is independent of branding.

### 3.8 Native language-model registration (Copilot → `ILanguageModelsService`)

**Chain, in order:**

1. **Manifest.** Copilot declares the vendor `copilot` in `contributes.languageModelChatProviders` (`extensions/copilot/package.json:1609`–1613). It activates on `onStartupFinished` and `onLanguageModelChat:copilot` (`extensions/copilot/package.json:80`–82), with entry point `./dist/extension` (`extensions/copilot/package.json:90`).
2. **Extension point.** `languageModelChatProviders` generates `onLanguageModelChatProvider:<vendor>` activation events (`src/vs/workbench/contrib/chat/common/languageModels.ts:1028`–1045). It registers vendors and rejects duplicates (`src/vs/workbench/contrib/chat/common/languageModels.ts:1320`–1346).
3. **Enablement.** The extension must be enabled. The COP-01 fix skips the "disable chat until setup" migration only when there is **no `extensionsGallery`**. It identifies the chat extension through `defaultChatAgent.chatExtensionId` (`src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts:114`–115, `:165`–169). Two further gates: workspace trust must be granted, and the `appName` gate must pass (`extensions/copilot/src/extension/extension/vscode/extension.ts:44`–49).
4. **Activation.** `LanguageModelAccess` is created as a contribution (`extensions/copilot/src/extension/extension/vscode-node/contributions.ts:82`). It calls `vscode.lm.registerLanguageModelChatProvider('copilot', provider)` (`extensions/copilot/src/extension/conversation/vscode-node/languageModelAccess.ts:272`–279). Models are cleared when there is no GitHub session (`extensions/copilot/src/extension/conversation/vscode-node/languageModelAccess.ts:280`–285).
5. **Extension host.** `src/vs/workbench/api/common/extHost.api.impl.ts:1941`–1942 → `src/vs/workbench/api/common/extHostLanguageModels.ts:161`–164 → RPC `$registerLanguageModelProvider(vendor)`.
6. **Main thread.** `src/vs/workbench/api/browser/mainThreadLanguageModels.ts:98`–116 registers with `ILanguageModelsService`. It marks every model **not** from `defaultChatAgent.chatExtensionId` as BYOK (`:105`–115).
7. **Service.** `ILanguageModelsService.registerLanguageModelProvider` throws for an unknown vendor or a duplicate registration (`src/vs/workbench/contrib/chat/common/languageModels.ts:1675`–1685).

**Effect of branding identifiers on this chain:**

| Identifier | Effect |
| --- | --- |
| `nameShort`, `applicationName`, `urlProtocol`, `dataFolderName`, `sharedDataFolderName`, `linux*`, icons, `win32*`, `darwin*` | **None.** No step reads them. Changing `nameShort` or `dataFolderName` loses the GitHub session (§3.5), so models disappear until the founder signs in again (step 4). |
| `nameLong` (`appName`) | **Indirect.** It is the Copilot activation gate in step 3; expected to pass, tested in B1. |
| `version` | **Direct.** It decides whether the Copilot manifest (`^1.149.0`) is accepted. Keep it. |
| `defaultChatAgent.chatExtensionId`, `extensionsGallery` (absent) | **Direct.** They drive enablement (step 3) and the BYOK flag (step 6). Keep the first verbatim and leave the second absent. |
| Extension id `GitHub.copilot-chat`, vendor `copilot` | **Direct.** These are registration and consent identities. Keep them. |

## 4. Coexistence with VS Code and other Code - OSS builds

| Location | Microsoft VS Code **(external, unverified)** | This build, packaged | This build, dev (`scripts/code.sh`) |
| --- | --- | --- | --- |
| User data | `~/.config/Code` | `~/.config/Code - OSS` | `~/.config/code-oss-dev` |
| Extensions / argv | `~/.vscode/` | `~/.vscode-oss/` | `~/.vscode-oss-dev/` |
| Shared data | `~/.vscode-shared` (by analogy) | `~/.vscode-oss-shared/` | `~/.vscode-oss-shared/` (no suffix) |
| URL scheme | `vscode` | `code-oss` | `code-oss` (not registered on Linux) |
| Remote server data | `~/.vscode-server` | `~/.vscode-server-oss` | `~/.vscode-server-oss-dev` |

**Microsoft VS Code.** Noesis never reads or writes `~/.vscode` or `~/.config/Code`. Every identifier above differs.

**The real collision risk is other Code - OSS-based builds.**
- Any other Code - OSS dev checkout shares `~/.config/code-oss-dev`, `~/.vscode-oss-dev` and `~/.vscode-oss-shared`.
- Other OSS distributions commonly use `~/.vscode-oss` **(external, unverified)**.
- The `code-oss` URL scheme goes to whichever build registered last.

**Identifiers that must become Noesis-unique to isolate Noesis:** `dataFolderName`, `sharedDataFolderName`, `nameShort`, `urlProtocol`, `linuxDesktopName`, `applicationName` and `serverDataFolderName`.

**Dev builds stay on `code-oss-dev`** unless `src/vs/platform/environment/node/userDataPath.ts:47`–48 is changed (an upstream file) or `--user-data-dir` is passed.

## 5. About dialog: adding Noesis identity concisely

**Target text:**

```
Noesis 0.2.2 (commit …)
Based on Code - OSS 1.149.0 · © Microsoft Corporation, MIT
Electron … / Chromium … / Node.js … / V8 … / OS …
```

**Implementation:**
1. Add an optional `noesisVersion` to `IProductConfiguration` (`src/vs/base/common/product.ts`) and to `product.json`.
2. In `createNativeAboutDialogDetails` (`src/vs/platform/dialogs/electron-browser/dialog.ts:28`–42) and `createBrowserAboutDialogDetails` (`src/vs/workbench/browser/parts/dialogs/dialog.ts:55`–70), when `noesisVersion` is set:
   - prepend `Noesis: {noesisVersion}`;
   - relabel `Version:` as `Code - OSS: {version}`.
3. Keep the Copilot runtime/SDK lines.
4. Do not edit copyright strings (`build/lib/electron.ts:160`–161), licence files or source headers.

The title stays `nameLong`, so it changes only in Step B1.

## 6. Recommended ordered change list for v0.2.2

### Step A — safe visual changes (implementable now)

Step A changes no identifier that an extension, a data path, the OS or a service consumes.

| # | Change | Where | Test |
| --- | --- | --- | --- |
| A1 | Replace icon **contents**, keeping file names: `resources/linux/code.png` (1024²), `resources/linux/rpm/code.xpm`, `src/vs/workbench/browser/media/code-icon.svg`, `src/vs/workbench/browser/parts/editor/media/letterpress-*.svg`. Optional: `resources/server/*`, `resources/darwin/code.icns`, `resources/win32/code*.{ico,png}`. | Icon asset table (§2) | Dev window/taskbar icon (`src/vs/platform/windows/electron-main/windows.ts:234`); title-bar and Welcome logo. |
| A2 | About-dialog Noesis lines and `noesisVersion` field (title unchanged until B1) | §5 | About shows the Noesis and Code - OSS versions; Copy button output; unit test for the details builder. |
| A3 | `reportIssueUrl` → Noesis repository issues | `product.json:34` | Help → Report Issue opens the Noesis repository. |
| A4 | Desktop and AppStream text: `Comment=`, `Keywords=`, summary, description, URL, screenshot | `resources/linux/code.desktop:3`, `:13`; `resources/linux/code.appdata.xml:7`–17 | Inspect generated deb/rpm files. |
| A5 | Founder-local desktop entry in `~/.local/share/applications/`: `Name=Noesis`, `Exec=<checkout>/scripts/code.sh --user-data-dir … --extensions-dir …`, `Icon=<new png>`, `StartupWMClass=` set to the observed class | Outside the repo; documentation only | Launch from the menu. Read the class with `xprop WM_CLASS` (X11) or `app_id` (Wayland), then set `StartupWMClass`. |
| A6 | Optional: a `window.title` user setting (row 4a) | User settings | Title shows the configured text. |

### Step B — identity changes (each needs approval and the named tests)

Order: B1 → B5. Ship one PR per step, use a fresh profile and do **not** migrate data.

| # | Change | Effect | Required tests |
| --- | --- | --- | --- |
| B1 | `nameLong` `Noesis` (dev shows `Noesis Dev`) | Window title, About, menus, `.desktop` `Name`, and `vscode.env.appName` (§3.1). | **Copilot still activates:** Developer: Show Running Extensions lists `GitHub.copilot-chat` (gate at `extensions/copilot/src/extension/extension/vscode/extension.ts:44`–49).<br>**Select Explain Model** lists `copilot` models after sign-in.<br>Explain with Copilot (founder, manual).<br>Explain, native and walkthrough e2e. |
| B2 | `dataFolderName` `.noesis`, `sharedDataFolderName` `.noesis-shared` | Extensions, `argv.json` and shared storage move to `~/.noesis[-dev]` and `~/.noesis-shared`. | Fresh-profile launch, then check that nothing new appears under `~/.vscode-oss*`.<br>VSIX install and activation.<br>Builtins and Copilot listed.<br>All three e2e harnesses. |
| B3 | `nameShort` `Noesis` | Packaged user data moves to `~/.config/Noesis`; new keyring entry. | **Packaged build:**<br>• GitHub device-code sign-in → restart → session persists.<br>• Copilot model listing.<br>• Explain API key persists across a restart.<br>• Confirm the old `~/.config/Code - OSS` is untouched (§3.5). |
| B4 | `applicationName` `noesis`; `linuxIconName` `noesis`; `linuxDesktopName` (reverse-DNS chosen by the founder) | Binary becomes `.build/electron/noesis`. **Re-run `node build/lib/electron.ts` or preLaunch first**, or `scripts/code.sh` and `VSCODE_SKIP_PRELAUNCH=1` e2e runs fail.<br>**Do not build a `.deb`** until `resources/linux/debian/postinst.template:42` is guarded: a name other than `code-oss` makes it install the Microsoft apt repository and key.<br>Also changes the GitHub `X-Client-Application` header. | `scripts/code.sh` launch.<br>All three e2e harnesses.<br>GitHub sign-in round trip.<br>Copilot model listing.<br>If packaging: inspect the generated `postinst`, then deb/rpm install (menu, icon, WM grouping). |
| B5 | `urlProtocol` `noesis`, plus an `x-scheme-handler/noesis` desktop entry for the founder launch | `vscode.env.uriScheme`, deep links, Copilot upgrade redirect, Microsoft-auth callbacks. | `xdg-open 'noesis://GitHub.copilot-chat/upgrade-success'` reaches the app.<br>GitHub sign-in: flows still device code / PAT.<br>Copilot listing.<br>An extension `asExternalUri(noesis://…)` round trip. |
| B6 (defer) | `serverApplicationName`, `serverDataFolderName`, tunnel names, `darwin*`, all `win32*` (with new GUIDs) | Remote, macOS and Windows only. | Only when those targets are built. |

### Step C — preserve intentionally

| Identifier | Reason |
| --- | --- |
| `version`, `date`, `commit` semantics | Engine checks, Copilot `^1.149.0`, `Editor-Version`, GitHub metadata, LM registration (§3.2, §3.8). |
| `defaultChatAgent`; `extensionsGallery` absent | Copilot setup, entitlement, enablement and BYOK flag (§3.8). |
| `trustedExtensionAuthAccess`, `builtInExtensionsEnabledWithAutoUpdates` | Copilot auth trust and enablement (COP-01). |
| Extension ids, LM vendor `copilot`, GitHub client id, redirect URLs, `VALID_DESKTOP_CALLBACK_SCHEMES` | Secret keys, registration and auth flows (§3.3, §3.5, §3.8). |
| Copilot `INTEGRATION_ID = 'code-oss'` | Copilot API integration identity. |
| `noesis.explain.*` settings, secret and storage keys | Already Noesis-named; SEC-01 tests depend on them. |
| `quality`, `updateUrl`, `releaseNotesUrl`, telemetry/crash fields (all absent); `appHost` | Behaviour, privacy and API gating (rows 22, 23, 25). |
| Licence fields, `LICENSE.txt`, `ThirdPartyNotices.txt`, copyright headers, Electron `companyName`/`copyright` | MIT notices must be retained; out of scope. |
| Gulp task names, `VSCode-linux-*` folder, `package.json` name `code-oss-dev`, `src/vs/platform/environment/node/userDataPath.ts:47`–48 | Upstream build files: renaming adds merge cost, and the dev `name` keys the dev keyring entry (§3.5). |
| Existing data in `~/.config/Code - OSS`, `~/.config/code-oss-dev`, `~/.vscode-oss*` | No migration, overwrite or deletion without approval. Decryption failures delete secrets (§3.5). |

## 7. Summary

- **Step A is visual only:** icons, About lines (`noesisVersion`), issue URL, desktop/AppStream text, a local desktop entry. The Linux dev window icon is `resources/linux/code.png`.
- **`nameLong` is class 2, not visual.** It is `vscode.env.appName`, and Copilot gates activation on it, so it moved to Step B1 with an activation test.
- **Data identity is product-driven.**
  - `nameShort` sets the packaged user-data dir and the Electron/keyring name.
  - `dataFolderName` sets the extensions dir and `argv.json`.
  - Dev builds always use `~/.config/code-oss-dev`.
- **Secret key names are product-independent, but a failed decryption deletes the secret.** A fresh profile is safe; reopening or copying an old database under a new identity destroys its secrets. Hence no migration without approval and a backup.
- **GitHub sign-in uses device code or PAT** (no client secret, unsupported client), so `urlProtocol` affects deep links, the Copilot upgrade redirect and Microsoft auth, not GitHub sign-in.
- **Native LM registration** (`copilot` vendor → `ILanguageModelsService`) depends on `version`, `defaultChatAgent`, the extension id and vendor, and the `appName` activation gate. It does not depend on names, folders, schemes or icons.
- **Packaging trap:** a `.deb` built with `applicationName` other than `code-oss` adds Microsoft's apt repository.
- **Noesis code is identity-agnostic.**
