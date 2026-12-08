#!/usr/bin/env node
// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

/**
 * PERF-01: Reproducible Linux baseline benchmark runner for Code - OSS / Noesis
 * DEV builds (`out/` launched via `scripts/code.sh` with `VSCODE_SKIP_PRELAUNCH=1`).
 *
 * Startup timers note (verified in source):
 * - Passing `--prof-append-timers <file>` is handled by NativeStartupTimings in
 *   `src/vs/workbench/contrib/performance/electron-browser/startupTimings.ts:71-145`,
 *   which waits for `timerService.whenReady()` + `timeout(15000)` (line 82) and then
 *   calls `this._nativeHostService.exit(exitCode)` in `finally` (line 143). Because
 *   that force-exits the app after ~15 s, it cannot be combined with a 20 s settle
 *   + 30 s idle measurement in the same launch.
 * - Instead, this runner reads the exact same upstream `code/*` performance marks
 *   directly over CDP from the renderer:
 *     * Main-process marks: `window.vscode.context.configuration().perfMarks`
 *       (populated at `src/vs/platform/windows/electron-main/windowImpl.ts:1468-1469`,
 *       exposed by preload at `src/vs/base/parts/sandbox/electron-browser/preload.ts:237-252`,
 *       consumed by TimerService at `src/vs/workbench/services/timer/electron-browser/timerService.ts:41`).
 *     * Renderer-process marks: `globalThis.MonacoPerformanceMarks.getMarks()` /
 *       `performance.getEntriesByType('mark')` (`src/vs/base/common/performance.ts:75-131`).
 *   and computes the exact `IStartupMetrics` durations defined in
 *   `src/vs/workbench/services/timer/browser/timerService.ts:685-741`.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
	PROCESS_CLASS_DESCRIPTIONS,
	aggregateRuns,
	assertDebugPortAvailable,
	buildCodeLaunchArgs,
	classifyProcess,
	collectUnattributedUtilityProcesses,
	computeIdleCpuSummary,
	computeStartupTimers,
	createPeakMemoryTracker,
	crossCheckExtensionHostAttribution,
	describeAttributionConfig,
	describeExtensionMode,
	describeSettingsProfile,
	detectIdleUnattributedUtilityFallback,
	evaluateCleanupResult,
	finalizePeakMemory,
	formatSummaryMarkdown,
	getUserSettingsForProfile,
	isOtherHeavyProcess,
	kbToMiB,
	normalizeDisableBuiltins,
	normalizeSettingsProfile,
	parseAppMetricsAttribution,
	parseAuxvClkTck,
	parseCpuInfoPhysicalCores,
	parseExtensionHostPidFromRendererLog,
	parseInspectorEvaluateResponse,
	parseMemInfoAvailableKb,
	parseNullSeparatedStrings,
	parseProcEnviron,
	parseProcStat,
	parseSmapsRollup,
	parseStatusVmRss,
	roundTo,
	selectInspectorWebSocketUrl,
	selectProcessTreePids,
	shouldKillRecordedPid,
	summarizeProcessMemorySnapshot,
	updatePeakMemoryTracker,
	verifyCdpEndpointOwnership,
	verifySentinelInsertionAtLineStart,
} from './metrics.mjs';

const DEFAULT_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const QI = '.quick-input-widget';
const QI_INPUT = QI + ' .quick-input-box input';
const LOAD_WARN_THRESHOLD = 1.5;
const INTERACTIVE_SENTINEL = '§';
const INTERACTIVE_PROBE_LINE = 'noesis-perf-probe';

const USAGE = `Usage: node scripts/noesis/perf/bench.mjs [options]

Options:
  --repo <dir>                Built checkout to benchmark (default: this script's checkout)
  --workspace <dir>           Workspace directory to copy per run (default: test/noesis/fixtures/walkthrough-sample)
  --workspace-readonly <dir>  Existing workspace to open directly without copying (never written to)
  --file <relpath>            Target file inside workspace whose text seeds the scratch buffer (default: auto)
  --runs <N>                  Number of repeated isolated runs (default: 5)
  --settle-seconds <S>        Seconds to settle after editor-interactive before PSS snapshot (default: 20)
  --idle-seconds <S>          Seconds to sample idle process-tree CPU (default: 30)
  --settings-profile <name>   User settings profile: default (upstream defaults + reproducibility/network
                              overrides; used for A/B baselines and regression gates) or quiet (legacy
                              e2e-derived quiet set for harness debugging; not comparable with default)
                              (default: default)
  --extensions                Also enable the isolated user extensions-dir (empty unless populated;
                              built-in extensions are already enabled by default because upstream
                              --disable-extensions only disables non-built-in user extensions)
  --disable-builtin <id>      Repeatable: pass --disable-extension=<id> to code.sh to attribute built-in cost
                              (e.g. --disable-builtin GitHub.copilot-chat --disable-builtin vscode.git)
  --out <dir>                 Output directory OUTSIDE the repo(s) for results.json and summary.md
  --port <N>                  Fixed CDP remote debugging port (default: ephemeral free port per run)
  --inspect-port <N>          Fixed main-process Node inspector port for app.getAppMetrics() attribution
                              (default: ephemeral free port per run; never paused)
  --no-attribution            Disable main-process inspector (--inspect) utility-process attribution
                              (non-extension-host NodeService processes fall back to node-service-unattributed)
  --keep-temp                 Keep temporary isolated profile/workspace directories
  -h, --help                  Show this help
`;

function parseCliArgs(argv) {
	const parsed = parseArgs({
		args: argv,
		options: {
			repo: { type: 'string' },
			workspace: { type: 'string' },
			'workspace-readonly': { type: 'string' },
			file: { type: 'string' },
			runs: { type: 'string' },
			'settle-seconds': { type: 'string' },
			'idle-seconds': { type: 'string' },
			'settings-profile': { type: 'string' },
			extensions: { type: 'boolean', default: false },
			'disable-builtin': { type: 'string', multiple: true, default: [] },
			out: { type: 'string' },
			port: { type: 'string' },
			'inspect-port': { type: 'string' },
			'no-attribution': { type: 'boolean', default: false },
			'keep-temp': { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
		},
		strict: true,
	}).values;
	return parsed;
}

function isInside(child, parent) {
	const rel = path.relative(parent, child);
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function realpathOfNearestExisting(p) {
	let cur = path.resolve(p);
	const tail = [];
	while (!fs.existsSync(cur)) {
		const next = path.dirname(cur);
		if (next === cur) {
			break;
		}
		tail.unshift(path.basename(cur));
		cur = next;
	}
	return path.join(fs.realpathSync(cur), ...tail);
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function freePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			const port = typeof addr === 'object' && addr ? addr.port : 0;
			srv.close(() => resolve(port));
		});
	});
}

async function freeDistinctPorts(count) {
	const servers = Array.from({ length: count }, () => {
		const srv = net.createServer();
		srv.unref();
		return srv;
	});
	try {
		await Promise.all(servers.map(srv => new Promise((resolve, reject) => {
			srv.once('error', reject);
			srv.listen(0, '127.0.0.1', resolve);
		})));
		return servers.map(srv => {
			const addr = srv.address();
			return typeof addr === 'object' && addr ? addr.port : 0;
		});
	} finally {
		await Promise.all(servers.map(srv => new Promise(resolve => srv.close(() => resolve()))));
	}
}

/**
 * Expression evaluated ONCE at settle inside Electron's ESM main process via the
 * V8 Node inspector (`--inspect=<port>`, never `--inspect-brk`) to read Electron's
 * authoritative `app.getAppMetrics()` process list (`{ pid, type, serviceName, name }`).
 *
 * Uses `process.getBuiltinModule('node:module').createRequire(...)('electron')` first
 * (standard in Node >= 22.3 / Electron 43 ESM main processes), with fallbacks to
 * `globalThis.require`, `process.mainModule.require`, and dynamic `import('electron')`.
 */
const APP_METRICS_INSPECTOR_EXPRESSION = `(async () => {
	let electron = null;
	if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
		const mod = process.getBuiltinModule('node:module');
		if (mod && typeof mod.createRequire === 'function') {
			try {
				const base = (typeof globalThis._VSCODE_FILE_ROOT === 'string' && globalThis._VSCODE_FILE_ROOT)
					? globalThis._VSCODE_FILE_ROOT + '/main.js'
					: process.execPath;
				electron = mod.createRequire(base)('electron');
			} catch { /* fallback below */ }
		}
	}
	if (!electron && typeof globalThis.require === 'function') {
		try { electron = globalThis.require('electron'); } catch { /* fallback below */ }
	}
	if (!electron && typeof process !== 'undefined' && process.mainModule && typeof process.mainModule.require === 'function') {
		try { electron = process.mainModule.require('electron'); } catch { /* fallback below */ }
	}
	if (!electron) {
		electron = await import('electron');
	}
	const app = electron && (electron.app || (electron.default && electron.default.app));
	if (!app || typeof app.getAppMetrics !== 'function') {
		throw new Error('electron.app.getAppMetrics is not available');
	}
	return {
		mainPid: typeof process !== 'undefined' ? process.pid : null,
		metrics: app.getAppMetrics().map(m => ({
			pid: m.pid,
			type: m.type ?? null,
			serviceName: m.serviceName ?? null,
			name: m.name ?? null,
		})),
	};
})()`;

async function evaluateViaNodeInspector(wsUrl, expression, timeoutMs = 5000) {
	if (typeof globalThis.WebSocket !== 'function') {
		throw new Error('Global WebSocket is unavailable in this Node runtime (requires Node >= 22.4)');
	}
	return new Promise((resolve, reject) => {
		let settled = false;
		const reqId = 1;
		const ws = new globalThis.WebSocket(wsUrl);

		const cleanup = () => {
			clearTimeout(timer);
			try {
				if (ws.readyState === globalThis.WebSocket.CONNECTING || ws.readyState === globalThis.WebSocket.OPEN) {
					ws.close();
				}
			} catch { /* ignore */ }
		};

		const fail = err => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			reject(err instanceof Error ? err : new Error(String(err)));
		};

		const succeed = value => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			resolve(value);
		};

		const timer = setTimeout(() => {
			fail(new Error(`Main-process inspector Runtime.evaluate timed out after ${timeoutMs}ms`));
		}, timeoutMs);

		ws.addEventListener('open', () => {
			try {
				ws.send(JSON.stringify({
					id: reqId,
					method: 'Runtime.evaluate',
					params: {
						expression,
						awaitPromise: true,
						returnByValue: true,
					},
				}));
			} catch (err) {
				fail(err);
			}
		}, { once: true });

		ws.addEventListener('message', event => {
			let msg;
			try {
				const raw = typeof event.data === 'string'
					? event.data
					: Buffer.from(event.data).toString('utf8');
				msg = JSON.parse(raw);
			} catch {
				return;
			}
			if (msg?.id !== reqId) {
				return;
			}
			const parsed = parseInspectorEvaluateResponse(msg);
			if (!parsed.ok) {
				fail(new Error(parsed.error));
				return;
			}
			succeed(parsed.value);
		});

		ws.addEventListener('error', event => {
			const detail = event?.message || event?.error?.message || 'WebSocket connection error';
			fail(new Error(`Main-process inspector WebSocket error: ${detail}`));
		});

		ws.addEventListener('close', event => {
			if (!settled) {
				fail(new Error(`Main-process inspector WebSocket closed before response (code=${event?.code ?? 'unknown'})`));
			}
		});
	});
}

async function fetchMainProcessAppMetrics(inspectPort, expectedMainPid = null) {
	let wsUrl = null;
	let lastErr = null;
	for (let attempt = 0; attempt < 5 && !wsUrl; attempt++) {
		for (const suffix of ['/json/list', '/json']) {
			try {
				const res = await fetch(`http://127.0.0.1:${inspectPort}${suffix}`, {
					signal: AbortSignal.timeout(2000),
				});
				if (!res.ok) {
					lastErr = new Error(`HTTP ${res.status} from inspector ${suffix}`);
					continue;
				}
				const targets = await res.json();
				wsUrl = selectInspectorWebSocketUrl(targets);
				if (wsUrl) {
					break;
				}
				lastErr = new Error(`Inspector ${suffix} returned no WebSocket target`);
			} catch (err) {
				lastErr = err;
			}
		}
		if (!wsUrl && attempt < 4) {
			await delay(200);
		}
	}
	if (!wsUrl) {
		throw new Error(`Could not resolve main-process inspector target on port ${inspectPort}: ${lastErr?.message ?? 'no target'}`);
	}

	const result = await evaluateViaNodeInspector(wsUrl, APP_METRICS_INSPECTOR_EXPRESSION, 5000);
	if (!result || !Array.isArray(result.metrics)) {
		throw new Error('Main-process inspector returned unexpected payload (missing metrics array)');
	}
	if (Number.isInteger(expectedMainPid) && expectedMainPid > 0 && result.mainPid !== expectedMainPid) {
		throw new Error(
			`Main-process inspector PID (${result.mainPid ?? 'unknown'}) does not match launched main PID (${expectedMainPid})`
		);
	}
	return result;
}

async function probeDebugPortOccupied(port) {
	const bindError = await new Promise(resolve => {
		const srv = net.createServer();
		srv.unref();
		srv.once('error', err => resolve(err));
		srv.listen(port, '127.0.0.1', () => {
			srv.close(() => resolve(null));
		});
	});
	if (bindError) {
		return { inUse: true, reason: bindError.code || bindError.message };
	}
	try {
		const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
		if (res.ok) {
			return { inUse: true, reason: 'existing CDP endpoint responded at /json/version' };
		}
	} catch { /* expected when port is free */ }
	return { inUse: false };
}

function readTail(file, bytes = 4000) {
	try {
		const buf = fs.readFileSync(file);
		return buf.subarray(Math.max(0, buf.length - bytes)).toString('utf8');
	} catch {
		return '';
	}
}

function processGroupAlive(pgid) {
	if (!pgid) {
		return false;
	}
	try {
		process.kill(-pgid, 0);
		return true;
	} catch (err) {
		return err?.code !== 'ESRCH';
	}
}

function killGroup(pgid, signal) {
	if (!pgid) {
		return false;
	}
	try {
		process.kill(-pgid, signal);
		return true;
	} catch {
		return false;
	}
}

function safeReadFileText(filePath) {
	try {
		return fs.readFileSync(filePath, 'utf8');
	} catch {
		return null;
	}
}

function safeReadFileBuf(filePath) {
	try {
		return fs.readFileSync(filePath);
	} catch {
		return null;
	}
}

function readClkTck() {
	const auxv = safeReadFileBuf('/proc/self/auxv');
	const fromAuxv = auxv ? parseAuxvClkTck(auxv) : null;
	if (fromAuxv) {
		return fromAuxv;
	}
	try {
		const out = execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
		const n = Number(out);
		if (Number.isFinite(n) && n > 0) {
			return n;
		}
	} catch { /* fallback below */ }
	return 100;
}

function readCpuGovernor() {
	const governors = new Set();
	try {
		const entries = fs.readdirSync('/sys/devices/system/cpu');
		for (const name of entries) {
			if (!/^cpu\d+$/.test(name)) {
				continue;
			}
			const g = safeReadFileText(`/sys/devices/system/cpu/${name}/cpufreq/scaling_governor`);
			if (g && g.trim()) {
				governors.add(g.trim());
			}
		}
	} catch { /* unreadable */ }
	if (governors.size === 0) {
		const g0 = safeReadFileText('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor');
		if (g0 && g0.trim()) {
			governors.add(g0.trim());
		}
	}
	if (governors.size === 0) {
		return null;
	}
	return [...governors].sort().join(', ');
}

function detectDisplayServer() {
	const wayland = process.env.WAYLAND_DISPLAY;
	const x11 = process.env.DISPLAY;
	const session = process.env.XDG_SESSION_TYPE;
	if (wayland) {
		return `wayland (${wayland}${x11 ? `, XWayland ${x11}` : ''})`;
	}
	if (x11) {
		return `${session === 'wayland' ? 'xwayland' : 'x11'} (${x11})`;
	}
	return 'none';
}

function readGitInfo(repoDir) {
	let gitRevision = null;
	let gitDirty = null;
	try {
		gitRevision = execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		}).trim();
	} catch { /* not a git checkout */ }
	try {
		const status = execFileSync('git', ['-C', repoDir, 'status', '--porcelain'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		gitDirty = status.trim().length > 0;
	} catch { /* not a git checkout */ }
	return { gitRevision, gitDirty };
}

function collectEnvironment(repoDir, clkTck) {
	const { gitRevision, gitDirty } = readGitInfo(repoDir);
	const productText = safeReadFileText(path.join(repoDir, 'product.json'));
	const pkgText = safeReadFileText(path.join(repoDir, 'package.json'));
	const product = productText ? JSON.parse(productText) : {};
	const pkg = pkgText ? JSON.parse(pkgText) : {};

	const electronVersionFile = safeReadFileText(path.join(repoDir, '.build', 'electron', 'version'));
	const electronVersionStatic = electronVersionFile
		? electronVersionFile.trim().replace(/^v/, '')
		: (pkg.nativeBuild?.target ?? null);

	const cpus = os.cpus();
	const cpuInfoText = safeReadFileText('/proc/cpuinfo');
	const memInfoText = safeReadFileText('/proc/meminfo');
	const memAvailKb = parseMemInfoAvailableKb(memInfoText);

	return {
		gitRevision,
		gitDirty,
		product: {
			nameLong: product.nameLong ?? null,
			nameShort: product.nameShort ?? null,
			applicationName: product.applicationName ?? null,
			productVersion: product.version ?? null,
			packageVersion: pkg.version ?? null,
			version: product.version ?? pkg.version ?? null,
		},
		buildMode: {
			kind: 'dev',
			isDevBuild: true,
			entry: 'out/ via scripts/code.sh (VSCODE_SKIP_PRELAUNCH=1)',
			note: 'DEV build — never compare against a production packaged build',
		},
		electronVersion: electronVersionStatic,
		electronVersionSource: electronVersionFile ? '.build/electron/version' : 'package.json:nativeBuild.target',
		nodeVersion: process.version,
		cpuModel: (cpus[0]?.model ?? 'unknown').trim(),
		cpuCores: {
			physical: parseCpuInfoPhysicalCores(cpuInfoText),
			logical: cpus.length,
		},
		ramTotalBytes: os.totalmem(),
		ramTotalMiB: roundTo(os.totalmem() / (1024 * 1024), 1),
		ramAvailableAtStartMiB: kbToMiB(memAvailKb),
		kernel: `${os.type()} ${os.release()} (${os.arch()})`,
		displayServer: detectDisplayServer(),
		cpuGovernor: readCpuGovernor(),
		clkTck,
	};
}

/**
 * Scan /proc for all readable process stat records.
 */
function readAllProcStats() {
	const stats = [];
	let entries;
	try {
		entries = fs.readdirSync('/proc');
	} catch {
		return stats;
	}
	for (const name of entries) {
		if (!/^\d+$/.test(name)) {
			continue;
		}
		const line = safeReadFileText(`/proc/${name}/stat`);
		if (!line) {
			continue;
		}
		const parsed = parseProcStat(line);
		if (parsed) {
			stats.push(parsed);
		}
	}
	return stats;
}

/**
 * Detect heavy external processes (node, tsc, electron, compilers, etc.)
 * running outside our benchmark harness and outside any excluded PID set.
 */
function detectOtherHeavyProcesses(excludePids = new Set()) {
	const heavy = [];
	const allStats = readAllProcStats();
	for (const st of allStats) {
		if (excludePids.has(st.pid) || st.state === 'Z') {
			continue;
		}
		const cmdBuf = safeReadFileBuf(`/proc/${st.pid}/cmdline`);
		const cmdline = parseNullSeparatedStrings(cmdBuf);
		if (!isOtherHeavyProcess(cmdline, st.comm)) {
			continue;
		}
		const statusText = safeReadFileText(`/proc/${st.pid}/status`);
		const rssKb = parseStatusVmRss(statusText);
		heavy.push({
			pid: st.pid,
			comm: st.comm,
			rssKb,
			cmdline: cmdline.join(' ').slice(0, 240),
		});
	}
	return heavy;
}

/**
 * Locate the local extension host PID logged by the renderer to
 * `<user-data-dir>/logs/<session>/window1/renderer.log`
 * (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:453`).
 */
function findExtensionHostPidFromUserData(userDataDir) {
	const logsRoot = path.join(userDataDir, 'logs');
	let sessions = [];
	try {
		sessions = fs.readdirSync(logsRoot, { withFileTypes: true })
			.filter(d => d.isDirectory())
			.map(d => d.name)
			.sort()
			.reverse();
	} catch {
		return { pid: null, logPath: null };
	}
	for (const session of sessions) {
		const sessionDir = path.join(logsRoot, session);
		const candidatePaths = [path.join(sessionDir, 'window1', 'renderer.log')];
		try {
			const extraWindows = fs.readdirSync(sessionDir, { withFileTypes: true })
				.filter(d => d.isDirectory() && /^window\d+$/.test(d.name) && d.name !== 'window1')
				.map(d => d.name)
				.sort();
			for (const winDir of extraWindows) {
				candidatePaths.push(path.join(sessionDir, winDir, 'renderer.log'));
			}
		} catch { /* ignore */ }
		for (const candidate of candidatePaths) {
			const text = safeReadFileText(candidate);
			if (text !== null) {
				const pid = parseExtensionHostPidFromRendererLog(text);
				if (pid !== null) {
					return { pid, logPath: candidate };
				}
			}
		}
	}
	return { pid: null, logPath: null };
}

/**
 * Sample the launched process tree from /proc:
 * - Discovers all processes in rootPgid + descendants of rootPid via ppid.
 * - Reads /proc/<pid>/cmdline + /proc/<pid>/environ to classify each process.
 * - When `attribution.utilityPidClasses` (from Electron main-process `app.getAppMetrics()`)
 *   is provided, classifies utility processes from upstream `serviceName`/`name`; falls back
 *   to `attribution.extensionHostPid` (from `renderer.log`) and `node-service-unattributed`.
 * - Reads /proc/<pid>/smaps_rollup for PSS.
 * - If smaps_rollup Pss is unavailable for a process, stores fallback RSS separately
 *   (`fallbackRssKb`, never in `pssKb`) and marks tree/class PSS incomplete (`null`).
 * - Never sums RSS as a headline metric.
 */
function sampleProcessTree(rootPid, rootPgid, attribution = null) {
	const knownExtHostPid = typeof attribution === 'number'
		? attribution
		: (attribution?.extensionHostPid ?? null);
	const utilityPidClasses = typeof attribution === 'object' && attribution !== null
		? (attribution.utilityPidClasses ?? null)
		: null;
	const utilityPidServiceNames = typeof attribution === 'object' && attribution !== null
		? (attribution.utilityPidServiceNames ?? null)
		: null;

	const allStats = readAllProcStats();
	const treePids = selectProcessTreePids(allStats, rootPid, rootPgid);
	const processes = [];

	for (const st of allStats) {
		if (!treePids.has(st.pid)) {
			continue;
		}
		const cmdBuf = safeReadFileBuf(`/proc/${st.pid}/cmdline`);
		const cmdline = parseNullSeparatedStrings(cmdBuf);
		const envBuf = safeReadFileBuf(`/proc/${st.pid}/environ`);
		const environ = parseProcEnviron(envBuf);
		const cls = classifyProcess(cmdline, environ, st.comm, {
			pid: st.pid,
			extensionHostPid: knownExtHostPid,
			utilityPidClasses,
		});
		const serviceName = utilityPidServiceNames instanceof Map
			? (utilityPidServiceNames.get(st.pid) ?? null)
			: null;

		let pssKb = null;
		let rssKb = null;
		let fallbackRssKb = null;
		let pssAnonKb = null;
		let pssFileKb = null;
		let pssShmemKb = null;
		let swapPssKb = null;
		let source = 'smaps_rollup';
		let pssFallbackUsed = false;

		if (st.state === 'Z') {
			source = 'zombie';
			pssKb = 0;
			rssKb = 0;
		} else {
			const rollupText = safeReadFileText(`/proc/${st.pid}/smaps_rollup`);
			if (rollupText === null && !fs.existsSync(`/proc/${st.pid}`)) {
				// Process exited between /stat and /smaps_rollup read; skip cleanly.
				continue;
			}
			const rollup = rollupText ? parseSmapsRollup(rollupText) : null;
			if (rollup && rollup.pssKb !== null) {
				pssKb = rollup.pssKb;
				rssKb = rollup.rssKb;
				pssAnonKb = rollup.pssAnonKb;
				pssFileKb = rollup.pssFileKb;
				pssShmemKb = rollup.pssShmemKb;
				swapPssKb = rollup.swapPssKb;
				source = 'smaps_rollup';
			} else {
				// smaps_rollup Pss unavailable: keep pssKb null and store fallback RSS separately.
				const statusText = safeReadFileText(`/proc/${st.pid}/status`);
				if (statusText === null && !fs.existsSync(`/proc/${st.pid}`)) {
					continue;
				}
				const fallbackRss = rollup?.rssKb ?? parseStatusVmRss(statusText) ?? (st.rssPages * 4);
				pssKb = null;
				rssKb = fallbackRss;
				fallbackRssKb = fallbackRss;
				source = 'rss-fallback';
				pssFallbackUsed = true;
			}
		}

		processes.push({
			pid: st.pid,
			ppid: st.ppid,
			pgrp: st.pgrp,
			comm: st.comm,
			state: st.state,
			starttime: st.starttime,
			utime: st.utime,
			stime: st.stime,
			class: cls,
			serviceName,
			pssKb,
			pssMiB: kbToMiB(pssKb),
			rssKb,
			fallbackRssKb,
			fallbackRssMiB: kbToMiB(fallbackRssKb),
			pssAnonKb,
			pssFileKb,
			pssShmemKb,
			swapPssKb,
			source,
			pssFallbackUsed,
			cmdline: cmdline.join(' ').slice(0, 2000),
		});
	}

	const summary = summarizeProcessMemorySnapshot(processes);
	return {
		...summary,
		processes,
	};
}

function sha256File(filePath) {
	return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/**
 * Create an isolated scratch buffer outside the workspace (and checkouts) seeded
 * from the workspace target file so keystrokes can never mutate --workspace-readonly
 * even if workspace/language settings enable files.autoSave.
 */
export function createIsolatedScratchFile(runTmp, absTargetFile, protectedDirs) {
	const scratchDir = realpathOfNearestExisting(path.join(runTmp, 'scratch'));
	const scratchFile = path.join(scratchDir, 'noesis-perf-scratch.txt');
	for (const dir of protectedDirs) {
		const resolvedDir = realpathOfNearestExisting(dir);
		assert(!isInside(scratchFile, resolvedDir), `Scratch buffer must be outside ${resolvedDir}: ${scratchFile}`);
	}
	fs.mkdirSync(scratchDir, { recursive: true });
	let seed = '';
	try {
		const buf = fs.readFileSync(absTargetFile);
		seed = buf.subarray(0, 64 * 1024).toString('utf8');
	} catch { /* empty seed; controlled probe line still ensures non-empty buffer */ }
	fs.writeFileSync(scratchFile, `${INTERACTIVE_PROBE_LINE}\n${seed}`, 'utf8');
	return scratchFile;
}

async function loadChromium(repoDir, defaultRepoDir) {
	const bases = [...new Set([repoDir, defaultRepoDir])];
	const errors = [];
	for (const base of bases) {
		const pkgPath = path.join(base, 'package.json');
		if (!fs.existsSync(pkgPath)) {
			continue;
		}
		const req = createRequire(pkgPath);
		for (const name of ['playwright-core', '@playwright/test', 'playwright']) {
			try {
				const resolved = req.resolve(name);
				const mod = await import(pathToFileURL(resolved).href);
				const chromium = mod.chromium ?? mod.default?.chromium;
				if (chromium) {
					return { chromium, source: `${name} from ${resolved}` };
				}
			} catch (e) {
				errors.push(`${name} from ${base}: ${String(e.message ?? e).split('\n')[0]}`);
			}
		}
	}
	throw new Error('Could not load playwright-core/@playwright/test from node_modules:\n  ' + errors.join('\n  '));
}

function pickInteractiveTargetFile(workspaceDir, explicitRelPath) {
	if (explicitRelPath) {
		const candidate = path.resolve(workspaceDir, explicitRelPath);
		if (!isInside(candidate, workspaceDir)) {
			throw new Error(`--file must be inside workspace: ${explicitRelPath}`);
		}
		const st = fs.statSync(candidate, { throwIfNoEntry: false });
		if (!st?.isFile()) {
			throw new Error(`--file does not exist or is not a file: ${candidate}`);
		}
		return path.relative(workspaceDir, candidate);
	}

	for (const preferred of ['order.mjs', 'README.md', 'package.json']) {
		const p = path.join(workspaceDir, preferred);
		const st = fs.statSync(p, { throwIfNoEntry: false });
		if (st?.isFile() && st.size > 0 && st.size <= 512 * 1024) {
			return preferred;
		}
	}

	const skipDirs = new Set(['.git', 'node_modules', '.build', 'out', 'out-build', 'dist', '.noesis']);
	const textExts = new Set(['.mjs', '.js', '.ts', '.tsx', '.jsx', '.py', '.md', '.txt', '.json', '.c', '.h', '.rs', '.go', '.sh']);
	const queue = [{ rel: '', depth: 0 }];
	let visited = 0;
	while (queue.length > 0 && visited < 300) {
		const { rel, depth } = queue.shift();
		const dir = rel ? path.join(workspaceDir, rel) : workspaceDir;
		let entries;
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
		} catch {
			continue;
		}
		for (const ent of entries) {
			visited++;
			if (ent.name.startsWith('.') || skipDirs.has(ent.name)) {
				continue;
			}
			const childRel = rel ? path.join(rel, ent.name) : ent.name;
			const childAbs = path.join(workspaceDir, childRel);
			if (ent.isFile()) {
				const ext = path.extname(ent.name).toLowerCase();
				if (textExts.has(ext)) {
					const st = fs.statSync(childAbs, { throwIfNoEntry: false });
					if (st && st.size > 0 && st.size <= 512 * 1024) {
						return childRel;
					}
				}
			} else if (ent.isDirectory() && depth < 3) {
				queue.push({ rel: childRel, depth: depth + 1 });
			}
		}
	}
	throw new Error(`Could not find a suitable text file inside workspace ${workspaceDir}; pass --file <relpath>`);
}

function writeIsolatedUserSettings(userDataDir, settings) {
	const userDir = path.join(userDataDir, 'User');
	fs.mkdirSync(userDir, { recursive: true });
	fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify(settings, null, '\t'));
}

async function readRendererPerfSnapshot(page) {
	return page.evaluate(() => {
		let mainMarks = [];
		let mainError = null;
		let electronVersion = null;
		try {
			const cfg = window.vscode?.context?.configuration?.();
			if (Array.isArray(cfg?.perfMarks)) {
				mainMarks = cfg.perfMarks.map(m => ({ name: String(m.name), startTime: Number(m.startTime) }));
			}
		} catch (err) {
			mainError = String(err?.message ?? err);
		}
		try {
			electronVersion = window.vscode?.process?.versions?.electron ?? null;
		} catch { /* ignore */ }
		let rendererMarks = [];
		const timeOrigin = typeof performance.timeOrigin === 'number' ? performance.timeOrigin : 0;
		try {
			if (globalThis.MonacoPerformanceMarks && typeof globalThis.MonacoPerformanceMarks.getMarks === 'function') {
				rendererMarks = globalThis.MonacoPerformanceMarks.getMarks().map(m => ({
					name: String(m.name),
					startTime: Number(m.startTime),
				}));
			} else {
				rendererMarks = [
					{ name: 'code/timeOrigin', startTime: Math.round(timeOrigin) },
					...performance.getEntriesByType('mark').map(e => ({
						name: String(e.name),
						startTime: Math.round(timeOrigin + e.startTime),
					})),
				];
			}
		} catch { /* ignore */ }
		return { mainMarks, rendererMarks, timeOrigin, mainError, electronVersion };
	});
}

async function quickInputRows(page) {
	return page.evaluate(sel => {
		const w = document.querySelector(sel);
		if (!w || !w.getClientRects().length || getComputedStyle(w).display === 'none') {
			return null;
		}
		return [...w.querySelectorAll('.monaco-list-row')].filter(r => r.getClientRects().length).map(r => ({
			index: r.getAttribute('data-index'),
			focused: r.classList.contains('focused'),
			aria: r.getAttribute('aria-label') || '',
			text: (r.innerText || '').replace(/\s+/g, ' ').trim(),
		}));
	}, QI);
}

async function editorProbe(page) {
	return page.evaluate(() => {
		const visible = el => {
			if (!el || !el.isConnected || !el.getClientRects().length) {
				return false;
			}
			const cs = getComputedStyle(el);
			return cs.visibility !== 'hidden' && cs.display !== 'none';
		};
		const norm = s => (s || '').replace(/\s+/g, ' ').trim();
		const group = document.querySelector('.part.editor .editor-group-container.active') ||
			document.querySelector('.part.editor .editor-group-container');
		const tab = group ? group.querySelector('.tabs-container .tab.active') : null;
		const tabLabel = tab ? norm((tab.querySelector('.label-name') || tab).textContent || tab.getAttribute('aria-label')) : null;
		const editor = group ? [...group.querySelectorAll('.editor-container .monaco-editor')].find(visible) : null;
		const viewLines = editor ? (editor.querySelector('.lines-content > .view-lines') || editor.querySelector('.view-lines')) : null;
		const viewText = viewLines ? (viewLines.innerText || viewLines.textContent || '') : '';
		const viewLineEls = viewLines
			? [...viewLines.querySelectorAll('.view-line')]
				.filter(el => el.isConnected && el.getClientRects().length)
				.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
			: [];
		const readViewLineText = lineEl => {
			if (!lineEl) {
				return '';
			}
			// Exclude virtual inline-suggestion ghost text so only model text rendered in the line is checked.
			if (!lineEl.querySelector('.ghost-text-decoration, .ghost-text-decoration-preview')) {
				return lineEl.textContent ?? '';
			}
			const clone = lineEl.cloneNode(true);
			for (const ghost of clone.querySelectorAll('.ghost-text-decoration, .ghost-text-decoration-preview')) {
				ghost.remove();
			}
			return clone.textContent ?? '';
		};
		const firstLineText = viewLineEls.length > 0 ? readViewLineText(viewLineEls[0]) : '';
		const focusedInEditor = !!editor && editor.contains(document.activeElement);
		const selEl = document.querySelector('#status\\.editor\\.selection');
		const selectionText = selEl ? norm(selEl.innerText || selEl.textContent) : '';
		return {
			activeTab: tabLabel,
			activeTabDirty: !!tab && tab.classList.contains('dirty'),
			hasVisibleEditor: !!editor,
			viewTextLen: viewText.trim().length,
			viewText: viewText.slice(0, 8192),
			firstLineText,
			focusedInEditor,
			selectionText,
		};
	});
}

async function focusActiveEditorDom(page) {
	return page.evaluate(() => {
		const visible = el => {
			if (!el || !el.isConnected || !el.getClientRects().length) {
				return false;
			}
			const cs = getComputedStyle(el);
			return cs.visibility !== 'hidden' && cs.display !== 'none';
		};
		const group = document.querySelector('.part.editor .editor-group-container.active') ||
			document.querySelector('.part.editor .editor-group-container');
		const editor = group ? [...group.querySelectorAll('.editor-container .monaco-editor')].find(visible) : null;
		if (!editor) {
			return false;
		}
		if (editor.contains(document.activeElement)) {
			return true;
		}
		// VS Code uses NativeEditContext (.native-edit-context) by default in Chromium/Electron,
		// falling back to TextAreaEditContext (textarea.inputarea) when EditContext is disabled.
		const target = editor.querySelector('.native-edit-context, textarea.inputarea');
		if (target && typeof target.focus === 'function') {
			target.focus();
		}
		return editor.contains(document.activeElement);
	});
}

async function openTargetViaQuickOpenFallback(page, absTargetFile, targetBasename, deadlineMs) {
	let lastError = 'quick open fallback did not complete';
	while (Date.now() < deadlineMs) {
		const current = await editorProbe(page);
		if (current.activeTab === targetBasename && current.hasVisibleEditor && current.viewTextLen > 0) {
			return current;
		}
		try {
			await page.keyboard.press('Control+P');
			await page.waitForSelector(QI_INPUT, { state: 'visible', timeout: 1500 });
			await page.locator(QI_INPUT).fill(absTargetFile, { timeout: 2000 });

			const rowDeadline = Math.min(deadlineMs, Date.now() + 4_000);
			let matchedRow = null;
			let closedEarly = false;
			while (Date.now() < rowDeadline) {
				const rows = await quickInputRows(page);
				if (rows === null) {
					closedEarly = true;
					break;
				}
				const match = rows.find(r => (r.text + ' ' + r.aria).includes(targetBasename));
				if (match) {
					matchedRow = match;
					break;
				}
				await delay(50);
			}
			if (closedEarly || !matchedRow) {
				lastError = closedEarly ? 'quick open closed early' : `quick open did not list ${targetBasename}`;
				await delay(150);
				continue;
			}
			if (matchedRow.focused) {
				await page.keyboard.press('Enter');
			} else {
				await page.locator(`${QI} .monaco-list-row[data-index="${matchedRow.index}"]`).first().click({ timeout: 2000 });
			}
			const renderDeadline = Math.min(deadlineMs, Date.now() + 5_000);
			while (Date.now() < renderDeadline) {
				const st = await editorProbe(page);
				if (st.activeTab === targetBasename && st.hasVisibleEditor && st.viewTextLen > 0) {
					return st;
				}
				await delay(50);
			}
			lastError = `editor did not render ${targetBasename} after quick open`;
		} catch (err) {
			lastError = String(err?.message ?? err).split('\n')[0];
			await page.keyboard.press('Escape').catch(() => { });
			await delay(150);
		}
	}
	throw new Error(`Target file ${targetBasename} did not open (${lastError})`);
}

async function restoreProbeLine(page, targetBasename) {
	await focusActiveEditorDom(page).catch(() => { });
	await page.keyboard.press('Escape').catch(() => { });
	await focusActiveEditorDom(page).catch(() => { });
	await page.keyboard.press('Control+Home').catch(() => { });
	const initial = await editorProbe(page).catch(() => null);
	if (!initial || initial.activeTab !== targetBasename) {
		return false;
	}
	if (initial.firstLineText === INTERACTIVE_PROBE_LINE) {
		return true;
	}
	// Undo until line 1 returns to the controlled probe line (bounded to 5 undos; never saves).
	for (let i = 0; i < 5; i++) {
		await focusActiveEditorDom(page).catch(() => { });
		await page.keyboard.press('Escape').catch(() => { });
		await page.keyboard.press('Control+z').catch(() => { });
		const waitUntil = Date.now() + 400;
		while (Date.now() < waitUntil) {
			const cur = await editorProbe(page).catch(() => null);
			if (cur && cur.activeTab === targetBasename && cur.firstLineText === INTERACTIVE_PROBE_LINE) {
				return true;
			}
			await delay(25);
		}
	}
	// Fallback if sentinel(s) remained at line 1 start after bounded undos.
	for (let i = 0; i < 5; i++) {
		const cur = await editorProbe(page).catch(() => null);
		if (!cur || cur.activeTab !== targetBasename) {
			return false;
		}
		if (cur.firstLineText === INTERACTIVE_PROBE_LINE) {
			return true;
		}
		if (!cur.firstLineText.startsWith(INTERACTIVE_SENTINEL)) {
			break;
		}
		await focusActiveEditorDom(page).catch(() => { });
		await page.keyboard.press('Escape').catch(() => { });
		await page.keyboard.press('Control+Home').catch(() => { });
		await page.keyboard.press('Delete').catch(() => { });
		await delay(50);
	}
	const finalProbe = await editorProbe(page).catch(() => null);
	return Boolean(finalProbe && finalProbe.activeTab === targetBasename && finalProbe.firstLineText === INTERACTIVE_PROBE_LINE);
}

/**
 * Measure "editor interactive" from spawn:
 * 1. The isolated scratch buffer (line 1 = plain-ASCII `noesis-perf-probe` with no tabs,
 *    followed by seeded workspace text) renders visible text in `.monaco-editor .view-lines`.
 * 2. Cursor is moved to line 1 col 1 (`Ctrl+Home`), sentinel `§` is typed, and line 1
 *    must equal `§noesis-perf-probe` (unrelated viewport changes do not count).
 * 3. Every attempt restores line 1 back to `noesis-perf-probe` in `finally` (bounded undos,
 *    never saving) so retries and settle/idle always start clean.
 */
async function measureEditorInteractive(page, absTargetFile, spawnStartMs) {
	const targetBasename = path.basename(absTargetFile);

	// 1. Wait for the CLI-opened scratch file to render visible text in .monaco-editor .view-lines.
	const cliOpenDeadline = Date.now() + 20_000;
	let state = null;
	while (Date.now() < cliOpenDeadline) {
		state = await editorProbe(page);
		if (state.activeTab === targetBasename && state.hasVisibleEditor && state.viewTextLen > 0) {
			break;
		}
		await delay(50);
	}

	// Defensive fallback: if the CLI file argument did not open the editor, try Quick Open.
	if (!state || state.activeTab !== targetBasename || !state.hasVisibleEditor || state.viewTextLen === 0) {
		state = await openTargetViaQuickOpenFallback(page, absTargetFile, targetBasename, Date.now() + 15_000);
	}
	const editorTextVisibleMs = Math.round(performance.now() - spawnStartMs);

	// 2. Focus Monaco's edit context (.native-edit-context or textarea.inputarea) inside the DOM,
	//    place the cursor at line 1 col 1 (Ctrl+Home), type sentinel '§', and require that the
	//    first rendered line in `.view-lines` is exactly '§noesis-perf-probe'.
	const keyDeadline = Date.now() + 15_000;
	let accepted = false;
	let editorInteractiveMs = null;
	let restoredAfterSuccess = false;
	let attempt = 0;
	while (Date.now() < keyDeadline && !accepted) {
		attempt++;
		let focused = await focusActiveEditorDom(page);
		if (!focused || attempt > 1) {
			await page.locator('.part.editor .editor-group-container.active .editor-container .monaco-editor .view-lines, .part.editor .editor-group-container .editor-container .monaco-editor .view-lines')
				.first().click({ position: { x: 10, y: 10 }, force: true, timeout: 2000 }).catch(() => { });
			focused = await focusActiveEditorDom(page);
		}
		if (!focused) {
			await delay(100);
			continue;
		}
		// Dismiss any hover, suggest widget, inline suggestion, or overlay active under upstream defaults.
		await page.keyboard.press('Escape');
		focused = await focusActiveEditorDom(page);
		if (!focused) {
			await delay(100);
			continue;
		}
		await page.keyboard.press('Control+Home');
		const homeDeadline = Math.min(keyDeadline, Date.now() + 500);
		while (Date.now() < homeDeadline) {
			const homeProbe = await editorProbe(page);
			if (!homeProbe.selectionText || /\bLn\s+1,\s*Col\s+1\b/.test(homeProbe.selectionText)) {
				break;
			}
			await delay(25);
		}
		let before = await editorProbe(page);
		assert.equal(before.activeTab, targetBasename, `Refusing to type into non-scratch tab: ${before.activeTab}`);
		if (before.firstLineText !== INTERACTIVE_PROBE_LINE) {
			await restoreProbeLine(page, targetBasename);
			before = await editorProbe(page);
			if (before.firstLineText !== INTERACTIVE_PROBE_LINE) {
				await delay(100);
				continue;
			}
		}
		if (!before.focusedInEditor) {
			focused = await focusActiveEditorDom(page);
			if (!focused) {
				await delay(100);
				continue;
			}
		}

		let restored = false;
		try {
			await page.keyboard.press('Escape');
			await page.keyboard.type(INTERACTIVE_SENTINEL);
			const reflectDeadline = Math.min(keyDeadline, Date.now() + 2000);
			while (Date.now() < reflectDeadline) {
				const after = await editorProbe(page);
				if (
					after.activeTab === targetBasename &&
					verifySentinelInsertionAtLineStart(INTERACTIVE_PROBE_LINE, after.firstLineText, INTERACTIVE_SENTINEL)
				) {
					accepted = true;
					editorInteractiveMs = Math.round(performance.now() - spawnStartMs);
					break;
				}
				await delay(25);
			}
		} finally {
			// Always restore clean probe line after every attempt (success, failure, or timeout).
			restored = await restoreProbeLine(page, targetBasename).catch(() => false);
		}
		if (accepted) {
			restoredAfterSuccess = restored;
		}
	}
	if (!accepted) {
		const diag = await page.evaluate(() => {
			const group = document.querySelector('.part.editor .editor-group-container.active') ||
				document.querySelector('.part.editor .editor-group-container');
			const editor = group?.querySelector('.editor-container .monaco-editor');
			const ae = document.activeElement;
			return {
				hasNativeEditContext: Boolean(editor?.querySelector('.native-edit-context')),
				hasInputArea: Boolean(editor?.querySelector('textarea.inputarea')),
				focusedInEditor: Boolean(editor && editor.contains(ae)),
				activeElement: ae ? `${ae.tagName.toLowerCase()}.${[...ae.classList].join('.')}` : null,
			};
		}).catch(() => null);
		throw new Error(`Sentinel '${INTERACTIVE_SENTINEL}${INTERACTIVE_PROBE_LINE}' did not appear on line 1 in .monaco-editor .view-lines (attempts=${attempt}, diag=${JSON.stringify(diag)})`);
	}
	assert(restoredAfterSuccess, `Line 1 did not revert to '${INTERACTIVE_PROBE_LINE}' after undo`);

	return { editorTextVisibleMs, editorInteractiveMs };
}

function killStrayPidsVerified(seenPidsMap) {
	for (const [pid, recordedStartTime] of seenPidsMap.entries()) {
		if (pid === process.pid) {
			continue;
		}
		const currentStat = safeReadFileText(`/proc/${pid}/stat`);
		if (!shouldKillRecordedPid(recordedStartTime, currentStat)) {
			continue;
		}
		try { process.kill(pid, 'SIGKILL'); } catch { /* exited */ }
	}
}

function findSurvivingVerifiedPids(seenPidsMap) {
	const surviving = [];
	const unverifiable = [];
	for (const [pid, recordedStartTime] of seenPidsMap.entries()) {
		if (pid === process.pid) {
			continue;
		}
		let currentStat = null;
		try {
			currentStat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
		} catch (err) {
			if (err?.code === 'ENOENT' || err?.code === 'ESRCH') {
				continue;
			}
			unverifiable.push(`${pid} (${err?.code ?? err?.message ?? 'unreadable'})`);
			continue;
		}
		if (!shouldKillRecordedPid(recordedStartTime, currentStat)) {
			continue;
		}
		const parsed = parseProcStat(currentStat);
		if (parsed?.state === 'Z') {
			continue;
		}
		surviving.push(pid);
	}
	return { surviving, unverifiable };
}

async function stopApp(app, browser, seenPidsMap, log) {
	if (browser) {
		await browser.close().catch(err => log('CDP disconnect: ' + err.message));
	}
	const hasTrackedPids = Boolean(seenPidsMap && seenPidsMap.size > 0);
	if (!app?.pgid && !hasTrackedPids) {
		return;
	}
	if (app?.pgid) {
		killGroup(app.pgid, 'SIGTERM');
		for (let i = 0; i < 25 && processGroupAlive(app.pgid); i++) {
			await delay(200);
		}
		if (processGroupAlive(app.pgid)) {
			killGroup(app.pgid, 'SIGKILL');
		}
		for (let i = 0; i < 25 && processGroupAlive(app.pgid); i++) {
			await delay(200);
		}
	}
	// Clean up any stray descendants that called setsid(), verifying /proc/<pid>/stat starttime first.
	if (hasTrackedPids) {
		killStrayPidsVerified(seenPidsMap);
	}
	let strayStatus = hasTrackedPids ? findSurvivingVerifiedPids(seenPidsMap) : { surviving: [], unverifiable: [] };
	for (let i = 0; i < 15 && strayStatus.surviving.length > 0; i++) {
		await delay(200);
		strayStatus = findSurvivingVerifiedPids(seenPidsMap);
	}
	const cleanupCheck = evaluateCleanupResult({
		pgid: app?.pgid ?? null,
		pgidAlive: app?.pgid ? processGroupAlive(app.pgid) : false,
		survivingStrayPids: strayStatus.surviving,
		verificationError: strayStatus.unverifiable.length > 0
			? `could not read /proc stat for PID(s): ${strayStatus.unverifiable.join(', ')}`
			: null,
	});
	if (!cleanupCheck.ok) {
		throw new Error(cleanupCheck.error);
	}
}

async function main() {
	const opts = parseCliArgs(process.argv.slice(2));
	if (opts.help) {
		console.log(USAGE);
		return 0;
	}

	if (process.platform !== 'linux') {
		throw new Error(`bench.mjs requires Linux (/proc/<pid>/smaps_rollup and /proc/<pid>/stat); got ${process.platform}`);
	}
	if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
		throw new Error('Neither DISPLAY nor WAYLAND_DISPLAY is set; Electron needs a display (e.g. DISPLAY=:0).');
	}
	if (opts.workspace && opts['workspace-readonly']) {
		throw new Error('Pass either --workspace or --workspace-readonly, not both.');
	}

	const runs = opts.runs !== undefined ? Number(opts.runs) : 5;
	const settleSeconds = opts['settle-seconds'] !== undefined ? Number(opts['settle-seconds']) : 20;
	const idleSeconds = opts['idle-seconds'] !== undefined ? Number(opts['idle-seconds']) : 30;
	const settingsProfile = normalizeSettingsProfile(opts['settings-profile']);
	const userSettings = getUserSettingsForProfile(settingsProfile);
	if (!Number.isInteger(runs) || runs < 1) {
		throw new Error(`Invalid --runs: ${opts.runs}`);
	}
	if (!Number.isFinite(settleSeconds) || settleSeconds < 0) {
		throw new Error(`Invalid --settle-seconds: ${opts['settle-seconds']}`);
	}
	if (!Number.isFinite(idleSeconds) || idleSeconds <= 0) {
		throw new Error(`Invalid --idle-seconds: ${opts['idle-seconds']}`);
	}
	const fixedPort = opts.port !== undefined ? Number(opts.port) : null;
	if (fixedPort !== null && (!Number.isInteger(fixedPort) || fixedPort <= 0 || fixedPort > 65535)) {
		throw new Error(`Invalid --port: ${opts.port}`);
	}
	const attributionEnabled = !opts['no-attribution'];
	const fixedInspectPort = opts['inspect-port'] !== undefined ? Number(opts['inspect-port']) : null;
	if (fixedInspectPort !== null && (!Number.isInteger(fixedInspectPort) || fixedInspectPort <= 0 || fixedInspectPort > 65535)) {
		throw new Error(`Invalid --inspect-port: ${opts['inspect-port']}`);
	}
	if (attributionEnabled && fixedPort !== null && fixedInspectPort !== null && fixedPort === fixedInspectPort) {
		throw new Error(`--port and --inspect-port must be distinct (both were ${fixedPort})`);
	}
	const attributionConfig = {
		enabled: attributionEnabled,
		method: attributionEnabled ? 'electron-main-inspector:app.getAppMetrics' : 'disabled',
		launchFlag: attributionEnabled
			? (fixedInspectPort !== null ? `--inspect=${fixedInspectPort}` : '--inspect=<ephemeral-port>')
			: null,
		fixedInspectPort,
	};

	const repoDir = fs.realpathSync(path.resolve(opts.repo ?? DEFAULT_REPO));
	const codeSh = path.join(repoDir, 'scripts', 'code.sh');
	if (!fs.existsSync(codeSh)) {
		throw new Error(`Missing ${codeSh} — is --repo a valid Code - OSS / Noesis checkout?`);
	}
	if (!fs.existsSync(path.join(repoDir, 'out', 'main.js'))) {
		throw new Error(`Missing ${path.join(repoDir, 'out', 'main.js')} — compile the checkout first (e.g. gulp compile).`);
	}
	if (!fs.existsSync(path.join(repoDir, '.build', 'electron'))) {
		throw new Error(`Missing ${path.join(repoDir, '.build', 'electron')} — download/build Electron in --repo first.`);
	}

	const outDir = opts.out
		? realpathOfNearestExisting(opts.out)
		: fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-perf-out-'));
	assert(!isInside(outDir, repoDir) && !isInside(outDir, DEFAULT_REPO), '--out must be outside the repository checkouts');
	fs.mkdirSync(outDir, { recursive: true });

	const tempRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-perf-tmp-'));
	assert(!isInside(tempRoot, repoDir) && !isInside(tempRoot, DEFAULT_REPO), 'TMPDIR must be outside the repository checkouts');

	const defaultSample = fs.existsSync(path.join(DEFAULT_REPO, 'test/noesis/fixtures/walkthrough-sample'))
		? path.join(DEFAULT_REPO, 'test/noesis/fixtures/walkthrough-sample')
		: path.join(repoDir, 'test/noesis/fixtures/walkthrough-sample');
	const workspaceMode = opts['workspace-readonly'] ? 'readonly' : 'copy';
	const workspaceSource = fs.realpathSync(path.resolve(opts['workspace-readonly'] ?? opts.workspace ?? defaultSample));
	if (!fs.statSync(workspaceSource, { throwIfNoEntry: false })?.isDirectory()) {
		throw new Error(`Workspace directory does not exist: ${workspaceSource}`);
	}
	const targetRelFile = pickInteractiveTargetFile(workspaceSource, opts.file);

	const logFile = path.join(outDir, 'bench.log');
	const log = msg => {
		console.log(msg);
		fs.appendFileSync(logFile, msg + '\n');
	};
	const warn = msg => {
		console.error('WARNING: ' + msg);
		fs.appendFileSync(logFile, 'WARNING: ' + msg + '\n');
	};

	const disableBuiltins = normalizeDisableBuiltins(opts['disable-builtin']);
	const extensionsMode = describeExtensionMode(Boolean(opts.extensions), disableBuiltins);

	const clkTck = readClkTck();
	const environment = collectEnvironment(repoDir, clkTck);
	const { chromium, source: playwrightSource } = await loadChromium(repoDir, DEFAULT_REPO);
	log(`playwright: ${playwrightSource}`);
	log(`repo: ${repoDir} (rev ${environment.gitRevision ?? 'unknown'}${environment.gitDirty ? ' DIRTY' : ''}, DEV build)`);
	log(`workspace (${workspaceMode}): ${workspaceSource} · target file: ${targetRelFile}`);
	log(`config: runs=${runs}, settle=${settleSeconds}s, idle=${idleSeconds}s, settings-profile=${settingsProfile}, extensions=${extensionsMode}`);
	log(`settings profile: ${describeSettingsProfile(settingsProfile)}`);
	log(`attribution: ${describeAttributionConfig(attributionConfig)}`);

	const globalWarnings = [];
	if (environment.gitDirty) {
		const w = `Repository checkout has uncommitted changes (${repoDir}).`;
		globalWarnings.push(w);
		warn(w);
	}

	let activeApp = null;
	let activeBrowser = null;
	// Map of observed descendant pid -> /proc/<pid>/stat starttime (field 22) to avoid killing reused PIDs.
	const activeSeenPids = new Map();

	const abort = (reason, code) => {
		console.error('ABORT: ' + reason);
		if (activeApp?.pgid) {
			killGroup(activeApp.pgid, 'SIGKILL');
		}
		killStrayPidsVerified(activeSeenPids);
		if (!opts['keep-temp']) {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		}
		process.exit(code);
	};

	const onSigInt = () => abort('interrupted (SIGINT)', 130);
	const onSigTerm = () => abort('terminated (SIGTERM)', 143);
	process.on('SIGINT', onSigInt);
	process.on('SIGTERM', onSigTerm);

	const watchdogMs = Math.max(300_000, runs * (180 + settleSeconds + idleSeconds + 60) * 1000);
	const watchdog = setTimeout(() => abort(`watchdog deadline exceeded (${Math.round(watchdogMs / 1000)}s)`, 1), watchdogMs);

	const runResults = [];
	const nodeBinDir = path.dirname(process.execPath);

	try {
		for (let runIndex = 1; runIndex <= runs; runIndex++) {
			log(`\n--- Run ${runIndex}/${runs} ---`);
			const loadAvgBefore = os.loadavg().map(v => roundTo(v, 3));
			const highLoadWarning = loadAvgBefore[0] > LOAD_WARN_THRESHOLD;
			const otherHeavyProcesses = detectOtherHeavyProcesses(new Set([process.pid]));

			if (highLoadWarning) {
				const w = `Run ${runIndex}: high 1-min load average at start (${loadAvgBefore[0].toFixed(2)} > ${LOAD_WARN_THRESHOLD}) — results may be noisy.`;
				globalWarnings.push(w);
				warn(w);
			}
			if (otherHeavyProcesses.length > 0) {
				const names = otherHeavyProcesses.slice(0, 6).map(p => `${p.comm}(pid ${p.pid})`).join(', ');
				const w = `Run ${runIndex}: ${otherHeavyProcesses.length} external heavy process(es) detected before launch: ${names}`;
				globalWarnings.push(w);
				warn(w);
			}

			const runTmp = path.join(tempRoot, `run-${runIndex}`);
			const portableDir = path.join(runTmp, 'portable');
			const userDataDir = path.join(portableDir, 'user-data');
			const extensionsDir = path.join(portableDir, 'extensions');
			fs.mkdirSync(userDataDir, { recursive: true });
			fs.mkdirSync(extensionsDir, { recursive: true });
			writeIsolatedUserSettings(userDataDir, userSettings);

			let runWorkspace = workspaceSource;
			if (workspaceMode === 'copy') {
				runWorkspace = path.join(runTmp, 'workspace');
				fs.cpSync(workspaceSource, runWorkspace, { recursive: true });
			}
			const absTargetFile = path.join(runWorkspace, targetRelFile);
			const scratchFile = createIsolatedScratchFile(runTmp, absTargetFile, [runWorkspace, workspaceSource, repoDir, DEFAULT_REPO]);
			const readonlyChecks = [];
			if (workspaceMode === 'readonly') {
				readonlyChecks.push({ filePath: absTargetFile, beforeSha256: sha256File(absTargetFile) });
				const wsSettingsPath = path.join(runWorkspace, '.vscode', 'settings.json');
				if (fs.statSync(wsSettingsPath, { throwIfNoEntry: false })?.isFile()) {
					readonlyChecks.push({ filePath: wsSettingsPath, beforeSha256: sha256File(wsSettingsPath) });
				}
			}
			const launchLogPath = path.join(outDir, `run-${runIndex}-launch.log`);

			const runRecord = {
				runIndex,
				startedAt: new Date().toISOString(),
				loadAvgBefore,
				highLoadWarning,
				otherHeavyProcesses,
				launchLog: path.basename(launchLogPath),
				extensionHostPid: null,
				attribution: {
					enabled: attributionEnabled,
					method: attributionConfig.method,
					inspectPort: null,
					launchFlag: null,
					status: attributionEnabled ? 'pending' : 'disabled',
					mainPid: null,
					pidToClass: {},
					pidToServiceName: {},
					unrecognizedUtilities: [],
					unattributedPidsObserved: [],
					extensionHostCrossCheck: null,
					error: null,
				},
				warnings: [],
				startup: null,
				memoryAtSettle: null,
				peakMemory: null,
				idleCpu: null,
				readonlyIntegrity: null,
				error: null,
			};
			const recordRunWarning = msg => {
				runRecord.warnings.push(msg);
				globalWarnings.push(msg);
				warn(msg);
			};

			activeSeenPids.clear();
			let samplerRunning = false;
			let samplerTimer = null;
			let samplerInFlight = Promise.resolve();
			let currentPhase = 'startup';
			const peakTracker = createPeakMemoryTracker();
			let idleCpuSnapshots = null;
			let cdpDisconnected = false;
			let samplerFailureReason = null;
			let knownExtHostPid = null;
			let utilityPidClasses = null;
			let utilityPidServiceNames = null;
			const warnedUnattributedPids = new Set();
			const observedUnattributedPids = new Set();
			let cleanupFailed = false;

			const checkAppAlive = phaseLabel => {
				if (samplerFailureReason) {
					throw new Error(samplerFailureReason);
				}
				if (activeApp?.exitInfo) {
					throw new Error(`App exited unexpectedly during ${phaseLabel} (${JSON.stringify(activeApp.exitInfo)})`);
				}
				if (activeApp?.pgid && !processGroupAlive(activeApp.pgid)) {
					throw new Error(`App process group ${activeApp.pgid} disappeared during ${phaseLabel}`);
				}
				if (cdpDisconnected || (activeBrowser && !activeBrowser.isConnected())) {
					throw new Error(`CDP connection dropped during ${phaseLabel}`);
				}
			};

			const waitWhileAlive = async (totalMs, phaseLabel) => {
				const endAt = performance.now() + totalMs;
				while (true) {
					checkAppAlive(phaseLabel);
					const remaining = endAt - performance.now();
					if (remaining <= 0) {
						break;
					}
					await delay(Math.min(250, remaining));
				}
				checkAppAlive(phaseLabel);
			};

			const recordTreeSample = (spawnStartMs, captureIdleSnapshot = false) => {
				if (!activeApp?.pid) {
					return null;
				}
				if (currentPhase === 'settle' || currentPhase === 'idle') {
					if (activeApp.exitInfo) {
						samplerFailureReason ??= `App exited unexpectedly during ${currentPhase} sampling (${JSON.stringify(activeApp.exitInfo)})`;
						return null;
					}
					if (cdpDisconnected || (activeBrowser && !activeBrowser.isConnected())) {
						samplerFailureReason ??= `CDP connection dropped during ${currentPhase} sampling`;
						return null;
					}
				}
				const snap = sampleProcessTree(activeApp.pid, activeApp.pgid, {
					extensionHostPid: knownExtHostPid,
					utilityPidClasses,
					utilityPidServiceNames,
				});
				for (const p of snap.processes) {
					if (!activeSeenPids.has(p.pid) && typeof p.starttime === 'number' && Number.isFinite(p.starttime)) {
						activeSeenPids.set(p.pid, p.starttime);
					}
				}
				if (snap.processCount === 0 && (currentPhase === 'settle' || currentPhase === 'idle')) {
					samplerFailureReason ??= `App process tree disappeared during ${currentPhase} sampling`;
					return snap;
				}
				if (snap.processCount > 0) {
					updatePeakMemoryTracker(peakTracker, snap, Math.round(performance.now() - spawnStartMs), currentPhase);
				}
				if (captureIdleSnapshot && Array.isArray(idleCpuSnapshots)) {
					idleCpuSnapshots.push(
						snap.processes.map(p => ({
							pid: p.pid,
							starttime: p.starttime,
							class: p.class,
							utime: p.utime,
							stime: p.stime,
						}))
					);
				}
				return snap;
			};

			const stopSampler = async () => {
				samplerRunning = false;
				if (samplerTimer) {
					clearTimeout(samplerTimer);
					samplerTimer = null;
				}
				await samplerInFlight.catch(() => { });
			};

			try {
				let port;
				let inspectPort = null;
				if (attributionEnabled) {
					if (fixedPort !== null && fixedInspectPort !== null) {
						port = fixedPort;
						inspectPort = fixedInspectPort;
					} else if (fixedPort !== null) {
						port = fixedPort;
						do {
							inspectPort = await freePort();
						} while (inspectPort === port);
					} else if (fixedInspectPort !== null) {
						inspectPort = fixedInspectPort;
						do {
							port = await freePort();
						} while (port === inspectPort);
					} else {
						[port, inspectPort] = await freeDistinctPorts(2);
					}
					await assertDebugPortAvailable(port, probeDebugPortOccupied);
					await assertDebugPortAvailable(inspectPort, probeDebugPortOccupied);
					runRecord.attribution.inspectPort = inspectPort;
					runRecord.attribution.launchFlag = `--inspect=${inspectPort}`;
				} else {
					port = fixedPort ?? await freePort();
					await assertDebugPortAvailable(port, probeDebugPortOccupied);
				}
				const launchArgs = buildCodeLaunchArgs({
					workspace: runWorkspace,
					scratchFile,
					userDataDir,
					extensionsDir,
					port,
					inspectPort,
					extensionsEnabled: Boolean(opts.extensions),
					disableBuiltins,
				});

				const childEnv = {};
				for (const [k, v] of Object.entries(process.env)) {
					if (k.startsWith('VSCODE_') || k === 'ELECTRON_RUN_AS_NODE' || k === 'ELECTRON_NO_ATTACH_CONSOLE') {
						continue;
					}
					childEnv[k] = v;
				}
				childEnv.VSCODE_SKIP_PRELAUNCH = '1';
				childEnv.VSCODE_PORTABLE = portableDir;
				if (childEnv.PATH) {
					if (!childEnv.PATH.split(':').includes(nodeBinDir)) {
						childEnv.PATH = `${nodeBinDir}:${childEnv.PATH}`;
					}
				} else {
					childEnv.PATH = nodeBinDir;
				}

				const logFd = fs.openSync(launchLogPath, 'w');
				const spawnStartMs = performance.now();
				const child = spawn('bash', launchArgs, {
					cwd: repoDir,
					env: childEnv,
					detached: true,
					stdio: ['ignore', logFd, logFd],
				});
				fs.closeSync(logFd);

				activeApp = { child, pid: child.pid, pgid: child.pid, exitInfo: null };
				if (child.pid) {
					const rootStat = parseProcStat(safeReadFileText(`/proc/${child.pid}/stat`));
					if (rootStat) {
						activeSeenPids.set(child.pid, rootStat.starttime);
					}
				}
				child.on('exit', (code, signal) => {
					if (activeApp) {
						activeApp.exitInfo = { code, signal };
					}
				});
				child.on('error', err => {
					if (activeApp) {
						activeApp.exitInfo = { code: -1, signal: null, error: err.message };
					}
				});

				// Start continuous 1-second process-tree PSS sampler (tracks peak PSS for whole run).
				samplerRunning = true;
				const scheduleSample = () => {
					if (!samplerRunning) {
						return;
					}
					samplerTimer = setTimeout(() => {
						samplerInFlight = Promise.resolve().then(() => {
							if (!samplerRunning) {
								return;
							}
							recordTreeSample(spawnStartMs, currentPhase === 'idle');
						}).finally(() => {
							if (samplerRunning) {
								scheduleSample();
							}
						});
					}, 1000);
				};
				scheduleSample();

				// Wait for CDP endpoint.
				const endpoint = `http://127.0.0.1:${port}`;
				const cdpDeadline = Date.now() + 120_000;
				while (true) {
					if (activeApp.exitInfo) {
						throw new Error(`App exited before CDP ready (${JSON.stringify(activeApp.exitInfo)}). Log tail:\n${readTail(launchLogPath)}`);
					}
					try {
						const res = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2000) });
						if (res.ok) {
							break;
						}
					} catch { /* wait */ }
					if (Date.now() > cdpDeadline) {
						throw new Error(`Timed out waiting for CDP at ${endpoint}. Log tail:\n${readTail(launchLogPath)}`);
					}
					await delay(100);
				}
				const cdpReadyMs = Math.round(performance.now() - spawnStartMs);

				activeBrowser = await chromium.connectOverCDP(endpoint, { timeout: 30_000 });
				activeBrowser.on('disconnected', () => {
					cdpDisconnected = true;
				});

				// Wait for first workbench window.
				let page = null;
				const pageDeadline = Date.now() + 60_000;
				while (true) {
					if (activeApp.exitInfo) {
						throw new Error(`App exited before workbench window appeared. Log tail:\n${readTail(launchLogPath)}`);
					}
					if (cdpDisconnected || !activeBrowser.isConnected()) {
						throw new Error(`CDP connection dropped before workbench window appeared. Log tail:\n${readTail(launchLogPath)}`);
					}
					const pages = activeBrowser.contexts().flatMap(c => c.pages());
					page = pages.find(p => /workbench(-dev)?\.(html|esm\.html)/.test(p.url())) ??
						pages.find(p => p.url().includes('workbench'));
					if (page) {
						break;
					}
					if (Date.now() > pageDeadline) {
						throw new Error(`Timed out waiting for workbench page; seen: ${pages.map(p => p.url()).join(', ') || '(none)'}`);
					}
					await delay(100);
				}
				const firstWindowMs = Math.round(performance.now() - spawnStartMs);
				page.setDefaultTimeout(15_000);

				// Wait for workbench ready: editor part visible AND upstream code/didStartWorkbench mark emitted.
				await page.waitForSelector('.monaco-workbench .part.editor', { timeout: 90_000 });

				// Verify the connected CDP endpoint belongs to our launched Electron instance.
				const cdpIdentity = await page.evaluate(async () => {
					const ctx = window.vscode?.context;
					const cfg = ctx?.configuration?.() ?? (ctx?.resolveConfiguration ? await ctx.resolveConfiguration() : null);
					return {
						mainPid: typeof cfg?.mainPid === 'number' ? cfg.mainPid : null,
						userDataDir: typeof cfg?.userDataDir === 'string' ? cfg.userDataDir : null,
					};
				});
				const ownershipSnap = sampleProcessTree(activeApp.pid, activeApp.pgid);
				verifyCdpEndpointOwnership({
					cdpMainPid: cdpIdentity.mainPid,
					cdpUserDataDir: cdpIdentity.userDataDir,
					expectedUserDataDir: userDataDir,
					treeProcesses: ownershipSnap.processes,
				});
				const wbMarkDeadline = Date.now() + 60_000;
				let hasDidStartWorkbench = false;
				while (Date.now() < wbMarkDeadline) {
					hasDidStartWorkbench = await page.evaluate(() =>
						performance.getEntriesByType('mark').some(m => m.name === 'code/didStartWorkbench')
					);
					if (hasDidStartWorkbench) {
						break;
					}
					await delay(50);
				}
				assert(hasDidStartWorkbench, 'Timed out waiting for code/didStartWorkbench performance mark');
				const workbenchReadyMs = Math.round(performance.now() - spawnStartMs);
				await page.bringToFront().catch(() => { });

				// Measure "editor interactive" against the isolated scratch buffer outside the
				// workspace (never typing into workspace files, so workspace/language autosave
				// overrides cannot modify --workspace-readonly). Both editorTextVisibleMs and
				// editorInteractiveMs are recorded ONLY after probe restoration succeeds; on
				// failure, both stay null with editorInteractiveError set while memory/CPU still run.
				currentPhase = 'interactive';
				let editorTextVisibleMs = null;
				let editorInteractiveMs = null;
				let editorInteractiveError = null;
				try {
					const interactive = await measureEditorInteractive(page, scratchFile, spawnStartMs);
					editorTextVisibleMs = interactive.editorTextVisibleMs;
					editorInteractiveMs = interactive.editorInteractiveMs;
				} catch (err) {
					editorTextVisibleMs = null;
					editorInteractiveMs = null;
					editorInteractiveError = String(err?.message ?? err);
					const w = `Run ${runIndex}: editor-interactive check failed (continuing to memory/CPU): ${editorInteractiveError}`;
					globalWarnings.push(w);
					warn(w);
				}

				// Capture initial marks & live Electron version.
				let perfSnap = await readRendererPerfSnapshot(page);
				if (perfSnap.electronVersion && !environment.electronVersionRuntime) {
					environment.electronVersion = perfSnap.electronVersion;
					environment.electronVersionSource = 'renderer:window.vscode.process.versions.electron';
					environment.electronVersionRuntime = true;
				}

				log(
					`startup: cdp=${cdpReadyMs}ms, window=${firstWindowMs}ms, workbench=${workbenchReadyMs}ms, ` +
					`text=${editorTextVisibleMs ?? 'n/a'}ms, interactive=${editorInteractiveMs ?? 'n/a'}ms`
				);

				// Settle period (peak memory sampler continues at 1 s cadence; aborts if app exits or CDP drops).
				currentPhase = 'settle';
				if (settleSeconds > 0) {
					log(`settling for ${settleSeconds}s...`);
					await waitWhileAlive(settleSeconds * 1000, 'settle');
				}
				checkAppAlive('settle');

				// Refresh performance marks once after settle (captures late marks such as
				// code/didLoadExtensions or Restored/Eventually contributions) BEFORE idle CPU begins.
				perfSnap = await readRendererPerfSnapshot(page);
				const timers = computeStartupTimers(perfSnap.mainMarks, perfSnap.rendererMarks);
				runRecord.startup = {
					wall: {
						cdpReadyMs,
						firstWindowMs,
						workbenchReadyMs,
						editorTextVisibleMs,
						editorInteractiveMs,
					},
					editorInteractiveError,
					timers,
					marks: {
						main: perfSnap.mainMarks,
						renderer: perfSnap.rendererMarks,
						mainError: perfSnap.mainError,
					},
				};

				// Resolve the local extension host PID from renderer.log after settle
				// (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:453`)
				// as a cross-check (and fallback when main-process attribution is disabled/unavailable).
				const extHostLookup = findExtensionHostPidFromUserData(userDataDir);
				knownExtHostPid = extHostLookup.pid;
				runRecord.extensionHostPid = knownExtHostPid;

				// Attribute Electron utility processes once at settle via main-process
				// `app.getAppMetrics()` over the non-paused Node inspector (`--inspect=<port>`),
				// closing the WebSocket immediately before the idle CPU window begins.
				if (attributionEnabled) {
					try {
						const rawMetrics = await fetchMainProcessAppMetrics(inspectPort, cdpIdentity.mainPid);
						const parsedAttribution = parseAppMetricsAttribution(rawMetrics.metrics);
						utilityPidClasses = parsedAttribution.pidToClass;
						utilityPidServiceNames = parsedAttribution.pidToServiceName;

						runRecord.attribution.status = 'ok';
						runRecord.attribution.mainPid = rawMetrics.mainPid;
						runRecord.attribution.pidToClass = Object.fromEntries(parsedAttribution.pidToClass);
						runRecord.attribution.pidToServiceName = Object.fromEntries(parsedAttribution.pidToServiceName);
						runRecord.attribution.unrecognizedUtilities = parsedAttribution.unrecognizedUtilities;
						runRecord.attribution.appMetrics = parsedAttribution.entries;

						const crossCheck = crossCheckExtensionHostAttribution(parsedAttribution.pidToClass, knownExtHostPid);
						runRecord.attribution.extensionHostCrossCheck = crossCheck;
						if (crossCheck.warning) {
							recordRunWarning(`Run ${runIndex}: ${crossCheck.warning}`);
						}

						if (parsedAttribution.unrecognizedUtilities.length > 0) {
							for (const u of parsedAttribution.unrecognizedUtilities) {
								warnedUnattributedPids.add(u.pid);
								observedUnattributedPids.add(u.pid);
							}
							const desc = parsedAttribution.unrecognizedUtilities
								.map(u => `pid ${u.pid} (serviceName=${u.serviceName ?? 'none'}, name=${u.name ?? 'none'})`)
								.join(', ');
							recordRunWarning(
								`Run ${runIndex}: ${parsedAttribution.unrecognizedUtilities.length} unrecognized utility process(es) in app.getAppMetrics() fell back to node-service-unattributed: ${desc}`
							);
						}

						const attributedList = [...parsedAttribution.pidToClass.entries()]
							.map(([pid, cls]) => `${pid}=${cls}${parsedAttribution.pidToServiceName.has(pid) ? `(${parsedAttribution.pidToServiceName.get(pid)})` : ''}`)
							.join(', ');
						log(`utility attribution (app.getAppMetrics): ${attributedList || '(none)'}`);
					} catch (err) {
						const errMsg = String(err?.message ?? err);
						runRecord.attribution.status = 'failed';
						runRecord.attribution.error = errMsg;
						recordRunWarning(
							`Run ${runIndex}: main-process app.getAppMetrics() attribution failed (${errMsg}); utility processes fall back to node-service-unattributed (except extension-host from renderer.log).`
						);
						if (knownExtHostPid === null) {
							recordRunWarning(
								`Run ${runIndex}: extension host PID line ("Started local extension host with pid <N>.") not found in ${path.join(userDataDir, 'logs')}/*/window*/renderer.log; extension host may remain classified as node-service-unattributed.`
							);
						}
					}
				} else {
					runRecord.attribution.status = 'disabled';
					recordRunWarning(
						`Run ${runIndex}: utility-process attribution disabled (--no-attribution); non-extension-host NodeService utility processes fall back to node-service-unattributed.`
					);
					if (knownExtHostPid === null) {
						recordRunWarning(
							`Run ${runIndex}: extension host PID line ("Started local extension host with pid <N>.") not found in ${path.join(userDataDir, 'logs')}/*/window*/renderer.log; extension host may remain classified as node-service-unattributed.`
						);
					}
				}
				if (knownExtHostPid !== null) {
					log(`extension host pid (renderer.log): ${knownExtHostPid} (${path.relative(userDataDir, extHostLookup.logPath)})`);
				}

				// Detailed settled process-tree memory snapshot (PSS primary; incomplete PSS marked null).
				checkAppAlive('settled-memory');
				const settledSnap = recordTreeSample(spawnStartMs, false);
				checkAppAlive('settled-memory');
				assert(settledSnap && settledSnap.processCount > 0, 'Process tree disappeared before settled memory snapshot');
				const settledAllUnattributed = collectUnattributedUtilityProcesses([settledSnap]);
				for (const pid of settledAllUnattributed.pids) {
					observedUnattributedPids.add(pid);
				}
				if (runRecord.attribution.status === 'ok') {
					const extraUnattributed = collectUnattributedUtilityProcesses([settledSnap], warnedUnattributedPids);
					if (extraUnattributed.pids.length > 0) {
						for (const pid of extraUnattributed.pids) {
							warnedUnattributedPids.add(pid);
						}
						recordRunWarning(
							`Run ${runIndex}: settled process tree contained unattributed NodeService PID(s) [${extraUnattributed.pids.join(', ')}] absent from app.getAppMetrics(); classified as node-service-unattributed.`
						);
					}
				}
				runRecord.attribution.unattributedPidsObserved = [...observedUnattributedPids].sort((a, b) => a - b);
				runRecord.memoryAtSettle = {
					atMs: Math.round(performance.now() - spawnStartMs),
					processCount: settledSnap.processCount,
					pssComplete: settledSnap.pssComplete,
					pssStatus: settledSnap.pssStatus,
					totalPssKb: settledSnap.totalPssKb,
					totalPssMiB: settledSnap.totalPssMiB,
					partialPssKb: settledSnap.partialPssKb,
					partialPssMiB: settledSnap.partialPssMiB,
					pssFallbackUsed: settledSnap.pssFallbackUsed,
					fallbackPids: settledSnap.fallbackPids,
					fallbackProcessRss: settledSnap.fallbackProcessRss,
					byClass: settledSnap.byClass,
					processes: settledSnap.processes.map(p => ({
						pid: p.pid,
						ppid: p.ppid,
						pgrp: p.pgrp,
						comm: p.comm,
						class: p.class,
						serviceName: p.serviceName ?? null,
						pssKb: p.pssKb,
						pssMiB: p.pssMiB,
						rssKb: p.rssKb,
						fallbackRssKb: p.fallbackRssKb,
						fallbackRssMiB: p.fallbackRssMiB,
						pssAnonKb: p.pssAnonKb,
						pssFileKb: p.pssFileKb,
						pssShmemKb: p.pssShmemKb,
						swapPssKb: p.swapPssKb,
						source: p.source,
						pssFallbackUsed: p.pssFallbackUsed,
						cmdline: p.cmdline,
					})),
				};
				if (settledSnap.pssFallbackUsed) {
					const w = `Run ${runIndex}: smaps_rollup PSS unavailable for PID(s) ${settledSnap.fallbackPids.join(', ')}; settled PSS marked unavailable (per-process fallback RSS stored separately, never summed).`;
					globalWarnings.push(w);
					warn(w);
				}
				log(
					settledSnap.pssComplete
						? `settled memory: ${settledSnap.totalPssMiB} MiB PSS across ${settledSnap.processCount} processes`
						: `settled memory: unavailable (incomplete PSS; ${settledSnap.fallbackPids.length} process(es) fell back to per-process RSS)`
				);

				// Idle CPU window (zero CDP calls during this window; unified 1s sampler captures both ticks and peak PSS;
				// aborts and marks the run failed if the app exits or CDP drops).
				log(`sampling idle CPU for ${idleSeconds}s...`);
				idleCpuSnapshots = [];
				currentPhase = 'idle';
				const idleStartMs = performance.now();
				recordTreeSample(spawnStartMs, true); // baseline snapshot T0
				await waitWhileAlive(idleSeconds * 1000, 'idle');
				await stopSampler();
				checkAppAlive('idle');
				const idleElapsedSeconds = (performance.now() - idleStartMs) / 1000;
				const finalIdleSnap = recordTreeSample(spawnStartMs, true); // final snapshot T_end
				checkAppAlive('idle');
				assert(finalIdleSnap && finalIdleSnap.processCount > 0, 'Process tree disappeared before idle CPU window finished');
				const idleAllUnattributed = collectUnattributedUtilityProcesses(idleCpuSnapshots);
				for (const pid of idleAllUnattributed.pids) {
					observedUnattributedPids.add(pid);
				}
				runRecord.attribution.unattributedPidsObserved = [...observedUnattributedPids].sort((a, b) => a - b);
				if (runRecord.attribution.status === 'ok') {
					const idleUnattributed = detectIdleUnattributedUtilityFallback(runIndex, idleCpuSnapshots, warnedUnattributedPids);
					if (idleUnattributed.warning) {
						for (const pid of idleUnattributed.pids) {
							warnedUnattributedPids.add(pid);
						}
						recordRunWarning(idleUnattributed.warning);
					}
				}
				runRecord.idleCpu = computeIdleCpuSummary(idleCpuSnapshots, idleElapsedSeconds, clkTck);
				const peakMemory = finalizePeakMemory(peakTracker);
				runRecord.peakMemory = peakMemory;
				if (peakMemory?.pssFallbackUsed) {
					const w = `Run ${runIndex}: smaps_rollup PSS unavailable in ${peakMemory.incompleteSampleCount}/${peakMemory.sampleCount} sample(s) (PIDs ${peakMemory.fallbackPids.join(', ')}); peak PSS marked unavailable.`;
					globalWarnings.push(w);
					warn(w);
				}

				log(
					`idle CPU: ${runRecord.idleCpu.totalCpuSeconds}s (${runRecord.idleCpu.totalAvgPctOfOneCore}% of 1 core) · ` +
					`peak PSS: ${peakMemory?.pssComplete ? `${peakMemory.peakPssMiB} MiB (at ${peakMemory.atMs}ms, phase=${peakMemory.phase})` : 'unavailable (incomplete PSS)'}`
				);
			} catch (err) {
				runRecord.error = String(err?.stack ?? err);
				const w = `Run ${runIndex} failed: ${String(err?.message ?? err)}`;
				globalWarnings.push(w);
				warn(w);
			} finally {
				await stopSampler();
				try {
					await stopApp(activeApp, activeBrowser, activeSeenPids, log);
				} catch (err) {
					cleanupFailed = true;
					const msg = `Run ${runIndex} cleanup failed (stopping further runs): ${String(err?.message ?? err)}`;
					runRecord.error = runRecord.error ? `${runRecord.error}\n${msg}` : msg;
					globalWarnings.push(msg);
					warn(msg);
				}
				activeApp = null;
				activeBrowser = null;
				if (readonlyChecks.length > 0) {
					const changed = [];
					for (const check of readonlyChecks) {
						const afterSha = sha256File(check.filePath);
						if (afterSha !== check.beforeSha256) {
							changed.push(path.relative(runWorkspace, check.filePath));
						}
					}
					runRecord.readonlyIntegrity = {
						verified: changed.length === 0,
						checkedFiles: readonlyChecks.map(c => path.relative(runWorkspace, c.filePath)),
						changedFiles: changed,
					};
					if (changed.length > 0) {
						const msg = `Readonly workspace was modified during run ${runIndex}: ${changed.join(', ')}`;
						runRecord.error = runRecord.error ? `${runRecord.error}\n${msg}` : msg;
						globalWarnings.push(msg);
						warn(msg);
					}
				}
				if (!opts['keep-temp']) {
					fs.rmSync(runTmp, { recursive: true, force: true });
				}
			}

			runResults.push(runRecord);
			if (cleanupFailed) {
				break;
			}
		}
	} finally {
		clearTimeout(watchdog);
		process.off('SIGINT', onSigInt);
		process.off('SIGTERM', onSigTerm);
		if (!opts['keep-temp']) {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		}
	}

	const summary = aggregateRuns(runResults);
	const results = {
		schemaVersion: 1,
		timestamp: new Date().toISOString(),
		config: {
			repo: repoDir,
			workspaceMode,
			workspaceSource,
			targetFile: targetRelFile,
			runs,
			settleSeconds,
			idleSeconds,
			settingsProfile,
			settings: userSettings,
			extensionsEnabled: Boolean(opts.extensions),
			extensionsMode,
			disableBuiltins,
			attribution: attributionConfig,
			loadWarnThreshold: LOAD_WARN_THRESHOLD,
		},
		processClassDescriptions: PROCESS_CLASS_DESCRIPTIONS,
		environment,
		warnings: globalWarnings,
		runs: runResults,
		summary,
	};

	const resultsPath = path.join(outDir, 'results.json');
	const summaryPath = path.join(outDir, 'summary.md');
	fs.writeFileSync(resultsPath, JSON.stringify(results, null, '\t') + '\n');
	fs.writeFileSync(summaryPath, formatSummaryMarkdown(results));

	log(`\nWrote ${resultsPath}`);
	log(`Wrote ${summaryPath}`);
	if (opts['keep-temp']) {
		log(`Kept temp directory: ${tempRoot}`);
	}

	const anyFailed = runResults.some(r => Boolean(r.error) || Boolean(r.startup?.editorInteractiveError));
	return anyFailed ? 1 : 0;
}

function isDirectExecution() {
	if (!process.argv[1]) {
		return false;
	}
	try {
		return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
	}
}

if (isDirectExecution()) {
	main().then(code => {
		process.exitCode = code;
	}).catch(err => {
		console.error(String(err?.stack ?? err));
		process.exitCode = 1;
	});
}
