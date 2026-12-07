// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

/**
 * Pure parsing, process-classification, startup-timer, idle-CPU and
 * statistical-aggregation helpers for scripts/noesis/perf/bench.mjs.
 * No filesystem, process or Electron side effects.
 */

export const PROCESS_CLASSES = Object.freeze([
	'main',
	'renderer',
	'gpu',
	'utility-network',
	'shared-process',
	'extension-host',
	'pty-host',
	'file-watcher',
	'other',
]);

export const HEAVY_PROCESS_NAMES = new Set([
	'node',
	'nodejs',
	'tsc',
	'tsserver',
	'electron',
	'code-oss',
	'code',
	'code-insiders',
	'noesis',
	'gulp',
	'esbuild',
	'webpack',
	'rspack',
	'rustc',
	'cargo',
	'gcc',
	'g++',
	'clang',
	'clang++',
	'cc1',
	'cc1plus',
	'ld',
	'lld',
]);

/**
 * Parse Linux /proc/<pid>/smaps_rollup contents into KiB fields.
 * Returns null if the input contains no recognized memory lines (e.g. empty/zombie).
 */
export function parseSmapsRollup(text) {
	if (typeof text !== 'string' || text.trim().length === 0) {
		return null;
	}
	const raw = {};
	const lineRe = /^([A-Za-z_]+):\s+(\d+)\s*kB\b/i;
	for (const line of text.split(/\r?\n/)) {
		const m = lineRe.exec(line.trim());
		if (m) {
			raw[m[1]] = Number(m[2]);
		}
	}
	if (Object.keys(raw).length === 0) {
		return null;
	}
	const get = key => (Object.prototype.hasOwnProperty.call(raw, key) && Number.isFinite(raw[key]) ? raw[key] : null);
	return {
		pssKb: get('Pss'),
		rssKb: get('Rss'),
		pssDirtyKb: get('Pss_Dirty'),
		pssAnonKb: get('Pss_Anon'),
		pssFileKb: get('Pss_File'),
		pssShmemKb: get('Pss_Shmem'),
		sharedCleanKb: get('Shared_Clean'),
		sharedDirtyKb: get('Shared_Dirty'),
		privateCleanKb: get('Private_Clean'),
		privateDirtyKb: get('Private_Dirty'),
		swapKb: get('Swap'),
		swapPssKb: get('SwapPss'),
	};
}

/**
 * Parse VmRSS (KiB) from Linux /proc/<pid>/status as an explicit fallback when
 * smaps_rollup is unavailable.
 */
export function parseStatusVmRss(text) {
	if (typeof text !== 'string') {
		return null;
	}
	const m = /^VmRSS:\s+(\d+)\s*kB\b/im.exec(text);
	return m ? Number(m[1]) : null;
}

/**
 * Parse Linux /proc/<pid>/stat safely even when comm contains spaces or parentheses.
 * Field indices follow proc(5): after the last ')', field 3 (state) is index 0.
 */
export function parseProcStat(line) {
	if (typeof line !== 'string') {
		return null;
	}
	const trimmed = line.trim();
	const lparen = trimmed.indexOf('(');
	const rparen = trimmed.lastIndexOf(')');
	if (lparen <= 0 || rparen <= lparen) {
		return null;
	}
	const pid = Number(trimmed.slice(0, lparen).trim());
	if (!Number.isInteger(pid) || pid <= 0) {
		return null;
	}
	const comm = trimmed.slice(lparen + 1, rparen);
	const rest = trimmed.slice(rparen + 1).trim().split(/\s+/);
	// Need at least up to field 24 (rss = rest[21])
	if (rest.length < 22) {
		return null;
	}
	const num = idx => {
		const n = Number(rest[idx]);
		return Number.isFinite(n) ? n : null;
	};
	const ppid = num(1);
	const pgrp = num(2);
	const session = num(3);
	const utime = num(11);
	const stime = num(12);
	const cutime = num(13);
	const cstime = num(14);
	const numThreads = num(17);
	const starttime = num(19);
	const rssPages = num(21);
	if (ppid === null || pgrp === null || utime === null || stime === null || starttime === null) {
		return null;
	}
	return {
		pid,
		comm,
		state: rest[0],
		ppid,
		pgrp,
		session,
		utime,
		stime,
		cutime: cutime ?? 0,
		cstime: cstime ?? 0,
		numThreads: numThreads ?? 1,
		starttime,
		rssPages: rssPages ?? 0,
	};
}

/**
 * Parse NUL-separated /proc/<pid>/cmdline buffer or string into argument array.
 */
export function parseNullSeparatedStrings(input) {
	if (!input) {
		return [];
	}
	const str = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
	if (!str.length) {
		return [];
	}
	const parts = str.split('\0');
	while (parts.length > 0 && parts[parts.length - 1] === '') {
		parts.pop();
	}
	return parts;
}

/**
 * Parse NUL-separated /proc/<pid>/environ buffer or string into a key->value map.
 */
export function parseProcEnviron(input) {
	const out = {};
	for (const entry of parseNullSeparatedStrings(input)) {
		const eq = entry.indexOf('=');
		if (eq > 0) {
			out[entry.slice(0, eq)] = entry.slice(eq + 1);
		}
	}
	return out;
}

/**
 * Read AT_CLKTCK (type 17) from a Linux 64-bit little-endian /proc/self/auxv buffer.
 * Returns null if not present or malformed.
 */
export function parseAuxvClkTck(buf) {
	if (!Buffer.isBuffer(buf) || buf.length < 16) {
		return null;
	}
	const AT_NULL = 0n;
	const AT_CLKTCK = 17n;
	for (let offset = 0; offset + 16 <= buf.length; offset += 16) {
		const type = buf.readBigUInt64LE(offset);
		const value = buf.readBigUInt64LE(offset + 8);
		if (type === AT_NULL) {
			break;
		}
		if (type === AT_CLKTCK) {
			const n = Number(value);
			return Number.isFinite(n) && n > 0 ? n : null;
		}
	}
	return null;
}

/**
 * Count unique physical cores from Linux /proc/cpuinfo text.
 */
export function parseCpuInfoPhysicalCores(text) {
	if (typeof text !== 'string' || !text.trim()) {
		return null;
	}
	const blocks = text.trim().split(/\n\s*\n/);
	const pairs = new Set();
	for (const block of blocks) {
		const phys = /^physical id\s*:\s*(\d+)/m.exec(block);
		const core = /^core id\s*:\s*(\d+)/m.exec(block);
		if (phys && core) {
			pairs.add(`${phys[1]}:${core[1]}`);
		}
	}
	if (pairs.size > 0) {
		return pairs.size;
	}
	const cpuCoresMatch = /^cpu cores\s*:\s*(\d+)/m.exec(text);
	return cpuCoresMatch ? Number(cpuCoresMatch[1]) : null;
}

/**
 * Parse MemAvailable (KiB) from Linux /proc/meminfo.
 */
export function parseMemInfoAvailableKb(text) {
	if (typeof text !== 'string') {
		return null;
	}
	const m = /^MemAvailable:\s+(\d+)\s*kB\b/im.exec(text);
	return m ? Number(m[1]) : null;
}

function getFlagValue(args, flagPrefix) {
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (a.startsWith(flagPrefix + '=')) {
			return a.slice(flagPrefix.length + 1);
		}
		if (a === flagPrefix && i + 1 < args.length) {
			return args[i + 1];
		}
	}
	return null;
}

function baseName(p) {
	if (!p) {
		return '';
	}
	const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
	return idx >= 0 ? p.slice(idx + 1) : p;
}

/**
 * Classify a Code - OSS / Noesis Electron process into one of PROCESS_CLASSES
 * using its cmdline args (or space-joined cmdline string), optional /proc/<pid>/environ
 * map (Electron 43 utilityProcess.fork passes VSCODE_CRASH_REPORTER_PROCESS_TYPE and
 * VSCODE_ESM_ENTRYPOINT via env; see src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:281-285),
 * and optional /proc/<pid>/stat comm.
 */
export function classifyProcess(cmdline, environ = null, comm = '') {
	const args = Array.isArray(cmdline)
		? cmdline.filter(Boolean)
		: (typeof cmdline === 'string' && cmdline.trim() ? cmdline.trim().split(/\s+/) : []);
	const joined = args.join(' ');
	const exe = baseName(args[0] || '').toLowerCase();
	const commLower = String(comm || '').toLowerCase();

	const envType = String(environ?.VSCODE_CRASH_REPORTER_PROCESS_TYPE || '').trim();
	const envEntry = String(environ?.VSCODE_ESM_ENTRYPOINT || '').trim();
	const typeFlag = getFlagValue(args, '--type');
	const utilitySubType = getFlagValue(args, '--utility-sub-type');
	const serviceName = getFlagValue(args, '--service-name') || '';

	// 1. VS Code specialized Node/utility services (checked before generic --type=utility
	//    because Electron utilityProcess.fork runs them with --type=utility).
	if (
		envType === 'shared-process' ||
		envEntry.includes('sharedProcessMain') ||
		typeFlag === 'shared-process' ||
		serviceName.startsWith('shared-process') ||
		/(?:^|[\s/])sharedProcessMain\b/i.test(joined) ||
		args.includes('--shared-process')
	) {
		return 'shared-process';
	}

	if (
		envType === 'extensionHost' ||
		envType === 'extension-host' ||
		envEntry.includes('extensionHostProcess') ||
		typeFlag === 'extensionHost' ||
		typeFlag === 'extension-host' ||
		serviceName.startsWith('extensionHost') ||
		serviceName.startsWith('extension-host') ||
		args.includes('--skipWorkspaceStorageLock') ||
		/(?:^|[\s/])extensionHostProcess\b/i.test(joined)
	) {
		return 'extension-host';
	}

	if (
		envType === 'ptyHost' ||
		envType === 'pty-host' ||
		envEntry.includes('ptyHostMain') ||
		typeFlag === 'ptyHost' ||
		typeFlag === 'pty-host' ||
		serviceName.startsWith('ptyHost') ||
		serviceName.startsWith('pty-host') ||
		/(?:^|[\s/])ptyHostMain\b/i.test(joined) ||
		(joined.includes('bootstrap-fork') && getFlagValue(args, '--logsPath') !== null)
	) {
		return 'pty-host';
	}

	if (
		envType === 'fileWatcher' ||
		envType === 'file-watcher' ||
		envEntry.includes('watcherMain') ||
		typeFlag === 'fileWatcher' ||
		typeFlag === 'file-watcher' ||
		serviceName.startsWith('fileWatcher') ||
		serviceName.startsWith('file-watcher') ||
		/(?:^|[\s/])watcherMain\b/i.test(joined) ||
		args.includes('--fileWatcher')
	) {
		return 'file-watcher';
	}

	// 2. Chromium process types from --type=...
	if (typeFlag === 'renderer') {
		return 'renderer';
	}
	if (typeFlag === 'gpu-process') {
		return 'gpu';
	}
	if (typeFlag === 'utility') {
		// Electron utilityProcess.fork (NodeService) for other VS Code workers (e.g. agentHost)
		// without one of the four dedicated classes above goes to 'other'.
		if (utilitySubType === 'node.mojom.NodeService' || joined.includes('bootstrap-fork')) {
			return 'other';
		}
		return 'utility-network';
	}
	if (typeFlag === 'zygote' || typeFlag === 'crashpad-handler' || typeFlag === 'broker' || typeFlag === 'ppapi') {
		return 'other';
	}

	// 3. Explicit non-main helpers (crashpad, wrapper shells, ripgrep, etc.)
	if (
		exe.includes('crashpad') ||
		commLower.includes('crashpad') ||
		exe === 'bash' ||
		exe === 'sh' ||
		exe === 'dash' ||
		exe === 'zsh' ||
		exe === 'rg'
	) {
		return 'other';
	}

	// 4. Electron main process (no --type= or --type=browser, and executable is Electron / Code - OSS / Noesis)
	if (!typeFlag || typeFlag === 'browser') {
		const isElectronExe =
			exe === 'code-oss' ||
			exe === 'electron' ||
			exe === 'noesis' ||
			exe === 'code' ||
			exe === 'code-insiders' ||
			(args[0] && args[0].includes('/.build/electron/'));
		if (isElectronExe && !joined.includes('bootstrap-fork')) {
			return 'main';
		}
	}

	return 'other';
}

/**
 * Given all parsed /proc/<pid>/stat records on the system, return the Set of PIDs
 * belonging to the launched process tree: the union of all processes in rootPgid
 * and all descendants of rootPid (or any process already in the set) via ppid.
 */
export function selectProcessTreePids(allStats, rootPid, rootPgid) {
	const selected = new Set();
	const childrenByPpid = new Map();

	for (const st of allStats) {
		if (!st || !Number.isInteger(st.pid)) {
			continue;
		}
		let list = childrenByPpid.get(st.ppid);
		if (!list) {
			list = [];
			childrenByPpid.set(st.ppid, list);
		}
		list.push(st.pid);
		if (st.pid === rootPid || st.pgrp === rootPgid) {
			selected.add(st.pid);
		}
	}

	const queue = [...selected];
	if (Number.isInteger(rootPid) && !selected.has(rootPid) && childrenByPpid.has(rootPid)) {
		queue.push(rootPid);
	}
	while (queue.length > 0) {
		const pid = queue.shift();
		const kids = childrenByPpid.get(pid);
		if (!kids) {
			continue;
		}
		for (const kid of kids) {
			if (!selected.has(kid)) {
				selected.add(kid);
				queue.push(kid);
			}
		}
	}
	return selected;
}

/**
 * Return true if an external process (outside our benchmark tree and outside
 * bench.mjs itself) looks like a heavy dev/build/editor process that could
 * skew measurements.
 */
export function isOtherHeavyProcess(cmdline, comm = '') {
	const args = Array.isArray(cmdline)
		? cmdline.filter(Boolean)
		: (typeof cmdline === 'string' && cmdline.trim() ? cmdline.trim().split(/\s+/) : []);
	const exe = baseName(args[0] || '').toLowerCase();
	const commLower = String(comm || '').toLowerCase();
	if (HEAVY_PROCESS_NAMES.has(exe) || HEAVY_PROCESS_NAMES.has(commLower)) {
		return true;
	}
	for (let i = 1; i < Math.min(args.length, 4); i++) {
		const b = baseName(args[i]).toLowerCase();
		if (b === 'tsc' || b === 'tsc.js' || b === 'tsserver.js' || b === 'gulp.js' || b === 'esbuild') {
			return true;
		}
	}
	return false;
}

/**
 * Find the latest startTime for a mark name across ordered mark sources,
 * replicating PerfMarks._findEntry in
 * src/vs/workbench/services/timer/browser/timerService.ts:504-512.
 */
export function findPerfMarkTime(sources, name) {
	for (const marks of sources) {
		if (!Array.isArray(marks)) {
			continue;
		}
		for (let i = marks.length - 1; i >= 0; i--) {
			const m = marks[i];
			if (m && m.name === name && typeof m.startTime === 'number' && Number.isFinite(m.startTime)) {
				return m.startTime;
			}
		}
	}
	return null;
}

/**
 * Compute upstream IStartupMetrics-equivalent durations (in ms) from main and
 * renderer performance marks, matching
 * src/vs/workbench/services/timer/browser/timerService.ts:685-741.
 * Returns null for any timer whose start or end mark is missing.
 */
export function computeStartupTimers(mainMarks, rendererMarks) {
	const sources = [mainMarks ?? [], rendererMarks ?? []];
	const duration = (from, to) => {
		const a = findPerfMarkTime(sources, from);
		const b = findPerfMarkTime(sources, to);
		if (a === null || b === null) {
			return null;
		}
		return Math.round(b - a);
	};

	return {
		ellapsed: duration('code/didStartMain', 'code/didStartWorkbench'),
		ellapsedFromTimeOrigin: duration('code/timeOrigin', 'code/didStartWorkbench'),
		ellapsedAppReady: duration('code/didStartMain', 'code/mainAppReady'),
		ellapsedNlsGeneration: duration('code/willGenerateNls', 'code/didGenerateNls'),
		ellapsedLoadMainBundle: duration('code/willLoadMainBundle', 'code/didLoadMainBundle'),
		ellapsedRunMainBundle: duration('code/willRunMainBundle', 'code/didRunMainBundle'),
		ellapsedCrashReporter: duration('code/willStartCrashReporter', 'code/didStartCrashReporter'),
		ellapsedMainServer: duration('code/willStartMainServer', 'code/didStartMainServer'),
		ellapsedWindowCreate: duration('code/willCreateCodeWindow', 'code/didCreateCodeWindow'),
		ellapsedWindowRestoreState: duration('code/willRestoreCodeWindowState', 'code/didRestoreCodeWindowState'),
		ellapsedBrowserWindowCreate: duration('code/willCreateCodeBrowserWindow', 'code/didCreateCodeBrowserWindow'),
		ellapsedWindowLoad: duration('code/mainAppReady', 'code/willOpenNewWindow'),
		ellapsedWindowLoadToRequire: duration('code/willOpenNewWindow', 'code/willLoadWorkbenchMain'),
		ellapsedRequire: duration('code/willLoadWorkbenchMain', 'code/didLoadWorkbenchMain'),
		ellapsedWaitForWindowConfig: duration('code/willWaitForWindowConfig', 'code/didWaitForWindowConfig'),
		ellapsedStorageInit: duration('code/willInitStorage', 'code/didInitStorage'),
		ellapsedSharedProcessConnected: duration('code/willConnectSharedProcess', 'code/didConnectSharedProcess'),
		ellapsedWorkspaceServiceInit: duration('code/willInitWorkspaceService', 'code/didInitWorkspaceService'),
		ellapsedExtensions: duration('code/willLoadExtensions', 'code/didLoadExtensions'),
		ellapsedExtensionsReady: duration('code/didStartMain', 'code/didLoadExtensions'),
		ellapsedEditorRestore: duration('code/willRestoreEditors', 'code/didRestoreEditors'),
		ellapsedViewletRestore: duration('code/willRestoreViewlet', 'code/didRestoreViewlet'),
		ellapsedAuxiliaryViewletRestore: duration('code/willRestoreAuxiliaryBar', 'code/didRestoreAuxiliaryBar'),
		ellapsedPanelRestore: duration('code/willRestorePanel', 'code/didRestorePanel'),
		ellapsedWorkbenchContributions: duration('code/willCreateWorkbenchContributions/1', 'code/didCreateWorkbenchContributions/2'),
		ellapsedWorkbench: duration('code/willStartWorkbench', 'code/didStartWorkbench'),
		ellapsedRenderer: duration('code/didStartRenderer', 'code/didStartWorkbench'),
	};
}

/**
 * Parse a single TSV line appended by upstream --prof-append-timers
 * (src/vs/workbench/contrib/performance/electron-browser/startupTimings.ts:92-100).
 */
export function parseProfAppendTimersLine(line) {
	if (typeof line !== 'string' || !line.trim()) {
		return null;
	}
	const cols = line.trim().split('\t');
	if (cols.length < 6) {
		return null;
	}
	const ellapsedMs = Number(cols[0]);
	if (!Number.isFinite(ellapsedMs)) {
		return null;
	}
	const perfBaselineMatch = /^(\d+)ms$/.exec(cols[5]);
	return {
		ellapsedMs,
		productNameShort: cols[1],
		commit: cols[2],
		sessionId: cols[3],
		isStandardStart: cols[4] === 'standard_start',
		standardStartNote: cols[4],
		perfBaselineMs: perfBaselineMatch ? Number(perfBaselineMatch[1]) : null,
		heapStats: cols[6] ?? null,
	};
}

/**
 * Compute per-class and total idle CPU usage from a sequence of process-tree
 * snapshots taken across an idle window.
 *
 * Each snapshot is an array of { pid, starttime, class, utime, stime }.
 * - Snapshot 0 establishes baseline ticks for processes already running.
 * - Processes first observed in snapshot > 0 started during the idle window,
 *   so their initial tick baseline is 0 (their full CPU time in the window counts).
 * - Processes that exit mid-window retain their last observed tick count.
 */
export function computeIdleCpuSummary(snapshots, elapsedSeconds, clkTck = 100) {
	const tracked = new Map();
	const safeClkTck = Number.isFinite(clkTck) && clkTck > 0 ? clkTck : 100;
	const safeElapsed = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds : 0;

	for (let s = 0; s < snapshots.length; s++) {
		const snap = snapshots[s] ?? [];
		for (const proc of snap) {
			if (!proc || !Number.isInteger(proc.pid)) {
				continue;
			}
			const key = `${proc.pid}:${proc.starttime ?? 0}`;
			const totalTicks = (Number(proc.utime) || 0) + (Number(proc.stime) || 0);
			const existing = tracked.get(key);
			if (!existing) {
				tracked.set(key, {
					pid: proc.pid,
					starttime: proc.starttime ?? 0,
					processClass: proc.class || 'other',
					firstTicks: s === 0 ? totalTicks : 0,
					lastTicks: totalTicks,
				});
			} else {
				existing.lastTicks = Math.max(existing.lastTicks, totalTicks);
				if (proc.class && proc.class !== 'other') {
					existing.processClass = proc.class;
				}
			}
		}
	}

	const byClass = {};
	for (const cls of PROCESS_CLASSES) {
		byClass[cls] = {
			processCount: 0,
			deltaTicks: 0,
			cpuSeconds: 0,
			avgPctOfOneCore: 0,
		};
	}

	let totalDeltaTicks = 0;
	for (const entry of tracked.values()) {
		const deltaTicks = Math.max(0, entry.lastTicks - entry.firstTicks);
		const cls = PROCESS_CLASSES.includes(entry.processClass) ? entry.processClass : 'other';
		byClass[cls].processCount += 1;
		byClass[cls].deltaTicks += deltaTicks;
		totalDeltaTicks += deltaTicks;
	}

	for (const cls of PROCESS_CLASSES) {
		const cpuSeconds = byClass[cls].deltaTicks / safeClkTck;
		byClass[cls].cpuSeconds = roundTo(cpuSeconds, 4);
		byClass[cls].avgPctOfOneCore = safeElapsed > 0 ? roundTo((cpuSeconds / safeElapsed) * 100, 2) : 0;
	}

	const totalCpuSeconds = totalDeltaTicks / safeClkTck;
	return {
		elapsedSeconds: roundTo(safeElapsed, 3),
		clkTck: safeClkTck,
		sampleCount: snapshots.length,
		trackedProcessCount: tracked.size,
		totalDeltaTicks,
		totalCpuSeconds: roundTo(totalCpuSeconds, 4),
		totalAvgPctOfOneCore: safeElapsed > 0 ? roundTo((totalCpuSeconds / safeElapsed) * 100, 2) : 0,
		byClass,
	};
}

export function roundTo(value, decimals = 2) {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return null;
	}
	const factor = 10 ** decimals;
	return Math.round(value * factor) / factor;
}

export function kbToMiB(kb) {
	if (typeof kb !== 'number' || !Number.isFinite(kb)) {
		return null;
	}
	return roundTo(kb / 1024, 2);
}

/**
 * Compute count, median, min, max over finite numeric values.
 */
export function summarizeNumbers(values) {
	const nums = (values ?? []).filter(v => typeof v === 'number' && Number.isFinite(v));
	if (nums.length === 0) {
		return { count: 0, median: null, min: null, max: null };
	}
	nums.sort((a, b) => a - b);
	const mid = Math.floor(nums.length / 2);
	const median = nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
	return {
		count: nums.length,
		median: roundTo(median, 3),
		min: roundTo(nums[0], 3),
		max: roundTo(nums[nums.length - 1], 3),
	};
}

/**
 * Aggregate all completed runs into median/min/max summary objects.
 */
export function aggregateRuns(runs) {
	const okRuns = (runs ?? []).filter(r => r && !r.error);
	const pick = fn => summarizeNumbers(okRuns.map(fn));

	const startupWall = {
		cdpReadyMs: pick(r => r.startup?.wall?.cdpReadyMs),
		firstWindowMs: pick(r => r.startup?.wall?.firstWindowMs),
		workbenchReadyMs: pick(r => r.startup?.wall?.workbenchReadyMs),
		editorTextVisibleMs: pick(r => r.startup?.wall?.editorTextVisibleMs),
		editorInteractiveMs: pick(r => r.startup?.wall?.editorInteractiveMs),
	};

	const timerKeys = [
		'ellapsed',
		'ellapsedFromTimeOrigin',
		'ellapsedAppReady',
		'ellapsedLoadMainBundle',
		'ellapsedRunMainBundle',
		'ellapsedWindowCreate',
		'ellapsedWindowLoad',
		'ellapsedWindowLoadToRequire',
		'ellapsedRequire',
		'ellapsedStorageInit',
		'ellapsedWorkspaceServiceInit',
		'ellapsedSharedProcessConnected',
		'ellapsedExtensions',
		'ellapsedExtensionsReady',
		'ellapsedEditorRestore',
		'ellapsedViewletRestore',
		'ellapsedWorkbenchContributions',
		'ellapsedWorkbench',
		'ellapsedRenderer',
	];
	const startupTimers = {};
	for (const key of timerKeys) {
		startupTimers[key] = pick(r => r.startup?.timers?.[key]);
	}

	const memoryByClassPssMiB = {};
	const idleCpuByClassSeconds = {};
	const idleCpuByClassPct = {};
	for (const cls of PROCESS_CLASSES) {
		memoryByClassPssMiB[cls] = pick(r => r.memoryAtSettle?.byClass?.[cls]?.pssMiB);
		idleCpuByClassSeconds[cls] = pick(r => r.idleCpu?.byClass?.[cls]?.cpuSeconds);
		idleCpuByClassPct[cls] = pick(r => r.idleCpu?.byClass?.[cls]?.avgPctOfOneCore);
	}

	return {
		completedRuns: okRuns.length,
		totalRuns: (runs ?? []).length,
		startupWall,
		startupTimers,
		memoryAtSettle: {
			totalPssMiB: pick(r => r.memoryAtSettle?.totalPssMiB),
			totalPssKb: pick(r => r.memoryAtSettle?.totalPssKb),
			processCount: pick(r => r.memoryAtSettle?.processCount),
			anyPssFallbackUsed: okRuns.some(r => Boolean(r.memoryAtSettle?.pssFallbackUsed)),
			byClassPssMiB: memoryByClassPssMiB,
		},
		peakMemory: {
			peakPssMiB: pick(r => r.peakMemory?.peakPssMiB),
			peakPssKb: pick(r => r.peakMemory?.peakPssKb),
			anyPssFallbackUsed: okRuns.some(r => Boolean(r.peakMemory?.pssFallbackUsed)),
		},
		idleCpu: {
			totalCpuSeconds: pick(r => r.idleCpu?.totalCpuSeconds),
			totalAvgPctOfOneCore: pick(r => r.idleCpu?.totalAvgPctOfOneCore),
			byClassCpuSeconds: idleCpuByClassSeconds,
			byClassAvgPctOfOneCore: idleCpuByClassPct,
		},
	};
}

function fmtNum(val, decimals = 1, unit = '') {
	if (typeof val !== 'number' || !Number.isFinite(val)) {
		return '—';
	}
	return `${val.toFixed(decimals)}${unit}`;
}

function fmtStatRow(label, stat, decimals = 1, unit = '') {
	return `| ${label} | ${fmtNum(stat?.median, decimals, unit)} | ${fmtNum(stat?.min, decimals, unit)} | ${fmtNum(stat?.max, decimals, unit)} | ${stat?.count ?? 0} |`;
}

/**
 * Format results.json object into a concise Markdown summary report.
 */
export function formatSummaryMarkdown(results) {
	const env = results.environment ?? {};
	const cfg = results.config ?? {};
	const sum = results.summary ?? aggregateRuns(results.runs ?? []);
	const warnings = results.warnings ?? [];
	const lines = [];

	lines.push('# Noesis Performance Baseline Summary');
	lines.push('');
	lines.push(`- **Build mode:** **DEV build** (${env.buildMode?.entry ?? 'out/ via scripts/code.sh'}) — never compare against a production packaged build.`);
	lines.push(`- **Product:** ${env.product?.nameLong ?? 'unknown'} (version: ${env.product?.version ?? 'unknown'})`);
	lines.push(`- **Git revision:** \`${env.gitRevision ?? 'unknown'}\`${env.gitDirty ? ' **(DIRTY)**' : ' (clean)'}`);
	lines.push(`- **Electron / Node:** Electron ${env.electronVersion ?? 'unknown'} · Node ${env.nodeVersion ?? 'unknown'}`);
	lines.push(`- **Hardware:** ${env.cpuModel ?? 'unknown'} (${env.cpuCores?.physical ?? '?'}C/${env.cpuCores?.logical ?? '?'}T) · ${fmtNum(env.ramTotalMiB ? env.ramTotalMiB / 1024 : null, 1, ' GiB')} RAM · governor: \`${env.cpuGovernor ?? 'unreadable'}\``);
	lines.push(`- **OS / Display:** ${env.kernel ?? 'unknown'} · ${env.displayServer ?? 'unknown'}`);
	lines.push(`- **Run config:** ${sum.completedRuns}/${sum.totalRuns} runs · extensions: ${cfg.extensionsEnabled ? 'enabled' : 'disabled (`--disable-extensions`)'} · settle: ${cfg.settleSeconds}s · idle: ${cfg.idleSeconds}s · workspace: ${cfg.workspaceMode ?? 'copy'} (\`${cfg.workspaceSource ?? ''}\`) · target file: \`${cfg.targetFile ?? 'n/a'}\``);
	lines.push(`- **Timestamp:** ${results.timestamp ?? ''}`);
	lines.push('');

	if (warnings.length > 0) {
		lines.push('## Warnings');
		lines.push('');
		for (const w of warnings) {
			lines.push(`- **WARNING:** ${w}`);
		}
		lines.push('');
	}

	lines.push('## Startup (ms)');
	lines.push('');
	lines.push('Editor interactive = wall time from spawn until target file (opened at launch via `code.sh <workspace> <file>`) renders visible text in `.monaco-editor .view-lines` and a keystroke typed into the editor appears in `.monaco-editor .view-lines` (immediately undone; `files.autoSave=off`).');
	lines.push('');
	lines.push('| Metric | Median | Min | Max | n |');
	lines.push('|---|---:|---:|---:|---:|');
	lines.push(fmtStatRow('Wall: spawn -> CDP ready', sum.startupWall.cdpReadyMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall: spawn -> first window', sum.startupWall.firstWindowMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall: spawn -> workbench ready (`code/didStartWorkbench`)', sum.startupWall.workbenchReadyMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall: spawn -> editor text visible', sum.startupWall.editorTextVisibleMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall: spawn -> editor interactive', sum.startupWall.editorInteractiveMs, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsed` (`didStartMain` -> `didStartWorkbench`)', sum.startupTimers.ellapsed, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedAppReady`', sum.startupTimers.ellapsedAppReady, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedWindowLoad`', sum.startupTimers.ellapsedWindowLoad, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedWindowLoadToRequire`', sum.startupTimers.ellapsedWindowLoadToRequire, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedRequire` (workbench main load)', sum.startupTimers.ellapsedRequire, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedWorkbench`', sum.startupTimers.ellapsedWorkbench, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedWorkbenchContributions`', sum.startupTimers.ellapsedWorkbenchContributions, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedExtensions`', sum.startupTimers.ellapsedExtensions, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedEditorRestore`', sum.startupTimers.ellapsedEditorRestore, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedViewletRestore`', sum.startupTimers.ellapsedViewletRestore, 0, ' ms'));
	lines.push(fmtStatRow('Upstream: `ellapsedRenderer`', sum.startupTimers.ellapsedRenderer, 0, ' ms'));
	lines.push('');

	const pssCaveat = sum.memoryAtSettle.anyPssFallbackUsed || sum.peakMemory.anyPssFallbackUsed
		? ' (**NOTE:** `smaps_rollup` PSS was unavailable for >=1 process; RSS fallback was flagged in `results.json`.)'
		: '';
	lines.push('## Memory — Process-Tree PSS (MiB)');
	lines.push('');
	lines.push(`Headline memory is process-tree **PSS** from \`/proc/<pid>/smaps_rollup\` (never summed RSS).${pssCaveat}`);
	lines.push('');
	lines.push('| Metric / Class | Median | Min | Max | n |');
	lines.push('|---|---:|---:|---:|---:|');
	lines.push(fmtStatRow('**Total settled tree PSS**', sum.memoryAtSettle.totalPssMiB, 1, ' MiB'));
	lines.push(fmtStatRow('**Peak tree PSS (1 s sampling)**', sum.peakMemory.peakPssMiB, 1, ' MiB'));
	lines.push(fmtStatRow('Process count at settle', sum.memoryAtSettle.processCount, 0, ''));
	for (const cls of PROCESS_CLASSES) {
		const stat = sum.memoryAtSettle.byClassPssMiB[cls];
		if (stat && stat.count > 0 && ((stat.max ?? 0) > 0 || cls === 'main' || cls === 'renderer' || cls === 'gpu')) {
			lines.push(fmtStatRow(`Class: \`${cls}\``, stat, 1, ' MiB'));
		}
	}
	lines.push('');

	lines.push(`## Idle CPU (${cfg.idleSeconds ?? '?'} s window)`);
	lines.push('');
	lines.push('| Class | CPU-s median (min–max) | Avg % of 1 core median (min–max) | n |');
	lines.push('|---|---:|---:|---:|');
	const fmtRange = (stat, decimals, unit) => {
		if (!stat || stat.count === 0 || stat.median === null) {
			return '—';
		}
		return `${fmtNum(stat.median, decimals, unit)} (${fmtNum(stat.min, decimals, unit)}–${fmtNum(stat.max, decimals, unit)})`;
	};
	lines.push(`| **Total** | ${fmtRange(sum.idleCpu.totalCpuSeconds, 3, ' s')} | ${fmtRange(sum.idleCpu.totalAvgPctOfOneCore, 2, '%')} | ${sum.idleCpu.totalCpuSeconds?.count ?? 0} |`);
	for (const cls of PROCESS_CLASSES) {
		const pct = sum.idleCpu.byClassAvgPctOfOneCore[cls];
		const sec = sum.idleCpu.byClassCpuSeconds[cls];
		if (pct && pct.count > 0 && ((sec?.max ?? 0) > 0 || cls === 'main' || cls === 'renderer' || cls === 'gpu')) {
			lines.push(`| \`${cls}\` | ${fmtRange(sec, 3, ' s')} | ${fmtRange(pct, 2, '%')} | ${pct.count} |`);
		}
	}
	lines.push('');

	lines.push('## Per-Run Context');
	lines.push('');
	lines.push('| Run | Load Avg (1m / 5m / 15m) | Heavy Procs | Settled PSS | Peak PSS | Idle % (1 core) | Workbench Ready | Interactive | Status |');
	lines.push('|---:|---|---:|---:|---:|---:|---:|---:|---|');
	for (const r of results.runs ?? []) {
		const la = Array.isArray(r.loadAvgBefore)
			? r.loadAvgBefore.map(x => x.toFixed(2)).join(' / ') + (r.highLoadWarning ? ' **HIGH**' : '')
			: '—';
		const heavy = Array.isArray(r.otherHeavyProcesses) ? r.otherHeavyProcesses.length : 0;
		const status = r.error
			? `FAIL: ${String(r.error).split('\n')[0].slice(0, 80)}`
			: (r.startup?.editorInteractiveError
				? `PARTIAL (interactive: ${String(r.startup.editorInteractiveError).split('\n')[0].slice(0, 60)})`
				: 'OK');
		lines.push(
			`| ${r.runIndex} | ${la} | ${heavy} | ${fmtNum(r.memoryAtSettle?.totalPssMiB, 1, ' MiB')} | ${fmtNum(r.peakMemory?.peakPssMiB, 1, ' MiB')} | ${fmtNum(r.idleCpu?.totalAvgPctOfOneCore, 2, '%')} | ${fmtNum(r.startup?.wall?.workbenchReadyMs, 0, ' ms')} | ${fmtNum(r.startup?.wall?.editorInteractiveMs, 0, ' ms')} | ${status} |`
		);
	}
	lines.push('');
	return lines.join('\n');
}
