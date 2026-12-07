# Performance architecture: process model, methodology, hypotheses, native assessment

PERF-02 · 2026-12-08 · source inspection at `ca11b172acd`. Documentation only. No builds, Electron launches or measurements were made, so **this document contains no measured numbers**. Every size or ratio below is a *hypothesis to measure* with PERF-01 (`scripts/noesis/perf/bench.mjs`, not yet on this branch) or with upstream tooling. Companion: [PERFORMANCE_SETTINGS.md](PERFORMANCE_SETTINGS.md) (PERF-03, settings and renderer inventory).

Reference machine: i5-4210M 2C/4T, 8 GB DDR3, HD 4600, SATA SSD, Void Linux, Xfce/X11. Provisional targets vs. A (upstream): −25 % idle memory, −20 % cold startup, −30 % background CPU, −20 % peak memory, no functional regressions.

## 1. Process model (Linux, dev build via `scripts/code.sh`)

`scripts/code.sh:40-52` sets `NODE_ENV=development`, `VSCODE_DEV=1` and `exec`s the Electron binary on the source root (`out/`), disabling only `vscode.vscode-api-tests`. `scripts/noesis/launch.sh:66-69` wraps it with an isolated `--user-data-dir`/`--extensions-dir`. Process Explorer and `--status` classify processes by the `--type=` argument (`src/vs/base/node/ps.ts:49-79`: `window`, `utility-network-service`, `utility-process`, `gpu-process`, `zygote`…). Utility processes are labelled by name (`src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:327`).

| Process | Start (eager/lazy), trigger | Kept alive by | Evidence |
|---|---|---|---|
| Main (Electron browser process) | Eager. Lifecycle phases Ready → AfterWindowOpen → Eventually (idle, 2.5–5 s). | App lifetime. | `src/vs/code/electron-main/app.ts:799`, `:807`, `:831-844` |
| Renderer (`window`) | Eager, one per window; loads `workbench-dev.html` when not built. | Window lifetime. | `src/vs/platform/windows/electron-main/windowImpl.ts:1394` |
| GPU, network service, zygote | Eager, Chromium-internal (not in this tree). Hardware acceleration can be turned off via argv. | App lifetime. | Classification `src/vs/base/node/ps.ts:66-79`; disable switch `src/mainImpl.ts:302` |
| Shared process (utility) | Lazy-ish: spawned when the **first window** connects; `setupSharedProcess` runs during app startup. In practice eager per session. | App lifetime (one for all windows). | `src/vs/code/electron-main/app.ts:756`; spawn after barrier `src/vs/platform/sharedProcess/electron-main/sharedProcess.ts:130-133`, `:148-178` |
| Extension host (local) | Eager per window: scheduled at renderer `LifecyclePhase.Ready` + `runWhenWindowIdle` (≤50 ms). **This tree always uses an Electron utility process** (`WindowUtilityProcess`), not a forked Node child process. | Window lifetime (window-bound utility process). | `src/vs/workbench/services/extensions/electron-browser/nativeExtensionService.ts:138-142`; `src/vs/platform/extensions/electron-main/extensionHostStarter.ts:77`, `:105-114`; `src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:466`, `:501-508` |
| File watcher (utility worker, `@parcel/watcher`) | Lazy: created on the first recursive (universal) watch request. `WorkspaceWatcher` issues one at `AfterRestored`, so with a folder open it is effectively always started. | Window-bound worker; lives while watch requests exist. | `src/vs/platform/files/common/diskFileSystemProvider.ts:86-139`; `src/vs/workbench/services/files/electron-browser/watcherClient.ts:36-37`; `src/vs/platform/utilityProcess/electron-main/utilityProcessWorkerMainService.ts:115`; `src/vs/workbench/contrib/files/browser/files.contribution.ts:131`; `src/vs/platform/files/node/watcher/watcher.ts:16` |
| Pty host (utility) | Lazy: on the first window request for a direct connection (terminal create/reconnect). The backend contribution itself is `BlockStartup` but does not connect in its constructor. | App lifetime once started; restarts on crash. | `src/vs/platform/terminal/node/ptyHostService.ts:41-57`, `:113-114`; `src/vs/platform/terminal/electron-main/electronPtyHostStarter.ts:51`; `src/vs/workbench/contrib/terminal/electron-browser/localTerminalBackend.ts:53`, `:114`; `src/vs/workbench/contrib/terminal/electron-browser/terminal.contribution.ts:29` |
| **Agent host** (utility) | **Started at renderer `BlockRestore` in every desktop window** when `IAgentHostEnablementService.enabled`, which is `!isWeb && !chat.disableAIFeatures`. The main-process comment says "spawned lazily on the first window connection request", but the renderer prewarmer requests that connection at `BlockRestore`. | Main-process manager; app lifetime. | `src/vs/code/electron-main/app.ts:766-775`; `src/vs/workbench/services/agentHost/electron-browser/agentHostService.ts:103`, `:138-146`, `:156`; `src/vs/platform/agentHost/browser/agentHostEnablementService.ts:33`, `:51`, `:55`; `src/vs/platform/agentHost/electron-browser/localAgentHostService.ts:285-318`, `:347`; `src/vs/platform/agentHost/electron-main/electronAgentHostStarter.ts:213` |
| Search (ripgrep child processes) | Lazy, per query. They are spawned from the **extension host** (`NativeExtHostSearch`). | Query lifetime. | `src/vs/workbench/api/node/extHostSearch.ts:24`, `:73`, `:101`; `src/vs/workbench/services/search/node/fileSearch.ts:20` |
| TS server(s) (`child_process.fork`/`spawn`) | Lazy: TypeScript extension activates on `onLanguage:javascript/typescript/…` **and `onLanguage:jsonc`**. `useSyntaxServer` defaults to `auto` (possible second process). | Extension lifetime; memory capped by `js/ts.tsserver.maxMemory`. | `extensions/typescript-language-features/package.json:63-74`, `:2509-2513`; `extensions/typescript-language-features/src/tsServer/serverProcess.electron.ts:373-378` |
| JSON / CSS / HTML / Markdown language servers | Lazy, `onLanguage:*`; each is a separate Node process (`TransportKind.ipc`). | Extension lifetime. | `extensions/json-language-features/package.json:16-19`, `client/src/node/jsonClientMain.ts:37`; `extensions/css-language-features/package.json:12-15`, `client/src/node/cssClientMain.ts:27`; `extensions/html-language-features/package.json:13-15`, `client/src/node/htmlClientMain.ts:32`; `extensions/markdown-language-features/package.json:30-35`, `src/extension.ts:47` |
| Git child processes | Event-driven (`git status` on file changes while `git.autorefresh`). | Per command. | `extensions/git/src/repository.ts:3254-3258`; `extensions/git/src/git.ts:612-614` |

**Built-in extensions activated at startup** (a `grep` of `"*"`/`onStartupFinished` in `extensions/*/package.json`; `"vscode": "*"` engine fields excluded):

| Extension | Event | Evidence |
|---|---|---|
| `vscode.git` | `*` (also `onEditSession:file`, `onFileSystem:git`) | `extensions/git/package.json:52-56` |
| `vscode.git-base` | `*` | `extensions/git-base/package.json:14-15` |
| `vscode.github` | `*` (depends on git) | `extensions/github/package.json:16-19` |
| `GitHub.copilot-chat` (`extensions/copilot`) | `onStartupFinished` (+ `onLanguageModelChat:copilot`, `onUri`, …) | `extensions/copilot/package.json:2`, `:11`, `:80-89` |
| `vscode.merge-conflict` | `onStartupFinished` | `extensions/merge-conflict/package.json:22-23` |
| `vscode.debug-auto-launch` | `onStartupFinished` | `extensions/debug-auto-launch/package.json:18-19` |
| `vscode.npm` | `workspaceContains:package.json` (eager when matched) | `extensions/npm/package.json:53` |

Sequencing: `*` activation starts first. `onStartupFinished` fires once all eager activations settle or after 10 s, whichever is first. It is not time-sliced, because `extensions.experimental.deferredStartupFinishedActivation` defaults to `false` (`src/vs/workbench/api/common/extHostExtensionService.ts:671-684`, `:647-667`; `src/vs/workbench/contrib/extensions/browser/extensions.contribution.ts:293-296`).

## 2. Measurement methodology (A/B/C)

| Variant | Definition |
|---|---|
| **A** | Upstream Code - OSS at `git merge-base HEAD upstream/main`, built the same way (`out/` compile, `scripts/code.sh`). `upstream/main` is not fetched in this worktree. Resolve and record the SHA at measurement time. The original fork point is `f37e18ef4e3` (`docs/noesis/development/BUILD.md:7`), but later upstream merges may have moved the merge-base. |
| **B** | Current Noesis at a recorded SHA, same build path. |
| **C** | B plus one optimization, at a recorded SHA. Change one thing per C. |

**Rules**

1. **Never compare a dev build with a production build**, and never compare across variants built differently. Dev mode distorts startup and memory in the ways listed in the next table, and not equally for every component.
2. Same machine, power source, display/compositor state, Electron version and `node_modules` for all variants. Use the same flags, and a separate fresh `--user-data-dir` and `--extensions-dir` per variant (`src/vs/platform/environment/node/argv.ts:116`, `:120`; Noesis wrapper `scripts/noesis/launch.sh:16-17`). The workspace and opened files must be identical.
3. Interleave runs (A B C A B C …) so thermal and background drift spreads across variants. Never run all A first.
4. Report **median and spread** (min/max and interquartile range) per metric over N runs (default N = 7 measured runs plus 1 discarded). Keep all raw samples. Do not discard outliers silently; annotate them with the cause.
5. Use the same settle period before idle sampling for all variants. Short windows cannot see hourly or 12-hour timers (PERF-03 §Renderer).

**What dev mode distorts (evidence)**

| Distortion | Evidence | Effect |
|---|---|---|
| No V8 code cache for renderer/main | `getCodeCachePath()` returns `undefined` when `VSCODE_DEV` (`src/mainImpl.ts:648-658`); `v8CacheOptions: 'none'` without a cache path (`src/vs/platform/windows/electron-main/windowImpl.ts:861`; `src/vs/platform/environment/electron-main/environmentMainService.ts:70-73`) | Every dev startup recompiles JS. "Warm" dev runs are therefore not warm for V8. |
| No Node compile cache for utility processes (extension host, shared process, pty host, agent host) | `enableNodeCompileCache` returns early with status `development` (`src/vs/base/node/nodeCompileCache.ts:19`, `:38-43`, `:54-62`) | Same, for Node-side processes. |
| Unbundled ESM from `out/` plus a CSS import map | `workbench-dev.html` (`windowImpl.ts:1394`); dev CSS loader via import map (`src/vs/code/electron-browser/workbench/workbench.ts:665-703`) | Thousands of module requests instead of a bundle. This inflates renderer startup and possibly memory (hypothesis). |
| Source maps emitted | `options.sourceMap = true` unless `VSCODE_NO_SOURCEMAP` (`build/lib/compilation.ts:38-40`) | More disk I/O and DevTools memory when maps are loaded. Keep the setting identical across A/B/C. |
| Built-in extensions run from `out/` | e.g. `extensions/git-base/package.json:17` (`./out/extension.js`); production uses per-extension esbuild (`build/lib/extensions.ts:65-81`) | Extension-host load cost differs from production. |
| Dev-only behaviour | Dev window auto-opens DevTools if not visible after 10 s (`windowImpl.ts:1404-1411`); dev argv folder `-dev` (`src/mainImpl.ts:479-480`) | Exclude runs where DevTools opened. Account for the separate argv.json. |

Conclusion: A/B/C on dev builds is valid for **relative** attribution only. Absolute startup claims and the −20 % startup target need a production-built A/B/C pair (follow-up; not run here).

**Cold vs warm on Linux without root.** `drop_caches` is unavailable. Define and label three run kinds honestly:

| Label | How | What it measures |
|---|---|---|
| `first-boot` (true cold) | First launch after a reboot, before any other launch. One sample per boot. | OS page cache cold. Rare; report separately. |
| `fresh-profile` | New empty `--user-data-dir`/`--extensions-dir` per run. The page cache is still warm from previous runs. | First-run initialization (storage DBs, extension scan cache). In dev, V8 caches are off anyway. |
| `warm` | Reuse the profile. Discard the first run after a build or profile creation. | Steady repeated startup. |

Do not call `fresh-profile` "cold". Always discard the first run after a build, because the page cache is still being populated.

**Noise control on 2C/4T.** Close other applications, worktree builds, `watch` tasks and other orchestrator agents. Stay on AC power. Record the CPU governor (`/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor`, read-only) and the 1-minute load average before each run, and annotate runs that start above a recorded threshold. Let the CPU cool between runs (the i5-4210M throttles). Do not pin with `taskset`: it distorts a multi-process workload. Keep the window size, display and Xfce compositor setting fixed. Turn off network-dependent variance: no sign-in, no gallery (`docs/noesis/development/HANDOFF.md`), and identical AI provider state.

**Attribution.**

| Question | Comparison (same build type, same flags) |
|---|---|
| Noesis vs upstream | A vs B with identical flags and workspace. |
| Built-in extension cost | B vs B with `--disable-extension <id>` for each listed built-in (`argv.ts:150`). **`--disable-extensions` does not disable built-ins**: it only disables non-built-ins (`src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts:529-531`). |
| AI/agent host infrastructure | B vs B with `chat.disableAIFeatures: true` in a throwaway profile (attribution only; never a Lightweight default, PERF-03). It gates the agent host (`agentHostEnablementService.ts:32-33`). |
| Noesis-owned code | A vs B, then B with the Noesis contribution temporarily gated in a measurement-only branch (never merged). |
| Dev overhead | Only via a production-build pair; never by subtracting dev from production. |

**Upstream tooling verified in this tree**

| Tool | Status / evidence | Use |
|---|---|---|
| `--prof-startup` | Defined `argv.ts:142`. **Implemented only in the Node CLI** (`src/vs/code/node/cli.ts:384-401`): it adds `--inspect-brk`, `--remote-debugging-port`, `--inspect-brk-extensions`, `--prof-startup-prefix` and `--no-cached-data`. `scripts/code.sh:52` execs Electron directly and bypasses this. Use `scripts/code-cli.sh` (runs `out/cli.js`, `scripts/code-cli.sh:39-44`). Profiles are written by `src/vs/workbench/contrib/performance/electron-browser/startupProfiler.ts:49-57`. | CPU profiles for main, renderer and extension host at startup. Heavy instrumentation: use for "where", not for timing. |
| `--prof-append-timers <file>` | `argv.ts:143`; appends `ellapsed`, the commit, the standard-startup verdict, `perfBaseline` and heap statistics after `whenReady` plus 15 s (`src/vs/workbench/contrib/performance/electron-browser/startupTimings.ts:70-101`). | Cheap repeated startup timing. Discard runs that are not `standard_start` (rules in `src/vs/workbench/contrib/performance/browser/startupTimings.ts:34-68`: new window, trusted, Explorer visible, exactly one text editor, no panel). |
| `--prof-duration-markers`, `--prof-duration-markers-file` | `argv.ts:144-145`; marker pairs `a-b` (`electron-browser/startupTimings.ts:104-114`) | Specific phase durations, e.g. extension-host start. |
| `--prof-v8-extensions` | `argv.ts:148`; `src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:275` | V8 flags for the extension host. |
| Developer: Startup Performance (`perfview.show`) | `src/vs/workbench/contrib/performance/browser/performance.contribution.ts:52-53` | Per-phase perf marks, activation times per extension. |
| `--inspect-extensions` / `--inspect-brk-extensions` | `argv.ts:153-154` | Attach DevTools, record CPU and heap profiles of the extension host. |
| Running Extensions → Start Extension Host Profile | `src/vs/workbench/contrib/extensions/electron-browser/runtimeExtensionsEditor.ts:135-140` | Attribute extension-host CPU to extensions. |
| Process Explorer (`workbench.action.openProcessExplorer`), `--status` | `src/vs/workbench/contrib/processExplorer/browser/processExplorer.contribution.ts:91-99`; `argv.ts:141` | Process inventory and names. Use for classification; take memory from PSS, not from here. |
| Chromium tracing | `--trace` (+ `--trace-category-filter`, `--trace-options`, `--trace-memory-infra`) starts `contentTracing` before `onReady` (`src/mainImpl.ts:180-211`; `argv.ts:208-211`). `--enable-tracing` with `--trace-startup-file/-format/-duration` is accepted (`argv.ts:253-256`) and parsed by `electron-browser/startupTimings.ts:167-184`. There is **no `--trace-startup` option in `argv.ts`**. | Cross-process timeline, GPU and memory-infra dumps. |
| `--no-cached-data`, `--disable-gpu`, `--disable-extension(s)` | `argv.ts:146`, `:156`, `:149-150` | A/B controls. |
| `pnpm run perf` (`@vscode/vscode-perf`) | `package.json:101`; `scripts/code-perf.js:10-51` | Optional upstream startup harness. PERF-01 `bench.mjs` remains the primary tool. |

## 3. Ranked bottleneck hypotheses (reference laptop)

Ranked by expected impact on the targets. Orders of magnitude are **hypotheses to measure** and are not values from any run.

| # | Hypothesis | Why plausible (cited) | Confirm with | Expected magnitude (hypothesis) | Fix class | Risk | Size |
|---|---|---|---|---|---|---|---|
| 1 | **Agent host utility process started at `BlockRestore` in every window**, even if chat and agents are never used. | Prewarm contribution `agentHostService.ts:124-156` calls `startAgentHost()` (`:103`) whenever AI features are not disabled (`agentHostEnablementService.ts:33`). Compile-cache kind `agent-host` exists (`nodeCompileCache.ts:42`). | bench.mjs PSS per process class (does an `agent-host` utility process exist at idle?). Process Explorer. Mark `code/agentHost/willStart` (`localAgentHostService.ts:287`) in Startup Performance. Compare B vs B + `chat.disableAIFeatures`. | One extra Node/V8 process. Tens of MB PSS plus startup CPU contention on 2 cores. | Lazy/deferred: start on first agent or chat use, or at `Eventually`, behind a Noesis-owned gate. Prefer an upstream-compatible setting. | M: must not break Copilot or agent session restore. | M |
| 2 | **Extension-host activation of built-ins at startup** (`git`, `git-base`, `github` on `*`; Copilot, merge-conflict and debug-auto-launch on `onStartupFinished`). Copilot is large and starts DB, listeners and a flush loop. | Table in §1; Copilot session-store warmup and flush (`extensions/copilot/src/extension/chronicle/vscode-node/sessionStoreTracker.ts:94`, `:128`, per PERF-03). `onStartupFinished` is not time-sliced by default (`extHostExtensionService.ts:652-666`; default `extensions.contribution.ts:296`). | Startup Performance activation table. Extension Host Profile. bench.mjs extension-host PSS and CPU in the first N seconds, B vs `--disable-extension GitHub.copilot-chat` / `vscode.git`. | Extension host is likely the largest non-renderer process. Copilot probably dominates activation time and heap (to confirm). | Deferred activation; setting default (`deferredStartupFinishedActivation`); bounded caches in Noesis-owned glue only. Do not fork Copilot. | M: AI and SCM features arrive later. | S–M |
| 3 | **File-watcher and watch-driven churn** on large trees: watcher worker, Git autorefresh and Copilot's own `**/*` watcher. | Watcher at `AfterRestored` (`files.contribution.ts:131`); `@parcel/watcher` (`watcher.ts:16`). Copilot index creates `createFileSystemWatcher('**/*')` (`extensions/copilot/src/platform/workspaceChunkSearch/node/workspaceFileIndex.ts:599`). Git status per change (`extensions/git/src/repository.ts:3254-3258`). | bench.mjs idle CPU on the Noesis repo while `out/` is being rebuilt vs a quiet tree. Watcher stats (`src/vs/platform/files/node/watcher/watcherStats.ts:104`). | Near zero on a quiet tree. Potentially the dominant background CPU during generated-file churn. | Setting defaults (`files.watcherExclude` for known generated paths, PERF-03); coalescing. | L–M: missed file events if over-excluded. | S |
| 4 | **Renderer startup and restore in dev**: unbundled module loading and no code cache. | §2 distortion table; workbench parts and restore (`src/vs/workbench/browser/workbench.ts:139`, `:325`, per PERF-03). | `--prof-append-timers` and Startup Performance phases. Compare dev vs production as a *separate* pair. Renderer PSS. | Large in dev, much smaller in production (hypothesis). This is mostly build-type, not Noesis. | None for Noesis code. Measure production before optimizing. | L | S |
| 5 | **Chat infrastructure in the renderer before first use** (BlockStartup/BlockRestore chat contributions, hourly usage timer). | `src/vs/workbench/contrib/chat/browser/chat.shared.contribution.ts:3408-3476`; `chatDailyUsage.contribution.ts:120` (PERF-03). | Renderer CPU profile via `--prof-startup` (`scripts/code-cli.sh`). Heap snapshot diff B vs `chat.disableAIFeatures`. | Small to moderate renderer heap and startup time (to confirm). | Lazy/deferred registration upstream-side is out of scope. Measure only. | H: upstream churn, merge conflicts. | L |
| 6 | **TypeScript server pair** when any JS/TS **or `jsonc`** file opens (e.g. `settings.json`). | `extensions/typescript-language-features/package.json:63-74`; syntax server `auto` (`:2509-2513`); default max memory 3072 MB (PERF-03). | Process Explorer after opening only `settings.json`. bench.mjs PSS of `tsserver` processes. | Up to two Node processes per project, potentially the largest memory consumer in TS repos. | Setting default (`useSyntaxServer`), only if measured. Never lower `maxMemory` blindly (PERF-03). | M | S |
| 7 | **Noesis BlockRestore work**: `ExplainProvidersContribution` realizes the registry and four providers before restore. The walkthrough presenter realizes its service `AfterRestored` with editor/selection listeners. | `src/vs/workbench/contrib/noesisExplain/common/providers/explainProviders.contribution.ts:30-38`; `src/vs/workbench/contrib/noesisWalkthrough/browser/walkthroughUi.contribution.ts:25`; modules imported eagerly `src/vs/workbench/workbench.common.main.ts:507-508`; listener detail in PERF-03. | Startup Performance (`BlockRestore` contribution timings). Renderer CPU profile. A vs B. | Small (sub-frame to a few ms, hypothesis). Mostly a "do no harm" check. | Lazy/deferred: register providers `Eventually` or on first command; avoid selection tracking without a session. | L (Noesis-owned) | S |
| 8 | **Shared process services** (extension management scans, gallery/update checks). | Shared process always spawned (`sharedProcess.ts:130-133`); extension checks and rescheduling (`src/vs/workbench/contrib/extensions/browser/extensionsWorkbenchService.ts:1226-1326`, `:2407`, per PERF-03). | bench.mjs shared-process PSS and CPU. Noesis has no gallery, so expect a low share. | Small at idle. | Setting default only (`extensions.autoCheckUpdates`). | L | S |
| 9 | **Search** (ripgrep, native) | Spawned per query from the extension host (`extHostSearch.ts:24-101`); `search.ripgrep.maxThreads` default 0 = auto (`src/vs/workbench/contrib/search/browser/search.common.contribution.ts:75-78`). | CPU during a scripted query. Idle CPU is not affected. | Interactive contention on 2C/4T only. No idle or startup cost. | Concurrency limit (setting), only if UI jank is measured. | L | S |
| 10 | **Process count overall** (main, renderer, GPU, network, zygote, shared, extension host, watcher, agent host, + pty, + language servers). | §1 | bench.mjs process-tree PSS by class; count at idle. | Each Node-based utility process carries a fixed V8/Node baseline (hypothesis: the main lever for −25 % idle memory). | Lazy/deferred spawn, idle disposal. | M | M |

## 4. Rust/native candidate assessment

Interface options if a prototype is ever justified: a **napi-rs addon** loaded in an existing process (no new process, but a crash can kill the host, and a native build is needed per platform) or a **sidecar process** (isolation, but one more process works against the memory target). Native code already present: `@parcel/watcher`, `@vscode/ripgrep-universal`, `node-pty`, `@vscode/sqlite3`, `@vscode/spdlog`, `native-keymap`, `kerberos`, `@vscode/tree-sitter-wasm` (WASM), `vscode-oniguruma` (WASM) (`package.json:125-180`). Copilot's runtime dependencies add its own `@vscode/tree-sitter-wasm` and `web-tree-sitter` (`extensions/copilot/package.json:6900`, `:6930`, `:6945`); its `@parcel/watcher` is a devDependency (`:6833`, `:6841`).

| Candidate | Today | Hot path today? | Upstream alternative | Verdict |
|---|---|---|---|---|
| Indexing (workspace files) | Noesis has none. Copilot `WorkspaceFileIndex` uses TS with `Limiter(20)` reads and a cap of `maxLocalIndexSize` 100 000 files (`workspaceFileIndex.ts:461-495`, `:669-715`; `extensions/copilot/package.json:4358-4360`). | Not Noesis-owned. Copilot's trigger timing needs measuring. | Copilot index, ripgrep file search. | **Reject** for Noesis. Noesis must not duplicate Copilot or ripgrep. |
| Syntax analysis | TextMate via `vscode-oniguruma`/`vscode-textmate` (WASM). Tree-sitter WASM service in the editor (`src/vs/editor/common/services/treeSitter/treeSitterLibraryService.ts`). Noesis uses no tree-sitter (no matches in `contrib/noesis*`). | No Noesis hot path. | Upstream tree-sitter WASM, language servers. | **Reject.** Use upstream WASM or language providers if Noesis ever needs structure. |
| Dependency graph | Explain follows relative imports of the disclosed window lexically, bounded by `maxFiles` 4/8/16 (`src/vs/workbench/contrib/noesisExplain/common/explainContextCollector.ts:325-341`; `common/explain.ts:39-42`). | No. Bounded per request, user-initiated. | Language-server references and definitions. | **Defer until measured.** |
| Context retrieval for Explain | `ExplainContextCollector.collect` reads at most 16 files via `IFileService`/`ITextModelService` under byte budgets (`explainContextCollector.ts:293-341`, `:446`, `:469`; `EXPLAIN_MAX_SOURCE_FILE_BYTES` 2 MiB `:67`, `walkthroughPlan.ts:56`). | No. On demand, bounded I/O; LLM latency dominates. | — | **Reject** (wrong bottleneck). |
| File processing | Upstream file service, watcher (`@parcel/watcher`), search (ripgrep). | Watcher: yes (§3 #3), but it is already native. | Native watcher and ripgrep. | **Reject**: do not duplicate the native watcher or ripgrep. Fix exclusions instead. |
| Hashing | Walkthrough content hash = SHA-256 via WebCrypto `crypto.subtle` (`src/vs/workbench/contrib/noesisWalkthrough/common/walkthroughAnchor.ts:24-29`), per anchored file on verification (`walkthroughAnchorVerifier.ts:211`). | No. Already native (BoringSSL). | WebCrypto. | **Reject.** |
| Caching | No persistent Noesis cache. Upstream storage uses `@vscode/sqlite3`. | No. | Upstream storage service. | **Defer until measured.** Bounded in-memory caches in TS if a measured repeat cost appears. |

**There is currently no workload that justifies Rust.** Every hot path identified (process count, activation, watcher churn, renderer startup) is lifecycle or configuration work, or is already native. Prototype only if bench.mjs shows a Noesis-owned CPU-bound operation that is end-to-end significant at the user level and that TS optimization cannot fix.

## 5. Minimal performance regression gate

Runs against a **stored baseline on this machine** (same build type, B at a recorded SHA) using bench.mjs. Its exact flags and output fields are defined by PERF-01 and are not invented here.

| Metric (bench.mjs) | Fail if median regresses by more than | Notes |
|---|---|---|
| Startup: `ellapsed` and the time to the workbench restored mark (perf marks) | max(10 %, baseline IQR) | Use only `standard_start` runs. |
| Idle total PSS of the process tree (settled) | max(5 %, baseline IQR) | Also report per class. Fail if a **new process class** appears at idle. |
| Idle CPU over a fixed window | max(10 %, baseline IQR), absolute floor of 1 % of one core | Same workspace, no interaction. |
| Peak PSS over the scripted run | max(10 %, baseline IQR) | — |

Thresholds are a provisional policy, not measurements. Tighten them after observing the real spread. Run count: 1 discarded plus 7 measured runs per variant, interleaved with the baseline when re-baselining. Scope: one workspace (this repo, quiet), one dev build type, one window. **Out of scope:** production builds (until available), interaction latency, frame rate, GPU, network/AI providers, language-server memory in other projects and long-period timers.

## 6. Recommended first tasks (≤5, by benefit per risk)

| # | Task | Agent | Acceptance criteria |
|---|---|---|---|
| 1 | Land PERF-01 bench.mjs and record a **B baseline plus an A baseline** at the resolved merge-base (dev, same flags), with per-class PSS that recognizes `agent-host`, `extension-host`, `shared-process`, `pty-host` and watcher. | Antigravity | Both baselines stored with SHAs, run labels (fresh-profile/warm), N = 7 + 1, medians and IQR. No code changes outside `scripts/noesis/perf`. |
| 2 | **Measure and then defer the agent-host prewarm** (§3 #1): confirm the process exists at idle. If it does, propose a Noesis-owned, minimal, upstream-isolated gate (e.g. start on first chat/agent use or at `Eventually`). | Claude Core | Measurement shows presence and PSS. After the change: no agent-host process at idle in B, chat/agent sessions still start and restore, no Copilot change, idle PSS delta reported with spread. |
| 3 | **Attribute extension-host startup** per built-in (Copilot, git, github, merge-conflict, debug-auto-launch) with `--disable-extension` A/B and Startup Performance. Evaluate `extensions.experimental.deferredStartupFinishedActivation` as a default. | Claude Core | Table of per-extension activation time and host PSS deltas from measured runs. Any default change has zero functional regressions in the Git/SCM and Copilot smoke checks. |
| 4 | **Watcher churn test**: idle CPU on this repo during a scripted `out/` rewrite vs quiet. Propose `files.watcherExclude` additions only for verified generated paths. | Antigravity | Measured idle-CPU delta with spread. Exclusions limited to generated paths, documented, and no missed source-file events in a scripted edit test. |
| 5 | **Noesis do-no-harm**: move `ExplainProvidersContribution` from `BlockRestore` to lazy/`Eventually` registration and stop selection tracking without an active walkthrough. Codex reviews the settings UX of any new default. | Claude Core (Codex for settings UX) | Explain runs immediately after startup (command waits for providers). Walkthrough unchanged. Existing Noesis tests pass. A vs B `BlockRestore` contribution time no longer shows Noesis entries. |

## Summary

- **Processes:** a dev window here runs main, renderer, GPU, network and zygote, plus utility processes for the shared process, the extension host (always a utility process in this tree), the `@parcel/watcher` worker and the **agent host, which every window prewarms at `BlockRestore` unless AI features are disabled**. Pty host and language servers are lazy.
- **Built-in startup activations:** git, git-base and github (`*`); Copilot, merge-conflict and debug-auto-launch (`onStartupFinished`); npm (`workspaceContains`).
- **Methodology:** A/B/C on the same build type only. Dev builds disable the V8 and Node compile caches and load unbundled modules, so dev results are relative. Runs are labelled `first-boot`, `fresh-profile` or `warm`, interleaved, and reported as N = 7 + 1 medians with spread.
- **Attribution:** use `--disable-extension <id>` per built-in, because `--disable-extensions` leaves built-ins enabled.
- **`--prof-startup`:** requires `scripts/code-cli.sh`.
- **Top hypotheses:** the agent-host prewarm, extension-host activation (Copilot), watcher churn and the overall process count. Noesis-owned startup work is likely small.
- **Rust:** no candidate justifies it today. Every verdict is reject or defer-until-measured, and the existing native watcher, ripgrep and WebCrypto are not duplicated.
