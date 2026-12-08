# Noesis Linux Performance Baseline (`PERF-01`)

Small, reproducible baseline benchmark runner for Linux (`/proc/<pid>/smaps_rollup` PSS, `/proc/<pid>/stat` idle CPU, upstream `code/*` startup performance marks and wall-clock milestones).

Target reference hardware: Intel Core i5-4210M (2C/4T), 8 GB DDR3, Intel HD 4600, SATA SSD, Void Linux, Xfce (X11).

## Rule: never compare dev to production

`bench.mjs` launches a **DEV build** (`out/` via `scripts/code.sh` with `VSCODE_SKIP_PRELAUNCH=1`). Unbundled ESM loading in `out/` has materially higher startup time and memory than a minified/bundled production package.

**Never compare a dev build to a production packaged build.** Compare dev-to-dev (same build mode, same Electron version, same flags, same workspace).

## Prerequisites (founder laptop)

1. A compiled checkout (`out/main.js`, `.build/electron`, and `node_modules` with `playwright-core`), e.g. built with:
   ```bash
   export PATH="$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH"
   node node_modules/gulp/bin/gulp.js compile
   ```
2. Node ≥ 22 (on this laptop, Node 24.22.3 in `~/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin`).
3. An active X11/Wayland session (`DISPLAY=:0` under Xfce).
4. Output directory (`--out`) must be **outside** the repository checkout(s).

## Running quietly

Before measuring on the i5-4210M laptop:

- Close browsers, editors, Electron apps, and any `gulp` / `tsc` / `watch` tasks.
- Check 1-minute load average is below `1.5` (`uptime` or `/proc/loadavg`) — `bench.mjs` warns loudly before each run if load > `1.5` or external `node`/`tsc`/`electron`/compiler processes are active.
- Keep AC power and CPU governor consistent across runs (`cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor`); `bench.mjs` records the governor in `results.json` and `summary.md`.
- Do not interact with the mouse or keyboard while runs are in progress (Playwright drives Quick Open and sends one test keystroke over CDP).

## Commands

### 1. Pure parser self-test (no Electron)

```bash
PATH="$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH" \
  node test/noesis/scripts/perf-parse.test.mjs
```

### 2. Quick 1-run smoke check

```bash
out="$(mktemp -d /tmp/noesis-perf-smoke.XXXXXX)"
DISPLAY="${DISPLAY:-:0}" \
PATH="$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH" \
  node scripts/noesis/perf/bench.mjs \
    --repo /path/to/compiled-checkout \
    --runs 1 \
    --settle-seconds 10 \
    --idle-seconds 10 \
    --out "$out"
cat "$out/summary.md"
```

### 3. Standard 5-run baseline (user extensions disabled, built-in extensions enabled)

```bash
out="/tmp/noesis-perf-$(date +%Y%m%d-%H%M%S)"
DISPLAY="${DISPLAY:-:0}" \
PATH="$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH" \
  node scripts/noesis/perf/bench.mjs \
    --repo /path/to/compiled-noesis \
    --runs 5 \
    --settle-seconds 20 \
    --idle-seconds 30 \
    --out "$out"
```

Settings profiles (`--settings-profile <default|quiet>`):
- **`default` (default):** upstream defaults with only justified reproducibility/network overrides (telemetry off, update checks/release notes off, extension update checks/recommendations off, experiments off, welcome/walkthroughs off, workspace trust off for automation, autosave/hotExit off, window restore/close prompts off). Chat/AI, agent host, git, minimap, hover, suggestions, breadcrumbs, and command center all stay at upstream defaults. **All A/B baselines and the regression gate use `default`.**
- **`quiet` (opt-in):** reproduces the legacy e2e-derived quiet settings set (disabling chat/AI, agent, git, minimap, hover, suggestions, breadcrumbs, command center, etc.) for harness debugging only. **`quiet` results are not comparable with `default` results.**
- The selected profile name and full resolved settings object are recorded in `results.json` (`config.settingsProfile`, `config.settings`), and the profile name is recorded in `summary.md`.

Extension modes (matching upstream `extensionEnablementService.ts:531` and `environmentService.ts:206-218`):
- **Default:** user extensions disabled (`--disable-extensions`), **built-in extensions enabled** (for realistic A/B baselines).
- **`--extensions`:** enables the isolated user `--extensions-dir` too (the per-run isolated directory is empty unless populated, so in practice the two modes are identical unless extensions are installed into it).
- **`--disable-builtin <id>` (repeatable):** passes `--disable-extension=<id>` to `code.sh` and omits `--disable-extensions` (because upstream `environmentService.ts:206-218` short-circuits on `--disable-extensions` before reading `--disable-extension`; the per-run isolated `--extensions-dir` is empty so no user extensions exist). Reported as `built-ins enabled except: <ids>; isolated extensions dir (empty)`. Example: `--disable-builtin GitHub.copilot-chat --disable-builtin vscode.git`.

Add `--workspace-readonly /path/to/large-repo` (optionally with `--file path/to/file.ts`) to open an existing repository directly without copying or modifying it.

Utility-process attribution flags:
- **Default (enabled in all modes):** passes `--inspect=<ephemeral-port>` (never `--inspect-brk`; never paused) identically to both A and B runs, connects once after settle (before idle CPU begins) to evaluate `app.getAppMetrics()` in the main process, and immediately closes the WebSocket. The flag is recorded in `results.json` and `summary.md`.
- **`--inspect-port <N>`:** optional fixed main-process Node inspector port (must be distinct from `--port` and unoccupied pre-launch).
- **`--no-attribution`:** disables `--inspect=<port>` and skips main-process `app.getAppMetrics()` attribution; non-extension-host `NodeService` utility processes fall back explicitly to `node-service-unattributed` with a warning in the run record.

## Comparing two checkouts (A vs B)

Compare **A** (upstream Code - OSS at the matching upstream base revision) against **B** (Noesis) using the exact same script, Node binary, workspace, and flags, back-to-back on the same boot and power state (ideally alternating A, B or checking load/governor match). A/B baselines and the regression gate always use `--settings-profile default` (the default); never compare `quiet` results against `default` results:

```bash
export PATH="$HOME/.local/share/noesis-toolchain/node-v24.22.3-linux-x64/bin:$PATH"
export DISPLAY="${DISPLAY:-:0}"

# A: upstream Code - OSS DEV build at corresponding upstream commit
node scripts/noesis/perf/bench.mjs \
  --repo /path/to/upstream-code-oss-built \
  --runs 5 --settle-seconds 20 --idle-seconds 30 \
  --out /tmp/perf-A-upstream

# B: Noesis DEV build
node scripts/noesis/perf/bench.mjs \
  --repo /path/to/noesis-built \
  --runs 5 --settle-seconds 20 --idle-seconds 30 \
  --out /tmp/perf-B-noesis
```

Repeat with identical `--disable-builtin <id>` flags on both A and B to attribute individual built-in extension costs.

## What is measured

- **Isolation:** every run uses a fresh temporary `VSCODE_PORTABLE` + `--user-data-dir` + `--extensions-dir`, the selected `--settings-profile` (default: `default`, keeping upstream defaults for chat/AI, agent, git, minimap, hover, suggestions, breadcrumbs, and command center while overriding only reproducibility/network settings such as telemetry, updates, experiments, welcome/walkthroughs, workspace trust, autosave/hotExit, and window restore/close prompts), and a fresh workspace copy (unless `--workspace-readonly`). Never touches `~/.noesis-dev` or any real user profile.
- **Startup:**
  - **Upstream `ellapsed*` timers (primary A/B startup metrics):** harness-independent `IStartupMetrics` breakdown computed from `window.vscode.context.configuration().perfMarks` (main process, `src/vs/platform/windows/electron-main/windowImpl.ts:1468-1469`) and `MonacoPerformanceMarks.getMarks()` (renderer, `src/vs/base/common/performance.ts:75-131`), matching `src/vs/workbench/services/timer/browser/timerService.ts:685-741`. Use these `ellapsed*` timers for A/B startup comparisons.
  - **Harness-observed wall-clock rows (`Wall (observed): ...`):** observed by the harness (includes CDP attach/polling overhead) from `spawn` to CDP ready, first workbench window, workbench ready (`.monaco-workbench .part.editor` visible + `code/didStartWorkbench` mark), editor text visible, and **editor interactive** (an isolated scratch buffer outside the workspace, seeded from the target file and opened at launch via `code.sh <workspace> <scratchFile>`, renders non-empty text in `.monaco-editor .view-lines`, accepts sentinel `§` at start of line 1 after `Ctrl+Home`, and reverts line 1 to its exact original text on undo; workspace files are never typed into or modified even if workspace/language settings enable `files.autoSave`, and `--workspace-readonly` verifies SHA-256 integrity of the target file and `.vscode/settings.json`). If the interactive check fails, `editorInteractiveMs` is recorded as `null` with the error while memory and idle CPU collection still finish.
  - Why `--prof-append-timers` is not passed on combined runs: `NativeStartupTimings._appendStartupTimes` (`src/vs/workbench/contrib/performance/electron-browser/startupTimings.ts:71-145`) waits `timeout(15000)` (line 82) and calls `this._nativeHostService.exit(exitCode)` in `finally` (line 143), terminating the app before settle/idle sampling can complete.
- **Memory (headline = PSS):** after `--settle-seconds`, reads `/proc/<pid>/smaps_rollup` `Pss` across the full launched process tree (process group + descendants). Electron `NodeService` utility processes do not expose VS Code role variables in Linux `/proc/<pid>/cmdline` or `/proc/<pid>/environ`, so `bench.mjs` attributes them once at settle by calling Electron's main-process `app.getAppMetrics()` over the non-paused Node inspector (`--inspect=<port>`, accepted by `scripts/code.sh:52`, `src/mainImpl.ts:594-612`, and `src/vs/platform/environment/node/argv.ts:240`, matching `scripts/code-oss-launcher/launch.ts:186`) and matching each utility entry's upstream `serviceName`/`name` (`${type}-${id}` from `src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:245,261-262`; see [Utility-process attribution: why main-process inspector](#utility-process-attribution-why-main-process-inspector) below for the comparison with Process Explorer / diagnostics). The existing `renderer.log` local extension host PID line (`Started local extension host with pid <N>.`, `src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:453`) is kept as a cross-check (warning on mismatch) and as a fallback for `extension-host` when attribution is disabled or unavailable. Unattributed `NodeService` processes fall back explicitly to `node-service-unattributed` with a warning in the run record. If `smaps_rollup` `Pss` is unreadable for any process, per-process fallback RSS is stored separately (`fallbackRssKb` / `fallbackProcessRss`), the incomplete tree/class PSS total is marked `null` (unavailable) and excluded from PSS aggregates, and RSS is never summed as a headline.
- **Peak memory:** highest complete process-tree PSS across the entire run (1 s sampling); marked unavailable (`null`) and excluded from PSS aggregates if any sample had incomplete `smaps_rollup` PSS coverage.
- **Idle CPU:** samples `/proc/<pid>/stat` `utime + stime` across the process tree over `--idle-seconds` (with zero CDP and zero inspector traffic during the idle window), reporting CPU-seconds and average `% of 1 core` per class and total.
- **Outputs:** `<out>/results.json` (all runs, environment, warnings, settings profile and full settings object, attribution metadata, raw marks, per-process PSS) and `<out>/summary.md` (median / min / max per metric, including settings profile).

## Utility-process attribution: why main-process inspector

Two upstream-supported mechanisms expose utility process roles per PID without modifying product source or enabling `--log trace`:

1. **Selected — Electron main-process Node inspector (`--inspect=<port>` + one-shot `app.getAppMetrics()`):**
   - **Upstream support:** `scripts/code.sh:52` forwards `"$@"` directly to `.build/electron/$NAME`, `src/vs/platform/environment/node/argv.ts:240-241` whitelists `inspect` / `inspect-brk`, `src/mainImpl.ts:594-612` (`parseCLIArgs`) accepts `--inspect`, and upstream's own launcher passes `--inspect=${mainPort}` in `scripts/code-oss-launcher/launch.ts:186`. Electron exposes `app.getAppMetrics()` (also used by upstream at `src/vs/platform/agentHost/electron-main/electronAgentHostStarter.ts:310`) returning `{ pid, type, serviceName, name }`, where `UtilityProcess.doStart()` (`src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:245,261-262`) sets `serviceName = ${type}-${id}`.
   - **Accessibility & overhead:** `bench.mjs` passes `--inspect=<port>` (never `--inspect-brk`; never paused) identically in A and B runs, connects once over Node's built-in `fetch` + `WebSocket` after settle, evaluates `app.getAppMetrics()` synchronously in-memory, and closes the WebSocket immediately before idle CPU sampling starts. No subprocesses are spawned, no UI is mutated, no workspace I/O occurs, and `--no-attribution` disables it cleanly.

2. **Rejected alternative — Process Explorer / diagnostics (`ProcessMainService.resolveProcesses()` and `DiagnosticsMainService.getMainDiagnostics()`):**
   - **How upstream labels utility processes:** `UtilityProcess` registers every spawned utility process in `UtilityProcess.all` (`src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:157-160,326-328`) with `{ pid, name }` (`configuration.name` or `${configuration.name} [${responseWindowId}]`). Both `DiagnosticsMainService.getMainDiagnostics()` (`src/vs/platform/diagnostics/electron-main/diagnosticsMainService.ts:79-116`, lines `92-95`) and `ProcessMainService.resolveProcesses()` (`src/vs/platform/process/electron-main/processMainService.ts:26-63`, lines `34-36`) read `UtilityProcess.getAll()` into `pidToNames`, which `NativeProcessExplorerControl.resolveProcesses()` (`src/vs/workbench/contrib/processExplorer/electron-browser/processExplorerControl.ts:36-38`) consumes via the main-process `'process'` IPC channel (`src/vs/code/electron-main/app.ts:1446-1447`; `src/vs/workbench/services/process/electron-browser/processService.ts:9`).
   - **Harness accessibility & measurement overhead:**
     - **No direct CDP/preload API:** `window.vscode` (`src/vs/base/parts/sandbox/electron-browser/preload.ts:103-253`) exposes only `ipcRenderer` (`vscode:*` channels), not `IProcessService` or `IDiagnosticsMainService`. Opening a second IPC client via `vscode:hello` disconnects the workbench's live client (`src/vs/base/parts/ipc/electron-main/ipc.electron.ts:33-46`, lines `38-40`), and injecting raw frames onto the live `vscode:message` channel couples to private binary wire serialization (`src/vs/base/parts/ipc/common/ipc.ts:268-325`).
     - **Subprocess & UI distortion:** Opening Process Explorer in the workbench mutates the UI and starts a 1-second polling loop (`src/vs/workbench/contrib/processExplorer/browser/processExplorerControl.ts:337,503-512`), and every call to `ProcessMainService.resolveProcesses()` spawns `listProcesses(process.pid)` (`ps`, `processMainService.ts:40`), calls `getMainDiagnostics()` (including `app.getGPUFeatureStatus()`), and queries `getRemoteDiagnostics({ includeProcesses: true })` (`processMainService.ts:42`). Invoking CLI `--status` (`ProcessMainService.getSystemStatus()` -> `DiagnosticsService.getDiagnostics()`, `src/vs/platform/diagnostics/node/diagnosticsService.ts:363-415`) additionally launches a second Electron CLI process and walks up to 20,000 workspace files (`collectWorkspaceStats()`, lines `93,376-380`).
   - **Why inspector wins:** Reading `app.getAppMetrics()` once via `--inspect=<port>` avoids UI mutation, `ps` subprocess churn, workspace scanning, and private IPC framing while keeping identical flags across A/B runs and zero active client traffic during startup, settle, and idle measurement.

## Process classes

| Class | Meaning | Primary attribution source |
|---|---|---|
| `main` | Electron main / browser process | `/proc/<pid>/cmdline` (no `--type=` or `--type=browser`) |
| `renderer` | Workbench renderer window(s) | `/proc/<pid>/cmdline` (`--type=renderer`) |
| `gpu` | Chromium GPU process | `/proc/<pid>/cmdline` (`--type=gpu-process`) |
| `utility-network` | Chromium non-Node utility services (NetworkService, StorageService, etc.) | `/proc/<pid>/cmdline` (`--type=utility`, non-`NodeService`) |
| `extension-host` | VS Code local extension host | `app.getAppMetrics()` `serviceName`/`name` `extensionHost-*` (`src/vs/platform/extensions/electron-main/extensionHostStarter.ts:116`), cross-checked against `renderer.log` |
| `shared-process` | VS Code shared process | `app.getAppMetrics()` `serviceName`/`name` `shared-process-*` (`src/vs/platform/sharedProcess/electron-main/sharedProcess.ts:172`) |
| `pty-host` | VS Code terminal PTY host | `app.getAppMetrics()` `serviceName`/`name` `ptyHost-*` (`src/vs/platform/terminal/electron-main/electronPtyHostStarter.ts:60`) |
| `file-watcher` | VS Code universal file watcher | `app.getAppMetrics()` `serviceName`/`name` `fileWatcher-*` (`src/vs/workbench/services/files/electron-browser/watcherClient.ts:38`) |
| `agent-host` | VS Code agent host | `app.getAppMetrics()` `serviceName`/`name` `agentHost-*` (`src/vs/platform/agentHost/electron-main/electronAgentHostStarter.ts:226`) |
| `language-server` | Child language servers (`tsserver`, `--node-ipc`, `--clientProcessId`) | `/proc/<pid>/cmdline` |
| `node-service-unattributed` | Explicit fallback for unattributed Electron `NodeService` utility processes | Used only when `--no-attribution` is set, inspector attribution fails, an unknown utility type appears, or a `NodeService` process is absent from the post-settle snapshot; always emits a warning in the run record |
| `other` | Zygotes, crashpad handler, launch shell wrapper, and other helpers | `/proc/<pid>/cmdline` / `comm` |

## Known limitations

- **One-shot post-settle attribution snapshot:** `app.getAppMetrics()` is queried once at settle (before idle CPU begins) to avoid inspector overhead during startup, settle, and idle sampling. Any new `NodeService` utility process spawned mid-idle after that snapshot falls back to `node-service-unattributed`.
- **Main-process inspector flag (`--inspect=<port>`):** enabled identically in A and B runs by default (never paused / never `--inspect-brk`) and recorded in `results.json` / `summary.md`. Pass `--no-attribution` if you need a run without `--inspect` (with non-extension-host utility processes falling back to `node-service-unattributed` with a warning).
- **Detached or reparented descendants:** processes that detach into a different process group and are reparented outside the launched process tree are not tracked after detachment.
- **Wall-clock startup overhead:** `Wall (observed)` startup rows are observed by the harness and include CDP attach and polling overhead; use the upstream `ellapsed*` timers for harness-independent A/B startup comparisons.
