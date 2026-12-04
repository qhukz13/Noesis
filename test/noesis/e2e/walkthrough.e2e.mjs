#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Noesis v0.1 end-to-end walkthrough verification (NW-05).
//
// Launches the REAL built Code - OSS dev app (scripts/code.sh) against a
// disposable copy of the walkthrough fixture workspace, attaches over CDP with
// playwright-core and drives the walkthrough through the UI only (command
// palette, quick picks, presenter buttons, mouse and keyboard).
//
// Writes nothing inside the repository: the profile, extensions dir and
// workspace live in a fresh temp dir; the report, screenshots and logs go to
// --out (default: a new temp dir). See README.md next to this file.

import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// ---------------------------------------------------------------------------
// Contract (mirrors src/vs/workbench/contrib/noesisWalkthrough/common/walkthrough.ts)

const HOOKS = Object.freeze({
	surfaceClass: 'noesis-walkthrough-surface',
	stateAttribute: 'data-state',
	stepIdAttribute: 'data-step-id',
	actionAttribute: 'data-noesis-action',
	highlightClass: 'noesis-walkthrough-highlight',
});

/** Command id -> label verb pattern. Titles are read from the palette, never hard-coded. */
const COMMANDS = Object.freeze({
	open: { id: 'noesis.walkthrough.open', verb: /\b(open|choose|select|load|pick)\b/i },
	start: { id: 'noesis.walkthrough.start', verb: /\b(start|begin|play)\b/i },
	next: { id: 'noesis.walkthrough.next', verb: /\bnext\b/i },
	previous: { id: 'noesis.walkthrough.previous', verb: /\b(previous|prev|back)\b/i },
	pause: { id: 'noesis.walkthrough.pause', verb: /\bpause\b/i },
	resume: { id: 'noesis.walkthrough.resume', verb: /\b(resume|continue)\b/i },
	stop: { id: 'noesis.walkthrough.stop', verb: /\b(stop|end|exit|close|quit)\b/i },
});
const NOESIS_LABEL = /\bnoesis\b/i;

/** Words a stale surface may use to describe each anchor problem (the status code itself always counts). */
const PROBLEM_WORDS = Object.freeze({
	'hash-mismatch': /hash|changed|modified|differ|out of date|outdated|stale/i,
	'missing-file': /missing|not found|does not exist|no such|deleted/i,
	'range-out-of-bounds': /range|bounds|outside|beyond|past the end|exceed/i,
	'symlink': /symlink|symbolic link/i,
	'unknown-root': /root|workspace folder/i,
	'too-large': /too large|size|exceed/i,
	'unreadable': /unreadable|could not be read|cannot read|read error/i,
});

const STATE_TIMEOUT = 12_000;
const SCENARIO_TIMEOUT = 100_000;
// One absolute deadline bounds the whole run, shutdown and reporting included
// (see "Deadlines" in README.md). Offsets are from process start (T0, below):
//   545 s  SCENARIO_CUTOFF  no scenario may still be driving the UI; the watchdog fires here
//   575 s  FORCED_KILL_AT   graceful shutdown ends; leftover processes are killed
//   585 s  HARD_DEADLINE    report written and process exiting (15 s below the 10 minute limit)
const RUN_LIMIT = 9 * 60_000 + 45_000;
const KILL_RESERVE = 10_000; // forced cleanup + integrity check + report, after FORCED_KILL_AT
const SHUTDOWN_RESERVE = 30_000; // graceful shutdown window, after SCENARIO_CUTOFF
const SETTLE_GRACE = 12_000; // a cancelled scenario must stop within this (in-flight Playwright calls time out at 5-10 s)
const MIN_SCENARIO_BUDGET = 10_000; // do not start a scenario with less time than this

// ---------------------------------------------------------------------------
// Options

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = path.resolve(SCRIPT_DIR, '..', '..', '..');

let opts;
try {
	opts = parseArgs({
		options: {
			repo: { type: 'string' },
			out: { type: 'string' },
			port: { type: 'string' },
			'keep-open': { type: 'boolean', default: false },
			'keep-temp': { type: 'boolean', default: false },
			'enable-extensions': { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
		},
		strict: true,
	}).values;
} catch (e) {
	console.error(String(e?.message ?? e));
	console.error('Run with --help for usage.');
	process.exit(2);
}
if (opts.help) {
	console.log(`Usage: node test/noesis/e2e/walkthrough.e2e.mjs [options]

  --repo <dir>          Built Code - OSS checkout root (default: ${DEFAULT_REPO})
  --out <dir>           Report/screenshot/log directory, outside the repo (default: new temp dir)
  --port <n>            Remote debugging port (default: a free port)
  --keep-open           Leave the app open after the run until you close it
  --keep-temp           Do not delete the temp profile and workspace copy
  --enable-extensions   Do not pass --disable-extensions
`);
	process.exit(0);
}

const REPO = fs.realpathSync(path.resolve(opts.repo ?? DEFAULT_REPO));
const T0 = Date.now();
const HARD_DEADLINE = T0 + RUN_LIMIT;
const FORCED_KILL_AT = HARD_DEADLINE - KILL_RESERVE;
const SCENARIO_CUTOFF = FORCED_KILL_AT - SHUTDOWN_RESERVE;
const remaining = at => at - Date.now();

function isInside(child, parent) {
	const rel = path.relative(parent, child);
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function realpathOfNearestExisting(p) {
	let cur = path.resolve(p);
	const tail = [];
	while (!fs.existsSync(cur)) {
		tail.unshift(path.basename(cur));
		const parent = path.dirname(cur);
		if (parent === cur) { break; }
		cur = parent;
	}
	return path.join(fs.realpathSync(cur), ...tail);
}

let OUT;
if (opts.out) {
	OUT = realpathOfNearestExisting(opts.out);
	if (isInside(OUT, REPO)) {
		console.error(`--out ${OUT} is inside the repository ${REPO}; refusing to write there.`);
		process.exit(2);
	}
	fs.mkdirSync(OUT, { recursive: true });
} else {
	OUT = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-e2e-out-'));
}
OUT = fs.realpathSync(OUT);
if (isInside(OUT, REPO)) {
	console.error(`Output dir ${OUT} resolves inside the repository; refusing.`);
	process.exit(2);
}

// ---------------------------------------------------------------------------
// Logging and report

const harnessLogPath = path.join(OUT, 'harness.log');
const harnessLog = fs.createWriteStream(harnessLogPath, { flags: 'a' });
function log(...parts) {
	const line = `[+${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s] ${parts.join(' ')}`;
	console.log(line);
	harnessLog.write(line + '\n');
}

const report = {
	tool: 'noesis walkthrough e2e (NW-05)',
	startedAt: new Date().toISOString(),
	finishedAt: undefined,
	repo: REPO,
	outDir: OUT,
	workspace: undefined,
	launch: { command: undefined, port: undefined, log: path.join(OUT, 'launch.log'), exitCode: undefined, signal: undefined, shutdown: undefined },
	commandLabels: {},
	scenarios: [],
	console: { walkthroughRelated: [], errorCount: 0, warningCount: 0 },
	launchLogFindings: [],
	harnessErrors: [],
	unhandledRejections: [],
	summary: undefined,
};
const reportPath = path.join(OUT, 'report.json');
function writeReport() {
	try {
		fs.writeFileSync(reportPath, JSON.stringify(report, null, '\t'));
	} catch (e) {
		console.error('failed to write report:', e);
	}
}

const short = (v, n = 600) => {
	const s = typeof v === 'string' ? v : JSON.stringify(v);
	return s === undefined ? 'undefined' : (s.length > n ? s.slice(0, n) + `…(+${s.length - n})` : s);
};

class ScenarioFailure extends Error { }
/**
 * Cancellation is terminal: it is thrown by every helper that drives the UI (and by
 * Scenario.check/note) once the scenario timed out or the run was aborted, and every
 * `.catch` that swallows errors rethrows it (see unlessCancelled).
 */
class ScenarioCancelled extends Error {
	constructor() {
		super('scenario cancelled (timed out or the run was aborted)');
	}
}
const isCancelled = e => e instanceof ScenarioCancelled;
/** Wraps a `.catch` handler so that cancellation is never swallowed. */
const unlessCancelled = handler => e => {
	if (isCancelled(e)) {
		throw e;
	}
	return handler(e);
};

class Scenario {
	constructor(id, name) {
		this.id = id;
		this.name = name;
		this.cancelled = false;
		this.data = { id, name, status: 'running', durationMs: 0, checks: [], notes: [], screenshots: [], error: undefined, diagnostics: undefined };
	}
	get failed() { return this.data.checks.some(c => !c.ok) || !!this.data.error; }
	/** Records a check; does not stop the scenario (a cancelled scenario records nothing and stops). */
	check(name, ok, expected, actual) {
		this.throwIfCancelled();
		this.data.checks.push({ name, ok: !!ok, expected, actual: ok ? undefined : actual });
		log(`[S${this.id}] ${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `\n          expected: ${short(expected)}\n          actual:   ${short(actual)}`}`);
		return !!ok;
	}
	/** Records a check and stops the scenario when it fails. */
	expect(name, ok, expected, actual) {
		if (!this.check(name, ok, expected, actual)) {
			throw new ScenarioFailure(`${name}: expected ${short(expected, 200)}, actual ${short(actual, 300)}`);
		}
	}
	throwIfCancelled() {
		if (this.cancelled) {
			throw new ScenarioCancelled();
		}
	}
	note(msg) {
		this.throwIfCancelled();
		this.data.notes.push(msg);
		log(`[S${this.id}] note: ${msg}`);
	}
}

let current; // active Scenario (for attributing console messages)
// Each scenario runs in its own async context so that a timed-out scenario stops
// at its next UI helper or wait instead of driving the UI later. Code running
// outside any scenario (launch, shutdown reporting, integrity) has no store and is
// never cancelled; shutdown's own page commands run in a private cancellable context.
const scenarioContext = new AsyncLocalStorage();
function throwIfCancelled() {
	if (scenarioContext.getStore()?.cancelled) {
		throw new ScenarioCancelled();
	}
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Cancellation-aware sleep for scenario code. */
const delay = async ms => {
	throwIfCancelled();
	await sleep(ms);
	throwIfCancelled();
};

// Guarded input primitives: the only way scenarios and helpers mutate the UI.
const ui = {
	async press(key) {
		throwIfCancelled();
		await page.keyboard.press(key);
	},
	async type(text) {
		throwIfCancelled();
		await page.keyboard.type(text);
	},
	async click(x, y) {
		throwIfCancelled();
		await page.mouse.click(x, y);
	},
	async fill(selector, value) {
		throwIfCancelled();
		await page.fill(selector, value);
	},
	async waitForSelector(selector, options) {
		throwIfCancelled();
		await page.waitForSelector(selector, options);
	},
	async clickLocator(locator, options) {
		throwIfCancelled();
		await locator.click(options);
	},
};

// ---------------------------------------------------------------------------
// Process / launch helpers

let app; // { child, pgid, exited: Promise, exitInfo }
let browser;
let page;
let tmpRoot;
let shuttingDown = false;

function freePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const { port } = srv.address();
			srv.close(() => resolve(port));
		});
	});
}

async function loadChromium() {
	const bases = [...new Set([REPO, DEFAULT_REPO])];
	const errors = [];
	for (const base of bases) {
		const req = createRequire(path.join(base, 'package.json'));
		for (const name of ['playwright-core', '@playwright/test', 'playwright']) {
			try {
				const resolved = req.resolve(name);
				const mod = await import(pathToFileURL(resolved).href);
				const chromium = mod.chromium ?? mod.default?.chromium;
				if (chromium) {
					log(`using ${name} from ${resolved}`);
					return chromium;
				}
			} catch (e) {
				errors.push(`${name} from ${base}: ${e.message.split('\n')[0]}`);
			}
		}
	}
	throw new Error('Could not load playwright-core/@playwright/test from the repository node_modules:\n  ' + errors.join('\n  '));
}

function processGroupAlive(pgid) {
	try {
		process.kill(-pgid, 0);
		return true;
	} catch {
		return false;
	}
}

function killGroup(pgid, signal) {
	try {
		process.kill(-pgid, signal);
		return true;
	} catch {
		return false;
	}
}

function readTail(file, bytes = 4000) {
	try {
		const buf = fs.readFileSync(file);
		return buf.subarray(Math.max(0, buf.length - bytes)).toString('utf8');
	} catch {
		return '';
	}
}

function writeUserSettings(userDataDir) {
	const settings = {
		'workbench.startupEditor': 'none',
		'workbench.tips.enabled': false,
		'workbench.welcomePage.walkthroughs.openOnInstall': false,
		'workbench.enableExperiments': false,
		'workbench.secondarySideBar.defaultVisibility': 'hidden',
		'workbench.editor.showTabs': 'multiple',
		'workbench.editor.restoreViewState': true,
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
		'files.hotExit': 'onExitAndWindowClose',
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
	const userDir = path.join(userDataDir, 'User');
	fs.mkdirSync(userDir, { recursive: true });
	fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify(settings, null, '\t'));
}

function makeWorkspace() {
	const script = path.join(REPO, 'test', 'noesis', 'demo-workspace.sh');
	if (!fs.existsSync(script)) {
		throw new Error(`Missing ${script}; the NW-04 fixtures are not in this checkout.`);
	}
	const dest = path.join(tmpRoot, 'workspace');
	const res = spawnSync('bash', [script, dest], { encoding: 'utf8', timeout: 60_000 });
	if (res.status !== 0) {
		throw new Error(`demo-workspace.sh failed (status ${res.status}): ${res.stderr || res.stdout}`);
	}
	const printed = res.stdout.trim().split('\n').pop();
	const ws = fs.realpathSync(printed || dest);
	if (isInside(ws, REPO)) {
		throw new Error(`Workspace ${ws} is inside the repository; refusing.`);
	}
	return ws;
}

async function launchApp(workspace, chromium) {
	if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
		throw new Error('Neither DISPLAY nor WAYLAND_DISPLAY is set; the app needs a display (X11).');
	}
	const codeSh = path.join(REPO, 'scripts', 'code.sh');
	if (!fs.existsSync(codeSh)) {
		throw new Error(`Missing ${codeSh}`);
	}
	if (!fs.existsSync(path.join(REPO, '.build', 'electron'))) {
		log(`WARNING: ${path.join(REPO, '.build', 'electron')} does not exist; is the tree built? (VSCODE_SKIP_PRELAUNCH=1 is set)`);
	}
	// Portable mode keeps argv.json, shared data and policy files out of the
	// real ~/.vscode-oss-dev; user data and extensions dirs point into it too.
	const portable = path.join(tmpRoot, 'portable');
	const userDataDir = path.join(portable, 'user-data');
	const extensionsDir = path.join(portable, 'extensions');
	fs.mkdirSync(userDataDir, { recursive: true });
	fs.mkdirSync(extensionsDir, { recursive: true });
	writeUserSettings(userDataDir);

	const port = opts.port ? Number(opts.port) : await freePort();
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(`Invalid --port ${opts.port}`);
	}
	report.launch.port = port;

	const args = [
		codeSh, workspace,
		`--user-data-dir=${userDataDir}`,
		`--extensions-dir=${extensionsDir}`,
		`--remote-debugging-port=${port}`,
		'--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--new-window',
		'--disable-telemetry', '--disable-updates',
	];
	if (!opts['enable-extensions']) {
		args.push('--disable-extensions');
	}
	const env = {};
	for (const [k, v] of Object.entries(process.env)) {
		// Do not inherit an outer VS Code / Electron session (e.g. when run from its terminal).
		if (k.startsWith('VSCODE_') || k === 'ELECTRON_RUN_AS_NODE' || k === 'ELECTRON_NO_ATTACH_CONSOLE') {
			continue;
		}
		env[k] = v;
	}
	env.VSCODE_SKIP_PRELAUNCH = '1';
	env.VSCODE_PORTABLE = portable;

	report.launch.command = ['bash', ...args].join(' ');
	log(`launch: ${report.launch.command}`);
	const logFd = fs.openSync(report.launch.log, 'a');
	const child = spawn('bash', args, { cwd: REPO, env, detached: true, stdio: ['ignore', logFd, logFd] });
	fs.closeSync(logFd);
	let resolveExit;
	const exited = new Promise(r => { resolveExit = r; });
	app = { child, pgid: child.pid, exited, exitInfo: undefined };
	child.on('exit', (code, signal) => {
		app.exitInfo = { code, signal };
		report.launch.exitCode = code;
		report.launch.signal = signal;
		log(`app process exited (code=${code}, signal=${signal})`);
		resolveExit();
	});
	child.on('error', e => {
		report.harnessErrors.push(`spawn error: ${e.message}`);
		app.exitInfo = { code: -1, signal: null };
		resolveExit();
	});

	// Wait for the CDP endpoint.
	const endpoint = `http://127.0.0.1:${port}`;
	const deadline = Date.now() + 120_000;
	for (; ;) {
		if (app.exitInfo) {
			throw new Error(`The app exited before the debugging port opened. launch.log tail:\n${readTail(report.launch.log)}`);
		}
		try {
			const res = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2000) });
			if (res.ok) {
				log(`CDP endpoint ready: ${JSON.stringify(await res.json()).slice(0, 200)}`);
				break;
			}
		} catch { /* not yet */ }
		if (Date.now() > deadline) {
			throw new Error(`Timed out after 120s waiting for ${endpoint}. launch.log tail:\n${readTail(report.launch.log)}`);
		}
		await delay(500);
	}

	browser = await chromium.connectOverCDP(endpoint, { timeout: 30_000 });

	const pageDeadline = Date.now() + 60_000;
	for (; ;) {
		const pages = browser.contexts().flatMap(c => c.pages());
		page = pages.find(p => /workbench(-dev)?\.(html|esm\.html)/.test(p.url())) ?? pages.find(p => p.url().includes('workbench'));
		if (page) {
			break;
		}
		if (Date.now() > pageDeadline) {
			throw new Error(`No workbench page found; pages: ${pages.map(p => p.url()).join(', ') || '(none)'}`);
		}
		await delay(500);
	}
	log(`workbench page: ${page.url()}`);
	attachConsole(page);
	page.setDefaultTimeout(10_000);
	await page.waitForSelector('.monaco-workbench .part.editor', { timeout: 90_000 });
	await page.bringToFront().catch(() => { });
	await delay(1500); // let restoration and contributions settle
}

const consoleEntries = [];
function attachConsole(p) {
	p.on('console', msg => {
		const type = msg.type();
		if (type !== 'error' && type !== 'warning') {
			return;
		}
		const text = msg.text();
		if (type === 'error') { report.console.errorCount++; } else { report.console.warningCount++; }
		consoleEntries.push({ type, text: text.slice(0, 2000), scenario: current?.id });
		if (/noesis|walkthrough/i.test(text)) {
			report.console.walkthroughRelated.push({ type, text: text.slice(0, 2000), scenario: current?.id });
			log(`renderer ${type} (walkthrough-related): ${short(text, 300)}`);
		}
	});
	p.on('pageerror', err => {
		report.console.errorCount++;
		const text = String(err?.stack ?? err);
		consoleEntries.push({ type: 'pageerror', text: text.slice(0, 2000), scenario: current?.id });
		if (/noesis|walkthrough/i.test(text)) {
			report.console.walkthroughRelated.push({ type: 'pageerror', text: text.slice(0, 2000), scenario: current?.id });
		}
		log(`renderer pageerror: ${short(text, 300)}`);
	});
}

/**
 * Graceful shutdown; every wait is bounded by `cutoff` (absolute ms timestamp, default
 * FORCED_KILL_AT) so shutdown can never run past the run's absolute deadline.
 */
async function shutdown(reason, cutoff = FORCED_KILL_AT) {
	if (shuttingDown) {
		return;
	}
	shuttingDown = true;
	const steps = [];
	const left = max => Math.max(0, Math.min(max, remaining(cutoff)));
	log(`shutdown (${reason})`);
	if (opts['keep-open'] && app && !app.exitInfo && reason === 'done') {
		// --keep-open never lifts the absolute deadline: wait for the user only until 20 s before the cutoff,
		// leaving that time for the graceful close, the process-group kill and reporting.
		const keepFor = Math.max(0, remaining(cutoff - 20_000));
		log(`--keep-open: leaving the app running for at most ${Math.round(keepFor / 1000)}s more (absolute run deadline); close its window (or press Ctrl+C) to finish.`);
		const closedByUser = await Promise.race([app.exited.then(() => true), sleep(keepFor).then(() => false)]);
		steps.push(closedByUser ? 'waited for user to close the app' : 'keep-open window ended at the run deadline');
	}
	if (uiUnsafe) {
		// A cancelled scenario may still have an input operation in flight on the page: send no further UI
		// commands, only disconnect and terminate the process group.
		steps.push('closeWindow skipped: a cancelled scenario had not settled (no UI commands after that)');
	} else if (app && !app.exitInfo && page && !page.isClosed()) {
		if (left(15_000) >= 1000) {
			// Private cancellable context: if the command is abandoned on timeout it stops at its next UI helper.
			const sd = { cancelled: false };
			try {
				await withTimeout(scenarioContext.run(sd, () => runPlainCommand('workbench.action.closeWindow', /close window/i)), left(15_000), 'close window command');
				steps.push('closeWindow command sent');
			} catch (e) {
				steps.push(`closeWindow failed: ${e.message.split('\n')[0]}`);
			} finally {
				sd.cancelled = true;
			}
		} else {
			steps.push('closeWindow skipped: no time left before the forced cleanup cutoff');
		}
	}
	if (browser && left(5_000) > 0) {
		await withTimeout(browser.close(), left(5_000), 'CDP disconnect').catch(() => { });
	}
	if (app && !app.exitInfo) {
		const wait = left(15_000);
		const ok = await Promise.race([app.exited.then(() => true), sleep(wait).then(() => false)]);
		steps.push(ok ? 'app exited after closing the window' : `app did not exit within ${Math.round(wait / 1000)}s`);
	}
	if (app) {
		if (processGroupAlive(app.pgid)) {
			killGroup(app.pgid, 'SIGTERM');
			steps.push('SIGTERM process group');
			const termEnd = Date.now() + left(5_000);
			while (processGroupAlive(app.pgid) && Date.now() < termEnd) {
				await sleep(200);
			}
			if (processGroupAlive(app.pgid)) {
				killGroup(app.pgid, 'SIGKILL');
				steps.push('SIGKILL process group');
				await sleep(500);
			}
		}
		steps.push(processGroupAlive(app.pgid) ? 'WARNING: process group still alive' : 'process group gone');
	}
	report.launch.shutdown = steps;
	log(`shutdown steps: ${steps.join('; ')}`);
}

function withTimeout(promise, ms, what) {
	let timer;
	return Promise.race([
		promise,
		new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms); }),
	]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// UI probes

/** Snapshot of everything the assertions look at. */
async function probe() {
	return page.evaluate(hooks => {
		const visible = el => {
			if (!el || !el.isConnected || !el.getClientRects().length) {
				return false;
			}
			const cs = getComputedStyle(el);
			return cs.visibility !== 'hidden' && cs.display !== 'none';
		};
		const norm = s => (s || '').replace(/\s+/g, ' ').trim();
		const surfaces = [...document.querySelectorAll('.' + hooks.surfaceClass)].filter(visible).map(el => ({
			state: el.getAttribute(hooks.stateAttribute),
			stepId: el.getAttribute(hooks.stepIdAttribute),
			text: norm(el.innerText).slice(0, 20000),
			actions: [...el.querySelectorAll('[' + hooks.actionAttribute + ']')].filter(visible).map(b => b.getAttribute(hooks.actionAttribute)),
		}));
		const allHighlights = document.querySelectorAll('.' + hooks.highlightClass).length;
		const group = document.querySelector('.part.editor .editor-group-container.active') || document.querySelector('.part.editor .editor-group-container');
		const tabLabel = t => t ? norm((t.querySelector('.label-name') || t).textContent || t.getAttribute('aria-label')) : null;
		const activeTabEl = group ? group.querySelector('.tabs-container .tab.active') : null;
		const editorEl = group ? [...group.querySelectorAll('.editor-container .monaco-editor')].find(visible) : null;
		const activeEditorHighlights = editorEl ? [...editorEl.querySelectorAll('.' + hooks.highlightClass)].filter(visible).length : 0;
		const tabs = [...document.querySelectorAll('.part.editor .tabs-container .tab')].map(t => ({ label: tabLabel(t), dirty: t.classList.contains('dirty'), active: t.classList.contains('active') }));
		const notifications = [...document.querySelectorAll('.notifications-toasts .notification-toast, .notifications-center .notification-list-item')]
			.filter(visible).map(n => norm(n.innerText).slice(0, 1000));
		const qi = document.querySelector('.quick-input-widget');
		const ae = document.activeElement;
		return {
			state: surfaces.length ? surfaces[0].state : null,
			stepId: surfaces.length ? surfaces[0].stepId : null,
			surfaces,
			surfaceText: surfaces.map(s => s.text).join(' | '),
			allHighlights,
			activeEditorHighlights,
			activeTab: tabLabel(activeTabEl),
			activeTabDirty: !!activeTabEl && activeTabEl.classList.contains('dirty'),
			tabs,
			notifications,
			quickInputVisible: visible(qi),
			title: document.title,
			activeElement: ae ? `${ae.tagName.toLowerCase()}.${[...ae.classList].join('.')}` : null,
		};
	}, HOOKS);
}

/** DOM excerpt for failure diagnostics. */
async function domSnippet() {
	return page.evaluate(hooks => {
		const cut = (s, n) => s && s.length > n ? s.slice(0, n) + '…' : s;
		const surfaces = [...document.querySelectorAll('.' + hooks.surfaceClass)].map(e => cut(e.outerHTML, 2500));
		const highlights = [...document.querySelectorAll('.' + hooks.highlightClass)].slice(0, 5).map(e => cut(e.outerHTML, 300));
		const qi = document.querySelector('.quick-input-widget');
		const notes = [...document.querySelectorAll('.notifications-toasts, .notifications-center')].map(e => cut(e.innerText, 1500));
		const dialog = [...document.querySelectorAll('.monaco-dialog-box, [role="dialog"]')].map(e => cut(e.innerText, 800));
		const tabs = document.querySelector('.part.editor .editor-group-container.active .tabs-container');
		return {
			surfaces,
			highlights,
			quickInput: qi ? cut(qi.innerText, 1500) : null,
			notifications: notes,
			dialogs: dialog,
			tabsHtml: tabs ? cut(tabs.outerHTML, 2000) : null,
		};
	}, HOOKS).catch(e => ({ error: `domSnippet failed: ${e.message}` }));
}

let shotCounter = 0;
async function screenshot(sc, label) {
	throwIfCancelled();
	if (!page || page.isClosed()) {
		return undefined;
	}
	const file = path.join(OUT, `${String(++shotCounter).padStart(3, '0')}-S${sc?.id ?? 'x'}-${label.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 60)}.png`);
	try {
		await page.screenshot({ path: file, timeout: 10_000 });
		sc?.data.screenshots.push(file);
		log(`screenshot: ${file}`);
		return file;
	} catch (e) {
		log(`screenshot failed (${label}): ${e.message.split('\n')[0]}`);
		return undefined;
	}
}

/** Polls probe() until `pred` holds; throws with the last probe on timeout. */
async function waitFor(description, pred, timeout = STATE_TIMEOUT) {
	const deadline = Date.now() + timeout;
	let last;
	for (; ;) {
		throwIfCancelled();
		last = await probe();
		if (pred(last)) {
			return last;
		}
		if (Date.now() > deadline) {
			const err = new ScenarioFailure(`timed out after ${timeout}ms waiting for: ${description}\n          last UI state: ${short(compactProbe(last), 1500)}`);
			err.probe = last;
			throw err;
		}
		await delay(200);
	}
}

/** Allows Monaco's decoration layer to repaint, without ignoring hidden highlights. */
async function checkNoHighlights(sc, name) {
	const timeout = 2000;
	const started = performance.now();
	let lastCount;
	let elapsedMs;
	for (; ;) {
		throwIfCancelled();
		lastCount = (await probe()).allHighlights;
		elapsedMs = performance.now() - started;
		if (lastCount === 0 || elapsedMs >= timeout) {
			break;
		}
		await delay(Math.min(50, timeout - elapsedMs));
	}
	sc.check(name, lastCount === 0 && elapsedMs <= timeout, '0 highlights within 2000 ms', { lastCount, elapsedMs });
}

function compactProbe(p) {
	if (!p) {
		return p;
	}
	return {
		state: p.state, stepId: p.stepId, surfaces: p.surfaces.map(s => ({ state: s.state, stepId: s.stepId, actions: s.actions, text: s.text.slice(0, 300) })),
		allHighlights: p.allHighlights, activeEditorHighlights: p.activeEditorHighlights, activeTab: p.activeTab, activeTabDirty: p.activeTabDirty,
		tabs: p.tabs.map(t => t.label + (t.dirty ? '*' : '') + (t.active ? '(active)' : '')), notifications: p.notifications, quickInputVisible: p.quickInputVisible,
		title: p.title, activeElement: p.activeElement,
	};
}

const surfaceState = s => p => p.surfaces.length > 0 && p.surfaces.every(x => x.state === s);
const noSurface = p => p.surfaces.length === 0;

// ---------------------------------------------------------------------------
// Quick input / command palette

const QI = '.quick-input-widget';
const QI_INPUT = '.quick-input-widget .quick-input-box input';

async function quickInputRows() {
	return page.evaluate(sel => {
		const w = document.querySelector(sel);
		if (!w || !w.getClientRects().length || getComputedStyle(w).display === 'none') {
			return null;
		}
		return [...w.querySelectorAll('.monaco-list-row')].filter(r => r.getClientRects().length).map(r => ({
			index: r.getAttribute('data-index'),
			aria: r.getAttribute('aria-label') || '',
			text: (r.innerText || '').replace(/\s+/g, ' ').trim(),
		}));
	}, QI);
}

async function waitQuickInputClosed(timeout = 5000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		if (await quickInputRows() === null) {
			return true;
		}
		await delay(100);
	}
	return false;
}

async function closeQuickInput() {
	for (let i = 0; i < 3 && await quickInputRows() !== null; i++) {
		await ui.press('Escape');
		await delay(200);
	}
}

/** Waits until the quick input list is non-empty and unchanged for two polls. */
async function settledRows(accept = rows => rows.length > 0, timeout = 6000) {
	const deadline = Date.now() + timeout;
	let prev = '';
	let rows = null;
	await delay(250);
	while (Date.now() < deadline) {
		throwIfCancelled();
		rows = await quickInputRows();
		const sig = JSON.stringify(rows);
		if (rows && accept(rows) && sig === prev) {
			return rows;
		}
		prev = sig;
		await delay(200);
	}
	return rows ?? [];
}

async function openPalette(value) {
	throwIfCancelled();
	await closeQuickInput();
	await ui.press('F1');
	try {
		await ui.waitForSelector(QI_INPUT, { state: 'visible', timeout: 5000 });
	} catch (e) {
		if (isCancelled(e)) {
			throw e;
		}
		await ui.press('Control+Shift+P');
		await ui.waitForSelector(QI_INPUT, { state: 'visible', timeout: 5000 });
	}
	await ui.fill(QI_INPUT, value);
}

async function clickRow(row) {
	await ui.clickLocator(page.locator(`${QI} .monaco-list-row[data-index="${row.index}"]`).first(), { timeout: 5000 });
}

/** Runs a Noesis walkthrough command through the palette; returns the label used. */
async function runWalkthroughCommand(key) {
	const { id, verb } = COMMANDS[key];
	const matches = r => {
		const label = r.aria || r.text;
		return NOESIS_LABEL.test(label) && verb.test(label);
	};
	const pickFrom = rows => rows.find(r => r.text.includes(id)) ?? rows.find(matches);
	// 1) exact command id (the palette matches a 100% command id).
	await openPalette('>' + id);
	let rows = await settledRows();
	let row = pickFrom(rows);
	// 2) the word "Walkthrough", filtered by category and verb.
	if (!row) {
		await ui.fill(QI_INPUT, '>Walkthrough');
		rows = await settledRows();
		row = rows.find(matches);
	}
	if (!row) {
		const seen = rows.map(r => r.aria || r.text);
		await closeQuickInput();
		throw new ScenarioFailure(`command ${id} not found in the command palette (label must contain "Noesis" and match ${verb}); rows seen: ${short(seen, 800)}`);
	}
	report.commandLabels[id] = row.aria || row.text;
	await clickRow(row);
	if (!await waitQuickInputClosed(3000) && key !== 'open') {
		log(`warning: quick input still visible after running ${id}`);
	}
	log(`  > ran ${id} via palette entry "${row.aria || row.text}"`);
	return row.aria || row.text;
}

/** Runs a built-in workbench command by exact id, checking the label shape. */
async function runPlainCommand(id, labelRe) {
	await openPalette('>' + id);
	const rows = await settledRows();
	const row = rows.find(r => labelRe.test(r.aria || r.text));
	if (!row) {
		await closeQuickInput();
		throw new Error(`built-in command ${id} not found in palette; rows: ${short(rows.map(r => r.aria || r.text), 500)}`);
	}
	await clickRow(row);
	await waitQuickInputClosed(3000);
}

/** Performs a walkthrough action via a visible presenter button (if requested and present) or the palette. */
async function act(sc, key, via = 'command') {
	if (via === 'button') {
		const btn = page.locator(`[${HOOKS.actionAttribute}="${key}"]:visible`).first();
		if (await btn.count() > 0) {
			await ui.clickLocator(btn, { timeout: 5000 });
			log(`  > clicked [${HOOKS.actionAttribute}="${key}"] button`);
			return 'button';
		}
		sc.note(`no visible [${HOOKS.actionAttribute}="${key}"] button; used the command palette instead`);
	}
	await runWalkthroughCommand(key);
	return 'command';
}

function escapeRegExp(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Opens a plan through the Open command's quick pick, by file name. */
async function openPlanViaPicker(sc, fileName, { checkBrowse = false } = {}) {
	await runWalkthroughCommand('open');
	const stem = fileName.replace(/\.walkthrough\.json$/, '');
	let rows = await settledRows(r => r.length > 0 && r.some(x => /walkthrough\.json|browse/i.test(x.text + x.aria)), 10_000);
	if (!rows.length) {
		throw new ScenarioFailure(`Open command did not show a plan quick pick (no rows mentioning *.walkthrough.json or Browse within 10s)`);
	}
	if (checkBrowse) {
		sc.check('plan quick pick offers a "Browse..." fallback', rows.some(r => /browse/i.test(r.text + r.aria)), 'a row matching /browse/i', rows.map(r => r.text));
		sc.check('plan quick pick lists *.walkthrough.json files by name', rows.some(r => r.text.includes('.walkthrough.json')), 'rows containing ".walkthrough.json"', rows.map(r => r.text));
	}
	const stemRe = new RegExp('(^|[\\s/])' + escapeRegExp(stem) + '(\\.walkthrough)?(\\.json)?($|\\s)');
	const find = rs => rs.find(r => r.text.includes(fileName) || r.aria.includes(fileName)) ?? rs.find(r => stemRe.test(r.text));
	let row = find(rows);
	if (!row) {
		await ui.fill(QI_INPUT, stem);
		rows = await settledRows();
		row = find(rows);
	}
	if (!row) {
		const seen = rows.map(r => r.text);
		await closeQuickInput();
		throw new ScenarioFailure(`plan ${fileName} not offered by the Open quick pick; rows: ${short(seen, 800)}`);
	}
	await clickRow(row);
	await waitQuickInputClosed(5000);
	log(`  > picked plan "${row.text}"`);
}

async function clearNotifications() {
	throwIfCancelled();
	try {
		await runPlainCommand('notifications.clearAll', /clear all notifications/i);
	} catch (e) {
		if (isCancelled(e)) {
			throw e;
		}
		log(`clear notifications failed: ${e.message.split('\n')[0]}`);
	}
}

/** Brings the UI to "no session, no quick input, no notifications". */
async function resetUi(sc) {
	await closeQuickInput();
	let p = await probe();
	if (p.surfaces.length > 0) {
		sc?.note(`a walkthrough surface (state ${p.state}) was still visible; stopping it first`);
		await runWalkthroughCommand('stop').catch(unlessCancelled(e => sc?.note(`stop during reset failed: ${e.message}`)));
		p = await waitFor('no walkthrough surface after reset', noSurface, 8000).catch(unlessCancelled(() => probe()));
	}
	if (p.notifications.length) {
		await clearNotifications();
	}
}

async function dismissFirstRunNoise() {
	const deadline = Date.now() + 20_000;
	let clean = 0;
	while (Date.now() < deadline && clean < 3) {
		const found = await page.evaluate(() => {
			const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
			const containers = [...document.querySelectorAll('.monaco-dialog-box, [role="dialog"], .monaco-modal-editor-block, .onboarding, .chat-setup-dialog, .welcome-dialog')].filter(visible);
			const res = [];
			for (const c of containers) {
				const btn = [...c.querySelectorAll('a.monaco-button, button, .monaco-button, [role="button"]')].filter(visible)
					.find(b => /^(skip|continue without|not now|maybe later|no,? thanks|dismiss|cancel|close)\b/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
				if (btn) {
					res.push((btn.innerText || btn.getAttribute('aria-label') || '').trim());
					btn.click();
				}
			}
			return { containers: containers.length, clicked: res };
		}).catch(() => ({ containers: 0, clicked: [] }));
		if (found.clicked.length) {
			log(`dismissed first-run overlay via: ${found.clicked.join(', ')}`);
		}
		if (found.containers === 0) {
			clean++;
		} else {
			clean = 0;
			if (!found.clicked.length) {
				await ui.press('Escape');
			}
		}
		await delay(400);
	}
	await closeQuickInput();
	await clearNotifications();
}

// ---------------------------------------------------------------------------
// Fixture data

const normText = s => (s || '').toLowerCase().replace(/[`*_#>[\]()]/g, '').replace(/\s+/g, ' ').trim();

function loadPlan(workspace, fileName) {
	const file = path.join(workspace, '.noesis', 'walkthroughs', fileName);
	const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
	const byId = new Map(plan.steps.map(s => [s.id, s]));
	const ordered = [];
	const seen = new Set();
	for (let id = plan.entryStepId; id && byId.has(id) && !seen.has(id); id = byId.get(id).next) {
		seen.add(id);
		ordered.push(byId.get(id));
	}
	return {
		file: fileName,
		plan,
		steps: ordered.map(s => ({
			id: s.id,
			title: s.title,
			relativePath: s.primary.relativePath,
			basename: path.posix.basename(s.primary.relativePath),
			claim: s.claims?.[0]?.text ?? '',
		})),
	};
}

/** Whitespace-only normalization: runs of whitespace become one space, ends trimmed. Case and every other character are kept literally. */
const wsNorm = s => (s || '').replace(/\s+/g, ' ').trim();

function claimShown(p, claim) {
	if (!claim) {
		return true;
	}
	const needle = wsNorm(claim);
	// The complete first claim must appear verbatim (modulo whitespace) in the surface text; no prefix fallback.
	return needle.length === 0 ? false : wsNorm(p.surfaceText).includes(needle);
}

/** Asserts the full "playing at step" contract. */
async function expectPlayingStep(sc, step, label) {
	const p = await waitFor(`${label}: surface data-state=playing with data-step-id=${step.id}, highlight rendered`,
		q => surfaceState('playing')(q) && q.stepId === step.id && q.activeEditorHighlights > 0, STATE_TIMEOUT)
		.catch(async e => {
			if (isCancelled(e)) {
				throw e;
			}
			const q = e.probe ?? await probe();
			sc.check(`${label}: data-state`, surfaceState('playing')(q), 'playing', q.surfaces.map(s => s.state));
			sc.check(`${label}: data-step-id`, q.stepId === step.id, step.id, q.stepId);
			sc.check(`${label}: highlight in active editor`, q.activeEditorHighlights > 0, `>0 .${HOOKS.highlightClass} in the active editor`, { activeEditor: q.activeEditorHighlights, anywhere: q.allHighlights });
			throw e;
		});
	sc.check(`${label}: state playing`, true);
	sc.check(`${label}: data-step-id=${step.id}`, p.stepId === step.id, step.id, p.stepId);
	sc.check(`${label}: active tab is ${step.basename}`, p.activeTab === step.basename, step.basename, { activeTab: p.activeTab, title: p.title });
	sc.check(`${label}: .${HOOKS.highlightClass} rendered in the active editor`, p.activeEditorHighlights > 0, '>0', p.activeEditorHighlights);
	sc.check(`${label}: explanation contains the first claim`, claimShown(p, step.claim), step.claim, p.surfaceText.slice(0, 800));
	return p;
}

async function startPlan(sc, info, via = 'command') {
	await openPlanViaPicker(sc, info.file);
	await waitFor(`${info.file}: preview surface`, surfaceState('preview'));
	await act(sc, 'start', via);
}

// ---------------------------------------------------------------------------
// Workspace integrity

function hashTree(root) {
	const out = {};
	const walk = rel => {
		const abs = path.join(root, rel);
		for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
			const r = rel ? `${rel}/${ent.name}` : ent.name;
			const a = path.join(root, r);
			const st = fs.lstatSync(a);
			if (st.isSymbolicLink()) {
				out[r] = `symlink:${fs.readlinkSync(a)}`;
			} else if (st.isDirectory()) {
				out[r + '/'] = 'dir';
				walk(r);
			} else if (st.isFile()) {
				out[r] = 'sha256:' + createHash('sha256').update(fs.readFileSync(a)).digest('hex') + `:mode${(st.mode & 0o777).toString(8)}`;
			} else {
				out[r] = 'other';
			}
		}
	};
	walk('');
	return out;
}

function diffTrees(a, b) {
	const added = Object.keys(b).filter(k => !(k in a));
	const removed = Object.keys(a).filter(k => !(k in b));
	const changed = Object.keys(a).filter(k => k in b && a[k] !== b[k]);
	return { added, removed, changed };
}

// ---------------------------------------------------------------------------
// Scenarios

const ctx = {
	workspace: undefined,
	expected: undefined,
	orderFlow: undefined,
	readmeTab: undefined,
	tabsBeforeSession: undefined,
	hashesBefore: undefined,
};

async function scenario1(sc) {
	await resetUi(sc);
	await ui.press('Control+P');
	await ui.waitForSelector(QI_INPUT, { state: 'visible', timeout: 5000 });
	await ui.fill(QI_INPUT, 'README.md');
	const rows = await settledRows(r => r.some(x => /README\.md/.test(x.text + x.aria)), 15_000);
	const row = rows.find(r => /^README\.md\b/.test(r.aria) || /^README\.md\b/.test(r.text)) ?? rows.find(r => /README\.md/.test(r.text + r.aria));
	sc.expect('quick open lists README.md', !!row, 'a row for README.md', rows.map(r => r.text));
	await clickRow(row);
	await waitQuickInputClosed();
	const p = await waitFor('README.md is the active tab', q => q.activeTab === 'README.md');
	// Pin it so a later preview editor cannot replace it.
	await runPlainCommand('workbench.action.keepEditor', /keep editor/i).catch(unlessCancelled(e => sc.note(`keepEditor failed: ${e.message}`)));
	const q = await probe();
	ctx.readmeTab = p.activeTab;
	sc.check('active tab remembered', q.activeTab === 'README.md', 'README.md', q.activeTab);
	sc.check('no walkthrough surface before opening a plan', q.surfaces.length === 0, 0, q.surfaces);
	await checkNoHighlights(sc, `no .${HOOKS.highlightClass} before opening a plan`);
	await screenshot(sc, 'readme-open');
}

async function scenario2(sc) {
	await resetUi(sc);
	await openPlanViaPicker(sc, ctx.orderFlow.file, { checkBrowse: true });
	const p = await waitFor('surface with data-state=preview', surfaceState('preview'));
	await delay(500);
	const q = await probe();
	sc.check('surface data-state=preview', surfaceState('preview')(q), 'preview', q.surfaces.map(s => s.state));
	await checkNoHighlights(sc, `no .${HOOKS.highlightClass} in preview`);
	sc.check('preview does not navigate (active tab unchanged)', q.activeTab === (ctx.readmeTab ?? p.activeTab), ctx.readmeTab, q.activeTab);
	await screenshot(sc, 'preview');
}

async function ensurePreview(sc, info) {
	const p = await probe();
	if (surfaceState('preview')(p)) {
		return;
	}
	sc.note(`precondition not met (state ${p.state}); re-opening ${info.file}`);
	await resetUi(sc);
	await openPlanViaPicker(sc, info.file);
	await waitFor('surface with data-state=preview', surfaceState('preview'));
}

async function scenario3(sc) {
	const info = ctx.orderFlow;
	await ensurePreview(sc, info);
	const before = await probe();
	ctx.tabsBeforeSession = before.tabs.map(t => t.label);
	await act(sc, 'start', 'command');
	const p = await expectPlayingStep(sc, info.steps[0], `entry step ${info.steps[0].id}`);
	const actions = new Set(p.surfaces.flatMap(s => s.actions));
	sc.check(`playing surface has [${HOOKS.actionAttribute}] next and stop buttons`, actions.has('next') && actions.has('stop'), ['next', 'stop'], [...actions]);
	await screenshot(sc, 'playing-entry');
}

async function ensurePlayingAt(sc, info, index) {
	const p = await probe();
	if (surfaceState('playing')(p) && p.stepId === info.steps[index].id) {
		return;
	}
	sc.note(`precondition not met (state ${p.state}, step ${p.stepId}); restarting ${info.file}`);
	await resetUi(sc);
	await startPlan(sc, info);
	for (let i = 0; i < index; i++) {
		await waitFor(`step ${info.steps[i].id} playing`, q => surfaceState('playing')(q) && q.stepId === info.steps[i].id);
		await act(sc, 'next');
	}
	await waitFor(`step ${info.steps[index].id} playing`, q => surfaceState('playing')(q) && q.stepId === info.steps[index].id);
}

async function scenario4(sc) {
	const info = ctx.orderFlow;
	await ensurePlayingAt(sc, info, 0);
	for (let i = 1; i < info.steps.length; i++) {
		await act(sc, 'next', i % 2 ? 'button' : 'command');
		await expectPlayingStep(sc, info.steps[i], `next -> step ${i + 1}/${info.steps.length} ${info.steps[i].id}`);
	}
	await screenshot(sc, 'last-step');
	await act(sc, 'next', 'command');
	const c = await waitFor('data-state=completed after Next on the last step', surfaceState('completed'));
	await delay(300);
	const c2 = await probe();
	sc.check('Next on last step -> completed', surfaceState('completed')(c2), 'completed', c2.surfaces.map(s => s.state));
	await checkNoHighlights(sc, `completed: no .${HOOKS.highlightClass}`);
	void c;
	await screenshot(sc, 'completed');
	await act(sc, 'previous', 'command');
	const last = info.steps[info.steps.length - 1];
	await expectPlayingStep(sc, last, `previous from completed -> ${last.id}`);
}

/**
 * Reads the editor cursor from the DOM: the status bar "Ln X, Col Y" item (ln/col/text) and the
 * `.cursor` element geometry inside the active editor (rect). Either source may be null.
 */
async function readCursor() {
	throwIfCancelled();
	return page.evaluate(() => {
		let ln = null;
		let col = null;
		let text = null;
		for (const it of document.querySelectorAll('.statusbar-item')) {
			if (!it.getClientRects().length) {
				continue;
			}
			const t = `${it.innerText || ''} ${it.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').trim();
			const m = /\bLn\s+(\d+),\s*Col\s+(\d+)/.exec(t);
			if (m) {
				ln = Number(m[1]);
				col = Number(m[2]);
				text = m[0];
				break;
			}
		}
		const group = document.querySelector('.part.editor .editor-group-container.active');
		const ed = group && [...group.querySelectorAll('.editor-container .monaco-editor')].find(e => e.getClientRects().length);
		let rect = null;
		const cur = ed && [...ed.querySelectorAll('.cursors-layer .cursor')].find(c => c.getClientRects().length);
		if (cur) {
			const r = cur.getBoundingClientRect();
			rect = { top: r.top, bottom: r.bottom, left: r.left };
		}
		return { ln, col, text, rect };
	});
}

const sameCursor = (a, b) => {
	if (a.ln !== null && b.ln !== null) {
		return a.ln === b.ln && a.col === b.col;
	}
	if (a.rect && b.rect) {
		return Math.abs(a.rect.top - b.rect.top) < 1 && Math.abs(a.rect.left - b.rect.left) < 1;
	}
	return true; // cannot tell: treated as "did not move", so the assertion fails rather than passing blindly
};

/** Polls until the cursor differs from `before` (status bar Ln/Col, else cursor geometry). */
async function waitForCursorMove(before, timeout = 5000) {
	const deadline = Date.now() + timeout;
	let after = before;
	for (; ;) {
		after = await readCursor();
		if (!sameCursor(before, after)) {
			return { moved: true, after };
		}
		if (Date.now() > deadline) {
			return { moved: false, after };
		}
		await delay(150);
	}
}

/**
 * Chooses where a user click changes the selection: a visible source line outside the highlight whose
 * line number differs from the cursor line (and whose box does not contain the cursor), clicked a few
 * characters right of its first non-whitespace text; the point must be the editor's own topmost
 * element (not under the explanation surface). Falls back to an empty/whitespace-only line if no
 * line with text qualifies.
 */
async function pickClickTarget(cursor) {
	throwIfCancelled();
	return page.evaluate(({ hooks, cursor }) => {
		const group = document.querySelector('.part.editor .editor-group-container.active');
		const ed = group && [...group.querySelectorAll('.editor-container .monaco-editor')].find(e => e.getClientRects().length);
		if (!ed) {
			return { error: 'no visible editor in the active group' };
		}
		const rect = e => e.getBoundingClientRect();
		const edRect = rect(ed);
		const hls = [...ed.querySelectorAll('.' + hooks.highlightClass)].map(rect).filter(r => r.height > 0);
		const top = hls.length ? Math.min(...hls.map(r => r.top)) : -1;
		const bottom = hls.length ? Math.max(...hls.map(r => r.bottom)) : -1;
		// Gutter line numbers, keyed by the shared absolute `top` style of margin rows and view lines.
		const numbers = new Map();
		for (const row of ed.querySelectorAll('.margin-view-overlays > div')) {
			const label = row.querySelector('.line-numbers');
			const t = label && (label.textContent || '').trim();
			if (t && /^\d+$/.test(t)) {
				numbers.set(row.style.top, Number(t));
			}
		}
		const cursorY = cursor.rect ? (cursor.rect.top + cursor.rect.bottom) / 2 : null;
		const viewLines = [...ed.querySelectorAll('.view-lines .view-line')].filter(el => { const r = rect(el); return r.height > 0 && r.width > 0; });
		const cands = [];
		let considered = 0;
		for (const el of viewLines) {
			const r = rect(el);
			if (!(r.bottom < top - 2 || r.top > bottom + 2) || r.top < edRect.top || r.bottom > edRect.bottom) {
				continue; // inside the highlight, or not fully visible
			}
			const line = numbers.has(el.style.top) ? numbers.get(el.style.top) : null;
			if (cursor.ln !== null && line !== null && line === cursor.ln) {
				continue; // the cursor's own line
			}
			if (cursorY !== null && cursorY >= r.top && cursorY <= r.bottom) {
				continue;
			}
			considered++;
			// Text nodes of the line and their offsets.
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			const nodes = [];
			let text = '';
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				nodes.push({ n, start: text.length });
				text += n.nodeValue;
			}
			const first = text.search(/\S/);
			let x = null;
			let col = 1;
			if (first >= 0) {
				let k = -1;
				for (const off of [first + 3, first + 2, first + 1, first]) {
					if (off < text.length && /\S/.test(text[off])) {
						k = off;
						break;
					}
				}
				const hit = nodes.find(h => k >= h.start && k < h.start + h.n.nodeValue.length);
				if (hit) {
					const range = document.createRange();
					range.setStart(hit.n, k - hit.start);
					range.setEnd(hit.n, k - hit.start + 1);
					const cr = range.getBoundingClientRect();
					if (cr.width > 0) {
						x = cr.left + cr.width / 2;
						col = k + 1;
					}
				}
			}
			const empty = x === null;
			if (empty) {
				x = r.left + 3;
			}
			const y = r.top + r.height / 2;
			const el2 = document.elementFromPoint(x, y);
			if (!el2 || !ed.contains(el2) || el2.closest('.' + hooks.surfaceClass)) {
				continue; // covered by the explanation surface or another overlay
			}
			cands.push({ x, y, line, col, empty, sample: text.slice(0, 60), distance: Math.abs(r.top - top), colDiffers: cursor.col === null || col !== cursor.col });
		}
		if (!cands.length) {
			return { error: 'no visible, unobscured line outside the highlight and away from the cursor', viewLines: viewLines.length, considered, highlightTop: top, highlightBottom: bottom, cursor };
		}
		cands.sort((a, b) => (a.empty - b.empty) || (b.colDiffers - a.colDiffers) || (b.distance - a.distance));
		return cands[0];
	}, { hooks: HOOKS, cursor });
}

async function scenario5(sc) {
	const info = ctx.orderFlow;
	const p0 = await probe();
	if (!surfaceState('playing')(p0)) {
		await ensurePlayingAt(sc, info, 0);
	}
	const stepId = (await probe()).stepId;
	await act(sc, 'pause', 'button');
	const paused = await waitFor('data-state=paused after Pause', surfaceState('paused'));
	sc.check('Pause -> paused', true);
	sc.check('paused keeps the step', paused.stepId === stepId, stepId, paused.stepId);
	await screenshot(sc, 'paused');
	await act(sc, 'resume', 'command');
	const step = info.steps.find(s => s.id === stepId) ?? info.steps[0];
	await expectPlayingStep(sc, step, `resume -> ${step.id}`);

	// User selection at a different line pauses. The walkthrough service never moves the
	// selection, so the editor cursor keeps its position (typically Ln 1, Col 1): the click
	// must land on a different line, and the cursor must be seen to move before asserting paused.
	const cursorBefore = await readCursor();
	sc.note(`cursor before the user click: ${short(cursorBefore, 300)}`);
	const target = await pickClickTarget(cursorBefore);
	sc.expect('found a source line outside the highlight and away from the cursor to click', !target.error, 'a clickable line', target);
	sc.note(`clicking ${target.empty ? 'empty line' : 'text'} at line ${target.line ?? '?'}, col ${target.col ?? '?'} (x=${Math.round(target.x)}, y=${Math.round(target.y)}): ${short(target.sample, 60)}`);
	await ui.click(target.x, target.y);
	const moved = await waitForCursorMove(cursorBefore);
	sc.expect('the click moved the editor cursor (Ln/Col changed)', moved.moved, { differentFrom: cursorBefore.text ?? cursorBefore.rect }, { before: cursorBefore, after: moved.after });
	sc.note(`cursor after the user click: ${short(moved.after, 300)}`);
	const p = await waitFor('data-state=paused after a user click in the source', surfaceState('paused'));
	sc.check('user selection at another line -> paused', true);
	sc.check('pausing does not change the step', p.stepId === step.id, step.id, p.stepId);
	await screenshot(sc, 'paused-by-user-selection');
}

async function scenario6(sc) {
	const info = ctx.orderFlow;
	const before = ctx.tabsBeforeSession ?? (await probe()).tabs.map(t => t.label);
	let p = await probe();
	if (p.surfaces.length === 0) {
		sc.note('no session was active at the start of scenario 6; starting order-flow');
		await startPlan(sc, info);
		await waitFor('playing', surfaceState('playing'));
	}
	// Part A: stop the session left by scenarios 3-5 (the user took navigation over in scenario 5).
	await act(sc, 'stop', 'command');
	p = await waitFor('no walkthrough surface after Stop', noSurface);
	await delay(500);
	p = await probe();
	sc.check('Stop -> no surface', p.surfaces.length === 0, 0, p.surfaces);
	await checkNoHighlights(sc, `Stop -> no .${HOOKS.highlightClass} anywhere`);
	const labels = p.tabs.map(t => t.label);
	const lost = before.filter(t => !labels.includes(t));
	sc.check('Stop closed no tab that was open before the session', lost.length === 0, before, labels);
	sc.note(`after stopping a session the user had taken over, active tab is ${p.activeTab} (restoration not required)`);

	// Part B: restoration when the user has not taken navigation over.
	await resetUi(sc);
	await ui.press('Control+P');
	await ui.waitForSelector(QI_INPUT, { state: 'visible', timeout: 5000 });
	await ui.fill(QI_INPUT, 'README.md');
	const rows = await settledRows(r => r.some(x => /README\.md/.test(x.text + x.aria)), 15_000);
	const row = rows.find(r => /README\.md/.test(r.text + r.aria));
	sc.expect('quick open lists README.md', !!row, 'README.md row', rows.map(r => r.text));
	await clickRow(row);
	await waitQuickInputClosed();
	await waitFor('README.md active before the clean session', q => q.activeTab === 'README.md');
	const tabsB = (await probe()).tabs.map(t => t.label);
	await startPlan(sc, info);
	await expectPlayingStep(sc, info.steps[0], `clean session entry ${info.steps[0].id}`);
	if (info.steps.length > 1) {
		await act(sc, 'next', 'command');
		await expectPlayingStep(sc, info.steps[1], `clean session step ${info.steps[1].id}`);
	}
	await act(sc, 'stop', 'button');
	await waitFor('no surface after Stop', noSurface);
	const r = await waitFor(`active tab restored to ${ctx.readmeTab ?? 'README.md'}`, q => q.activeTab === (ctx.readmeTab ?? 'README.md'), 6000)
		.catch(unlessCancelled(e => { sc.check('Stop restores the tab active at Start (README.md)', false, 'README.md', e.probe?.activeTab); return e.probe; }));
	if (r) {
		sc.check('Stop restores the tab active at Start (README.md)', r.activeTab === 'README.md', 'README.md', r.activeTab);
		await checkNoHighlights(sc, `no .${HOOKS.highlightClass} anywhere after Stop`);
		const after = r.tabs.map(t => t.label);
		const lostB = tabsB.filter(t => !after.includes(t));
		sc.check('no tab closed by the clean session', lostB.length === 0, tabsB, after);
	}
	await screenshot(sc, 'stopped-restored');
}

async function scenario7(sc) {
	const plans = Object.entries(ctx.expected).filter(([, e]) => e.loads && e.steps && Object.values(e.steps).some(s => s !== 'ok'));
	sc.expect('expected.json lists loadable plans with defective steps', plans.length > 0, '>=1 (stale, missing-file, out-of-bounds)', Object.keys(ctx.expected));
	for (const [file, exp] of plans) {
		const info = loadPlan(ctx.workspace, file);
		const status = id => exp.steps[id] ?? 'ok';
		const defectIdx = info.steps.findIndex(s => status(s.id) !== 'ok');
		if (defectIdx < 0) {
			sc.check(`${file}: a defective step from expected.json is on the plan's next chain`, false, Object.keys(exp.steps), info.steps.map(s => s.id));
			continue;
		}
		log(`[S${sc.id}] plan ${file}: defective step ${info.steps[defectIdx].id} (${status(info.steps[defectIdx].id)})`);
		await resetUi(sc);
		await startPlan(sc, info);
		for (let i = 0; i <= defectIdx; i++) {
			const step = info.steps[i];
			if (i > 0) {
				await act(sc, 'next', 'command');
			}
			if (status(step.id) === 'ok') {
				await waitFor(`${file}: step ${step.id} playing`, q => surfaceState('playing')(q) && q.stepId === step.id);
				continue;
			}
			const code = status(step.id);
			const p = await waitFor(`${file}: step ${step.id} data-state=stale`, q => surfaceState('stale')(q) && q.stepId === step.id)
				.catch(e => { sc.check(`${file}: step ${step.id} -> stale`, false, { state: 'stale', stepId: step.id }, { state: e.probe?.state, stepId: e.probe?.stepId }); throw e; });
			await delay(400);
			const q = await probe();
			sc.check(`${file}: step ${step.id} -> stale`, surfaceState('stale')(q) && q.stepId === step.id, { state: 'stale', stepId: step.id }, { state: q.state, stepId: q.stepId });
			await checkNoHighlights(sc, `${file}: stale step has no .${HOOKS.highlightClass}`);
			const words = PROBLEM_WORDS[code];
			sc.check(`${file}: stale surface mentions the problem (${code})`, q.surfaceText.toLowerCase().includes(code) || (words && words.test(q.surfaceText)), `text containing "${code}" or ${words}`, q.surfaceText.slice(0, 600));
			void p;
			await screenshot(sc, `${file}-stale-${step.id}`);
		}
		const nextIdx = info.steps.findIndex((s, i) => i > defectIdx && status(s.id) === 'ok');
		if (defectIdx + 1 < info.steps.length) {
			await act(sc, 'next', 'button');
			const following = info.steps[defectIdx + 1];
			if (nextIdx === defectIdx + 1) {
				await expectPlayingStep(sc, following, `${file}: Next from stale -> ${following.id}`);
			} else {
				const q = await waitFor(`${file}: Next from stale moves to ${following.id}`, x => x.stepId === following.id);
				sc.check(`${file}: Next from stale moves on`, q.stepId === following.id, following.id, q.stepId);
			}
		}
		await act(sc, 'stop', 'command');
		await waitFor(`${file}: no surface after Stop`, noSurface);
	}
}

async function scenario8(sc) {
	const invalid = Object.entries(ctx.expected).filter(([f, e]) => e.loads === false && f.startsWith('invalid-'));
	sc.expect('expected.json lists invalid-* plans', invalid.length > 0, '>=1', Object.keys(ctx.expected));
	for (const [file, exp] of invalid) {
		await resetUi(sc);
		try {
			await openPlanViaPicker(sc, file);
			const p = await waitFor(`${file}: notification mentioning "${exp.issue}"`, q => q.notifications.some(n => n.includes(exp.issue)), 10_000)
				.catch(e => { sc.check(`${file}: notification lists issue code ${exp.issue}`, false, exp.issue, e.probe?.notifications); throw e; });
			sc.check(`${file}: notification lists issue code ${exp.issue}`, true);
			await delay(800);
			const q = await probe();
			sc.check(`${file}: no walkthrough surface`, q.surfaces.length === 0, 0, q.surfaces.map(s => ({ state: s.state, stepId: s.stepId })));
			await checkNoHighlights(sc, `${file}: no .${HOOKS.highlightClass}`);
			void p;
			await screenshot(sc, `${file}-notification`);
		} catch (e) {
			if (isCancelled(e)) {
				throw e; // cancellation is terminal; never continue with the next invalid plan
			}
			// Record and continue with the next invalid plan.
			sc.check(`${file}: completed without error`, false, 'no error', e.message);
			await screenshot(sc, `${file}-FAIL`);
		}
		await clearNotifications();
	}
}

async function scenario9(sc) {
	const info = ctx.orderFlow;
	await resetUi(sc);
	await startPlan(sc, info);
	const step = info.steps[0];
	await expectPlayingStep(sc, step, `entry ${step.id}`);
	await runPlainCommand('workbench.action.focusActiveEditorGroup', /focus active editor group/i);
	await delay(200);
	await ui.type('x');
	const edited = await waitFor('data-state=stale after typing in the cited document', surfaceState('stale'))
		.catch(async e => { await screenshot(sc, 'edit-not-stale'); throw e; });
	await delay(300);
	const q = await probe();
	sc.check('edit while playing -> stale', surfaceState('stale')(q), 'stale', q.surfaces.map(s => s.state));
	await checkNoHighlights(sc, `edited step has no .${HOOKS.highlightClass}`);
	sc.check('document is dirty after typing', q.activeTabDirty, 'active tab dirty', compactProbe(q).tabs);
	void edited;
	await screenshot(sc, 'stale-after-edit');
	await runPlainCommand('workbench.action.focusActiveEditorGroup', /focus active editor group/i);
	await delay(200);
	await ui.press('Control+Z');
	const undone = await waitFor('active tab no longer dirty after undo', x => !x.activeTabDirty, 5000).catch(unlessCancelled(e => e.probe));
	sc.check('undo restores the saved content (tab not dirty)', undone && !undone.activeTabDirty, 'not dirty', compactProbe(undone)?.tabs);
	await delay(500);
	const u = await probe();
	if (surfaceState('playing')(u)) {
		sc.note('the session returned to playing after undo without Resume');
	} else {
		sc.note(`state after undo: ${u.state}`);
		await act(sc, 'resume', 'button');
	}
	await expectPlayingStep(sc, step, `resume after undo -> ${step.id}`);
	await act(sc, 'stop', 'command');
	const s = await waitFor('no surface after Stop', noSurface);
	sc.check('Stop -> no surface', s.surfaces.length === 0, 0, s.surfaces);
	sc.check('nothing left dirty', !s.tabs.some(t => t.dirty), 'no dirty tabs', compactProbe(s).tabs);
}

function scenario10(sc) {
	const after = hashTree(ctx.workspace);
	const d = diffTrees(ctx.hashesBefore, after);
	sc.check('workspace: no files added', d.added.length === 0, [], d.added);
	sc.check('workspace: no files removed', d.removed.length === 0, [], d.removed);
	sc.check('workspace: no files modified', d.changed.length === 0, [], d.changed.map(k => ({ file: k, before: ctx.hashesBefore[k], after: after[k] })));
	sc.note(`${Object.keys(after).length} entries hashed`);

	// Launch log findings.
	let lines = [];
	try {
		lines = fs.readFileSync(report.launch.log, 'utf8').split('\n');
	} catch { /* none */ }
	report.launchLogFindings = lines.filter(l => /noesis|walkthrough/i.test(l) && /warn|error|fail|exception|\[ERR|\[WARN/i.test(l)).slice(0, 200).map(l => l.slice(0, 600));
	sc.note(`walkthrough-related renderer console warnings/errors: ${report.console.walkthroughRelated.length}; launch log findings: ${report.launchLogFindings.length}`);
	for (const e of report.console.walkthroughRelated.slice(0, 20)) {
		log(`  console ${e.type} [S${e.scenario ?? '-'}]: ${short(e.text, 300)}`);
	}
	for (const l of report.launchLogFindings.slice(0, 20)) {
		log(`  launch.log: ${short(l, 300)}`);
	}
}

const SCENARIOS = [
	[1, 'Open README.md via quick open and remember the active tab', scenario1],
	[2, 'Open order-flow plan -> preview, no highlight', scenario2],
	[3, 'Start -> playing at the entry step', scenario3],
	[4, 'Next through all steps, completed, Previous', scenario4],
	[5, 'Pause / Resume / user selection pauses', scenario5],
	[6, 'Stop -> no surface, no highlight, restoration, no tab closed', scenario6],
	[7, 'Defective plans -> stale step, Next moves on', scenario7],
	[8, 'Invalid plans -> notification with issue code, no surface', scenario8],
	[9, 'Edit while playing -> stale; undo + resume -> playing', scenario9],
];

let activeRun; // promise of the whole runScenario lifecycle (code + diagnostics + cleanup) for the scenario in flight
let uiUnsafe = false; // a cancelled scenario did not settle: no UI commands may be sent any more
let unsettledScenario; // id of a cancelled scenario that did not stop within SETTLE_GRACE
const TIMED_OUT = Symbol('timed out');

/**
 * Runs one scenario. `deadline` is the latest absolute time the scenario may still be driving the UI.
 * On timeout the scenario is cancelled (terminal: every UI helper throws) and this function does not
 * return until it has actually settled (bounded by SETTLE_GRACE), so the next scenario or the
 * shutdown never runs concurrently with it.
 */
async function runScenario(id, name, fn, deadline = SCENARIO_CUTOFF - SETTLE_GRACE) {
	const sc = new Scenario(id, name);
	report.scenarios.push(sc.data);
	log(`\n=== Scenario ${id}: ${name}`);
	const t0 = Date.now();
	current = sc;
	const budget = Math.max(1000, Math.min(SCENARIO_TIMEOUT, remaining(deadline)));
	const run = scenarioContext.run(sc, async () => fn(sc));
	const settled = run.then(() => true, () => true); // never rejects; tracks the real scenario promise
	let timer;
	const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(TIMED_OUT), budget); });
	try {
		if (await Promise.race([run, timeout]) === TIMED_OUT) {
			sc.cancelled = true;
			throw new ScenarioFailure(`scenario exceeded its time budget of ${Math.round(budget / 1000)}s`);
		}
	} catch (e) {
		sc.data.error = (e instanceof ScenarioFailure || isCancelled(e)) ? e.message : String(e?.stack ?? e);
		log(`[S${id}] ERROR ${sc.data.error}`);
	} finally {
		clearTimeout(timer);
	}
	let stopped = true;
	if (sc.cancelled) {
		stopped = await Promise.race([settled, sleep(SETTLE_GRACE).then(() => false)]);
		if (!stopped) {
			unsettledScenario = id;
			uiUnsafe = true; // never send further UI commands (including shutdown's) while it may still be driving the page
			sc.data.error += `; the cancelled scenario did not stop within ${SETTLE_GRACE / 1000}s`;
			log(`[S${id}] ERROR cancelled scenario did not settle within ${SETTLE_GRACE / 1000}s`);
		}
	}
	if (sc.failed && id !== 10 && !exiting && !uiUnsafe && page && !page.isClosed()) {
		await inCleanupContext(async () => {
			sc.data.diagnostics = { ui: compactProbe(await probe().catch(unlessCancelled(() => undefined))), dom: await domSnippet() };
			await screenshot(sc, 'FAIL');
			log(`[S${id}] diagnostics: ${short(sc.data.diagnostics, 3000)}`);
		});
	}
	current = undefined;
	sc.data.status = sc.failed ? 'fail' : 'pass';
	sc.data.durationMs = Date.now() - t0;
	log(`=== Scenario ${id}: ${sc.data.status.toUpperCase()} (${(sc.data.durationMs / 1000).toFixed(1)}s)`);
	writeReport();
	// Best effort: leave the UI usable for the next scenario (only once the scenario has stopped).
	if (sc.failed && stopped && !exiting && !uiUnsafe && page && !page.isClosed()) {
		await inCleanupContext(() => closeQuickInput());
	}
}

let cleanupCtx; // cancellation context of post-scenario UI work (diagnostics, cleanup); cancelled by emergencyExit

/**
 * Runs post-scenario UI work (diagnostics, quick-input cleanup) in its own cancellable context so
 * it is part of the scenario's tracked lifecycle: emergencyExit cancels it before shutdown starts,
 * and every UI helper inside it stops at the next guard.
 */
async function inCleanupContext(fn) {
	const cc = { cancelled: exiting };
	cleanupCtx = cc;
	try {
		await scenarioContext.run(cc, fn);
	} catch (e) {
		if (!isCancelled(e)) {
			log(`post-scenario cleanup error (ignored): ${String(e?.message ?? e).split('\n')[0]}`);
		}
	} finally {
		if (cleanupCtx === cc) {
			cleanupCtx = undefined;
		}
	}
}

/**
 * Waits (at most `ms`) for the whole lifecycle of the scenario in flight (its code AND post-scenario
 * diagnostics/cleanup) to finish. Must be awaited before shutdown drives the page; if it does not
 * finish, UI is declared unsafe and shutdown terminates the app without any further UI command.
 */
async function settleActive(ms) {
	if (!activeRun) {
		return true;
	}
	const ok = await Promise.race([activeRun.then(() => true, () => true), sleep(Math.max(0, ms)).then(() => false)]);
	if (!ok) {
		uiUnsafe = true;
		log(`warning: the cancelled scenario had not settled after ${Math.round(Math.max(0, ms) / 1000)}s; no further UI commands will be sent`);
	}
	return ok;
}

const INTEGRITY_NAME = 'Workspace integrity and walkthrough warnings';

/** Marks UI scenarios 1-9 that did not run as failed. */
function markNotRun(reason) {
	const done = new Set(report.scenarios.map(s => s.id));
	for (const [id, name] of SCENARIOS) {
		if (!done.has(id)) {
			report.scenarios.push({ id, name, status: 'fail', durationMs: 0, checks: [], notes: [], screenshots: [], error: `not run: ${reason}` });
		}
	}
}

/** Scenario 10; runs after the app has exited so late writes are caught too. */
async function runIntegrity() {
	if (report.scenarios.some(s => s.id === 10)) {
		return;
	}
	if (ctx.workspace && ctx.hashesBefore) {
		await runScenario(10, INTEGRITY_NAME, scenario10, HARD_DEADLINE - 3000);
	} else {
		report.scenarios.push({ id: 10, name: INTEGRITY_NAME, status: 'fail', durationMs: 0, checks: [], notes: [], screenshots: [], error: 'not run: the workspace was never created/hashed' });
	}
}

function finish() {
	report.finishedAt = new Date().toISOString();
	report.scenarios.sort((a, b) => a.id - b.id);
	const failed = report.scenarios.filter(s => s.status !== 'pass');
	report.summary = {
		passed: report.scenarios.length - failed.length,
		failed: failed.length,
		failedScenarios: failed.map(s => `${s.id}: ${s.name}`),
		durationS: Math.round((Date.now() - T0) / 1000),
	};
	writeReport();
	try {
		fs.writeFileSync(path.join(OUT, 'console.json'), JSON.stringify(consoleEntries, null, '\t'));
	} catch { /* best effort */ }
	log('\n================ SUMMARY ================');
	for (const s of report.scenarios) {
		log(`${s.status === 'pass' ? 'PASS' : 'FAIL'}  ${String(s.id).padStart(2)}. ${s.name}${s.error ? `\n        ${short(s.error, 400)}` : ''}`);
	}
	log(`report: ${reportPath}`);
	log(`logs:   ${harnessLogPath}, ${report.launch.log}`);
	if (failed.length === 0 && report.harnessErrors.length === 0) {
		return 0;
	}
	return 1;
}

function cleanupTemp() {
	if (!tmpRoot) {
		return;
	}
	if (opts['keep-temp']) {
		log(`temp profile and workspace kept at ${tmpRoot}`);
		return;
	}
	try {
		fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3 });
	} catch (e) {
		log(`could not remove ${tmpRoot}: ${e.message}`);
	}
}

// ---------------------------------------------------------------------------
// Main

/** Last resort: make sure no process of the app's group survives the harness. */
async function forceKill() {
	if (!app || !processGroupAlive(app.pgid)) {
		return;
	}
	log('process group still alive; SIGTERM then SIGKILL');
	killGroup(app.pgid, 'SIGTERM');
	for (let i = 0; i < 5 && processGroupAlive(app.pgid); i++) {
		await sleep(200);
	}
	killGroup(app.pgid, 'SIGKILL');
	await sleep(300);
}

let exiting = false;
async function emergencyExit(reason, code) {
	if (exiting) {
		return;
	}
	exiting = true;
	log(`aborting: ${reason}`);
	report.harnessErrors.push(reason);
	if (current) {
		current.cancelled = true;
	}
	// Cancel the scenario and any post-scenario cleanup, then wait for the whole lifecycle to finish
	// before shutdown touches the page.
	if (cleanupCtx) {
		cleanupCtx.cancelled = true;
	}
	await settleActive(Math.min(SETTLE_GRACE + 3000, remaining(FORCED_KILL_AT) - 5000));
	markNotRun(reason);
	await withTimeout(shutdown(reason, FORCED_KILL_AT), Math.max(1000, remaining(FORCED_KILL_AT) + 1000), 'shutdown').catch(e => log(`shutdown error: ${e.message}`));
	// shutdown() is a no-op if it was already running (e.g. waiting under --keep-open).
	await forceKill();
	await runIntegrity().catch(e => log(`integrity check error: ${e.message}`));
	finish();
	cleanupTemp();
	process.exit(code);
}

process.on('SIGINT', () => { void emergencyExit('interrupted (SIGINT)', 130); });
process.on('SIGTERM', () => { void emergencyExit('terminated (SIGTERM)', 143); });
process.on('unhandledRejection', e => {
	// Abandoned work from a timed-out scenario may reject later; record it only.
	const msg = String(e?.message ?? e).split('\n')[0];
	report.unhandledRejections.push(msg);
	log(`unhandled rejection (ignored): ${msg}`);
});
let scenariosFinished = false; // main() returned or threw: only shutdown/reporting remain (bounded by its own cutoffs)
// Watchdog: scenarios must be over by SCENARIO_CUTOFF; if not, cancel and shut down in the time that is left.
const watchdog = setTimeout(() => {
	if (!scenariosFinished) {
		void emergencyExit(`run deadline: scenarios not finished ${Math.round((SCENARIO_CUTOFF - T0) / 1000)}s after start`, 1);
	}
}, Math.max(0, remaining(SCENARIO_CUTOFF)));
watchdog.unref();
// Hard stop: if graceful handling has not finished 3 s before HARD_DEADLINE, kill the app, write the report and exit.
const hardStop = setTimeout(() => {
	log(`hard deadline: forcing exit ${Math.round(remaining(HARD_DEADLINE) / 1000)}s before the ${Math.round((HARD_DEADLINE - T0) / 1000)}s limit`);
	if (app) {
		killGroup(app.pgid, 'SIGKILL');
	}
	report.harnessErrors.push('hard deadline reached; forced exit');
	markNotRun('hard deadline reached');
	finish();
	process.exit(1);
}, Math.max(0, remaining(HARD_DEADLINE - 3000)));
hardStop.unref();

async function main() {
	log(`repo: ${REPO}`);
	log(`out:  ${OUT}`);
	tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-e2e-'));
	if (isInside(tmpRoot, REPO)) {
		throw new Error(`temp dir ${tmpRoot} is inside the repository; set TMPDIR elsewhere`);
	}

	const chromium = await loadChromium(); // fail before launching anything

	const expectedPath = path.join(REPO, 'test', 'noesis', 'expected.json');
	ctx.expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
	ctx.workspace = makeWorkspace();
	report.workspace = ctx.workspace;
	log(`workspace: ${ctx.workspace}`);
	const orderFlowFile = Object.keys(ctx.expected).find(f => /^order-flow\.walkthrough\.json$/.test(f))
		?? Object.entries(ctx.expected).find(([, e]) => e.loads && e.steps && Object.values(e.steps).every(s => s === 'ok'))?.[0];
	if (!orderFlowFile) {
		throw new Error(`expected.json has no all-ok plan (order-flow): ${Object.keys(ctx.expected).join(', ')}`);
	}
	ctx.orderFlow = loadPlan(ctx.workspace, orderFlowFile);
	log(`order-flow plan ${orderFlowFile}: ${ctx.orderFlow.steps.map(s => `${s.id}@${s.relativePath}`).join(' -> ')}`);
	ctx.hashesBefore = hashTree(ctx.workspace);

	await launchApp(ctx.workspace, chromium);
	await dismissFirstRunNoise();
	await screenshot(undefined, 'startup');

	for (const [id, name, fn] of SCENARIOS) {
		if (exiting) {
			return;
		}
		if (!app || app.exitInfo) {
			throw new Error(`the app exited unexpectedly before scenario ${id}. launch.log tail:\n${readTail(report.launch.log)}`);
		}
		if (remaining(SCENARIO_CUTOFF) - SETTLE_GRACE < MIN_SCENARIO_BUDGET) {
			const why = `run deadline: only ${Math.max(0, Math.round(remaining(SCENARIO_CUTOFF) / 1000))}s left for scenarios before scenario ${id}`;
			log(why);
			report.harnessErrors.push(why);
			markNotRun(why);
			return;
		}
		activeRun = runScenario(id, name, fn);
		await activeRun;
		if (unsettledScenario !== undefined) {
			throw new Error(`scenario ${unsettledScenario} was cancelled but did not stop; aborting the run so nothing keeps driving the UI`);
		}
	}
}

let exitCode = 1;
try {
	await main();
} catch (e) {
	const msg = String(e?.stack ?? e);
	log(`HARNESS ERROR: ${msg}`);
	report.harnessErrors.push(msg.slice(0, 4000));
	if (page && !page.isClosed() && !uiUnsafe) {
		await screenshot(undefined, 'harness-error');
	}
	markNotRun(`harness error: ${msg.split('\n')[0]}`);
}
scenariosFinished = true;
if (!exiting) {
	// The absolute deadline stays in force for --keep-open too: shutdown() only waits for the user until
	// 20 s before FORCED_KILL_AT, and the watchdog/hard-stop timers are never cleared early.
	await withTimeout(shutdown('done', FORCED_KILL_AT), Math.max(1000, remaining(FORCED_KILL_AT) + 1000), 'shutdown').catch(e => log(`shutdown error: ${e.message}`));
	await forceKill();
	await runIntegrity();
	exitCode = finish();
	cleanupTemp();
	clearTimeout(watchdog);
	clearTimeout(hardStop);
	harnessLog.end();
	process.exit(exitCode);
}
