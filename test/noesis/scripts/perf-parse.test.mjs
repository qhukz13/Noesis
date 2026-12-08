// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import {
	DEFAULT_SETTINGS_PROFILE,
	PROCESS_CLASSES,
	PROCESS_CLASS_DESCRIPTIONS,
	SETTINGS_PROFILES,
	UTILITY_PROCESS_CLASSES,
	aggregateRuns,
	assertDebugPortAvailable,
	buildCodeLaunchArgs,
	classifyProcess,
	classifyUtilityServiceName,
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
	parseProfAppendTimersLine,
	parseSmapsRollup,
	parseStatusVmRss,
	selectInspectorWebSocketUrl,
	selectProcessTreePids,
	shouldKillRecordedPid,
	summarizeNumbers,
	summarizeProcessMemorySnapshot,
	updatePeakMemoryTracker,
	verifyCdpEndpointOwnership,
	verifySentinelInsertionAtLineStart,
} from '../../../scripts/noesis/perf/metrics.mjs';
import { createIsolatedScratchFile } from '../../../scripts/noesis/perf/bench.mjs';

describe('parseSmapsRollup', () => {
	test('parses Linux /proc/<pid>/smaps_rollup KiB metrics', () => {
		const fixture = [
			'55913186c000-7ffda913a000 ---p 00000000 00:00 0                          [rollup]',
			'Rss:              245760 kB',
			'Pss:              163840 kB',
			'Pss_Dirty:        120000 kB',
			'Pss_Anon:         118000 kB',
			'Pss_File:          42000 kB',
			'Pss_Shmem:          3840 kB',
			'Shared_Clean:      81920 kB',
			'Shared_Dirty:       4096 kB',
			'Private_Clean:     20000 kB',
			'Private_Dirty:    118000 kB',
			'Swap:               1024 kB',
			'SwapPss:             512 kB',
		].join('\n');

		const parsed = parseSmapsRollup(fixture);
		assert.deepEqual(parsed, {
			pssKb: 163840,
			rssKb: 245760,
			pssDirtyKb: 120000,
			pssAnonKb: 118000,
			pssFileKb: 42000,
			pssShmemKb: 3840,
			sharedCleanKb: 81920,
			sharedDirtyKb: 4096,
			privateCleanKb: 20000,
			privateDirtyKb: 118000,
			swapKb: 1024,
			swapPssKb: 512,
		});
	});

	test('returns null pssKb when Pss is absent and null for empty/zombie output', () => {
		const noPss = 'Rss: 4096 kB\nShared_Clean: 1024 kB\n';
		const parsed = parseSmapsRollup(noPss);
		assert.equal(parsed.pssKb, null);
		assert.equal(parsed.rssKb, 4096);
		assert.equal(parseSmapsRollup(''), null);
		assert.equal(parseSmapsRollup('   \n'), null);
	});
});

describe('parseStatusVmRss', () => {
	test('extracts VmRSS in KiB from /proc/<pid>/status', () => {
		const fixture = [
			'Name:\tcode-oss',
			'State:\tS (sleeping)',
			'VmPeak:\t 1234567 kB',
			'VmRSS:\t  198432 kB',
			'RssAnon:\t  120000 kB',
		].join('\n');
		assert.equal(parseStatusVmRss(fixture), 198432);
		assert.equal(parseStatusVmRss('Name:\tzombie\nState:\tZ\n'), null);
	});
});

describe('parseProcStat', () => {
	test('parses standard /proc/<pid>/stat line', () => {
		const line = '4210 (code-oss) S 4200 4200 4200 0 -1 4194304 5120 0 12 0 1450 325 10 4 20 0 18 0 1681572 95816320 12345 18446744073709551615';
		const st = parseProcStat(line);
		assert.deepEqual(st, {
			pid: 4210,
			comm: 'code-oss',
			state: 'S',
			ppid: 4200,
			pgrp: 4200,
			session: 4200,
			utime: 1450,
			stime: 325,
			cutime: 10,
			cstime: 4,
			numThreads: 18,
			starttime: 1681572,
			rssPages: 12345,
		});
	});

	test('handles spaces and nested parentheses inside comm', () => {
		const line = '9001 (Code - OSS (GPU)) R 4210 4200 4200 0 -1 4194304 100 0 0 0 77 23 0 0 20 0 9 0 1700001 50000000 8000 0';
		const st = parseProcStat(line);
		assert.equal(st.pid, 9001);
		assert.equal(st.comm, 'Code - OSS (GPU)');
		assert.equal(st.state, 'R');
		assert.equal(st.ppid, 4210);
		assert.equal(st.pgrp, 4200);
		assert.equal(st.utime, 77);
		assert.equal(st.stime, 23);
		assert.equal(st.numThreads, 9);
		assert.equal(st.starttime, 1700001);
		assert.equal(st.rssPages, 8000);
	});

	test('returns null on malformed or truncated stat lines', () => {
		assert.equal(parseProcStat(''), null);
		assert.equal(parseProcStat('123 (broken S 1 2'), null);
		assert.equal(parseProcStat('123 (short) S 1 2 3'), null);
	});
});

describe('NUL-separated /proc parsers and host metadata parsers', () => {
	test('parseNullSeparatedStrings and parseProcEnviron', () => {
		const cmdBuf = Buffer.from('/repo/.build/electron/code-oss\0--type=renderer\0--foo=bar=baz\0');
		assert.deepEqual(parseNullSeparatedStrings(cmdBuf), [
			'/repo/.build/electron/code-oss',
			'--type=renderer',
			'--foo=bar=baz',
		]);

		const envBuf = Buffer.from('VSCODE_CRASH_REPORTER_PROCESS_TYPE=extensionHost\0VSCODE_ESM_ENTRYPOINT=vs/workbench/api/node/extensionHostProcess\0EQ=a=b\0');
		assert.deepEqual(parseProcEnviron(envBuf), {
			VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'extensionHost',
			VSCODE_ESM_ENTRYPOINT: 'vs/workbench/api/node/extensionHostProcess',
			EQ: 'a=b',
		});
	});

	test('parseAuxvClkTck reads AT_CLKTCK (17)', () => {
		const buf = Buffer.alloc(48);
		buf.writeBigUInt64LE(6n, 0);    // AT_PAGESZ
		buf.writeBigUInt64LE(4096n, 8);
		buf.writeBigUInt64LE(17n, 16);  // AT_CLKTCK
		buf.writeBigUInt64LE(100n, 24);
		buf.writeBigUInt64LE(0n, 32);   // AT_NULL
		buf.writeBigUInt64LE(0n, 40);
		assert.equal(parseAuxvClkTck(buf), 100);
	});

	test('parseCpuInfoPhysicalCores counts 2 physical cores for a 2C/4T i5-4210M fixture', () => {
		const cpuinfo = [
			'processor\t: 0\nphysical id\t: 0\ncore id\t\t: 0\ncpu cores\t: 2',
			'processor\t: 1\nphysical id\t: 0\ncore id\t\t: 1\ncpu cores\t: 2',
			'processor\t: 2\nphysical id\t: 0\ncore id\t\t: 0\ncpu cores\t: 2',
			'processor\t: 3\nphysical id\t: 0\ncore id\t\t: 1\ncpu cores\t: 2',
		].join('\n\n');
		assert.equal(parseCpuInfoPhysicalCores(cpuinfo), 2);
	});

	test('parseMemInfoAvailableKb extracts MemAvailable', () => {
		const meminfo = 'MemTotal:        8054120 kB\nMemFree:         2100000 kB\nMemAvailable:    5432100 kB\n';
		assert.equal(parseMemInfoAvailableKb(meminfo), 5432100);
	});
});

describe('classifyProcess', () => {
	test('classifies every process class from cmdline samples', () => {
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '.', '/tmp/ws', '--user-data-dir=/tmp/ud', '--disable-extensions']),
			'main'
		);
		assert.equal(
			classifyProcess('/home/u/noesis/.build/electron/code-oss --type=renderer --enable-crash-reporter'),
			'renderer'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=gpu-process', '--gpu-preferences=abc']),
			'gpu'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=utility', '--utility-sub-type=network.mojom.NetworkService']),
			'utility-network'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=utility', '--utility-sub-type=storage.mojom.StorageService']),
			'utility-network'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=shared-process']),
			'shared-process'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=extensionHost', '--skipWorkspaceStorageLock']),
			'extension-host'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=utility', '--utility-sub-type=node.mojom.NodeService', '/repo/out/bootstrap-fork.js', '--skipWorkspaceStorageLock']),
			'extension-host'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=utility', '--utility-sub-type=node.mojom.NodeService', '/repo/out/bootstrap-fork.js', '--logsPath', '/tmp/logs']),
			'pty-host'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=fileWatcher']),
			'file-watcher'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '--type=zygote', '--no-zygote-sandbox']),
			'other'
		);
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/chrome_crashpad_handler', '--monitor-self']),
			'other'
		);
		assert.equal(
			classifyProcess(['bash', './scripts/code.sh', '/tmp/ws']),
			'other'
		);
	});

	test('classifies Electron 43 utilityProcess.fork processes via /proc/<pid>/environ hints', () => {
		const nodeServiceCmdline = [
			'/home/u/noesis/.build/electron/code-oss',
			'--type=utility',
			'--utility-sub-type=node.mojom.NodeService',
			'/home/u/noesis/out/bootstrap-fork.js',
		];

		assert.equal(
			classifyProcess(nodeServiceCmdline, {
				VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'shared-process',
				VSCODE_ESM_ENTRYPOINT: 'vs/code/electron-utility/sharedProcess/sharedProcessMain',
			}),
			'shared-process'
		);
		assert.equal(
			classifyProcess(nodeServiceCmdline, {
				VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'extensionHost',
				VSCODE_ESM_ENTRYPOINT: 'vs/workbench/api/node/extensionHostProcess',
			}),
			'extension-host'
		);
		assert.equal(
			classifyProcess(nodeServiceCmdline, {
				VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'ptyHost',
				VSCODE_ESM_ENTRYPOINT: 'vs/platform/terminal/node/ptyHostMain',
			}),
			'pty-host'
		);
		assert.equal(
			classifyProcess(nodeServiceCmdline, {
				VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'fileWatcher',
				VSCODE_ESM_ENTRYPOINT: 'vs/platform/files/node/watcher/watcherMain',
			}),
			'file-watcher'
		);
		assert.equal(
			classifyProcess(nodeServiceCmdline, {
				VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'agentHost',
				VSCODE_ESM_ENTRYPOINT: 'vs/platform/agentHost/node/agentHostMain',
			}),
			'agent-host'
		);
		assert.equal(
			classifyProcess(nodeServiceCmdline, {
				VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'unknownWorker',
				VSCODE_ESM_ENTRYPOINT: 'vs/platform/unknown/node/workerMain',
			}),
			'node-service-unattributed'
		);
		// Real Linux NodeService processes expose no VSCODE_* vars in /proc/<pid>/environ.
		assert.equal(
			classifyProcess(
				'/x/.build/electron/code-oss --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-US --service-sandbox-type=none',
				{ PATH: '/usr/bin', HOME: '/home/u' }
			),
			'node-service-unattributed'
		);
	});

	test('classifies real Chromium setproctitle single-string (no NULs) cmdlines and language-server children with inherited environ', () => {
		// Simulate parseNullSeparatedStrings on a real Linux /proc/<pid>/cmdline rewritten by Chromium (1-element array)
		// as well as passing the single string directly.
		const asProcCmdline = s => parseNullSeparatedStrings(Buffer.from(s + '\0'));

		const rendererLine = '/x/.build/electron/code-oss --type=renderer --enable-crash-reporter=1234,no_channel';
		assert.equal(classifyProcess(rendererLine), 'renderer');
		assert.equal(classifyProcess(asProcCmdline(rendererLine)), 'renderer');

		const zygoteLine = '/x/.build/electron/code-oss --type=zygote';
		assert.equal(classifyProcess(zygoteLine), 'other');
		assert.equal(classifyProcess(asProcCmdline(zygoteLine)), 'other');

		const gpuLine = '/x/.build/electron/code-oss --type=gpu-process --ozone-platform=x11';
		assert.equal(classifyProcess(gpuLine), 'gpu');
		assert.equal(classifyProcess(asProcCmdline(gpuLine)), 'gpu');

		const networkLine = '/x/.build/electron/code-oss --type=utility --utility-sub-type=network.mojom.NetworkService --lang=en-US';
		assert.equal(classifyProcess(networkLine), 'utility-network');
		assert.equal(classifyProcess(asProcCmdline(networkLine)), 'utility-network');

		const extHostLine = '/x/.build/electron/code-oss --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-US --service-sandbox-type=none --nolazy --inspect=5879';
		const extHostEnv = {
			VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'extensionHost',
			VSCODE_ESM_ENTRYPOINT: 'vs/workbench/api/node/extensionHostProcess',
		};
		assert.equal(classifyProcess(extHostLine, extHostEnv), 'extension-host');
		assert.equal(classifyProcess(asProcCmdline(extHostLine), extHostEnv), 'extension-host');

		const agentHostEnv = {
			VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'agentHost',
			VSCODE_ESM_ENTRYPOINT: 'vs/platform/agentHost/node/agentHostMain',
		};
		assert.equal(classifyProcess(asProcCmdline(extHostLine), agentHostEnv), 'agent-host');

		// Language server child spawned by extension host inherits its VSCODE_ESM_ENTRYPOINT
		// and VSCODE_CRASH_REPORTER_PROCESS_TYPE — must NOT be classified as extension-host or main.
		const langServerLine = '/x/.build/electron/code-oss --nolazy --inspect=6778 /x/extensions/json-language-features/server/out/node/jsonServerMain --node-ipc --clientProcessId=12349';
		const langServerClass = classifyProcess(asProcCmdline(langServerLine), extHostEnv);
		assert.notEqual(langServerClass, 'extension-host');
		assert.notEqual(langServerClass, 'main');
		assert.equal(langServerClass, 'language-server');
		assert.equal(classifyProcess(langServerLine, extHostEnv), 'language-server');

		// Zygote and crashpad stay in 'other', while unidentified NodeService falls back to 'node-service-unattributed'.
		const crashpadLine = '/x/.build/electron/chrome_crashpad_handler --monitor-self';
		assert.equal(classifyProcess(crashpadLine), 'other');
		assert.equal(
			classifyProcess(asProcCmdline('/x/.build/electron/code-oss --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-US')),
			'node-service-unattributed'
		);
		assert.equal(
			PROCESS_CLASS_DESCRIPTIONS['node-service-unattributed'],
			'unattributed Electron NodeService utility process (fallback when main-process attribution is disabled, unavailable, or unrecognized)'
		);
	});

	test('classifies authoritative renderer.log extension-host PID (and only that PID) as extension-host', () => {
		const nodeServiceLine = '/x/.build/electron/code-oss --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-US --service-sandbox-type=none';
		const extHostPid = 42123;

		assert.equal(
			classifyProcess(nodeServiceLine, {}, 'code-oss', { pid: extHostPid, extensionHostPid: extHostPid }),
			'extension-host'
		);
		// Sibling unidentified NodeService processes remain 'node-service-unattributed'.
		assert.equal(
			classifyProcess(nodeServiceLine, {}, 'code-oss', { pid: 42124, extensionHostPid: extHostPid }),
			'node-service-unattributed'
		);
		// Even if a different PID somehow carried extension-host env/args, only extHostPid gets 'extension-host'.
		assert.equal(
			classifyProcess(
				nodeServiceLine,
				{ VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'extensionHost', VSCODE_ESM_ENTRYPOINT: 'vs/workbench/api/node/extensionHostProcess' },
				'code-oss',
				{ pid: 42125, extensionHostPid: extHostPid }
			),
			'node-service-unattributed'
		);
	});
});

describe('selectProcessTreePids and isOtherHeavyProcess', () => {
	test('selects process group and setsid-escaped descendants, excluding unrelated pids', () => {
		const stats = [
			{ pid: 100, ppid: 1, pgrp: 100 },     // root main
			{ pid: 101, ppid: 100, pgrp: 100 },   // renderer
			{ pid: 102, ppid: 100, pgrp: 102 },   // escaped setsid child
			{ pid: 103, ppid: 102, pgrp: 102 },   // grandchild of escaped child
			{ pid: 104, ppid: 1, pgrp: 100 },     // reparented orphan still in pgid 100
			{ pid: 999, ppid: 1, pgrp: 999 },     // unrelated
			{ pid: 1000, ppid: 999, pgrp: 999 },  // unrelated child
		];
		const selected = selectProcessTreePids(stats, 100, 100);
		assert.deepEqual([...selected].sort((a, b) => a - b), [100, 101, 102, 103, 104]);
	});

	test('detects heavy external build/editor processes', () => {
		assert.equal(isOtherHeavyProcess(['/usr/bin/node', '/repo/node_modules/typescript/bin/tsc'], 'node'), true);
		assert.equal(isOtherHeavyProcess(['/home/u/.build/electron/code-oss', '.'], 'code-oss'), true);
		assert.equal(isOtherHeavyProcess(['/usr/bin/rustc', 'src/main.rs'], 'rustc'), true);
		assert.equal(isOtherHeavyProcess(['/usr/bin/xfwm4'], 'xfwm4'), false);
		assert.equal(isOtherHeavyProcess(['/usr/sbin/sshd', '-D'], 'sshd'), false);
	});
});

describe('computeStartupTimers and parseProfAppendTimersLine', () => {
	test('computes upstream IStartupMetrics durations from main + renderer marks', () => {
		const t0 = 1700000000000;
		const mainMarks = [
			{ name: 'code/timeOrigin', startTime: t0 },
			{ name: 'code/didStartMain', startTime: t0 + 50 },
			{ name: 'code/willLoadMainBundle', startTime: t0 },
			{ name: 'code/didLoadMainBundle', startTime: t0 + 80 },
			{ name: 'code/mainAppReady', startTime: t0 + 350 },
			{ name: 'code/willRunMainBundle', startTime: t0 + 360 },
			{ name: 'code/didRunMainBundle', startTime: t0 + 510 },
			{ name: 'code/willCreateCodeWindow', startTime: t0 + 520 },
			{ name: 'code/didCreateCodeWindow', startTime: t0 + 620 },
			{ name: 'code/willOpenNewWindow', startTime: t0 + 650 },
		];
		const rendererMarks = [
			{ name: 'code/timeOrigin', startTime: t0 + 700 },
			{ name: 'code/didStartRenderer', startTime: t0 + 720 },
			{ name: 'code/willLoadWorkbenchMain', startTime: t0 + 800 },
			{ name: 'code/didLoadWorkbenchMain', startTime: t0 + 1800 },
			{ name: 'code/willStartWorkbench', startTime: t0 + 1850 },
			{ name: 'code/willCreateWorkbenchContributions/1', startTime: t0 + 1900 },
			{ name: 'code/didCreateWorkbenchContributions/2', startTime: t0 + 2150 },
			{ name: 'code/willLoadExtensions', startTime: t0 + 1950 },
			{ name: 'code/didLoadExtensions', startTime: t0 + 2300 },
			{ name: 'code/willRestoreEditors', startTime: t0 + 2000 },
			{ name: 'code/didRestoreEditors', startTime: t0 + 2200 },
			{ name: 'code/didStartWorkbench', startTime: t0 + 2450 },
		];

		const timers = computeStartupTimers(mainMarks, rendererMarks);
		assert.equal(timers.ellapsed, 2400);
		assert.equal(timers.ellapsedFromTimeOrigin, 2450);
		assert.equal(timers.ellapsedAppReady, 300);
		assert.equal(timers.ellapsedLoadMainBundle, 80);
		assert.equal(timers.ellapsedRunMainBundle, 150);
		assert.equal(timers.ellapsedWindowCreate, 100);
		assert.equal(timers.ellapsedWindowLoad, 300);
		assert.equal(timers.ellapsedWindowLoadToRequire, 150);
		assert.equal(timers.ellapsedRequire, 1000);
		assert.equal(timers.ellapsedWorkbenchContributions, 250);
		assert.equal(timers.ellapsedExtensions, 350);
		assert.equal(timers.ellapsedEditorRestore, 200);
		assert.equal(timers.ellapsedWorkbench, 600);
		assert.equal(timers.ellapsedRenderer, 1730);
		assert.equal(timers.ellapsedNlsGeneration, null);
	});

	test('parses --prof-append-timers TSV output lines', () => {
		const line = '2415\tCode - OSS\t0123456789\tsess-1\tNO_standard_start : Expected text editor count : 1, Actual : 0\t0042ms\tHeap: 85MB (used) 12MB (garbage) 1 (MajorGC) 4 (MinorGC) 23ms (GC duration)\n';
		const parsed = parseProfAppendTimersLine(line);
		assert.deepEqual(parsed, {
			ellapsedMs: 2415,
			productNameShort: 'Code - OSS',
			commit: '0123456789',
			sessionId: 'sess-1',
			isStandardStart: false,
			standardStartNote: 'NO_standard_start : Expected text editor count : 1, Actual : 0',
			perfBaselineMs: 42,
			heapStats: 'Heap: 85MB (used) 12MB (garbage) 1 (MajorGC) 4 (MinorGC) 23ms (GC duration)',
		});
		assert.equal(parseProfAppendTimersLine('too\tfew\tcols'), null);
	});
});

describe('computeIdleCpuSummary', () => {
	test('computes CPU-seconds and % of 1 core across steady, spawned, exited and reused PIDs', () => {
		// clkTck = 100 ticks/sec, elapsed = 10 seconds
		const snapshots = [
			// T0 baseline
			[
				{ pid: 10, starttime: 100, class: 'main', utime: 500, stime: 100 },     // 600 ticks
				{ pid: 20, starttime: 101, class: 'renderer', utime: 1000, stime: 200 }, // 1200 ticks
				{ pid: 30, starttime: 102, class: 'file-watcher', utime: 50, stime: 10 }, // 60 ticks, will exit after T1
			],
			// T1 mid-window
			[
				{ pid: 10, starttime: 100, class: 'main', utime: 510, stime: 105 },
				{ pid: 20, starttime: 101, class: 'renderer', utime: 1030, stime: 210 },
				{ pid: 30, starttime: 102, class: 'file-watcher', utime: 60, stime: 15 }, // +15 ticks then exits
				{ pid: 40, starttime: 500, class: 'other', utime: 12, stime: 3 },        // newly spawned mid-window (+15 ticks from 0)
			],
			// T2 end (pid 30 reused with a NEW starttime 600!)
			[
				{ pid: 10, starttime: 100, class: 'main', utime: 520, stime: 110 },      // delta = 30 ticks = 0.30s = 3.0%
				{ pid: 20, starttime: 101, class: 'renderer', utime: 1060, stime: 220 }, // delta = 80 ticks = 0.80s = 8.0%
				{ pid: 30, starttime: 600, class: 'other', utime: 5, stime: 0 },         // new process on reused pid: +5 ticks
				{ pid: 40, starttime: 500, class: 'other', utime: 20, stime: 5 },        // total 25 ticks from 0
			],
		];

		const res = computeIdleCpuSummary(snapshots, 10, 100);
		assert.equal(res.byClass.main.cpuSeconds, 0.3);
		assert.equal(res.byClass.main.avgPctOfOneCore, 3);
		assert.equal(res.byClass.renderer.cpuSeconds, 0.8);
		assert.equal(res.byClass.renderer.avgPctOfOneCore, 8);
		assert.equal(res.byClass['file-watcher'].cpuSeconds, 0.15);
		assert.equal(res.byClass['file-watcher'].avgPctOfOneCore, 1.5);
		assert.equal(res.byClass.other.cpuSeconds, 0.3);
		assert.equal(res.byClass.other.avgPctOfOneCore, 3);
		assert.equal(res.totalDeltaTicks, 155);
		assert.equal(res.totalCpuSeconds, 1.55);
		assert.equal(res.totalAvgPctOfOneCore, 15.5);
	});
});

describe('summarizeNumbers, aggregateRuns and formatSummaryMarkdown', () => {
	test('computes median, min, max for odd, even, single, unsorted and sparse inputs', () => {
		assert.deepEqual(summarizeNumbers([30, 10, 20]), { count: 3, median: 20, min: 10, max: 30 });
		assert.deepEqual(summarizeNumbers([40, 10, 30, 20]), { count: 4, median: 25, min: 10, max: 40 });
		assert.deepEqual(summarizeNumbers([42]), { count: 1, median: 42, min: 42, max: 42 });
		assert.deepEqual(summarizeNumbers([null, undefined, Number.NaN, 5, 15, Infinity]), { count: 2, median: 10, min: 5, max: 15 });
		assert.deepEqual(summarizeNumbers([]), { count: 0, median: null, min: null, max: null });
	});

	test('aggregateRuns and formatSummaryMarkdown report DEV build, PSS headline and warnings', () => {
		const emptyClasses = {};
		for (const cls of PROCESS_CLASSES) {
			emptyClasses[cls] = { count: 0, pssKb: 0, pssMiB: 0, cpuSeconds: 0, avgPctOfOneCore: 0 };
		}
		const mkRun = (runIndex, wbMs, pssMiB, peakMiB, cpuPct, load1m) => ({
			runIndex,
			loadAvgBefore: [load1m, 0.8, 0.5],
			highLoadWarning: load1m > 1.5,
			otherHeavyProcesses: [],
			error: null,
			startup: {
				wall: { cdpReadyMs: 400, firstWindowMs: 700, workbenchReadyMs: wbMs, editorTextVisibleMs: wbMs + 300, editorInteractiveMs: wbMs + 400 },
				timers: { ellapsed: wbMs - 100, ellapsedAppReady: 200, ellapsedRequire: 900, ellapsedWorkbench: 500, ellapsedRenderer: 1500 },
			},
			memoryAtSettle: {
				totalPssKb: pssMiB * 1024,
				totalPssMiB: pssMiB,
				processCount: 6,
				pssFallbackUsed: false,
				byClass: { ...emptyClasses, main: { count: 1, pssMiB: 60 }, renderer: { count: 1, pssMiB: pssMiB - 60 } },
			},
			peakMemory: { peakPssKb: peakMiB * 1024, peakPssMiB: peakMiB, pssFallbackUsed: false },
			idleCpu: {
				totalCpuSeconds: (cpuPct / 100) * 30,
				totalAvgPctOfOneCore: cpuPct,
				byClass: { ...emptyClasses, renderer: { cpuSeconds: (cpuPct / 100) * 30, avgPctOfOneCore: cpuPct } },
			},
		});

		const runs = [
			mkRun(1, 3200, 220, 260, 1.2, 0.4),
			mkRun(2, 3000, 210, 250, 1.0, 2.1),
			mkRun(3, 3400, 230, 280, 1.5, 0.5),
		];
		const summary = aggregateRuns(runs);
		assert.equal(summary.completedRuns, 3);
		assert.equal(summary.startupWall.workbenchReadyMs.median, 3200);
		assert.equal(summary.memoryAtSettle.totalPssMiB.median, 220);
		assert.equal(summary.peakMemory.peakPssMiB.median, 260);
		assert.equal(summary.idleCpu.totalAvgPctOfOneCore.median, 1.2);

		const md = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: { runs: 3, settleSeconds: 20, idleSeconds: 30, extensionsEnabled: false, workspaceMode: 'copy', workspaceSource: '/tmp/ws', targetFile: 'order.mjs' },
			environment: {
				gitRevision: 'abcdef1234',
				gitDirty: false,
				product: { nameLong: 'Code - OSS', version: '1.149.0' },
				buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' },
				electronVersion: '43.8.13',
				nodeVersion: 'v24.22.3',
				cpuModel: 'Intel(R) Core(TM) i5-4210M CPU @ 2.60GHz',
				cpuCores: { physical: 2, logical: 4 },
				ramTotalMiB: 7865,
				kernel: 'Linux 6.12.0 (x64)',
				displayServer: 'x11 (:0)',
				cpuGovernor: 'powersave',
			},
			warnings: ['Run 2: high 1-min load average at start (2.10 > 1.5) — results may be noisy.'],
			runs,
			summary,
		});
		assert.match(md, /DEV build/);
		assert.match(md, /Total settled tree PSS/);
		assert.match(md, /Peak tree PSS/);
		assert.match(md, /CPU-s median/);
		assert.match(md, /Avg % of 1 core/);
		assert.match(md, /high 1-min load average/);
		assert.doesNotMatch(md, /Total.*RSS/i);
	});

	test('preserves memory and idle CPU measurements when a run has editorInteractiveError', () => {
		const emptyClasses = {};
		for (const cls of PROCESS_CLASSES) {
			emptyClasses[cls] = { count: 0, pssKb: 0, pssMiB: 0, cpuSeconds: 0, avgPctOfOneCore: 0 };
		}
		const partialRun = {
			runIndex: 1,
			loadAvgBefore: [0.5, 0.4, 0.3],
			highLoadWarning: false,
			otherHeavyProcesses: [],
			error: null,
			startup: {
				wall: { cdpReadyMs: 400, firstWindowMs: 700, workbenchReadyMs: 3100, editorTextVisibleMs: null, editorInteractiveMs: null },
				editorInteractiveError: 'Typed keystroke did not appear',
				timers: { ellapsed: 2900 },
			},
			memoryAtSettle: {
				totalPssKb: 204800,
				totalPssMiB: 200,
				processCount: 5,
				pssFallbackUsed: false,
				byClass: { ...emptyClasses, main: { count: 1, pssMiB: 70 }, renderer: { count: 1, pssMiB: 130 } },
			},
			peakMemory: { peakPssKb: 245760, peakPssMiB: 240, pssFallbackUsed: false },
			idleCpu: {
				totalCpuSeconds: 0.3,
				totalAvgPctOfOneCore: 1.0,
				byClass: { ...emptyClasses, renderer: { cpuSeconds: 0.3, avgPctOfOneCore: 1.0 } },
			},
		};
		const summary = aggregateRuns([partialRun]);
		assert.equal(summary.completedRuns, 1);
		assert.equal(summary.startupWall.editorInteractiveMs.count, 0);
		assert.equal(summary.startupWall.editorInteractiveMs.median, null);
		assert.equal(summary.memoryAtSettle.totalPssMiB.median, 200);
		assert.equal(summary.idleCpu.totalAvgPctOfOneCore.median, 1.0);

		const md = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: { runs: 1, settleSeconds: 10, idleSeconds: 10, extensionsEnabled: false, workspaceMode: 'copy', workspaceSource: '/tmp/ws', targetFile: 'order.mjs' },
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: [],
			runs: [partialRun],
			summary,
		});
		assert.match(md, /PARTIAL \(interactive:/);
		assert.match(md, /200\.0 MiB/);
	});
});

describe('PSS fallback separation, incomplete totals, and aggregate exclusion', () => {
	test('summarizeProcessMemorySnapshot stores fallback RSS separately and marks incomplete PSS totals null', () => {
		const complete = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 61440, rssKb: 90000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 11, comm: 'code-oss', class: 'renderer', pssKb: 143360, rssKb: 220000, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		assert.equal(complete.pssComplete, true);
		assert.equal(complete.pssStatus, 'complete');
		assert.equal(complete.pssFallbackUsed, false);
		assert.equal(complete.totalPssKb, 204800);
		assert.equal(complete.totalPssMiB, 200);
		assert.equal(complete.byClass.main.pssMiB, 60);
		assert.equal(complete.byClass.renderer.pssMiB, 140);
		assert.deepEqual(complete.fallbackProcessRss, []);

		const fallback = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 61440, rssKb: 90000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 11, comm: 'code-oss', class: 'renderer', pssKb: null, rssKb: 220000, fallbackRssKb: 220000, pssFallbackUsed: true },
		]);
		assert.equal(fallback.pssComplete, false);
		assert.equal(fallback.pssStatus, 'incomplete');
		assert.equal(fallback.pssFallbackUsed, true);
		// Incomplete PSS totals MUST be null (never include fallback RSS).
		assert.equal(fallback.totalPssKb, null);
		assert.equal(fallback.totalPssMiB, null);
		assert.equal(fallback.partialPssKb, 61440);
		assert.equal(fallback.partialPssMiB, 60);
		// Affected class PSS is unavailable; unaffected class keeps its real PSS.
		assert.equal(fallback.byClass.main.pssComplete, true);
		assert.equal(fallback.byClass.main.pssMiB, 60);
		assert.equal(fallback.byClass.renderer.pssComplete, false);
		assert.equal(fallback.byClass.renderer.pssKb, null);
		assert.equal(fallback.byClass.renderer.pssMiB, null);
		assert.deepEqual(fallback.fallbackPids, [11]);
		assert.deepEqual(fallback.fallbackProcessRss, [
			{ pid: 11, class: 'renderer', comm: 'code-oss', rssKb: 220000, rssMiB: 214.84 },
		]);
		assert.equal('totalRssKb' in fallback, false);
	});

	test('peak memory tracker excludes fallback-RSS samples and marks peak unavailable when incomplete', () => {
		const tracker = createPeakMemoryTracker();
		const completeSnap = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 102400, rssKb: 120000, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		const incompleteSnap = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 102400, rssKb: 120000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 11, comm: 'code-oss', class: 'renderer', pssKb: null, rssKb: 500000, fallbackRssKb: 500000, pssFallbackUsed: true },
		]);

		updatePeakMemoryTracker(tracker, completeSnap, 1000, 'startup');
		updatePeakMemoryTracker(tracker, incompleteSnap, 2000, 'settle');

		const peak = finalizePeakMemory(tracker);
		assert.equal(peak.pssComplete, false);
		assert.equal(peak.pssStatus, 'incomplete');
		assert.equal(peak.pssFallbackUsed, true);
		assert.equal(peak.peakPssKb, null);
		assert.equal(peak.peakPssMiB, null);
		assert.equal(peak.incompleteSampleCount, 1);
		assert.deepEqual(peak.fallbackPids, [11]);
		// Complete observation is kept separate as diagnostic, never polluted by 500000 kB RSS.
		assert.equal(peak.observedCompletePeakPssKb, 102400);
		assert.equal(peak.observedCompletePeakPssMiB, 100);
	});

	test('aggregateRuns and formatSummaryMarkdown exclude incomplete PSS runs from PSS aggregates', () => {
		const completeSettle = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 61440, rssKb: 80000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 11, comm: 'code-oss', class: 'renderer', pssKb: 143360, rssKb: 200000, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		const fallbackSettle = summarizeProcessMemorySnapshot([
			{ pid: 20, comm: 'code-oss', class: 'main', pssKb: 61440, rssKb: 80000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 21, comm: 'code-oss', class: 'renderer', pssKb: null, rssKb: 900000, fallbackRssKb: 900000, pssFallbackUsed: true },
		]);
		const completePeakTracker = createPeakMemoryTracker();
		updatePeakMemoryTracker(completePeakTracker, completeSettle, 1500, 'settle');
		const incompletePeakTracker = createPeakMemoryTracker();
		updatePeakMemoryTracker(incompletePeakTracker, fallbackSettle, 1500, 'settle');

		const runs = [
			{
				runIndex: 1,
				loadAvgBefore: [0.3, 0.2, 0.2],
				highLoadWarning: false,
				otherHeavyProcesses: [],
				error: null,
				startup: { wall: { workbenchReadyMs: 3000, editorInteractiveMs: 3400 }, timers: { ellapsed: 2800 } },
				memoryAtSettle: completeSettle,
				peakMemory: finalizePeakMemory(completePeakTracker),
				idleCpu: { totalCpuSeconds: 0.2, totalAvgPctOfOneCore: 0.7, byClass: {} },
			},
			{
				runIndex: 2,
				loadAvgBefore: [0.4, 0.2, 0.2],
				highLoadWarning: false,
				otherHeavyProcesses: [],
				error: null,
				startup: { wall: { workbenchReadyMs: 3100, editorInteractiveMs: 3500 }, timers: { ellapsed: 2900 } },
				memoryAtSettle: fallbackSettle,
				peakMemory: finalizePeakMemory(incompletePeakTracker),
				idleCpu: { totalCpuSeconds: 0.3, totalAvgPctOfOneCore: 1.0, byClass: {} },
			},
		];

		const summary = aggregateRuns(runs);
		assert.equal(summary.completedRuns, 2);
		assert.equal(summary.memoryAtSettle.anyPssFallbackUsed, true);
		assert.equal(summary.memoryAtSettle.excludedIncompleteRuns, 1);
		assert.equal(summary.memoryAtSettle.totalPssMiB.count, 1);
		assert.equal(summary.memoryAtSettle.totalPssMiB.median, 200);
		assert.equal(summary.memoryAtSettle.byClassPssMiB.main.count, 2);
		assert.equal(summary.memoryAtSettle.byClassPssMiB.renderer.count, 1);
		assert.equal(summary.memoryAtSettle.byClassPssMiB.renderer.median, 140);
		assert.equal(summary.peakMemory.anyPssFallbackUsed, true);
		assert.equal(summary.peakMemory.excludedIncompleteRuns, 1);
		assert.equal(summary.peakMemory.peakPssMiB.count, 1);
		assert.equal(summary.peakMemory.peakPssMiB.median, 200);

		const md = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: { runs: 2, settleSeconds: 10, idleSeconds: 10, extensionsEnabled: false, workspaceMode: 'copy', workspaceSource: '/tmp/ws', targetFile: 'order.mjs' },
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: ['Run 2: smaps_rollup PSS unavailable for PID(s) 21'],
			runs,
			summary,
		});
		assert.match(md, /unavailable \(PSS incomplete\)/);
		assert.match(md, /excluded from PSS aggregates/);
		assert.doesNotMatch(md, /Total.*RSS/i);
	});
});

describe('isolated scratch buffer protects autosave-enabled readonly workspaces', () => {
	test('creates scratch file outside an autosave-enabled workspace and leaves workspace files unchanged', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noesis-perf-scratch-test-'));
		try {
			const ws = path.join(tmp, 'readonly-ws');
			const runTmp = path.join(tmp, 'run-1');
			fs.mkdirSync(path.join(ws, '.vscode'), { recursive: true });
			const settingsPath = path.join(ws, '.vscode', 'settings.json');
			const targetPath = path.join(ws, 'order.mjs');
			fs.writeFileSync(settingsPath, JSON.stringify({
				'files.autoSave': 'afterDelay',
				'files.autoSaveDelay': 1,
				'[javascript]': { 'files.autoSave': 'afterDelay' },
			}, null, '\t'));
			fs.writeFileSync(targetPath, 'export const order = 1;\n');

			const hash = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
			const beforeTarget = hash(targetPath);
			const beforeSettings = hash(settingsPath);

			const scratchPath = createIsolatedScratchFile(runTmp, targetPath, [ws]);
			assert.equal(path.basename(scratchPath), 'noesis-perf-scratch.txt');
			assert.equal(path.relative(fs.realpathSync(ws), scratchPath).startsWith('..'), true);
			assert.equal(fs.readFileSync(scratchPath, 'utf8'), 'noesis-perf-probe\nexport const order = 1;\n');

			// Simulate autosave writing typed text into the scratch buffer.
			fs.writeFileSync(scratchPath, 'xexport const order = 1;\n');
			assert.equal(hash(targetPath), beforeTarget);
			assert.equal(hash(settingsPath), beforeSettings);

			// Guard refuses creating a scratch buffer inside the protected workspace.
			assert.throws(() => createIsolatedScratchFile(path.join(ws, 'nested'), targetPath, [ws]), /must be outside/);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});

describe('debugging port guard and CDP ownership verification', () => {
	test('assertDebugPortAvailable rejects occupied port and allows free port', async () => {
		await assert.rejects(
			() => assertDebugPortAvailable(9222, async () => ({ inUse: true, reason: 'EADDRINUSE' })),
			/Debugging port 9222 is already in use \(EADDRINUSE\)/
		);
		await assert.rejects(
			() => assertDebugPortAvailable(9222, async () => ({ inUse: true, reason: 'existing CDP endpoint responded at /json/version' })),
			/Debugging port 9222 is already in use/
		);
		assert.equal(await assertDebugPortAvailable(9223, async () => ({ inUse: false })), true);
	});

	test('verifyCdpEndpointOwnership accepts launched main process and rejects foreign endpoints', () => {
		const expectedUserDataDir = '/tmp/noesis-perf-tmp-abc/run-1/portable/user-data';
		const treeProcesses = [
			{ pid: 4000, cmdline: `/repo/.build/electron/code-oss . --user-data-dir=${expectedUserDataDir} --remote-debugging-port=9223` },
			{ pid: 4005, cmdline: '/repo/.build/electron/code-oss --type=renderer' },
		];

		const verified = verifyCdpEndpointOwnership({
			cdpMainPid: 4000,
			cdpUserDataDir: expectedUserDataDir,
			expectedUserDataDir,
			treeProcesses,
		});
		assert.deepEqual(verified, { mainPid: 4000, userDataDir: expectedUserDataDir });

		assert.throws(
			() => verifyCdpEndpointOwnership({
				cdpMainPid: 9999,
				cdpUserDataDir: expectedUserDataDir,
				expectedUserDataDir,
				treeProcesses,
			}),
			/not in the launched process tree/
		);

		assert.throws(
			() => verifyCdpEndpointOwnership({
				cdpMainPid: 4000,
				cdpUserDataDir: '/home/user/.config/Code',
				expectedUserDataDir,
				treeProcesses,
			}),
			/does not match launched isolated profile/
		);
	});
});

describe('mid-idle termination failure exclusion', () => {
	test('excludes a run terminated midway through idle sampling from all successful aggregates', () => {
		const mkHealthyRun = (runIndex, wbMs, pssMiB, peakMiB, cpuSec, cpuPct) => {
			const snap = summarizeProcessMemorySnapshot([
				{ pid: runIndex * 100 + 1, comm: 'code-oss', class: 'main', pssKb: 61440, rssKb: 80000, fallbackRssKb: null, pssFallbackUsed: false },
				{ pid: runIndex * 100 + 2, comm: 'code-oss', class: 'renderer', pssKb: (pssMiB - 60) * 1024, rssKb: 250000, fallbackRssKb: null, pssFallbackUsed: false },
			]);
			const tracker = createPeakMemoryTracker();
			updatePeakMemoryTracker(tracker, summarizeProcessMemorySnapshot([
				{ pid: runIndex * 100 + 1, comm: 'code-oss', class: 'main', pssKb: peakMiB * 1024, rssKb: peakMiB * 1024, fallbackRssKb: null, pssFallbackUsed: false },
			]), 2000, 'settle');
			return {
				runIndex,
				loadAvgBefore: [0.3, 0.2, 0.2],
				highLoadWarning: false,
				otherHeavyProcesses: [],
				error: null,
				startup: { wall: { workbenchReadyMs: wbMs, editorInteractiveMs: wbMs + 300 }, timers: { ellapsed: wbMs - 100 } },
				memoryAtSettle: snap,
				peakMemory: finalizePeakMemory(tracker),
				idleCpu: {
					totalCpuSeconds: cpuSec,
					totalAvgPctOfOneCore: cpuPct,
					byClass: { main: { cpuSeconds: cpuSec, avgPctOfOneCore: cpuPct } },
				},
			};
		};

		// Synthetic run that captured startup + settled PSS, then crashed midway through idle.
		const crashedMidIdle = {
			...mkHealthyRun(2, 9999, 999, 1200, 0.0, 0.0),
			error: 'Error: App exited unexpectedly during idle ({"code":137,"signal":"SIGKILL"})',
		};

		const runs = [
			mkHealthyRun(1, 3000, 200, 240, 0.30, 1.0),
			crashedMidIdle,
			mkHealthyRun(3, 3200, 220, 260, 0.60, 2.0),
		];

		const summary = aggregateRuns(runs);
		assert.equal(summary.totalRuns, 3);
		assert.equal(summary.completedRuns, 2);
		assert.equal(summary.startupWall.workbenchReadyMs.count, 2);
		assert.equal(summary.startupWall.workbenchReadyMs.median, 3100);
		assert.equal(summary.memoryAtSettle.totalPssMiB.count, 2);
		assert.equal(summary.memoryAtSettle.totalPssMiB.median, 210);
		assert.equal(summary.peakMemory.peakPssMiB.count, 2);
		assert.equal(summary.peakMemory.peakPssMiB.median, 250);
		assert.equal(summary.idleCpu.totalCpuSeconds.count, 2);
		assert.equal(summary.idleCpu.totalCpuSeconds.median, 0.45);
		assert.equal(summary.idleCpu.totalAvgPctOfOneCore.count, 2);
		assert.equal(summary.idleCpu.totalAvgPctOfOneCore.median, 1.5);

		const md = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: { runs: 3, settleSeconds: 20, idleSeconds: 30, extensionsEnabled: false, workspaceMode: 'copy', workspaceSource: '/tmp/ws', targetFile: 'order.mjs' },
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: ['Run 2 failed: App exited unexpectedly during idle'],
			runs,
			summary,
		});
		assert.match(md, /2\/3 runs/);
		assert.match(md, /FAIL: Error: App exited unexpectedly during idle/);
		assert.doesNotMatch(md, /Total.*RSS/i);
	});
});

describe('extension mode launch args and descriptions', () => {
	test('buildCodeLaunchArgs handles default, --extensions, and repeatable --disable-builtin', () => {
		const base = {
			workspace: '/tmp/ws',
			scratchFile: '/tmp/run/scratch/noesis-perf-scratch.txt',
			userDataDir: '/tmp/run/portable/user-data',
			extensionsDir: '/tmp/run/portable/extensions',
			port: 9223,
		};

		const defaultArgs = buildCodeLaunchArgs({ ...base, extensionsEnabled: false, disableBuiltins: [] });
		assert.ok(defaultArgs.includes('--disable-extensions'));
		assert.equal(defaultArgs.some(a => a.startsWith('--disable-extension=')), false);
		assert.equal(
			describeExtensionMode(false, []),
			'user extensions disabled, built-in extensions enabled'
		);

		const extArgs = buildCodeLaunchArgs({ ...base, extensionsEnabled: true, disableBuiltins: [] });
		assert.equal(extArgs.includes('--disable-extensions'), false);
		assert.match(describeExtensionMode(true, []), /user extensions-dir enabled too/);
		assert.match(describeExtensionMode(true, []), /isolated dir is empty/);

		const attrArgs = buildCodeLaunchArgs({
			...base,
			extensionsEnabled: false,
			disableBuiltins: ['GitHub.copilot-chat', 'vscode.git', '  GitHub.copilot-chat  ', ''],
		});
		// Never emit both --disable-extensions and --disable-extension= (environmentService.ts:206-218).
		assert.equal(attrArgs.includes('--disable-extensions'), false);
		assert.deepEqual(
			attrArgs.filter(a => a.startsWith('--disable-extension=')),
			['--disable-extension=GitHub.copilot-chat', '--disable-extension=vscode.git']
		);
		assert.equal(
			describeExtensionMode(false, ['GitHub.copilot-chat', 'vscode.git']),
			'built-ins enabled except: GitHub.copilot-chat, vscode.git; isolated extensions dir (empty)'
		);

		// Combining --extensions with --disable-builtin produces the same per-id flags and mode.
		const combinedArgs = buildCodeLaunchArgs({
			...base,
			extensionsEnabled: true,
			disableBuiltins: ['GitHub.copilot-chat'],
		});
		assert.equal(combinedArgs.includes('--disable-extensions'), false);
		assert.deepEqual(
			combinedArgs.filter(a => a.startsWith('--disable-extension=')),
			['--disable-extension=GitHub.copilot-chat']
		);
		assert.equal(
			describeExtensionMode(true, ['GitHub.copilot-chat']),
			'built-ins enabled except: GitHub.copilot-chat; isolated extensions dir (empty)'
		);
	});
});

describe('verifySentinelInsertionAtLineStart', () => {
	test('accepts sentinel inserted at start of line 1 and rejects unrelated viewport changes', () => {
		// The scratch buffer prepends a plain-ASCII, tab-free probe line (`noesis-perf-probe`)
		// because Monaco expands `\t` to variable-width spaces based on tab stops: inserting a
		// character at column 1 shifts tab-stop alignment on tabbed lines and would change
		// rendered whitespace length, breaking exact DOM first-line comparison.
		const probeLine = 'noesis-perf-probe';
		assert.equal(verifySentinelInsertionAtLineStart(probeLine, '§noesis-perf-probe', '§'), true);

		const before = '//\u00a0Copyright\u00a0(c)\u00a0Microsoft\u00a0Corporation.';
		assert.equal(verifySentinelInsertionAtLineStart(before, '§' + before, '§'), true);
		assert.equal(verifySentinelInsertionAtLineStart('', '§', '§'), true);

		// Unrelated changes or wrong position/character must fail.
		assert.equal(verifySentinelInsertionAtLineStart(probeLine, probeLine, '§'), false);
		assert.equal(verifySentinelInsertionAtLineStart(probeLine, probeLine + '§', '§'), false);
		assert.equal(verifySentinelInsertionAtLineStart(before, before, '§'), false);
		assert.equal(verifySentinelInsertionAtLineStart(before, before + '§', '§'), false);
		assert.equal(verifySentinelInsertionAtLineStart(before, 'x' + before, '§'), false);
		assert.equal(verifySentinelInsertionAtLineStart(before, '//\u00a0Different\u00a0line', '§'), false);
		assert.equal(verifySentinelInsertionAtLineStart(before, '§//\u00a0Different\u00a0line', '§'), false);
	});

	test('excludes interactive timings from aggregates when sentinel succeeded but probe restoration failed', () => {
		const mkSettle = pssMiB => summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: pssMiB * 1024, rssKb: pssMiB * 1024, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		const runs = [
			{
				runIndex: 1,
				loadAvgBefore: [0.3, 0.2, 0.2],
				highLoadWarning: false,
				otherHeavyProcesses: [],
				error: null,
				startup: {
					wall: { cdpReadyMs: 400, firstWindowMs: 700, workbenchReadyMs: 3000, editorTextVisibleMs: 3200, editorInteractiveMs: 3400 },
					editorInteractiveError: null,
					timers: { ellapsed: 2800 },
				},
				memoryAtSettle: mkSettle(200),
				peakMemory: { pssComplete: true, pssFallbackUsed: false, peakPssKb: 220 * 1024, peakPssMiB: 220 },
				idleCpu: { totalCpuSeconds: 0.3, totalAvgPctOfOneCore: 1.0, byClass: {} },
			},
			{
				runIndex: 2,
				loadAvgBefore: [0.3, 0.2, 0.2],
				highLoadWarning: false,
				otherHeavyProcesses: [],
				error: null,
				// Sentinel insertion happened, then restoration failed: timings cleared to null and
				// editorInteractiveError recorded (plus guard excludes even if stale values existed).
				startup: {
					wall: { cdpReadyMs: 410, firstWindowMs: 720, workbenchReadyMs: 3100, editorTextVisibleMs: null, editorInteractiveMs: null },
					editorInteractiveError: "Line 1 did not revert to 'noesis-perf-probe' after undo",
					timers: { ellapsed: 2900 },
				},
				memoryAtSettle: mkSettle(210),
				peakMemory: { pssComplete: true, pssFallbackUsed: false, peakPssKb: 230 * 1024, peakPssMiB: 230 },
				idleCpu: { totalCpuSeconds: 0.4, totalAvgPctOfOneCore: 1.3, byClass: {} },
			},
		];

		const summary = aggregateRuns(runs);
		assert.equal(summary.completedRuns, 2);
		assert.equal(summary.startupWall.editorTextVisibleMs.count, 1);
		assert.equal(summary.startupWall.editorTextVisibleMs.median, 3200);
		assert.equal(summary.startupWall.editorInteractiveMs.count, 1);
		assert.equal(summary.startupWall.editorInteractiveMs.median, 3400);
		// Memory and idle CPU from Run 2 are still preserved.
		assert.equal(summary.memoryAtSettle.totalPssMiB.count, 2);
		assert.equal(summary.idleCpu.totalCpuSeconds.count, 2);

		// Defensive check: even if stale interactive numbers were present alongside editorInteractiveError,
		// aggregateRuns still excludes them.
		const withStale = [
			runs[0],
			{
				...runs[1],
				startup: {
					...runs[1].startup,
					wall: { ...runs[1].startup.wall, editorTextVisibleMs: 9999, editorInteractiveMs: 9999 },
				},
			},
		];
		const staleSummary = aggregateRuns(withStale);
		assert.equal(staleSummary.startupWall.editorTextVisibleMs.count, 1);
		assert.equal(staleSummary.startupWall.editorInteractiveMs.count, 1);
	});
});

describe('PID-reuse guard (shouldKillRecordedPid)', () => {
	test('kills only when /proc/<pid>/stat starttime matches, skipping changed or missing stat', () => {
		const origStat = '4210 (code-oss) S 4200 4200 4200 0 -1 4194304 5120 0 12 0 1450 325 10 4 20 0 18 0 1681572 95816320 12345 18446744073709551615';
		const reusedStat = '4210 (unrelated) S 1 4210 4210 0 -1 4194304 100 0 0 0 10 2 0 0 20 0 1 0 1999999 5000000 500 18446744073709551615';

		assert.equal(shouldKillRecordedPid(1681572, origStat), true);
		assert.equal(shouldKillRecordedPid(1681572, reusedStat), false);
		assert.equal(shouldKillRecordedPid(1681572, null), false);
		assert.equal(shouldKillRecordedPid(1681572, ''), false);
		assert.equal(shouldKillRecordedPid(null, origStat), false);
	});
});

describe('parseExtensionHostPidFromRendererLog', () => {
	test('parses local extension host PID from realistic renderer.log and takes latest on restart', () => {
		const rendererLog = [
			'2026-12-08 01:23:44.112 [info] [Window] Started workbench',
			'2026-12-08 01:23:44.890 [info] Started local extension host with pid 18421.',
			'2026-12-08 01:23:46.004 [info] Settings Sync: Account status changed from uninitialized to unavailable',
		].join('\n');
		assert.equal(parseExtensionHostPidFromRendererLog(rendererLog), 18421);

		// If the extension host restarted during startup/settle, take the latest PID.
		const restartedLog = rendererLog + '\n2026-12-08 01:23:50.100 [info] Started local extension host with pid 19555.\n';
		assert.equal(parseExtensionHostPidFromRendererLog(restartedLog), 19555);

		// Missing or malformed inputs return null.
		assert.equal(parseExtensionHostPidFromRendererLog('2026-12-08 01:23:44.112 [info] No ext host line here\n'), null);
		assert.equal(parseExtensionHostPidFromRendererLog(''), null);
		assert.equal(parseExtensionHostPidFromRendererLog(null), null);
	});

	test('formatSummaryMarkdown renders node-service-unattributed description alongside fallback metrics', () => {
		const snap = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 51200, rssKb: 70000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 11, comm: 'code-oss', class: 'renderer', pssKb: 102400, rssKb: 150000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 12, comm: 'code-oss', class: 'extension-host', pssKb: 81920, rssKb: 110000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 13, comm: 'code-oss', class: 'node-service-unattributed', pssKb: 40960, rssKb: 60000, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		const run = {
			runIndex: 1,
			loadAvgBefore: [0.2, 0.2, 0.2],
			highLoadWarning: false,
			otherHeavyProcesses: [],
			error: null,
			startup: { wall: { workbenchReadyMs: 2500, editorInteractiveMs: 2800 }, timers: { ellapsed: 2300 } },
			memoryAtSettle: snap,
			peakMemory: { pssComplete: true, pssFallbackUsed: false, peakPssKb: snap.totalPssKb, peakPssMiB: snap.totalPssMiB },
			idleCpu: {
				totalCpuSeconds: 0.2,
				totalAvgPctOfOneCore: 0.67,
				byClass: {
					...Object.fromEntries(PROCESS_CLASSES.map(c => [c, { cpuSeconds: 0, avgPctOfOneCore: 0 }])),
					'node-service-unattributed': { cpuSeconds: 0.1, avgPctOfOneCore: 0.33 },
					renderer: { cpuSeconds: 0.1, avgPctOfOneCore: 0.33 },
				},
			},
		};
		const summary = aggregateRuns([run]);
		const md = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: { runs: 1, settleSeconds: 10, idleSeconds: 10, extensionsEnabled: false, workspaceMode: 'copy', workspaceSource: '/tmp/ws', targetFile: 'order.mjs' },
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: [],
			runs: [run],
			summary,
		});
		assert.match(md, /Class: `extension-host`/);
		assert.match(md, /Class: `node-service-unattributed` \(unattributed Electron NodeService utility process/);
		assert.match(md, /\| `extension-host` \|/);
		assert.doesNotMatch(md, /Total.*RSS/i);
	});
});

describe('cleanup verification (evaluateCleanupResult)', () => {
	test('succeeds only when process group and all verified stray PIDs are gone, otherwise aborts remaining runs', () => {
		const clean = evaluateCleanupResult({ pgid: 4200, pgidAlive: false, survivingStrayPids: [] });
		assert.equal(clean.ok, true);
		assert.equal(clean.error, null);
		assert.equal(clean.shouldAbortRemainingRuns, false);

		const aliveGroup = evaluateCleanupResult({ pgid: 4200, pgidAlive: true, survivingStrayPids: [] });
		assert.equal(aliveGroup.ok, false);
		assert.equal(aliveGroup.shouldAbortRemainingRuns, true);
		assert.match(aliveGroup.error, /process group 4200/);

		const aliveStrays = evaluateCleanupResult({ pgid: 4200, pgidAlive: false, survivingStrayPids: [4211, 4215] });
		assert.equal(aliveStrays.ok, false);
		assert.equal(aliveStrays.shouldAbortRemainingRuns, true);
		assert.match(aliveStrays.error, /4211, 4215/);

		const unverifiable = evaluateCleanupResult({
			pgid: 4200,
			pgidAlive: false,
			survivingStrayPids: [],
			verificationError: 'could not read /proc stat for PID(s): 4211 (EACCES)',
		});
		assert.equal(unverifiable.ok, false);
		assert.equal(unverifiable.shouldAbortRemainingRuns, true);
		assert.match(unverifiable.error, /EACCES/);

		// A run marked failed due to cleanup verification failure is excluded from aggregates.
		const failedByCleanupRun = {
			runIndex: 1,
			loadAvgBefore: [0.3, 0.2, 0.2],
			highLoadWarning: false,
			otherHeavyProcesses: [],
			error: aliveStrays.error,
			startup: { wall: { workbenchReadyMs: 2500, editorInteractiveMs: 2800 }, timers: { ellapsed: 2300 } },
			memoryAtSettle: summarizeProcessMemorySnapshot([
				{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 102400, rssKb: 120000, fallbackRssKb: null, pssFallbackUsed: false },
			]),
			peakMemory: { pssComplete: true, pssFallbackUsed: false, peakPssKb: 102400, peakPssMiB: 100 },
			idleCpu: { totalCpuSeconds: 0.2, totalAvgPctOfOneCore: 0.67, byClass: {} },
		};
		const agg = aggregateRuns([failedByCleanupRun]);
		assert.equal(agg.totalRuns, 1);
		assert.equal(agg.completedRuns, 0);
		assert.equal(agg.failedRuns, 1);
		assert.equal(agg.memoryAtSettle.totalPssMiB.count, 0);
	});
});

describe('Electron app.getAppMetrics() utility-process attribution', () => {
	test('classifyUtilityServiceName maps all five upstream utility types and rejects unknown or non-boundary names', () => {
		assert.equal(classifyUtilityServiceName('extensionHost-2'), 'extension-host');
		assert.equal(classifyUtilityServiceName('extension-host [1]'), 'extension-host');
		assert.equal(classifyUtilityServiceName('shared-process-1'), 'shared-process');
		assert.equal(classifyUtilityServiceName('shared-process'), 'shared-process');
		assert.equal(classifyUtilityServiceName('ptyHost-3'), 'pty-host');
		assert.equal(classifyUtilityServiceName('pty-host'), 'pty-host');
		assert.equal(classifyUtilityServiceName('fileWatcher-4'), 'file-watcher');
		assert.equal(classifyUtilityServiceName('file-watcher [1]'), 'file-watcher');
		assert.equal(classifyUtilityServiceName('agentHost-5'), 'agent-host');
		assert.equal(classifyUtilityServiceName('agent-host'), 'agent-host');

		// Non-matching, Chromium mojo, and boundary-violating names return null.
		assert.equal(classifyUtilityServiceName('extensionHostProxy-1'), null);
		assert.equal(classifyUtilityServiceName('node.mojom.NodeService'), null);
		assert.equal(classifyUtilityServiceName('network.mojom.NetworkService'), null);
		assert.equal(classifyUtilityServiceName('localTranscription-6'), null);
		assert.equal(classifyUtilityServiceName('unknownWorker-9'), null);
		assert.equal(classifyUtilityServiceName(''), null);
		assert.equal(classifyUtilityServiceName(null), null);
	});

	test('parseAppMetricsAttribution maps all five utility types via serviceName or name and flags unknowns', () => {
		const metrics = [
			{ pid: 5000, type: 'Browser', serviceName: null, name: null },
			{ pid: 5001, type: 'Tab', serviceName: null, name: null },
			{ pid: 5002, type: 'GPU', serviceName: null, name: null },
			{ pid: 5003, type: 'Zygote', serviceName: null, name: null },
			{ pid: 5004, type: 'Utility', serviceName: 'network.mojom.NetworkService', name: 'Network Service' },
			{ pid: 5005, type: 'Utility', serviceName: 'storage.mojom.StorageService', name: 'Storage Service' },
			// Direct serviceName (e.g. `${type}-${id}` directly in metric.serviceName)
			{ pid: 5010, type: 'Utility', serviceName: 'shared-process-1', name: 'shared-process-1' },
			{ pid: 5011, type: 'Utility', serviceName: 'extensionHost-2', name: 'extensionHost-2' },
			// Electron 43 Linux layout where metric.serviceName is 'node.mojom.NodeService' and metric.name holds serviceName
			{ pid: 5012, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'ptyHost-3' },
			{ pid: 5013, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'fileWatcher-4' },
			{ pid: 5014, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'agentHost-5' },
			// Unknown VS Code utility process -> explicit fallback + unrecognizedUtilities record
			{ pid: 5015, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'localTranscription-6' },
			{ pid: 5016, type: 'Utility', serviceName: 'unknownWorker-7', name: null },
		];

		const parsed = parseAppMetricsAttribution(metrics);
		assert.deepEqual(Object.fromEntries(parsed.pidToClass), {
			5010: 'shared-process',
			5011: 'extension-host',
			5012: 'pty-host',
			5013: 'file-watcher',
			5014: 'agent-host',
			5015: 'node-service-unattributed',
			5016: 'node-service-unattributed',
		});
		assert.deepEqual(Object.fromEntries(parsed.pidToServiceName), {
			5010: 'shared-process-1',
			5011: 'extensionHost-2',
			5012: 'ptyHost-3',
			5013: 'fileWatcher-4',
			5014: 'agentHost-5',
			5015: 'localTranscription-6',
			5016: 'unknownWorker-7',
		});
		// Non-utility processes and Chromium Network/Storage utilities must NOT be in pidToClass or unrecognizedUtilities.
		assert.equal(parsed.pidToClass.has(5000), false);
		assert.equal(parsed.pidToClass.has(5004), false);
		assert.equal(parsed.pidToClass.has(5005), false);
		assert.deepEqual(parsed.unrecognizedUtilities, [
			{ pid: 5015, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'localTranscription-6' },
			{ pid: 5016, type: 'Utility', serviceName: 'unknownWorker-7', name: null },
		]);

		// Invalid or empty inputs fall back cleanly.
		const empty = parseAppMetricsAttribution(null);
		assert.equal(empty.pidToClass.size, 0);
		assert.deepEqual(empty.unrecognizedUtilities, []);
	});

	test('classifyProcess uses attributed pid->class map on bare Linux NodeService processes and supports fallback path', () => {
		const bareNodeService = '/x/.build/electron/code-oss --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-US --service-sandbox-type=none';
		const parsed = parseAppMetricsAttribution([
			{ pid: 6001, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'shared-process-1' },
			{ pid: 6002, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'extensionHost-2' },
			{ pid: 6003, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'ptyHost-3' },
			{ pid: 6004, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'fileWatcher-4' },
			{ pid: 6005, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'agentHost-5' },
			{ pid: 6006, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'unknownWorker-6' },
		]);

		// All 5 attributed utility roles resolve cleanly even with empty /proc/<pid>/environ.
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6001, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'shared-process');
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6002, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'extension-host');
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6003, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'pty-host');
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6004, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'file-watcher');
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6005, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'agent-host');
		// Unknown utility and PID absent from metrics fall back explicitly to node-service-unattributed.
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6006, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'node-service-unattributed');
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6099, utilityPidClasses: parsed.pidToClass, extensionHostPid: 6002 }), 'node-service-unattributed');

		// Fallback path when attribution failed or --no-attribution was passed (utilityPidClasses = null):
		// renderer.log extensionHostPid still classifies extension-host; siblings fall back to node-service-unattributed.
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6002, utilityPidClasses: null, extensionHostPid: 6002 }), 'extension-host');
		assert.equal(classifyProcess(bareNodeService, {}, 'code-oss', { pid: 6001, utilityPidClasses: null, extensionHostPid: 6002 }), 'node-service-unattributed');

		// Main process launched with --inspect=<port> still classifies as 'main'.
		assert.equal(
			classifyProcess(['/home/u/noesis/.build/electron/code-oss', '.', '/tmp/ws', '--remote-debugging-port=9223', '--inspect=9229']),
			'main'
		);
	});

	test('crossCheckExtensionHostAttribution detects match, mismatch, and missing sources', () => {
		const map = new Map([
			[6001, 'shared-process'],
			[6002, 'extension-host'],
		]);
		const match = crossCheckExtensionHostAttribution(map, 6002);
		assert.equal(match.status, 'match');
		assert.equal(match.warning, null);

		const mismatch = crossCheckExtensionHostAttribution(map, 9999);
		assert.equal(mismatch.status, 'mismatch');
		assert.match(mismatch.warning, /mismatch/i);
		assert.match(mismatch.warning, /6002/);
		assert.match(mismatch.warning, /9999/);

		const logMissing = crossCheckExtensionHostAttribution(map, null);
		assert.equal(logMissing.status, 'renderer-log-missing');
		assert.match(logMissing.warning, /renderer\.log/);

		const metricsMissing = crossCheckExtensionHostAttribution(new Map([[6001, 'shared-process']]), 6002);
		assert.equal(metricsMissing.status, 'metrics-missing-ext-host');
		assert.match(metricsMissing.warning, /falling back to renderer\.log/);

		const bothMissing = crossCheckExtensionHostAttribution(new Map(), null);
		assert.equal(bothMissing.status, 'both-missing');
		assert.equal(bothMissing.warning, null);
	});

	test('buildCodeLaunchArgs emits identical --inspect=<port> (never --inspect-brk) across modes and omits it when disabled', () => {
		const base = {
			workspace: '/tmp/ws',
			scratchFile: '/tmp/run/scratch/noesis-perf-scratch.txt',
			userDataDir: '/tmp/run/portable/user-data',
			extensionsDir: '/tmp/run/portable/extensions',
			port: 9223,
		};

		const defaultWithInspect = buildCodeLaunchArgs({ ...base, inspectPort: 9229, extensionsEnabled: false, disableBuiltins: [] });
		const extWithInspect = buildCodeLaunchArgs({ ...base, inspectPort: 9229, extensionsEnabled: true, disableBuiltins: [] });
		const builtinWithInspect = buildCodeLaunchArgs({ ...base, inspectPort: 9229, extensionsEnabled: false, disableBuiltins: ['vscode.git'] });

		for (const args of [defaultWithInspect, extWithInspect, builtinWithInspect]) {
			assert.ok(args.includes('--inspect=9229'));
			assert.equal(args.some(a => a.startsWith('--inspect-brk')), false);
		}

		const noAttribution = buildCodeLaunchArgs({ ...base, inspectPort: null });
		assert.equal(noAttribution.some(a => a.startsWith('--inspect')), false);
	});

	test('selectInspectorWebSocketUrl and parseInspectorEvaluateResponse handle valid and error payloads', () => {
		assert.equal(
			selectInspectorWebSocketUrl([
				{ type: 'other', webSocketDebuggerUrl: 'ws://127.0.0.1:9229/other' },
				{ type: 'node', webSocketDebuggerUrl: 'ws://127.0.0.1:9229/node-target' },
			]),
			'ws://127.0.0.1:9229/node-target'
		);
		assert.equal(selectInspectorWebSocketUrl([]), null);
		assert.equal(selectInspectorWebSocketUrl(null), null);

		const ok = parseInspectorEvaluateResponse({
			id: 1,
			result: { result: { type: 'object', value: { mainPid: 100, metrics: [] } } },
		});
		assert.equal(ok.ok, true);
		assert.deepEqual(ok.value, { mainPid: 100, metrics: [] });

		const protoErr = parseInspectorEvaluateResponse({ id: 1, error: { code: -32000, message: 'Session closed' } });
		assert.equal(protoErr.ok, false);
		assert.match(protoErr.error, /Session closed/);

		const excErr = parseInspectorEvaluateResponse({
			id: 1,
			result: {
				result: { type: 'object', subtype: 'error' },
				exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom' } },
			},
		});
		assert.equal(excErr.ok, false);
		assert.match(excErr.error, /Error: boom/);

		const missingVal = parseInspectorEvaluateResponse({ id: 1, result: { result: { type: 'undefined' } } });
		assert.equal(missingVal.ok, false);
	});

	test('formatSummaryMarkdown records attribution config and displays all attributed utility process classes', () => {
		const snap = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 51200, rssKb: 70000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 11, comm: 'code-oss', class: 'renderer', pssKb: 102400, rssKb: 150000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 12, comm: 'code-oss', class: 'shared-process', pssKb: 30720, rssKb: 50000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 13, comm: 'code-oss', class: 'extension-host', pssKb: 81920, rssKb: 110000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 14, comm: 'code-oss', class: 'pty-host', pssKb: 20480, rssKb: 35000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 15, comm: 'code-oss', class: 'file-watcher', pssKb: 15360, rssKb: 25000, fallbackRssKb: null, pssFallbackUsed: false },
			{ pid: 16, comm: 'code-oss', class: 'agent-host', pssKb: 25600, rssKb: 40000, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		const run = {
			runIndex: 1,
			loadAvgBefore: [0.2, 0.2, 0.2],
			highLoadWarning: false,
			otherHeavyProcesses: [],
			error: null,
			startup: { wall: { workbenchReadyMs: 2500, editorInteractiveMs: 2800 }, timers: { ellapsed: 2300 } },
			memoryAtSettle: snap,
			peakMemory: { pssComplete: true, pssFallbackUsed: false, peakPssKb: snap.totalPssKb, peakPssMiB: snap.totalPssMiB },
			idleCpu: {
				totalCpuSeconds: 0.1,
				totalAvgPctOfOneCore: 0.33,
				byClass: {
					...Object.fromEntries(PROCESS_CLASSES.map(c => [c, { cpuSeconds: 0, avgPctOfOneCore: 0 }])),
					renderer: { cpuSeconds: 0.1, avgPctOfOneCore: 0.33 },
				},
			},
		};
		const summary = aggregateRuns([run]);
		const mdEnabled = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: {
				runs: 1,
				settleSeconds: 10,
				idleSeconds: 10,
				extensionsEnabled: false,
				workspaceMode: 'copy',
				workspaceSource: '/tmp/ws',
				targetFile: 'order.mjs',
				attribution: { enabled: true, method: 'electron-main-inspector:app.getAppMetrics', launchFlag: '--inspect=<ephemeral-port>' },
			},
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: [],
			runs: [run],
			summary,
		});
		assert.match(mdEnabled, /Utility attribution:.*--inspect=<ephemeral-port>.*never paused/);
		for (const cls of UTILITY_PROCESS_CLASSES) {
			assert.match(mdEnabled, new RegExp(`Class: \`${cls}\``));
			assert.match(mdEnabled, new RegExp(`\\| \`${cls}\` \\|`));
		}
		assert.doesNotMatch(mdEnabled, /node-service-unattributed/);

		assert.match(
			describeAttributionConfig({ enabled: false }),
			/disabled \(`--no-attribution`.*node-service-unattributed/
		);
	});

	test('tracks post-settle node-service-unattributed utilities across idle samples, deduplicates, and retains processes that exit before final sample', () => {
		const bareNodeService = '/x/.build/electron/code-oss --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-US --service-sandbox-type=none';
		// Post-settle app.getAppMetrics() attributed shared-process (7001) and extension-host (7002),
		// plus one already-warned unattributed utility (7003) present at settle.
		const postSettleAttribution = parseAppMetricsAttribution([
			{ pid: 7001, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'shared-process-1' },
			{ pid: 7002, type: 'Utility', serviceName: 'node.mojom.NodeService', name: 'extensionHost-2' },
		]);
		const classifyIdleProc = (pid, starttime) => ({
			pid,
			starttime,
			class: classifyProcess(bareNodeService, {}, 'code-oss', {
				pid,
				utilityPidClasses: postSettleAttribution.pidToClass,
				extensionHostPid: 7002,
			}),
		});

		const settledSnapshot = {
			processes: [
				{ pid: 7000, starttime: 100, class: 'main' },
				classifyIdleProc(7001, 101), // shared-process
				classifyIdleProc(7002, 102), // extension-host
				classifyIdleProc(7003, 103), // node-service-unattributed already present at settle
			],
		};

		const warnedAtSettle = new Set(collectUnattributedUtilityProcesses([settledSnapshot]).pids);
		assert.deepEqual([...warnedAtSettle], [7003]);

		// Idle samples T0..T3:
		// - PID 7004 spawns after settle at T1, persists at T2, and EXITS before final sample T3.
		// - PID 7005 spawns at T2 and stays through final sample T3.
		// - PID 7003 was already warned at settle and must NOT be re-warned.
		const idleSnapshots = [
			// T0 baseline
			[
				{ pid: 7000, starttime: 100, class: 'main' },
				classifyIdleProc(7001, 101),
				classifyIdleProc(7002, 102),
				classifyIdleProc(7003, 103),
			],
			// T1: transient utility 7004 appears mid-idle
			[
				{ pid: 7000, starttime: 100, class: 'main' },
				classifyIdleProc(7001, 101),
				classifyIdleProc(7002, 102),
				classifyIdleProc(7003, 103),
				classifyIdleProc(7004, 500),
			],
			// T2: 7004 still alive (must be deduplicated) and 7005 also appears
			[
				{ pid: 7000, starttime: 100, class: 'main' },
				classifyIdleProc(7001, 101),
				classifyIdleProc(7002, 102),
				classifyIdleProc(7003, 103),
				classifyIdleProc(7004, 500),
				classifyIdleProc(7005, 600),
			],
			// T3 final sample: 7004 has already exited before finalIdleSnap
			[
				{ pid: 7000, starttime: 100, class: 'main' },
				classifyIdleProc(7001, 101),
				classifyIdleProc(7002, 102),
				classifyIdleProc(7003, 103),
				classifyIdleProc(7005, 600),
			],
		];

		// Without exclusions, all three unattributed PIDs (7003, 7004, 7005) are observed and deduplicated.
		const allIdle = collectUnattributedUtilityProcesses(idleSnapshots);
		assert.deepEqual(allIdle.pids, [7003, 7004, 7005]);
		assert.deepEqual(allIdle.processes, [
			{ pid: 7003, starttime: 103 },
			{ pid: 7004, starttime: 500 },
			{ pid: 7005, starttime: 600 },
		]);

		// With settled PID 7003 already warned, only newly observed idle PIDs [7004, 7005] trigger a single warning,
		// including PID 7004 even though it exited before the final sample T3.
		const idleCheck = detectIdleUnattributedUtilityFallback(2, idleSnapshots, warnedAtSettle);
		assert.deepEqual(idleCheck.pids, [7004, 7005]);
		assert.equal(typeof idleCheck.warning, 'string');
		assert.match(idleCheck.warning, /^Run 2: idle sampling observed unattributed NodeService PID\(s\) \[7004, 7005\]/);
		assert.match(idleCheck.warning, /node-service-unattributed/);

		// When all idle samples contain only attributed utilities (or already-warned settled PIDs), no warning is emitted.
		const cleanIdle = detectIdleUnattributedUtilityFallback(1, [idleSnapshots[0], idleSnapshots[0]], warnedAtSettle);
		assert.deepEqual(cleanIdle.pids, []);
		assert.equal(cleanIdle.warning, null);
	});
});

describe('settings profiles (default vs quiet)', () => {
	const PREVIOUS_QUIET_SETTINGS = {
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
		'editor.quickSuggestions': { other: false, comments: false, strings: false },
		'editor.suggestOnTriggerCharacters': false,
		'editor.parameterHints.enabled': false,
		'editor.inlineSuggest.enabled': false,
		'breadcrumbs.enabled': false,
		'accessibility.verbosity.notification': false,
		'search.followSymlinks': false,
	};

	test('normalizeSettingsProfile defaults to default and rejects unknown profiles', () => {
		assert.deepEqual(SETTINGS_PROFILES, ['default', 'quiet']);
		assert.equal(DEFAULT_SETTINGS_PROFILE, 'default');
		assert.equal(normalizeSettingsProfile(), 'default');
		assert.equal(normalizeSettingsProfile(undefined), 'default');
		assert.equal(normalizeSettingsProfile(null), 'default');
		assert.equal(normalizeSettingsProfile('default'), 'default');
		assert.equal(normalizeSettingsProfile(' quiet '), 'quiet');

		assert.throws(() => normalizeSettingsProfile(''), /Invalid --settings-profile/);
		assert.throws(() => normalizeSettingsProfile('minimal'), /Invalid --settings-profile/);
		assert.throws(() => getUserSettingsForProfile('unknown'), /Invalid --settings-profile/);
	});

	test('default profile keeps upstream defaults for AI/chat, git and editor features with only reproducibility/network overrides', () => {
		const def = getUserSettingsForProfile();
		assert.deepEqual(def, getUserSettingsForProfile('default'));

		// Must NOT disable chat/AI, agent, git, minimap, hover, suggestions, breadcrumbs, command center or editor features.
		const forbiddenKeys = [
			'chat.disableAIFeatures',
			'chat.agent.enabled',
			'chat.commandCenter.enabled',
			'chat.setupFromDialog',
			'git.enabled',
			'git.autoRepositoryDetection',
			'editor.minimap.enabled',
			'editor.hover.enabled',
			'editor.quickSuggestions',
			'editor.suggestOnTriggerCharacters',
			'editor.parameterHints.enabled',
			'editor.inlineSuggest.enabled',
			'breadcrumbs.enabled',
			'window.commandCenter',
			'workbench.secondarySideBar.defaultVisibility',
		];
		for (const key of forbiddenKeys) {
			assert.equal(Object.prototype.hasOwnProperty.call(def, key), false, `default profile must not override ${key}`);
		}
		assert.notEqual(def['git.enabled'], false);
		assert.notEqual(def['editor.minimap.enabled'], false);

		// Must include the justified reproducibility and network-only overrides.
		assert.deepEqual(def, {
			'telemetry.telemetryLevel': 'off',
			'telemetry.feedback.enabled': false,
			'update.mode': 'none',
			'update.showReleaseNotes': false,
			'extensions.autoCheckUpdates': false,
			'extensions.autoUpdate': false,
			'extensions.ignoreRecommendations': true,
			'workbench.enableExperiments': false,
			'workbench.startupEditor': 'none',
			'workbench.welcomePage.walkthroughs.openOnInstall': false,
			'security.workspace.trust.enabled': false,
			'files.autoSave': 'off',
			'files.hotExit': 'off',
			'window.restoreWindows': 'none',
			'window.confirmBeforeClose': 'never',
		});

		// Returned object must be a fresh mutable copy.
		def['telemetry.telemetryLevel'] = 'all';
		assert.equal(getUserSettingsForProfile('default')['telemetry.telemetryLevel'], 'off');
	});

	test('quiet profile reproduces the previous settings object exactly and returns a fresh deep copy', () => {
		const quiet = getUserSettingsForProfile('quiet');
		assert.deepEqual(quiet, PREVIOUS_QUIET_SETTINGS);

		// Mutating top-level and nested values must not affect subsequent calls.
		quiet['chat.disableAIFeatures'] = false;
		quiet['editor.quickSuggestions'].other = true;
		const quietAgain = getUserSettingsForProfile('quiet');
		assert.deepEqual(quietAgain, PREVIOUS_QUIET_SETTINGS);
		assert.equal(quietAgain['editor.quickSuggestions'].other, false);
	});

	test('formatSummaryMarkdown records settingsProfile for default and quiet profiles', () => {
		const snap = summarizeProcessMemorySnapshot([
			{ pid: 10, comm: 'code-oss', class: 'main', pssKb: 51200, rssKb: 70000, fallbackRssKb: null, pssFallbackUsed: false },
		]);
		const run = {
			runIndex: 1,
			loadAvgBefore: [0.2, 0.2, 0.2],
			highLoadWarning: false,
			otherHeavyProcesses: [],
			error: null,
			startup: { wall: { workbenchReadyMs: 2500, editorInteractiveMs: 2800 }, timers: { ellapsed: 2300 } },
			memoryAtSettle: snap,
			peakMemory: { pssComplete: true, pssFallbackUsed: false, peakPssKb: snap.totalPssKb, peakPssMiB: snap.totalPssMiB },
			idleCpu: { totalCpuSeconds: 0.1, totalAvgPctOfOneCore: 0.33, byClass: {} },
		};
		const summary = aggregateRuns([run]);

		const mdDefault = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: {
				runs: 1,
				settleSeconds: 10,
				idleSeconds: 10,
				settingsProfile: 'default',
				settings: getUserSettingsForProfile('default'),
				extensionsEnabled: false,
				workspaceMode: 'copy',
				workspaceSource: '/tmp/ws',
				targetFile: 'order.mjs',
			},
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: [],
			runs: [run],
			summary,
		});
		assert.match(mdDefault, /Settings profile:.*`default`/);

		const mdQuiet = formatSummaryMarkdown({
			timestamp: '2026-12-08T00:00:00.000Z',
			config: {
				runs: 1,
				settleSeconds: 10,
				idleSeconds: 10,
				settingsProfile: 'quiet',
				settings: getUserSettingsForProfile('quiet'),
				extensionsEnabled: false,
				workspaceMode: 'copy',
				workspaceSource: '/tmp/ws',
				targetFile: 'order.mjs',
			},
			environment: { buildMode: { kind: 'dev', isDevBuild: true, entry: 'out/ via scripts/code.sh' } },
			warnings: [],
			runs: [run],
			summary,
		});
		assert.match(mdQuiet, /Settings profile:.*`quiet`/);
		assert.match(mdQuiet, /not comparable with `default`/);
		assert.match(describeSettingsProfile('default'), /`default`/);
		assert.match(describeSettingsProfile('quiet'), /`quiet`/);
	});
});
