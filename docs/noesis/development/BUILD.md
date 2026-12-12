# Noesis — build record

Historical Phase 1 status: **Complete — build, UI edit/save and clean shutdown verified** · Recorded: 2026-11-29 · Task: P1-001

## Icons

The approved Astra 02-C Accent assets live in `resources/noesis/brand/`. The platform icons use the near-black PNG exports, including the dedicated 16 and 24 px artwork in the Windows ICO. The workbench uses the standalone accent mark and the white and black letterpress artwork. [Brand kit](../design/branding/BRAND_KIT.md)

Regenerate the assets offline with Pillow 13.

```bash
python3 scripts/noesis/brand/build-platform-icons.py
bash test/noesis/scripts/platform-icons.test.sh
```

The Linux file checks verified the 1024 px RGBA PNG against the approved bytes, decoded the 1024 px RPM XPM, compared the Windows ICO frames and tile downscales to their sources, opened the ICNS with Pillow, and checked the SVGs against the kit. XPM supports binary transparency, so conversion treats alpha below 128 as transparent. Pillow 13 emits ICNS entries for 16 and 32 pt at 2× and for 128, 256 and 512 pt at 1× and 2×. Windows and macOS integration and Linux runtime rendering remain unverified.

The shared workbench accent mark also appears on light surfaces, including the custom title bar and Welcome views. Its platinum stroke needs a light-surface variant on white or near-white backgrounds. The workbench CSS selects each letterpress SVG. The SVGs supply the opacity, retaining the standard dark and light values and approximating the former high-contrast gray fills by compositing the approved white and black inks at reduced opacity.

## Checkout and environment

Repository: `/home/qhukz/Projects/Noesis`; origin: `https://github.com/qhukz13/Noesis`. Baseline `c8678e0d2a3aaff080b1f64a3637d067badece7e` adds documentation over upstream `f37e18ef4e3ac13a1500ee8c7ef7c580aa032496`. No upstream source, license or product branding changed.

| Item | Observed requirement / result |
|---|---|
| Host | Void Linux x86_64, kernel 6.18.60_1; X11 `DISPLAY=:0` |
| Resources | 7.7 GiB RAM, 8 GiB swap; initially about 2.4 GiB RAM available and 751 GiB disk free. Native compilation increased memory/swap use. |
| Node | `.nvmrc` pins 24.22.3; system 26.8.2 fails the required major. Installed isolated official Node 24.22.3. |
| Package manager | `package.json` pins pnpm 12.16.0; invoked through the pinned Node's Corepack. |
| Native target | Electron 43.8.13; node-gyp 12.3.0 observed. |
| Compiler tools | gcc/g++ 14.2.1, make, Python 3.14.8 and pkg-config available. |
| Missing native dependencies | `pkg-config` could not resolve libsecret-1, xkbfile or krb5. Void development packages: libsecret-devel, libxkbfile-devel, mit-krb5-devel. |

## Initial attempt and resolved problems

Downloaded `https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-x64.tar.xz` and official `SHASUMS256.txt` into `/home/qhukz/.local/share/noesis-toolchain/`. Verified archive SHA256 `4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb` against the manifest and extracted there with Python tarfile's data filter. This did not replace system Node.

Actual dependency commands, run in the checkout:

```bash
export PATH=/home/qhukz/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH
node --version
corepack pnpm --version
set -o pipefail
corepack pnpm install --frozen-lockfile 2>&1 | tee /home/qhukz/.local/state/noesis-build/install.log
```

Version checks returned v24.22.3 and 12.16.0. Preinstall and the 2355-entry supply-chain check passed. pnpm processed 57 workspace projects and added 2168 packages. Electron and Node headers downloaded successfully; several native modules compiled, including spdlog and Parcel watcher. No feed-authentication failure was observed before stopping. This is **not a successful dependency installation**: kerberos 2.1.1 compilation failed with `fatal error: gssapi/gssapi.h: No such file or directory` and node-gyp/make exit 2. The remaining install process was interrupted after the prerequisite failure was confirmed; shell exit 130. Full local log is at the path above, outside the repository. Partial dependencies/cache remain for retry.

An initial system-pnpm bootstrap added package-manager metadata to pnpm-lock.yaml. That task-generated change was restored to HEAD; the checked-in lockfile is unchanged.

`sudo -n true` required a password. The founder attempted:

```bash
sudo xbps-install -S libsecret-devel libxkbfile-devel mit-krb5-devel
```

XBPS aborted before installation: repository dbus-libs 1.16.4_1 conflicts with installed dbus/dbus-x11 1.16.2_2, and libzstd 1.6.0_1 conflicts with installed zstd 1.5.7_1. This requires host package maintenance with founder privileges. No forced package installation or source workaround was used.

## Host recovery (completed by founder before retry)

The [Void Handbook](https://docs.voidlinux.org/xbps/index.html) documents `sudo xbps-install -Su` for system updates, repeated if XBPS itself is updated first. The founder should review and perform that system transaction, then retry the development-package command above. Do not force dependency breaks. System maintenance may affect applications outside Noesis and cannot be completed through passwordless sudo here.

The initial recovery plan was the following; the successful run used sequential build lanes as recorded below:

```bash
cd /home/qhukz/Projects/Noesis
export PATH=/home/qhukz/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH
pkg-config --modversion libsecret-1 xkbfile krb5
set -o pipefail
corepack pnpm install --frozen-lockfile 2>&1 | tee /home/qhukz/.local/state/noesis-build/install-retry.log
# Only after successful dependency installation:
corepack pnpm run build-fast 2>&1 | tee /home/qhukz/.local/state/noesis-build/build.log
# Only after successful build:
./scripts/code.sh --user-data-dir /home/qhukz/.local/state/noesis-build/profile --extensions-dir /home/qhukz/.local/state/noesis-build/extensions
```

Check current upstream instructions before retrying. Full build-fast includes client/extensions/Copilot; watch resource use on this host and sequence supported build lanes if concurrent work exhausts memory. Do not disable Electron sandboxing as a routine workaround. Verify the actual window, open/save a disposable text fixture, shutdown and logs using the isolated profile. Record failures separately from successes. A successful transpile is not a typecheck or a launch verification.

## Successful retry and actual build commands

The founder installed the missing packages. pkg-config reports libsecret-1 0.21.7, xkbfile 1.2.0 and krb5 1.21.3. With the pinned Node PATH, `corepack pnpm install --frozen-lockfile` completed with exit 0 in 10m 34.9s. Kerberos, native-keymap, node-pty and SQLite compiled successfully, including the remote Node-runtime dependencies. The full retry output is `/home/qhukz/.local/state/noesis-build/install-retry.log`. Compiler warnings did not fail installation.

To reduce concurrent memory pressure, executed the same three build lanes sequentially instead of the all-lanes build-fast invocation:

```bash
export PATH=/home/qhukz/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH
corepack pnpm run build-fast --client-only > /home/qhukz/.local/state/noesis-build/build-client.log 2>&1
corepack pnpm run gulp transpile-extensions compile-extension-media > /home/qhukz/.local/state/noesis-build/build-extensions.log 2>&1
corepack pnpm -C extensions/copilot run compile > /home/qhukz/.local/state/noesis-build/build-copilot.log 2>&1
```

All three exited 0. Client transpilation processed 12178 source files and copied 2437 resources; its lane finished in about 29s. Extension compilation reported zero errors; media and Copilot bundles completed. These fast JavaScript lanes transpile, rather than performing a full client/extension typecheck. No source changes justified broad unit/integration suites; those were not run. The build-fast cache records the client lane only because extension/Copilot commands were run separately.

## Actual launch and UI smoke verification

Created `/home/qhukz/.local/state/noesis-build/smoke/baseline.txt` with one disposable line, then ran:

```bash
export PATH=/home/qhukz/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH
./scripts/code.sh --user-data-dir /home/qhukz/.local/state/noesis-build/profile --extensions-dir /home/qhukz/.local/state/noesis-build/extensions --remote-debugging-port=9223 --new-window /home/qhukz/.local/state/noesis-build/smoke/baseline.txt > /home/qhukz/.local/state/noesis-build/launch.log 2>&1
```

Upstream prelaunch downloaded Electron and built-in debug extensions. X11 showed a real 1200×800 `Code - OSS Dev` window; the rendered title became `baseline.txt - Code - OSS Dev`. Used the installed Playwright Chromium CDP client at `http://127.0.0.1:9223`, continued without signing in, completed the first-run screen, focused the editor, pressed Ctrl+End, inserted `Saved through Code - OSS UI` and a newline, then pressed Ctrl+S. Reading the fixture from disk confirmed both original and inserted lines. Screenshot `/home/qhukz/.local/state/noesis-build/editor-smoke.png` was visually inspected. Restricted Mode remained enabled; no repository was trusted or edited.

Ctrl+Shift+W closed the editor window. The launch process exited 0 and the extension host logged exit 0. The temporary debugging endpoint is no longer running. For ordinary launch, omit `--remote-debugging-port=9223`; it was used only for this smoke check. The application was intentionally closed after verification.

## Limitations and observed warnings

- Fontconfig reported cache-version mismatch; Mesa/VAAPI reported incomplete Haswell Vulkan/video support and GPU sandbox initialization warnings. The editor rendered and saved normally; no sandbox-disabling flags were used.
- Remote tunneling is unavailable because upstream Code - OSS product.json lacks tunnel configuration. Agent-host MCP receipt discovery reported `policy-context-unavailable`; no Copilot account or model was configured. These did not block basic editing and are not claims that those integrations work.
- The isolated user-data/extensions directories do not isolate every upstream side effect: the host created shared storage at `/home/qhukz/.vscode-oss-shared/sharedStorage/state.vscdb`. No existing settings were intentionally changed. No exhaustive network/privacy audit, extension compatibility inventory or other-platform test was performed; optional services must be evaluated before relying on them.
- Upstream prelaunch/package-manager bootstrapping again added only @pnpm/exe metadata to pnpm-lock.yaml. Restored this task-generated diff to HEAD after shutdown. Source, product configuration and lockfile remain unchanged. A future run may repeat this local metadata change.
- A read-only Antigravity review was attempted but unavailable due service quota; local build and UI checks above provide the verification evidence.

## Final result and next task

**P1-001 / Phase 1 complete; ENG-001 satisfied on this machine.** Pinned dependencies, client/extensions/Copilot build, real X11 launch, disposable-file edit/save and clean shutdown all succeeded. Logs/screenshots/fixture remain outside the repository for inspection. No Noesis feature implementation, product rebranding, upstream source/license changes, commit or push was performed.

The Phase 1 stopping point above is historical. Current authorization is in [CURRENT_TASK](CURRENT_TASK.md); v0.1 results and the next milestone are in [HANDOFF](HANDOFF.md).

COP-01: before a dev launch, build the in-tree provider with `corepack pnpm -C extensions/copilot run compile` (included in full build-fast); client-only transpilation does not produce `extensions/copilot/dist/extension.js`. See [Copilot loading and sign-in](../research/COPILOT.md).

## v0.2 checkpoint

`noesis-v0.2` at `ad941fc45ec` is an integration checkpoint, not a stable release. The orchestrator verified exact revision `ad941fc45ec` on 2026-12-05: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain real-app e2e 5/5 and walkthrough real-app e2e 10/10 passed. Explain covered selection → question/depth → preview → three highlighted steps across two files, malformed/all-invalid response errors, a byte-identical workspace and no consent prompt for the local fixture.

Only the deterministic fixture provider has been exercised. **Real-model integration is unverified; no real AI-generated explanation has been produced.** The OpenAI-compatible adapter is untested against a real endpoint. See [TESTING](TESTING.md#v02-verified-results) for regression commands, including Explain e2e. The records below remain historical.

## Walkthrough prototype

Recorded: 2026-12-04 · **v0.1 complete on `066441e` (orch/integration)**

Verified on integrated revision `066441e` (2026-12-05): NW-01 + NW-04c fixtures + NW-02b engine head `995f09e` + NW-03 UI head `6058ee3` + NW-05/05b/05c harness. Full client typecheck (`tsc -p src/tsconfig.json --noEmit --skipLibCheck`), oxlint on the contribution and fast transpile pass. Node unit tests: 100 passing; renderer tests: 31 passing, 0 failing; fixture oracle: 22 passing; real-app e2e: 10/10 scenarios pass. [TESTING](TESTING.md) records coverage and limitations.

Full compile: `gulp compile` finished with 0 errors (2.17 min). The Copilot extension compile (`pnpm -C extensions/copilot run compile`) passed. `pnpm run compile` itself is not usable here because a nested pnpm v11.8.0 is on PATH; the gulp entry point was run directly under Node 24.22.3.

```bash
export PATH=$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH
# in a checkout of orch/integration with dependencies installed (e.g. ~/Projects/noesis-worktrees/_build)
node build/next/index.ts transpile
WS=$(bash test/noesis/demo-workspace.sh)
VSCODE_SKIP_PRELAUNCH=1 ./scripts/code.sh "$WS" --user-data-dir /tmp/noesis-demo/profile --extensions-dir /tmp/noesis-demo/extensions
# tests
node --test test/noesis/fixtures.test.mjs
node node_modules/mocha/bin/mocha.js test/unit/node/index.ts --delay --ui=tdd --exit --runGlob '**/noesisWalkthrough/test/{common,node}/**/*.test.js'
VSCODE_SKIP_PRELAUNCH=1 ./scripts/test.sh --runGlob '**/noesisWalkthrough/test/browser/**/*.test.js'
node test/noesis/e2e/walkthrough.e2e.mjs --out /tmp/noesis-e2e
```

See the [handoff demo](HANDOFF.md#demo). Verification is limited to Void Linux X11; no screen-reader test yet.

## Launch and desktop entry (Linux)

Two scripts under `scripts/noesis/` launch the dev build with an isolated profile and manage a user-level Linux desktop entry:

- **`scripts/noesis/launch.sh`**: changes into the checkout root and executes `./scripts/code.sh` via `/usr/bin/env -- ./scripts/code.sh` (so Bash's `exec` builtin does not expand the relative path to an absolute pathname containing spaces, which would break upstream `scripts/code.sh:9`'s unquoted `readlink -f $0`), always passing `--user-data-dir "${NOESIS_USER_DATA_DIR:-$HOME/.noesis-dev/user-data}"` and `--extensions-dir "${NOESIS_EXTENSIONS_DIR:-$HOME/.noesis-dev/extensions}"`, and forwarding any extra arguments. It clears inherited `VSCODE_APPDATA`, `VSCODE_PORTABLE`, and `VSCODE_EXTENSIONS` so they cannot override the isolated profile, and rejects conflicting `--user-data-dir` / `--extensions-dir` / `--password-store` CLI arguments (use the `NOESIS_*` env vars instead). Optional environment variables:
  - `NOESIS_NODE_BIN`: prepended to `PATH` when set (for example, `$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin`).
  - `NOESIS_SKIP_PRELAUNCH=1`: sets `VSCODE_SKIP_PRELAUNCH=1` to skip prelaunch checks when already built; otherwise `VSCODE_SKIP_PRELAUNCH` is unset.
  - `NOESIS_USER_DATA_DIR` / `NOESIS_EXTENSIONS_DIR`: override the default isolated user-data and extensions directories.
  - `NOESIS_PASSWORD_STORE`: defaults to `basic` (passing `--password-store=basic` so secrets such as GitHub/Copilot sign-in persist without an OS keyring); accepts `basic`, `gnome-libsecret`, `kwallet`, `kwallet5`, `kwallet6`, or `auto`/empty (omits `--password-store` to keep upstream auto-detection), and rejects other values. Security trade-off: `basic` stores secrets in the profile's state database protected only by a fixed key (obfuscation rather than encryption), accepted for this dev profile by founder decision (2026-12-08). Existing secrets written under a different store cannot be decrypted and are deleted by upstream (`src/vs/platform/secrets/common/secrets.ts:139-160`), so the user may need to sign in once more.

```bash
# Launch from a terminal with an isolated profile
NOESIS_SKIP_PRELAUNCH=1 \
NOESIS_NODE_BIN="$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin" \
./scripts/noesis/launch.sh /path/to/folder
```

- **`scripts/noesis/install-desktop-entry.sh`**: writes only the user-level desktop entry `~/.local/share/applications/noesis-dev.desktop` (no `sudo`, no system directories, no `x-scheme-handler` / URL protocol registration). `Exec` points to `<checkout>/scripts/noesis/launch.sh %F` (verified executable before installing) and `Icon` points to `<checkout>/resources/linux/code.png`. Runs `update-desktop-database ~/.local/share/applications` if available. Refuses to overwrite or remove a file that does not carry its marker line (`# Managed-By: noesis-install-desktop-entry`).
  - `--dry-run`: prints the generated `.desktop` file to stdout without writing anything.
  - `--uninstall`: removes only `~/.local/share/applications/noesis-dev.desktop` (when managed by the script) and refreshes the desktop database if available.
  - `StartupWMClass=code-oss-dev`: Electron dev builds read `package.json:2` (`"name": "code-oss-dev"`), and `src/mainImpl.ts:70-78` only calls `app.setDesktopName()` for Snaps or when `/usr/share/applications/com.visualstudio.CodeOSS.desktop` (`product.json:31`) exists. If a system Code - OSS desktop file is installed or your window manager reports a different class, inspect a running window with `xprop WM_CLASS`.
  - When launched from a desktop menu, `launch.sh` inherits the desktop session's `PATH` (ensure Node 24 is on the session `PATH` or export `NOESIS_NODE_BIN` in the session environment).

```bash
./scripts/noesis/install-desktop-entry.sh --dry-run
./scripts/noesis/install-desktop-entry.sh
./scripts/noesis/install-desktop-entry.sh --uninstall
```

### Isolated profile and coexistence with VS Code

Without explicit profile flags, a Noesis dev build still defaults its user-data directory to `~/.config/code-oss-dev` (`src/vs/platform/environment/node/userDataPath.ts:47-49,99`), while its product-configured data folders now use `~/.noesis-dev` (`product.json:5` `dataFolderName: ".noesis"` with the `-dev` suffix from `src/vs/platform/product/common/product.ts:48` and `src/mainImpl.ts:478-481`) and `~/.noesis-shared` (`product.json:6` `sharedDataFolderName: ".noesis-shared"`, unsuffixed).

- **Isolated by `launch.sh`**: user data at `~/.noesis-dev/user-data`, extensions at `~/.noesis-dev/extensions` (both overridable via `NOESIS_USER_DATA_DIR` / `NOESIS_EXTENSIONS_DIR`; `launch.sh` already uses `~/.noesis-dev/extensions`), and (when installed) the user-level desktop entry at `~/.local/share/applications/noesis-dev.desktop`.
- **Noesis-owned dev data folders (BR-01 Step B1)**: dev builds now read/write `~/.noesis-dev/argv.json` (`src/mainImpl.ts:472-484`, `src/vs/platform/environment/common/environmentService.ts:107`), default extensions at `~/.noesis-dev/extensions` (`src/vs/platform/environment/common/environmentService.ts:153`), optional file policies at `~/.noesis-dev/policy.json` (`src/vs/platform/environment/common/environmentService.ts:280`), and shared data/storage at `~/.noesis-shared` (`src/vs/platform/environment/common/environmentService.ts:168`). Packaged builds use `~/.noesis` and `~/.noesis-shared`.
- **No automatic migration from `~/.vscode-oss*`**: existing `~/.vscode-oss-dev` and `~/.vscode-oss-shared` directories are left untouched — nothing copies, moves, overwrites, or deletes them. Consequently:
  - `~/.noesis-dev/argv.json` starts fresh, so runtime flags previously saved in `~/.vscode-oss-dev/argv.json` (such as a chosen `password-store` or `crash-reporter-id`) are not carried over.
  - Extensions previously installed into the default `~/.vscode-oss-dev/extensions` directory are not visible unless `--extensions-dir` is used explicitly (`launch.sh` already points to `~/.noesis-dev/extensions`).
  - Shared storage in `~/.noesis-shared/sharedStorage/state.vscdb` starts fresh rather than reusing `~/.vscode-oss-shared`.
  - **Rust CLI data directory and Noesis migration guard**: standard editor dev launches (`scripts/noesis/launch.sh` → `scripts/code.sh` → Electron) do not invoke the Rust CLI. However, `scripts/code-cli.sh:39-44` runs `out/cli.js` with `VSCODE_DEV=1`, and `src/vs/code/node/cli.ts:56-82` (lines `73-74`) spawns `cargo run -- <subcommand> ...` in `cli/` on demand for `NATIVE_CLI_COMMANDS` (`tunnel`, `serve-web`, `agent` from `src/vs/platform/environment/node/argv.ts:48`), gated on `product.tunnelApplicationName` (`"code-tunnel-oss"` at `product.json:16`). Cargo's `cli/build.rs` reads `VSCODE_CLI_PRODUCT_JSON` (packaged CI, `build/azure-pipelines/cli/cli-compile.yml:21,24`) or falls back to `../product.json` (`cli/build.rs:147-166`, lines `158-159`) and emits `cargo:rustc-env=VSCODE_CLI_DATA_FOLDER_NAME=.noesis` (`cli/build.rs:43-65,103-110,129-132`), so `cli/src/constants.rs:105-108` resolves `DEFAULT_DATA_PARENT_DIR` to `".noesis"` in both dev `cargo run` and packaged CLI builds. On startup before dispatch, `cli/src/bin/code/main.rs:54` calls `LauncherPaths::migrate`; the upstream `~/.vscode-cli` rename migration is disabled by the Noesis guard in `cli/src/state.rs:154-182` (founder decision 2026-12-07; regression test at `cli/src/state.rs:357-378`), which resolves `~/.noesis/cli` directly without touching `~/.vscode-cli`.
- **Coexistence with VS Code**: VS Code's own directories (`~/.vscode`, `~/.vscode-cli`, `~/.config/Code`, `~/.config/Code - Insiders`) and existing `~/.vscode-oss*` directories are never migrated, copied, or deleted by either script, by the Noesis dev editor launch, or by the guarded Rust CLI.

#### Audited `dataFolderName` / `sharedDataFolderName` consumers (BR-01 Step B1)

| Area | Source (`file:line`) | Behavior with `.noesis` / `.noesis-shared` |
|---|---|---|
| Product & dev suffix | `product.json:5-6`, `src/vs/base/common/product.ts:141-142`, `src/vs/platform/product/common/product.ts:44-50` | Dev runs (`VSCODE_DEV`) append `-dev` to `dataFolderName` (`.noesis-dev`); `sharedDataFolderName` stays `.noesis-shared`. |
| `argv.json` | `src/mainImpl.ts:472-484`, `src/vs/platform/environment/common/environmentService.ts:101-108` | Resolves `~/.noesis-dev/argv.json` (dev) or `~/.noesis/argv.json` (packaged) unless `VSCODE_PORTABLE` is set; downstream locale, log-level, password-store, accessibility, and sync readers follow `argvResource`. |
| Default extensions dir | `src/vs/platform/environment/common/environmentService.ts:137-154` | Resolves `~/.noesis-dev/extensions` (dev) or `~/.noesis/extensions` (packaged) unless `--extensions-dir`, `VSCODE_EXTENSIONS`, or `VSCODE_PORTABLE` is set (matches `scripts/noesis/launch.sh:17,68`). Upstream dev-only `control.json` stays hard-coded to `~/.vscode-oss-dev/extensions/control.json` (`src/vs/platform/extensionManagement/common/extensionsScannerService.ts:1093`, `src/vs/server/node/extensionsScannerService.ts:34`, `build/lib/builtInExtensions.ts:48`, `build/builtin/browser-main.js:13`). |
| Shared storage | `src/vs/platform/environment/common/environmentService.ts:157-169`, `src/vs/platform/storage/electron-main/storageMainService.ts:200-209`, `src/vs/platform/storage/common/storageService.ts:145`, `scripts/code-oss-launcher/launch.ts:358-366` | Opens `~/.noesis-shared/sharedStorage/state.vscdb` (unsuffixed; overridable via `--shared-data-dir` / `VSCODE_PORTABLE`). No migration from `~/.vscode-oss-shared`. |
| Agent plugins & sandbox temp | `src/vs/platform/userDataProfile/electron-main/userDataProfile.ts:46,74-91`, `src/vs/workbench/contrib/chat/browser/agentPluginRepositoryService.ts:71-74`, `src/vs/platform/sandbox/common/terminalSandboxService.ts:15-18`, `src/vs/platform/agentHost/node/copilot/agentHostSandboxEngine.ts:88`, `src/vs/workbench/contrib/terminalContrib/chatAgentTools/common/terminalSandboxService.ts:215-220`, `src/vs/workbench/contrib/mcp/common/mcpSandboxService.ts:399-403` | Local agent plugins use `~/<dataFolderName>/agent-plugins`; local sandbox temp dirs use `~/<dataFolderName>/tmp` (remote contexts prefer `serverDataFolderName`). |
| CLI | `scripts/code-cli.sh:39-44`, `src/vs/code/node/cli.ts:56-82`, `src/vs/code/node/cliProcessMain.ts:188-190,232`, `cli/build.rs:43-65,103-110,129-132,147-166`, `build/azure-pipelines/cli/cli-compile.yml:21,24`, `cli/src/constants.rs:105-108`, `cli/src/bin/code/main.rs:54`, `cli/src/state.rs:154-199,357-378`, `build/gulpfile.vscode.ts:433-444`, `build/lib/copilot.ts:39,52`, `resources/win32/bin/copilot.sh:16,47` | Node CLI inherits `NativeEnvironmentService` paths; Windows POSIX Copilot shim substitutes `@@DATAFOLDER@@`; Cargo's `cli/build.rs` reads `VSCODE_CLI_PRODUCT_JSON` (packaged CI, `build/azure-pipelines/cli/cli-compile.yml:21,24`) or falls back to `../product.json` (`cli/build.rs:158-159`) and emits `cargo:rustc-env=VSCODE_CLI_DATA_FOLDER_NAME=.noesis` (`cli/build.rs:103-110`), so `cli/src/constants.rs:105-108` resolves `~/.noesis/cli` in both dev `cargo run` (invoked on demand via `scripts/code-cli.sh:39-44` → `src/vs/code/node/cli.ts:73-74`) and packaged builds. `cli/src/bin/code/main.rs:54` calls `LauncherPaths::migrate` before dispatch; the upstream `~/.vscode-cli` rename migration is now disabled by the Noesis guard in `cli/src/state.rs:154-182` (founder decision 2026-12-07; regression test at `cli/src/state.rs:357-378`), which resolves `~/<DEFAULT_DATA_PARENT_DIR>/cli` without touching `~/.vscode-cli`. |
| Server | `src/vs/server/node/server.main.ts:41`, `cli/src/constants.rs:116-119`, `extensions/vscode-test-resolver/src/extension.ts:161,164` | Uses `serverDataFolderName` (`.vscode-server-oss`, unchanged in `product.json:15`), not `dataFolderName`/`sharedDataFolderName` (test-resolver falls back to `dataFolderName` only when `serverDataFolderName` is absent). |
| Tunnels | `scripts/code-cli.sh:39-44`, `src/vs/platform/environment/node/argv.ts:48`, `src/vs/code/node/cli.ts:56-82`, `src/vs/platform/remoteTunnel/node/tunnelProcessCoordinator.ts:144`, `src/vs/platform/remoteTunnel/node/codeTunnelCliProcess.ts:31-40`, `src/vs/workbench/contrib/remoteTunnel/electron-browser/remoteTunnel.contribution.ts:165-166`, `cli/src/bin/code/main.rs:54`, `cli/src/state.rs:154-199` | The Remote Tunnels **workbench UI** is disabled without `tunnelApplicationConfig` (`remoteTunnel.contribution.ts:165-166`), but `src/vs/code/node/cli.ts:56-82` still dispatches native CLI commands (`tunnel`, `serve-web`, `agent`) based on `product.tunnelApplicationName` (`code-tunnel-oss`, unchanged in `product.json:16`), invoking `cargo run` on demand in dev via `scripts/code-cli.sh:39-44` (`cli.ts:73-74`). The Rust CLI entry point (`cli/src/bin/code/main.rs:54`) runs `LauncherPaths::migrate` before command dispatch, now guarded against migrating `~/.vscode-cli` (see CLI row). |
| Policy | `src/vs/platform/environment/common/environmentService.ts:273-283`, `src/vs/code/electron-main/main.ts:230-231`, `src/vs/code/node/cliProcessMain.ts:188-189` | Under `--__enable-file-policy` (and without `VSCODE_PORTABLE`), `policyFile` resolves `~/.noesis-dev/policy.json` (dev) or `~/.noesis/policy.json` (packaged), used as fallback after OS-native / Linux `/etc/vscode/policy.json` policies. |
| Crash reporter | `src/mainImpl.ts:472-484,509,514-567`, `src/vs/code/electron-main/app.ts:1850-1887` | Persists `enable-crash-reporter` and `crash-reporter-id` in `~/<dataFolderName>/argv.json` (starts fresh without migration); `appCenter`/`crashReporter` remain unset and dev disables uploads (`uploadToServer: false`); `crashDumps` follows `--user-data-dir`/`--crash-reporter-directory`. |
| Hard-coded `.vscode-oss` tests & fixtures | `src/vs/platform/extensionManagement/test/node/extensionsScannerService.test.ts:49,255`, `src/vs/platform/agentHost/test/node/sshProxyJumpService.test.ts:54`, `src/vs/platform/agentHost/test/node/sshHostKeyVerification.test.ts:201`, `src/vs/platform/agentHost/test/node/agentHostCustomizationEnablementService.test.ts:694-756`, `src/vs/platform/agentHost/test/node/shared/customizationEnablementGate.test.ts:291-299`, `src/vs/workbench/contrib/terminalContrib/chatAgentTools/test/browser/strategyHelpers.test.ts:437-450`, `test/unit/electron/index.js:630`, `src/vs/platform/product/common/product.ts:84`, `test/smoke/src/areas/agentsWindow/remoteDevContainerFixtures.ts:191`, `test/noesis/e2e/native.e2e.mjs:231`, `test/noesis/e2e/explain.e2e.mjs:213`, `test/noesis/e2e/walkthrough.e2e.mjs:443`, `test/noesis/e2e/README.md:150` | Self-contained mock `IProductService`/fixture strings, web-only fallback, Electron test harness stub (`renderer.js:78` still loads `product.json`), smoke-test CLI consent probe list, and Noesis e2e comments (e2e harnesses isolate via `VSCODE_PORTABLE`). None break or migrate user data. |

Self-tests: `bash test/noesis/scripts/desktop-entry.test.sh`, `node test/noesis/scripts/product-identity.test.mjs`, `src/vs/platform/environment/test/node/noesisDataFolders.test.ts`, and `cargo test --lib state::` (in `cli/`).
