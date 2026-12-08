// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

/**
 * Pure parsing, process-classification, startup-timer, idle-CPU and
 * statistical-aggregation helpers for scripts/noesis/perf/bench.mjs.
 * No filesystem, process or Electron side effects.
 */

export const UTILITY_PROCESS_CLASSES = Object.freeze([
	'shared-process',
	'extension-host',
	'pty-host',
	'file-watcher',
	'agent-host',
]);

export const PROCESS_CLASSES = Object.freeze([
	'main',
	'renderer',
	'gpu',
	'utility-network',
	...UTILITY_PROCESS_CLASSES,
	'node-service-unattributed',
	'language-server',
	'other',
]);

export const PROCESS_CLASS_DESCRIPTIONS = Object.freeze({
	'node-service-unattributed': 'unattributed Electron NodeService utility process (fallback when main-process attribution is disabled, unavailable, or unrecognized)',
});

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

const UTILITY_SERVICE_PREFIX_MAP = Object.freeze([
	{ prefix: 'extensionHost', processClass: 'extension-host' },
	{ prefix: 'extension-host', processClass: 'extension-host' },
	{ prefix: 'shared-process', processClass: 'shared-process' },
	{ prefix: 'sharedProcess', processClass: 'shared-process' },
	{ prefix: 'ptyHost', processClass: 'pty-host' },
	{ prefix: 'pty-host', processClass: 'pty-host' },
	{ prefix: 'fileWatcher', processClass: 'file-watcher' },
	{ prefix: 'file-watcher', processClass: 'file-watcher' },
	{ prefix: 'agentHost', processClass: 'agent-host' },
	{ prefix: 'agent-host', processClass: 'agent-host' },
]);

/**
 * Map an upstream Electron utility process `serviceName` (formatted as `${type}-${id}` at
 * `src/vs/platform/utilityProcess/electron-main/utilityProcess.ts:245`) or `name` to one of
 * the five attributed VS Code utility process classes, or `null` if unrecognized.
 */
export function classifyUtilityServiceName(label) {
	if (typeof label !== 'string') {
		return null;
	}
	const trimmed = label.trim();
	if (!trimmed) {
		return null;
	}
	for (const { prefix, processClass } of UTILITY_SERVICE_PREFIX_MAP) {
		if (trimmed === prefix) {
			return processClass;
		}
		if (trimmed.startsWith(prefix)) {
			const nextChar = trimmed[prefix.length];
			if (nextChar === '-' || nextChar === ' ' || nextChar === '[' || nextChar === ':' || nextChar === '/') {
				return processClass;
			}
		}
	}
	return null;
}

function isChromiumUtilityService(serviceName, name) {
	if (serviceName && serviceName.includes('.mojom.') && serviceName !== 'node.mojom.NodeService') {
		return true;
	}
	if (!serviceName && name && /^(Network|Storage|Audio|Data Decoder|Cert Verifier|Video Capture|Proxy Resolver)\b/i.test(name)) {
		return true;
	}
	return false;
}

/**
 * Parse Electron main-process `app.getAppMetrics()` entries (`{ pid, type, serviceName, name }`)
 * into a `pid -> class` map for utility processes, plus `pid -> serviceName` metadata and any
 * unrecognized non-Chromium utility processes (mapped to `node-service-unattributed`).
 *
 * Non-utility processes (`Browser`, `Tab`, `GPU`, `Zygote`, etc.) and Chromium non-Node services
 * (e.g. `network.mojom.NetworkService`, `storage.mojom.StorageService`) are left out of
 * `pidToClass` so `classifyProcess` classifies them from `/proc/<pid>/cmdline`.
 */
export function parseAppMetricsAttribution(appMetrics) {
	const pidToClass = new Map();
	const pidToServiceName = new Map();
	const unrecognizedUtilities = [];
	const entries = [];

	if (!Array.isArray(appMetrics)) {
		return { pidToClass, pidToServiceName, unrecognizedUtilities, entries };
	}

	for (const m of appMetrics) {
		if (!m || !Number.isInteger(m.pid) || m.pid <= 0) {
			continue;
		}
		const type = typeof m.type === 'string' ? m.type.trim() : '';
		const serviceName = typeof m.serviceName === 'string' ? m.serviceName.trim() : '';
		const name = typeof m.name === 'string' ? m.name.trim() : '';

		let attributedClass = null;
		if (type.toLowerCase() === 'utility') {
			const fromService = classifyUtilityServiceName(serviceName);
			const fromName = fromService ? null : classifyUtilityServiceName(name);
			const matched = fromService ?? fromName;
			if (matched) {
				attributedClass = matched;
				pidToClass.set(m.pid, matched);
				pidToServiceName.set(m.pid, fromService ? serviceName : name);
			} else if (!isChromiumUtilityService(serviceName, name)) {
				attributedClass = 'node-service-unattributed';
				pidToClass.set(m.pid, 'node-service-unattributed');
				const rawLabel = (name && name !== 'Node Utility Process' ? name : '') || serviceName || name || '';
				if (rawLabel) {
					pidToServiceName.set(m.pid, rawLabel);
				}
				unrecognizedUtilities.push({
					pid: m.pid,
					type,
					serviceName: serviceName || null,
					name: name || null,
				});
			}
		}

		entries.push({
			pid: m.pid,
			type: type || null,
			serviceName: serviceName || null,
			name: name || null,
			attributedClass,
		});
	}

	return { pidToClass, pidToServiceName, unrecognizedUtilities, entries };
}

/**
 * Cross-check the `extension-host` PID(s) attributed from `app.getAppMetrics()` against
 * the local extension host PID logged in `renderer.log`
 * (`Started local extension host with pid <N>.`). Warns on mismatch or missing entry.
 */
export function crossCheckExtensionHostAttribution(pidToClass, rendererLogExtHostPid) {
	const metricsExtHostPids = [];
	if (pidToClass instanceof Map) {
		for (const [pid, cls] of pidToClass.entries()) {
			if (cls === 'extension-host' && Number.isInteger(pid) && pid > 0) {
				metricsExtHostPids.push(pid);
			}
		}
	} else if (pidToClass && typeof pidToClass === 'object') {
		for (const [k, cls] of Object.entries(pidToClass)) {
			const pid = Number(k);
			if (cls === 'extension-host' && Number.isInteger(pid) && pid > 0) {
				metricsExtHostPids.push(pid);
			}
		}
	}
	metricsExtHostPids.sort((a, b) => a - b);

	const logPid = Number.isInteger(rendererLogExtHostPid) && rendererLogExtHostPid > 0
		? rendererLogExtHostPid
		: null;

	if (logPid !== null && metricsExtHostPids.length > 0) {
		if (metricsExtHostPids.includes(logPid)) {
			return { status: 'match', metricsExtHostPids, rendererLogExtHostPid: logPid, warning: null };
		}
		return {
			status: 'mismatch',
			metricsExtHostPids,
			rendererLogExtHostPid: logPid,
			warning: `Extension host PID mismatch: app.getAppMetrics() reported PID(s) [${metricsExtHostPids.join(', ')}], but renderer.log reported PID ${logPid}.`,
		};
	}
	if (logPid !== null && metricsExtHostPids.length === 0) {
		return {
			status: 'metrics-missing-ext-host',
			metricsExtHostPids,
			rendererLogExtHostPid: logPid,
			warning: `renderer.log reported extension host PID ${logPid}, but app.getAppMetrics() contained no extension-host entry; falling back to renderer.log PID for extension-host.`,
		};
	}
	if (logPid === null && metricsExtHostPids.length > 0) {
		return {
			status: 'renderer-log-missing',
			metricsExtHostPids,
			rendererLogExtHostPid: null,
			warning: `Extension host PID line ("Started local extension host with pid <N>.") not found in renderer.log; attributed extension-host PID(s) [${metricsExtHostPids.join(', ')}] from app.getAppMetrics().`,
		};
	}
	return { status: 'both-missing', metricsExtHostPids: [], rendererLogExtHostPid: null, warning: null };
}

/**
 * Collect deduplicated `node-service-unattributed` processes observed across one or
 * more process-tree snapshots (e.g. settled snapshot and/or every idle CPU sample
 * from T0 through T_end, including processes that appear mid-idle and exit before
 * the final sample).
 *
 * Excludes any PIDs in `excludePids` (e.g. PIDs already warned from `app.getAppMetrics()`
 * or the settled snapshot) and returns sorted `{ pids, processes }`.
 */
export function collectUnattributedUtilityProcesses(snapshots, excludePids = null) {
	const excluded = new Set();
	if (excludePids) {
		for (const pid of excludePids) {
			if (Number.isInteger(pid) && pid > 0) {
				excluded.add(pid);
			}
		}
	}
	const seen = new Map();
	for (const snap of snapshots ?? []) {
		const procs = Array.isArray(snap) ? snap : (Array.isArray(snap?.processes) ? snap.processes : []);
		for (const p of procs) {
			if (!p || p.class !== 'node-service-unattributed' || !Number.isInteger(p.pid) || p.pid <= 0) {
				continue;
			}
			if (excluded.has(p.pid)) {
				continue;
			}
			const starttime = typeof p.starttime === 'number' && Number.isFinite(p.starttime) ? p.starttime : null;
			const key = `${p.pid}:${starttime ?? ''}`;
			if (!seen.has(key)) {
				seen.set(key, { pid: p.pid, starttime });
			}
		}
	}
	const processes = [...seen.values()].sort((a, b) => (a.pid - b.pid) || ((a.starttime ?? -1) - (b.starttime ?? -1)));
	const pids = [...new Set(processes.map(p => p.pid))];
	return { pids, processes };
}

/**
 * Inspect idle-window process-tree snapshots for any `node-service-unattributed`
 * utility processes not already warned at settle (including short-lived utilities
 * that appear after settle and exit before the final idle sample) and build a single
 * deduplicated warning string for the run record.
 */
export function detectIdleUnattributedUtilityFallback(runIndex, idleSnapshots, alreadyWarnedPids = null) {
	const { pids, processes } = collectUnattributedUtilityProcesses(idleSnapshots, alreadyWarnedPids);
	if (pids.length === 0) {
		return { pids, processes, warning: null };
	}
	return {
		pids,
		processes,
		warning: `Run ${runIndex}: idle sampling observed unattributed NodeService PID(s) [${pids.join(', ')}] not present in the post-settle app.getAppMetrics() snapshot; classified as node-service-unattributed.`,
	};
}

/**
 * Select the Node inspector `webSocketDebuggerUrl` from `/json/list` targets.
 */
export function selectInspectorWebSocketUrl(targets) {
	if (!Array.isArray(targets) || targets.length === 0) {
		return null;
	}
	const valid = targets.filter(
		t => t && typeof t.webSocketDebuggerUrl === 'string' && t.webSocketDebuggerUrl.trim().length > 0
	);
	if (valid.length === 0) {
		return null;
	}
	const nodeTarget = valid.find(t => t.type === 'node') ?? valid[0];
	return nodeTarget.webSocketDebuggerUrl.trim();
}

/**
 * Parse a JSON-RPC `Runtime.evaluate` response message from the Node V8 inspector.
 */
export function parseInspectorEvaluateResponse(msg) {
	if (!msg || typeof msg !== 'object') {
		return { ok: false, value: null, error: 'Malformed inspector response (expected JSON object)' };
	}
	if (msg.error) {
		const errMsg = typeof msg.error === 'object'
			? (msg.error.message ?? JSON.stringify(msg.error))
			: String(msg.error);
		return { ok: false, value: null, error: `Inspector protocol error: ${errMsg}` };
	}
	const evalResult = msg.result;
	if (!evalResult || typeof evalResult !== 'object') {
		return { ok: false, value: null, error: 'Inspector response missing result object' };
	}
	if (evalResult.exceptionDetails) {
		const desc = evalResult.exceptionDetails.exception?.description ||
			evalResult.exceptionDetails.exception?.value ||
			evalResult.exceptionDetails.text ||
			'Uncaught exception';
		return { ok: false, value: null, error: `Inspector evaluation exception: ${desc}` };
	}
	if (!evalResult.result || !Object.prototype.hasOwnProperty.call(evalResult.result, 'value')) {
		return { ok: false, value: null, error: 'Inspector Runtime.evaluate returned no value' };
	}
	return { ok: true, value: evalResult.result.value, error: null };
}

function lookupPidClass(mapOrObj, pid) {
	if (!mapOrObj || !Number.isInteger(pid) || pid <= 0) {
		return null;
	}
	if (mapOrObj instanceof Map) {
		return mapOrObj.get(pid) ?? null;
	}
	if (typeof mapOrObj === 'object' && Object.prototype.hasOwnProperty.call(mapOrObj, String(pid))) {
		return mapOrObj[String(pid)] ?? null;
	}
	return null;
}

function hasClassInAttribution(mapOrObj, targetClass) {
	if (!mapOrObj) {
		return false;
	}
	if (mapOrObj instanceof Map) {
		for (const cls of mapOrObj.values()) {
			if (cls === targetClass) {
				return true;
			}
		}
		return false;
	}
	if (typeof mapOrObj === 'object') {
		for (const cls of Object.values(mapOrObj)) {
			if (cls === targetClass) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Classify a Code - OSS / Noesis Electron process into one of PROCESS_CLASSES
 * using:
 * 1. Upstream runtime metadata (`options.utilityPidClasses` from Electron main-process
 *    `app.getAppMetrics()` `serviceName`/`name` for utility processes);
 * 2. Optional `options.extensionHostPid` parsed from `renderer.log` (fallback when
 *    runtime attribution is disabled or missing `extension-host`);
 * 3. `/proc/<pid>/cmdline` (handling Chromium's setproctitle single-string space-separated
 *    cmdline), optional `/proc/<pid>/environ` (used ONLY for Electron `NodeService` /
 *    `bootstrap-fork` utility processes so inherited env on extension-host children cannot
 *    misclassify them), and optional `/proc/<pid>/stat` comm.
 *
 * Unattributed Electron `NodeService` utility processes fall back explicitly to
 * `node-service-unattributed`.
 */
export function classifyProcess(cmdline, environ = null, comm = '', options = null) {
	const attributedClass = lookupPidClass(options?.utilityPidClasses, options?.pid);
	if (attributedClass && attributedClass !== 'node-service-unattributed' && PROCESS_CLASSES.includes(attributedClass)) {
		return attributedClass;
	}

	const hasAttributedExtHost = hasClassInAttribution(options?.utilityPidClasses, 'extension-host');
	const hasAuthoritativeExtHostPid =
		!hasAttributedExtHost &&
		Boolean(options) &&
		Number.isInteger(options.extensionHostPid) &&
		options.extensionHostPid > 0 &&
		Number.isInteger(options.pid);
	if (hasAuthoritativeExtHostPid && options.pid === options.extensionHostPid) {
		return 'extension-host';
	}
	if (attributedClass === 'node-service-unattributed') {
		return 'node-service-unattributed';
	}

	let rawParts;
	if (Array.isArray(cmdline)) {
		rawParts = cmdline.filter(Boolean).map(String);
	} else if (typeof cmdline === 'string' && cmdline.trim()) {
		rawParts = [cmdline.trim()];
	} else {
		rawParts = [];
	}
	// Chromium rewrites child argv (setproctitle) into a single NUL-free string
	// separated by spaces; split single space-containing entries (or tokens with " --")
	// so --type= and other flags are parsed reliably.
	let args;
	if (rawParts.length === 1 && /\s/.test(rawParts[0])) {
		args = rawParts[0].trim().split(/\s+/);
	} else {
		args = rawParts.flatMap(tok => (tok.includes(' --') ? tok.trim().split(/\s+/) : [tok]));
	}
	const joined = args.join(' ');
	const exe = baseName(args[0] || '').toLowerCase();
	const commLower = String(comm || '').toLowerCase();

	const typeFlag = getFlagValue(args, '--type');
	const utilitySubType = getFlagValue(args, '--utility-sub-type');
	const serviceName = getFlagValue(args, '--service-name') || '';

	const isNodeUtilityService =
		(typeFlag === 'utility' && utilitySubType === 'node.mojom.NodeService') ||
		joined.includes('bootstrap-fork');

	// Only consult VSCODE_* env vars on Electron NodeService / bootstrap-fork utility
	// processes; children spawned by the extension host (e.g. language servers) inherit
	// VSCODE_ESM_ENTRYPOINT and VSCODE_CRASH_REPORTER_PROCESS_TYPE from their parent.
	const envType = isNodeUtilityService ? String(environ?.VSCODE_CRASH_REPORTER_PROCESS_TYPE || '').trim() : '';
	const envEntry = isNodeUtilityService ? String(environ?.VSCODE_ESM_ENTRYPOINT || '').trim() : '';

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
		!hasAuthoritativeExtHostPid && !hasAttributedExtHost && (
			envType === 'extensionHost' ||
			envType === 'extension-host' ||
			envEntry.includes('extensionHostProcess') ||
			typeFlag === 'extensionHost' ||
			typeFlag === 'extension-host' ||
			serviceName.startsWith('extensionHost') ||
			serviceName.startsWith('extension-host') ||
			args.includes('--skipWorkspaceStorageLock') ||
			/(?:^|[\s/])extensionHostProcess\b/i.test(joined)
		)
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

	if (
		envType === 'agentHost' ||
		envType === 'agent-host' ||
		envEntry.includes('agentHostMain') ||
		envEntry.includes('agentHostServerMain') ||
		typeFlag === 'agentHost' ||
		typeFlag === 'agent-host' ||
		serviceName.startsWith('agentHost') ||
		serviceName.startsWith('agent-host') ||
		/(?:^|[\s/])agentHost(?:Server)?Main\b/i.test(joined)
	) {
		return 'agent-host';
	}

	// 2. Chromium process types from --type=...
	if (typeFlag === 'renderer') {
		return 'renderer';
	}
	if (typeFlag === 'gpu-process') {
		return 'gpu';
	}
	if (typeFlag === 'utility') {
		// Unattributed Electron utilityProcess.fork (NodeService) processes fall back
		// explicitly when main-process attribution is disabled, unavailable, or unrecognized.
		if (utilitySubType === 'node.mojom.NodeService' || joined.includes('bootstrap-fork')) {
			return 'node-service-unattributed';
		}
		return 'utility-network';
	}
	if (typeFlag === 'zygote' || typeFlag === 'crashpad-handler' || typeFlag === 'broker' || typeFlag === 'ppapi') {
		return 'other';
	}

	// 3. Language server child processes (plain node/electron children spawned by extension host)
	if (
		args.includes('--node-ipc') ||
		getFlagValue(args, '--clientProcessId') !== null ||
		/\/server\/out\/node\/[^\s]*Main\b/i.test(joined) ||
		/\btsserver(\.js)?\b/i.test(joined)
	) {
		return 'language-server';
	}

	// 4. Explicit non-main helpers (crashpad, wrapper shells, ripgrep, ELECTRON_RUN_AS_NODE children, etc.)
	if (
		exe.includes('crashpad') ||
		commLower.includes('crashpad') ||
		exe === 'bash' ||
		exe === 'sh' ||
		exe === 'dash' ||
		exe === 'zsh' ||
		exe === 'rg' ||
		environ?.ELECTRON_RUN_AS_NODE === '1'
	) {
		return 'other';
	}

	// 5. Electron main process (no --type= or --type=browser, and executable is Electron / Code - OSS / Noesis)
	if (!typeFlag || typeFlag === 'browser') {
		const isElectronExe =
			exe === 'code-oss' ||
			exe === 'electron' ||
			exe === 'noesis' ||
			exe === 'code' ||
			exe === 'code-insiders' ||
			(args[0] && args[0].includes('/.build/electron/'));
		if (isElectronExe && !joined.includes('bootstrap-fork') && !args.includes('--nolazy')) {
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
 * Summarize per-process memory records into process-tree PSS totals and per-class
 * breakdowns WITHOUT ever mixing fallback RSS into PSS totals.
 *
 * When any process lacks smaps_rollup Pss (`pssFallbackUsed: true`, `pssKb: null`,
 * `fallbackRssKb: <number>`):
 * - Its fallback RSS is preserved separately (`fallbackRssKb`, `fallbackProcessRss`,
 *   `byClass[cls].fallbackRssByPid`) and NEVER assigned to `pssKb` or summed into
 *   `totalPssKb` / `totalPssMiB`.
 * - The overall tree total and the affected class total are marked incomplete
 *   (`pssComplete: false`, `totalPssKb: null`, `totalPssMiB: null`) so callers and
 *   aggregates exclude incomplete PSS measurements from headline PSS metrics.
 */
export function summarizeProcessMemorySnapshot(processes) {
	const byClass = {};
	for (const cls of PROCESS_CLASSES) {
		byClass[cls] = {
			count: 0,
			pssComplete: true,
			pssKb: 0,
			pssMiB: 0,
			partialPssKb: 0,
			partialPssMiB: 0,
			pssAnonKb: 0,
			pssFileKb: 0,
			pssShmemKb: 0,
			swapPssKb: 0,
			pssFallbackUsed: false,
			fallbackPids: [],
			fallbackRssByPid: [],
		};
	}

	const fallbackPids = [];
	const fallbackProcessRss = [];
	let observedPssKb = 0;

	for (const p of processes ?? []) {
		if (!p) {
			continue;
		}
		const cls = PROCESS_CLASSES.includes(p.class) ? p.class : 'other';
		const bucket = byClass[cls];
		bucket.count += 1;

		const hasFallback = Boolean(p.pssFallbackUsed) || p.pssKb === null || p.pssKb === undefined;
		if (hasFallback) {
			bucket.pssFallbackUsed = true;
			bucket.pssComplete = false;
			if (Number.isInteger(p.pid)) {
				fallbackPids.push(p.pid);
				bucket.fallbackPids.push(p.pid);
			}
			const fbRssKb = typeof p.fallbackRssKb === 'number' && Number.isFinite(p.fallbackRssKb)
				? p.fallbackRssKb
				: (typeof p.rssKb === 'number' && Number.isFinite(p.rssKb) ? p.rssKb : null);
			const fbEntry = {
				pid: p.pid ?? null,
				class: cls,
				comm: p.comm ?? '',
				rssKb: fbRssKb,
				rssMiB: kbToMiB(fbRssKb),
			};
			fallbackProcessRss.push(fbEntry);
			bucket.fallbackRssByPid.push({ pid: p.pid ?? null, rssKb: fbRssKb, rssMiB: kbToMiB(fbRssKb) });
		} else {
			observedPssKb += p.pssKb;
			bucket.partialPssKb += p.pssKb;
			bucket.pssAnonKb += p.pssAnonKb ?? 0;
			bucket.pssFileKb += p.pssFileKb ?? 0;
			bucket.pssShmemKb += p.pssShmemKb ?? 0;
			bucket.swapPssKb += p.swapPssKb ?? 0;
		}
	}

	for (const cls of PROCESS_CLASSES) {
		const bucket = byClass[cls];
		bucket.partialPssMiB = kbToMiB(bucket.partialPssKb);
		if (bucket.pssComplete) {
			bucket.pssKb = bucket.partialPssKb;
			bucket.pssMiB = bucket.partialPssMiB;
		} else {
			bucket.pssKb = null;
			bucket.pssMiB = null;
		}
	}

	const pssComplete = fallbackPids.length === 0;
	const pssFallbackUsed = !pssComplete;

	return {
		processCount: (processes ?? []).length,
		pssComplete,
		pssStatus: pssComplete ? 'complete' : 'incomplete',
		totalPssKb: pssComplete ? observedPssKb : null,
		totalPssMiB: pssComplete ? kbToMiB(observedPssKb) : null,
		partialPssKb: observedPssKb,
		partialPssMiB: kbToMiB(observedPssKb),
		pssFallbackUsed,
		fallbackPids,
		fallbackProcessRss,
		byClass,
	};
}

/**
 * Pure peak-PSS accumulator across 1 s run samples.
 * Never folds fallback RSS into peak PSS; marks peak unavailable if any sample
 * in the run had incomplete smaps_rollup PSS coverage.
 */
export function createPeakMemoryTracker() {
	return {
		sampleCount: 0,
		completeSampleCount: 0,
		incompleteSampleCount: 0,
		fallbackPids: new Set(),
		bestComplete: null,
	};
}

export function updatePeakMemoryTracker(tracker, snap, atMs, phase) {
	if (!snap || snap.processCount <= 0) {
		return tracker;
	}
	tracker.sampleCount += 1;
	if (!snap.pssComplete || snap.pssFallbackUsed || snap.totalPssKb === null) {
		tracker.incompleteSampleCount += 1;
		for (const pid of snap.fallbackPids ?? []) {
			tracker.fallbackPids.add(pid);
		}
		return tracker;
	}
	tracker.completeSampleCount += 1;
	if (!tracker.bestComplete || snap.totalPssKb > tracker.bestComplete.peakPssKb) {
		const byClassPssMiB = {};
		for (const cls of PROCESS_CLASSES) {
			byClassPssMiB[cls] = snap.byClass?.[cls]?.pssMiB ?? null;
		}
		tracker.bestComplete = {
			peakPssKb: snap.totalPssKb,
			peakPssMiB: snap.totalPssMiB,
			atMs,
			phase,
			processCount: snap.processCount,
			byClassPssMiB,
		};
	}
	return tracker;
}

export function finalizePeakMemory(tracker) {
	if (!tracker || tracker.sampleCount === 0) {
		return null;
	}
	const fallbackPids = [...tracker.fallbackPids].sort((a, b) => a - b);
	const pssComplete = tracker.incompleteSampleCount === 0 && tracker.bestComplete !== null;
	const pssFallbackUsed = tracker.incompleteSampleCount > 0;
	return {
		pssComplete,
		pssStatus: pssComplete ? 'complete' : 'incomplete',
		peakPssKb: pssComplete ? tracker.bestComplete.peakPssKb : null,
		peakPssMiB: pssComplete ? tracker.bestComplete.peakPssMiB : null,
		atMs: pssComplete ? tracker.bestComplete.atMs : (tracker.bestComplete?.atMs ?? null),
		phase: pssComplete ? tracker.bestComplete.phase : (tracker.bestComplete?.phase ?? null),
		processCount: pssComplete ? tracker.bestComplete.processCount : (tracker.bestComplete?.processCount ?? null),
		byClassPssMiB: pssComplete ? tracker.bestComplete.byClassPssMiB : null,
		sampleCount: tracker.sampleCount,
		completeSampleCount: tracker.completeSampleCount,
		incompleteSampleCount: tracker.incompleteSampleCount,
		pssFallbackUsed,
		fallbackPids,
		observedCompletePeakPssKb: tracker.bestComplete?.peakPssKb ?? null,
		observedCompletePeakPssMiB: tracker.bestComplete?.peakPssMiB ?? null,
	};
}

/**
 * Aggregate all completed runs into median/min/max summary objects.
 * Incomplete PSS runs (`pssFallbackUsed` or `pssComplete === false`) are excluded
 * from headline PSS aggregates.
 */
export function aggregateRuns(runs) {
	const okRuns = (runs ?? []).filter(r => r && !r.error);
	const pick = fn => summarizeNumbers(okRuns.map(fn));

	const startupWall = {
		cdpReadyMs: pick(r => r.startup?.wall?.cdpReadyMs),
		firstWindowMs: pick(r => r.startup?.wall?.firstWindowMs),
		workbenchReadyMs: pick(r => r.startup?.wall?.workbenchReadyMs),
		editorTextVisibleMs: pick(r => (r.startup?.editorInteractiveError ? null : r.startup?.wall?.editorTextVisibleMs)),
		editorInteractiveMs: pick(r => (r.startup?.editorInteractiveError ? null : r.startup?.wall?.editorInteractiveMs)),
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

	const isSettleComplete = r => Boolean(r.memoryAtSettle) && !r.memoryAtSettle.pssFallbackUsed && r.memoryAtSettle.pssComplete !== false;
	const isPeakComplete = r => Boolean(r.peakMemory) && !r.peakMemory.pssFallbackUsed && r.peakMemory.pssComplete !== false;
	const completeSettleRuns = okRuns.filter(isSettleComplete);
	const completePeakRuns = okRuns.filter(isPeakComplete);

	const memoryByClassPssMiB = {};
	const idleCpuByClassSeconds = {};
	const idleCpuByClassPct = {};
	for (const cls of PROCESS_CLASSES) {
		memoryByClassPssMiB[cls] = summarizeNumbers(
			okRuns
				.map(r => r.memoryAtSettle?.byClass?.[cls])
				.filter(b => b && !b.pssFallbackUsed && b.pssComplete !== false)
				.map(b => b.pssMiB)
		);
		idleCpuByClassSeconds[cls] = pick(r => r.idleCpu?.byClass?.[cls]?.cpuSeconds);
		idleCpuByClassPct[cls] = pick(r => r.idleCpu?.byClass?.[cls]?.avgPctOfOneCore);
	}

	return {
		completedRuns: okRuns.length,
		failedRuns: (runs ?? []).filter(r => r && r.error).length,
		totalRuns: (runs ?? []).length,
		startupWall,
		startupTimers,
		memoryAtSettle: {
			totalPssMiB: summarizeNumbers(completeSettleRuns.map(r => r.memoryAtSettle?.totalPssMiB)),
			totalPssKb: summarizeNumbers(completeSettleRuns.map(r => r.memoryAtSettle?.totalPssKb)),
			processCount: pick(r => r.memoryAtSettle?.processCount),
			anyPssFallbackUsed: okRuns.some(r => Boolean(r.memoryAtSettle?.pssFallbackUsed)),
			excludedIncompleteRuns: okRuns.filter(r => Boolean(r.memoryAtSettle) && !isSettleComplete(r)).length,
			byClassPssMiB: memoryByClassPssMiB,
		},
		peakMemory: {
			peakPssMiB: summarizeNumbers(completePeakRuns.map(r => r.peakMemory?.peakPssMiB)),
			peakPssKb: summarizeNumbers(completePeakRuns.map(r => r.peakMemory?.peakPssKb)),
			anyPssFallbackUsed: okRuns.some(r => Boolean(r.peakMemory?.pssFallbackUsed)),
			excludedIncompleteRuns: okRuns.filter(r => Boolean(r.peakMemory) && !isPeakComplete(r)).length,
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
	lines.push(`- **Run config:** ${sum.completedRuns}/${sum.totalRuns} runs, ${sum.failedRuns ?? 0} failed · extensions: ${describeExtensionMode(cfg.extensionsEnabled, cfg.disableBuiltins)} · settle: ${cfg.settleSeconds}s · idle: ${cfg.idleSeconds}s · workspace: ${cfg.workspaceMode ?? 'copy'} (\`${cfg.workspaceSource ?? ''}\`) · target seed file: \`${cfg.targetFile ?? 'n/a'}\``);
	if (cfg.settingsProfile) {
		lines.push(`- **Settings profile:** ${describeSettingsProfile(cfg.settingsProfile)}`);
	}
	if (cfg.attribution) {
		lines.push(`- **Utility attribution:** ${describeAttributionConfig(cfg.attribution)}`);
	}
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
	lines.push('Use the upstream `ellapsed*` timers for harness-independent A/B startup comparisons. `Wall (observed)` rows are observed by the harness (includes CDP attach/polling overhead). Editor interactive = wall time from spawn until an isolated scratch buffer outside the workspace (seeded from target file, opened via `code.sh <workspace> <scratchFile>`) renders visible text in `.monaco-editor .view-lines`, accepts sentinel `§` at start of line 1 (`Ctrl+Home`), and reverts line 1 on undo (workspace files are never typed into or modified).');
	lines.push('');
	lines.push('| Metric | Median | Min | Max | n |');
	lines.push('|---|---:|---:|---:|---:|');
	lines.push(fmtStatRow('Wall (observed): spawn → CDP ready', sum.startupWall.cdpReadyMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall (observed): spawn → first window', sum.startupWall.firstWindowMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall (observed): spawn → workbench ready (`code/didStartWorkbench`)', sum.startupWall.workbenchReadyMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall (observed): spawn → editor text visible', sum.startupWall.editorTextVisibleMs, 0, ' ms'));
	lines.push(fmtStatRow('Wall (observed): spawn → editor interactive', sum.startupWall.editorInteractiveMs, 0, ' ms'));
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
		? ` (**NOTE:** \`smaps_rollup\` PSS was unavailable for >=1 process in ${sum.memoryAtSettle.excludedIncompleteRuns} settled / ${sum.peakMemory.excludedIncompleteRuns} peak run(s); incomplete runs are marked unavailable and excluded from PSS aggregates; per-process fallback values are kept only in \`results.json\` and never summed.)`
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
			const desc = PROCESS_CLASS_DESCRIPTIONS[cls] ? ` (${PROCESS_CLASS_DESCRIPTIONS[cls]})` : '';
			lines.push(fmtStatRow(`Class: \`${cls}\`${desc}`, stat, 1, ' MiB'));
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
		const hasSettledUtility = UTILITY_PROCESS_CLASSES.includes(cls) && (sum.memoryAtSettle.byClassPssMiB[cls]?.max ?? 0) > 0;
		if (pct && pct.count > 0 && ((sec?.max ?? 0) > 0 || cls === 'main' || cls === 'renderer' || cls === 'gpu' || hasSettledUtility)) {
			const desc = PROCESS_CLASS_DESCRIPTIONS[cls] ? ` (${PROCESS_CLASS_DESCRIPTIONS[cls]})` : '';
			lines.push(`| \`${cls}\`${desc} | ${fmtRange(sec, 3, ' s')} | ${fmtRange(pct, 2, '%')} | ${pct.count} |`);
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
		const settledCell = r.memoryAtSettle?.pssFallbackUsed
			? 'unavailable (PSS incomplete)'
			: fmtNum(r.memoryAtSettle?.totalPssMiB, 1, ' MiB');
		const peakCell = r.peakMemory?.pssFallbackUsed
			? 'unavailable (PSS incomplete)'
			: fmtNum(r.peakMemory?.peakPssMiB, 1, ' MiB');
		const status = r.error
			? `FAIL: ${String(r.error).split('\n')[0].slice(0, 80)}`
			: (r.startup?.editorInteractiveError
				? `PARTIAL (interactive: ${String(r.startup.editorInteractiveError).split('\n')[0].slice(0, 60)})`
				: 'OK');
		lines.push(
			`| ${r.runIndex} | ${la} | ${heavy} | ${settledCell} | ${peakCell} | ${fmtNum(r.idleCpu?.totalAvgPctOfOneCore, 2, '%')} | ${fmtNum(r.startup?.wall?.workbenchReadyMs, 0, ' ms')} | ${fmtNum(r.startup?.wall?.editorInteractiveMs, 0, ' ms')} | ${status} |`
		);
	}
	lines.push('');
	return lines.join('\n');
}

/**
 * Pure pre-launch port-availability guard with an injectable async probe.
 * Probe must return `{ inUse: boolean, reason?: string }`.
 */
export async function assertDebugPortAvailable(port, probe) {
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(`Invalid debugging port: ${port}`);
	}
	const result = await probe(port);
	if (result?.inUse) {
		throw new Error(
			`Debugging port ${port} is already in use (${result.reason ?? 'port occupied'}); refusing to launch against an existing listener.`
		);
	}
	return true;
}

/**
 * Verify that the connected CDP endpoint belongs to the Electron instance we
 * launched (its mainPid is in our launched process tree, its userDataDir matches
 * our unique isolated profile, and our --user-data-dir appears in the tree cmdline).
 */
export function verifyCdpEndpointOwnership({ cdpMainPid, cdpUserDataDir, expectedUserDataDir, treeProcesses }) {
	const procs = Array.isArray(treeProcesses) ? treeProcesses : [];
	const treePids = new Set(procs.map(p => p.pid).filter(Number.isInteger));
	if (!Number.isInteger(cdpMainPid) || !treePids.has(cdpMainPid)) {
		throw new Error(
			`CDP endpoint main process (pid=${cdpMainPid ?? 'unknown'}) is not in the launched process tree [${[...treePids].join(', ')}]`
		);
	}
	const norm = p => String(p ?? '').replace(/\/+$/, '');
	const expectedNorm = norm(expectedUserDataDir);
	if (cdpUserDataDir && expectedNorm && norm(cdpUserDataDir) !== expectedNorm) {
		throw new Error(
			`CDP endpoint userDataDir (${cdpUserDataDir}) does not match launched isolated profile (${expectedUserDataDir})`
		);
	}
	if (expectedNorm) {
		const hasMatchingUserDataArg = procs.some(p => typeof p.cmdline === 'string' && p.cmdline.includes(expectedNorm));
		if (!hasMatchingUserDataArg) {
			const mainProc = procs.find(p => p.pid === cdpMainPid);
			throw new Error(
				`Launched process tree for CDP main pid=${cdpMainPid} does not include expected --user-data-dir (${expectedUserDataDir}); main cmdline: ${mainProc?.cmdline ?? ''}`
			);
		}
	}
	return { mainPid: cdpMainPid, userDataDir: cdpUserDataDir ?? expectedUserDataDir };
}

export const SETTINGS_PROFILES = Object.freeze(['default', 'quiet']);
export const DEFAULT_SETTINGS_PROFILE = 'default';

const DEFAULT_PROFILE_SETTINGS = Object.freeze({
	// Disable outbound telemetry network traffic and batch upload timers.
	'telemetry.telemetryLevel': 'off',
	// Disable random NPS/feedback survey prompts and outbound feedback checks.
	'telemetry.feedback.enabled': false,
	// Disable background update network checks during benchmark runs.
	'update.mode': 'none',
	// Prevent a release-notes tab from opening and stealing editor focus.
	'update.showReleaseNotes': false,
	// Disable periodic marketplace network checks for extension updates.
	'extensions.autoCheckUpdates': false,
	// Disable background extension downloads and auto-updates during measurement.
	'extensions.autoUpdate': false,
	// Suppress extension recommendation notifications and recommendation lookups.
	'extensions.ignoreRecommendations': true,
	// Disable remote A/B experiment fetches that vary behavior across runs.
	'workbench.enableExperiments': false,
	// Prevent the Welcome editor from opening instead of the target scratch buffer.
	'workbench.startupEditor': 'none',
	// Prevent extension walkthrough tabs from auto-opening and stealing focus.
	'workbench.welcomePage.walkthroughs.openOnInstall': false,
	// Disable the modal workspace-trust prompt so unattended automation is not blocked.
	'security.workspace.trust.enabled': false,
	// Prevent autosave disk writes during the interactive probe and idle window.
	'files.autoSave': 'off',
	// Disable dirty-buffer hot-exit backup persistence across isolated runs.
	'files.hotExit': 'off',
	// Prevent restoring previous windows on launch so every run starts identically.
	'window.restoreWindows': 'none',
	// Prevent modal close-confirmation dialogs from blocking run teardown.
	'window.confirmBeforeClose': 'never',
});

const QUIET_PROFILE_SETTINGS = Object.freeze({
	'editor.wordWrap': 'off',
	'editor.lineNumbers': 'on',
	'workbench.startupEditor': 'none',
	'workbench.tips.enabled': false,
	'workbench.welcomePage.walkthroughs.openOnInstall': false,
	'workbench.enableExperiments': false,
	'workbench.secondarySideBar.defaultVisibility': 'hidden',
	'workbench.editor.showTabs': 'multiple',
	'workbench.editor.restoreViewState': false,
	'telemetry.telemetryLevel': 'off',
	'telemetry.feedback.enabled': false,
	'update.mode': 'none',
	'update.showReleaseNotes': false,
	'extensions.autoCheckUpdates': false,
	'extensions.autoUpdate': false,
	'extensions.ignoreRecommendations': true,
	'npm.fetchOnlinePackageInfo': false,
	'git.enabled': false,
	'git.autoRepositoryDetection': false,
	'security.workspace.trust.enabled': false,
	'chat.disableAIFeatures': true,
	'chat.commandCenter.enabled': false,
	'chat.agent.enabled': false,
	'chat.setupFromDialog': false,
	'workbench.commandPalette.experimental.suggestCommands': false,
	'workbench.commandPalette.experimental.enableNaturalLanguageSearch': false,
	'files.hotExit': 'off',
	'files.autoSave': 'off',
	'window.confirmBeforeClose': 'never',
	'window.restoreWindows': 'none',
	'window.commandCenter': false,
	'editor.hover.enabled': false,
	'editor.accessibilitySupport': 'off',
	'editor.minimap.enabled': false,
	'editor.quickSuggestions': Object.freeze({ other: false, comments: false, strings: false }),
	'editor.suggestOnTriggerCharacters': false,
	'editor.parameterHints.enabled': false,
	'editor.inlineSuggest.enabled': false,
	'breadcrumbs.enabled': false,
	'accessibility.verbosity.notification': false,
	'search.followSymlinks': false,
});

/**
 * Validate and normalize `--settings-profile` (`default` or `quiet`).
 */
export function normalizeSettingsProfile(profile = DEFAULT_SETTINGS_PROFILE) {
	if (profile === undefined || profile === null) {
		return DEFAULT_SETTINGS_PROFILE;
	}
	const normalized = typeof profile === 'string' ? profile.trim() : '';
	if (SETTINGS_PROFILES.includes(normalized)) {
		return normalized;
	}
	throw new Error(`Invalid --settings-profile: ${String(profile)} (expected one of: ${SETTINGS_PROFILES.join(', ')})`);
}

/**
 * Return a fresh per-run `User/settings.json` object for the requested profile:
 * - `default`: upstream defaults with only justified reproducibility/network overrides.
 * - `quiet`: legacy e2e-derived quiet set for harness debugging (opt-in, not comparable with `default`).
 */
export function getUserSettingsForProfile(profile = DEFAULT_SETTINGS_PROFILE) {
	const normalized = normalizeSettingsProfile(profile);
	const source = normalized === 'quiet' ? QUIET_PROFILE_SETTINGS : DEFAULT_PROFILE_SETTINGS;
	return structuredClone(source);
}

/**
 * Human-readable description of the user settings profile for summary.md and logs.
 */
export function describeSettingsProfile(profile = DEFAULT_SETTINGS_PROFILE) {
	const normalized = normalizeSettingsProfile(profile);
	if (normalized === 'quiet') {
		return '`quiet` (legacy e2e-derived quiet set; harness debugging only — not comparable with `default`)';
	}
	return '`default` (upstream defaults + reproducibility/network-only overrides)';
}

/**
 * Normalize repeatable --disable-builtin extension IDs (trimmed, deduplicated).
 */
export function normalizeDisableBuiltins(disableBuiltins = []) {
	return [...new Set((disableBuiltins ?? []).map(id => String(id).trim()).filter(Boolean))];
}

/**
 * Honest human-readable description of the extension mode.
 * Upstream `--disable-extensions` only disables non-built-in user extensions
 * (`src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts:531`)
 * and takes precedence over `--disable-extension=<id>`
 * (`src/vs/platform/environment/common/environmentService.ts:206-218`), so when
 * `--disable-builtin <id>` is specified we omit `--disable-extensions` and rely on
 * the empty per-run isolated `--extensions-dir`.
 */
export function describeExtensionMode(extensionsEnabled = false, disableBuiltins = []) {
	const disabled = normalizeDisableBuiltins(disableBuiltins);
	if (disabled.length > 0) {
		return `built-ins enabled except: ${disabled.join(', ')}; isolated extensions dir (empty)`;
	}
	return extensionsEnabled
		? 'user extensions-dir enabled too (isolated dir is empty unless populated; built-in extensions enabled)'
		: 'user extensions disabled, built-in extensions enabled';
}

/**
 * Human-readable description of the utility-process attribution configuration
 * for summary.md and logs.
 */
export function describeAttributionConfig(attribution) {
	if (!attribution || attribution.enabled === false) {
		return 'disabled (`--no-attribution`; utility processes fall back to `node-service-unattributed`, except `extension-host` from `renderer.log`)';
	}
	const flag = attribution.launchFlag ?? '--inspect=<ephemeral-port>';
	return `enabled via main-process Node inspector (\`${flag}\`, one-shot \`app.getAppMetrics()\` at settle, never paused; disable with \`--no-attribution\`)`;
}

/**
 * Pure helper building the argv array passed to `bash` for launching `./scripts/code.sh`.
 * Never emits both `--disable-extensions` and `--disable-extension=<id>`:
 * `src/vs/platform/environment/common/environmentService.ts:206-218` returns `true`
 * for `--disable-extensions` before inspecting `--disable-extension`.
 * When `inspectPort` is a positive integer, passes `--inspect=<port>` (NEVER `--inspect-brk`)
 * so both A and B builds launch identically with non-paused main-process Node inspection.
 */
export function buildCodeLaunchArgs({
	workspace,
	scratchFile,
	userDataDir,
	extensionsDir,
	port,
	inspectPort = null,
	extensionsEnabled = false,
	disableBuiltins = [],
}) {
	const args = [
		'./scripts/code.sh',
		workspace,
		scratchFile,
		`--user-data-dir=${userDataDir}`,
		`--extensions-dir=${extensionsDir}`,
		`--remote-debugging-port=${port}`,
	];
	if (Number.isInteger(inspectPort) && inspectPort > 0) {
		args.push(`--inspect=${inspectPort}`);
	}
	args.push(
		'--skip-welcome',
		'--skip-release-notes',
		'--disable-workspace-trust',
		'--new-window',
		'--disable-telemetry',
		'--disable-updates',
	);
	const disabled = normalizeDisableBuiltins(disableBuiltins);
	if (disabled.length > 0) {
		// Omit `--disable-extensions` so upstream `environmentService.ts:206-218`
		// honors `--disable-extension=<id>`; the isolated `--extensions-dir` is empty.
		for (const id of disabled) {
			args.push(`--disable-extension=${id}`);
		}
	} else if (!extensionsEnabled) {
		args.push('--disable-extensions');
	}
	return args;
}

/**
 * Pure check for the interactive sentinel probe: typing `sentinel` at the start
 * of line 1 (`Ctrl+Home`) must prepend `sentinel` to the exact prior first line.
 * Any unrelated viewport or text change must return false.
 */
export function verifySentinelInsertionAtLineStart(beforeFirstLine, afterFirstLine, sentinel = '§') {
	if (typeof beforeFirstLine !== 'string' || typeof afterFirstLine !== 'string' || !sentinel) {
		return false;
	}
	return afterFirstLine === sentinel + beforeFirstLine;
}

/**
 * Pure PID-reuse guard before sending an individual SIGKILL to a previously
 * sampled descendant PID: returns true ONLY when `currentStatLine` parses to
 * the exact same /proc/<pid>/stat starttime (field 22) as `recordedStartTime`.
 */
export function shouldKillRecordedPid(recordedStartTime, currentStatLine) {
	if (typeof recordedStartTime !== 'number' || !Number.isFinite(recordedStartTime)) {
		return false;
	}
	if (typeof currentStatLine !== 'string' || !currentStatLine.trim()) {
		return false;
	}
	const parsed = parseProcStat(currentStatLine);
	return Boolean(parsed && parsed.starttime === recordedStartTime);
}

/**
 * Parse the local extension host PID from VS Code's `renderer.log`
 * (`src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts:453`:
 * `Started local extension host with pid <N>.`).
 * Returns the last positive integer PID found, or null if absent.
 */
export function parseExtensionHostPidFromRendererLog(logText) {
	if (typeof logText !== 'string' || logText.length === 0) {
		return null;
	}
	const re = /Started local extension host with pid (\d+)\./g;
	let match;
	let pid = null;
	while ((match = re.exec(logText)) !== null) {
		const parsed = Number(match[1]);
		if (Number.isInteger(parsed) && parsed > 0) {
			pid = parsed;
		}
	}
	return pid;
}

/**
 * Pure verification of post-run process cleanup: returns
 * `{ ok, error, shouldAbortRemainingRuns }`.
 * Any surviving process group, surviving verified descendant PID, or verification
 * error marks the run failed and stops further runs to avoid contaminating later runs.
 */
export function evaluateCleanupResult({
	pgid = null,
	pgidAlive = false,
	survivingStrayPids = [],
	verificationError = null,
} = {}) {
	const problems = [];
	if (verificationError) {
		problems.push(String(verificationError));
	}
	if (pgidAlive) {
		problems.push(`app process group ${pgid ?? 'unknown'} did not terminate after SIGKILL`);
	}
	const strays = Array.isArray(survivingStrayPids)
		? survivingStrayPids.filter(pid => Number.isInteger(pid) && pid > 0)
		: [];
	if (strays.length > 0) {
		problems.push(`verified descendant PID(s) survived SIGKILL: ${strays.join(', ')}`);
	}
	if (problems.length === 0) {
		return { ok: true, error: null, shouldAbortRemainingRuns: false };
	}
	return {
		ok: false,
		error: `Could not verify process termination: ${problems.join('; ')}`,
		shouldAbortRemainingRuns: true,
	};
}
