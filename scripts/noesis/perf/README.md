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

Extension modes (matching upstream `extensionEnablementService.ts:531` and `environmentService.ts:206-218`):
- **Default:** user extensions disabled (`--disable-extensions`), **built-in extensions enabled** (for realistic A/B baselines).
- **`--extensions`:** enables the isolated user `--extensions-dir` too (the per-run isolated directory is empty unless populated, so in practice the two modes are identical unless extensions are installed into it).
- **`--disable-builtin <id>` (repeatable):** passes `--disable-extension=<id>` to `code.sh` and omits `--disable-extensions` (because upstream `environmentService.ts:206-218` short-circuits on `--disable-extensions` before reading `--disable-extension`; the per-run isolated `--extensions-dir` is empty so no user extensions exist). Reported as `built-ins enabled except: <ids>; isolated extensions dir (empty)`. Example: `--disable-builtin GitHub.copilot-chat --disable-builtin vscode.git`.

Add `--workspace-readonly /path/to/large-repo` (optionally with `--file path/to/file.ts`) to open an existing repository directly without copying or modifying it.

## Comparing two checkouts (A vs B)

Compare **A** (upstream Code - OSS at the matching upstream base revision) against **B** (Noesis) using the exact same script, Node binary, workspace, and flags, back-to-back on the same boot and power state (ideally alternating A, B or checking load/governor match):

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

- **Isolation:** every run uses a fresh temporary `VSCODE_PORTABLE` + `--user-data-dir` + `--extensions-dir`, telemetry/updates/experiments/welcome/trust/chat/autosave off, and a fresh workspace copy (unless `--workspace-readonly`). Never touches `~/.noesis-dev` or any real user profile.
- **Startup:**
  - **Upstream `ellapsed*` timers (primary A/B startup metrics):** harness-independent `IStartupMetrics` breakdown computed from `window.vscode.context.configuration().perfMarks` (main process, `src/vs/platform/windows/electron-main/windowImpl.ts:1468-1469`) and `MonacoPerformanceMarks.getMarks()` (renderer, `src/vs/base/common/performance.ts:75-131`), matching `src/vs/workbench/services/timer/browser/timerService.ts:685-741`. Use these `ellapsed*` timers for A/B startup comparisons.
  - **Harness-observed wall-clock rows (`Wall (observed): ...`):** observed by the harness (includes CDP attach/polling overhead) from `spawn` to CDP ready, first workbench window, workbench ready (`.monaco-workbench .part.editor` visible + `code/didStartWorkbench` mark), editor text visible, and **editor interactive** (an isolated scratch buffer outside the workspace, seeded from the target file and opened at launch via `code.sh <workspace> <scratchFile>`, renders non-empty text in `.monaco-editor .view-lines`, accepts sentinel `§` at start of line 1 after `Ctrl+Home`, and reverts line 1 to its exact original text on undo; workspace files are never typed into or modified even if workspace/language settings enable `files.autoSave`, and `--workspace-readonly` verifies SHA-256 integrity of the target file and `.vscode/settings.json`). If the interactive check fails, `editorInteractiveMs` is recorded as `null` with the error while memory and idle CPU collection still finish.
  - Why `--prof-append-timers` is not passed on combined runs: `NativeStartupTimings._appendStartupTimes` (`src/vs/workbench/contrib/performance/electron-browser/startupTimings.ts:71-145`) waits `timeout(15000)` (line 82) and calls `this._nativeHostService.exit(exitCode)` in `finally` (line 143), terminating the app before settle/idle sampling can complete.
- **Memory (headline = PSS):** after `--settle-seconds`, reads `/proc/<pid>/smaps_rollup` `Pss` across the full launched process tree (process group + descendants), classified into `main`, `renderer`, `gpu`, `utility-network`, `extension-host`, `node-service` (`shared process / agent host / pty host / file watcher (not distinguishable from /proc)`), `language-server`, and `other` (zygotes, crashpad, and remaining helpers; plus `shared-process` / `pty-host` / `file-watcher` / `agent-host` when argv/env markers exist). Because Electron Linux `NodeService` utility processes do not expose VS Code role variables in `/proc/<pid>/environ` or `/proc/<pid>/cmdline`, `extension-host` is identified after settle by parsing `Started local extension host with pid <N>.` (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:453`) from `<user-data-dir>/logs/<session>/window1/renderer.log` (recording a warning if missing) and classifying that PID (and only that PID) as `extension-host`. If `smaps_rollup` `Pss` is unreadable for any process, per-process fallback RSS is stored separately (`fallbackRssKb` / `fallbackProcessRss`), the incomplete tree/class PSS total is marked `null` (unavailable) and excluded from PSS aggregates, and RSS is never summed as a headline.
- **Peak memory:** highest complete process-tree PSS across the entire run (1 s sampling); marked unavailable (`null`) and excluded from PSS aggregates if any sample had incomplete `smaps_rollup` PSS coverage.
- **Idle CPU:** samples `/proc/<pid>/stat` `utime + stime` across the process tree over `--idle-seconds` (with zero CDP traffic during the idle window), reporting CPU-seconds and average `% of 1 core` per class and total.
- **Outputs:** `<out>/results.json` (all runs, environment, warnings, raw marks, per-process PSS) and `<out>/summary.md` (median / min / max per metric).

## Known limitations

- **`node-service` is not split further:** Electron `NodeService` utility processes (shared process, agent host, pty host, file watcher) are kept in a single `node-service` bucket because upstream exposes no reliable per-process identity on Linux without trace logging; splitting them further is deferred.
- **Detached or reparented descendants:** processes that detach into a different process group and are reparented outside the launched process tree are not tracked after detachment.
- **Wall-clock startup overhead:** `Wall (observed)` startup rows are observed by the harness and include CDP attach and polling overhead; use the upstream `ellapsed*` timers for harness-independent A/B startup comparisons.
