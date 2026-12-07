#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// Native `languageModel` Explain e2e (NA-05). Launch/connect, portable
// settings, DOM probe, palette and Explain helpers below are copied from
// explain.e2e.mjs (which copied them from walkthrough.e2e.mjs). Keep those
// harnesses unchanged.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = path.resolve(HERE, '../../..');
const opts = parseArgs({ options: {
	repo: { type: 'string' }, out: { type: 'string' }, port: { type: 'string' },
	'keep-temp': { type: 'boolean', default: false },
	help: { type: 'boolean', short: 'h' },
}, strict: true }).values;
if (opts.help) {
	console.log('Usage: node test/noesis/e2e/native.e2e.mjs [--repo BUILT_CHECKOUT] [--out EXTERNAL_DIR] [--port PORT] [--keep-temp]');
	process.exit(0);
}
const REPO = fs.realpathSync(path.resolve(opts.repo ?? DEFAULT_REPO));
const isInside = (child, parent) => {
	const rel = path.relative(parent, child);
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
function realpathOfNearestExisting(p) {
	let cur = path.resolve(p);
	const tail = [];
	while (!fs.existsSync(cur)) {
		tail.unshift(path.basename(cur));
		cur = path.dirname(cur);
	}
	return path.join(fs.realpathSync(cur), ...tail);
}
const OUT = opts.out ? realpathOfNearestExisting(opts.out) : fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-native-out-'));
assert(!isInside(OUT, REPO) && !isInside(OUT, DEFAULT_REPO), '--out must be outside the checkouts');
fs.mkdirSync(OUT, { recursive: true });
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-native-'));
assert(!isInside(root, REPO) && !isInside(root, DEFAULT_REPO), 'TMPDIR must be outside the checkouts');
const report = { tool: 'Noesis Explain native languageModel e2e', scenarios: [], launches: [], commandLabels: {}, modelLists: {}, consentDialogs: {}, records: {}, notes: [], harnessErrors: [], launch: {} };
const names = {
	g: 'In-process noesis-fixture vendor: Select Explain Model writes USER settings; Explain preview and every step; no consent',
	h: 'Extension vendor, consent denied: model listed with its extension; consent dialog names vendor, extension and model; deny; no preview; 0 provider requests',
	i: 'Extension vendor, consent accepted: preview and every step despite streamed data parts; exactly 1 request, no tools, system+user roles',
	j: 'Cancellation: hanging extension model; cancel the Explain notification; no preview, no error, cancellation observed by the provider',
	k: 'Workspace SHA-256 integrity after all apps exit',
};
// The built-in GitHub Copilot extension (product.json defaultChatAgent) is
// removed from the builtin scan, so it can never be activated or used.
const SKIPPED_BUILTINS = 'GitHub.copilot-chat';
const FIXTURE_MODEL = {
	id: 'noesis-fixture/explain', label: 'Noesis Fixture', vendorDisplayName: 'Noesis Fixture',
	extensionId: 'noesis.explain-fixture', detail: 'Local test model',
};
const E2E_MODEL = {
	id: 'noesis-e2e/explain', label: 'Noesis E2E Model', vendor: 'noesis-e2e', vendorDisplayName: 'Noesis E2E Vendor',
	extensionId: 'noesis-e2e.lm-vendor-extension', detail: 'Remote: Noesis asks before sending code',
};
const log = message => {
	console.log(message);
	fs.appendFileSync(path.join(OUT, 'harness.log'), message + '\n');
};
const short = value => JSON.stringify(value);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const QI = '.quick-input-widget';
const QI_INPUT = QI + ' .quick-input-box input';
const HOOKS = {
	surfaceClass: 'noesis-walkthrough-surface', stateAttribute: 'data-state',
	stepIdAttribute: 'data-step-id', actionAttribute: 'data-noesis-action',
	highlightClass: 'noesis-walkthrough-highlight',
};
let app, browser, page, tmpRoot, responseFile, recordFile;
let deadline = Infinity;
function throwIfCancelled() {
	assert(Date.now() < deadline, 'scenario deadline exceeded');
}
const isCancelled = () => false;
const ui = {
	press: key => { throwIfCancelled(); return page.keyboard.press(key); },
	fill: (selector, value) => { throwIfCancelled(); return page.locator(selector).fill(value); },
	waitForSelector: (selector, options) => { throwIfCancelled(); return page.waitForSelector(selector, options); },
	clickLocator: (locator, options) => { throwIfCancelled(); return locator.click(options); },
};
function attachConsole(p) {
	p.on('pageerror', error => log('renderer: ' + error.message));
}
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

/** Isolated USER settings. Explain starts unconfigured (`none`); Select Explain Model must switch it. */
function writeUserSettings(userDataDir, explainSettings) {
	const settings = {
		'noesis.explain.provider': 'none',
		...explainSettings,
		// Custom (in-workbench) dialogs, so the consent dialog is part of the DOM.
		'window.dialogStyle': 'custom',
		'editor.wordWrap': 'off',
		'editor.lineNumbers': 'on',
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

/**
 * @param launch.explainSettings extra USER Explain settings
 * @param launch.extension `{ mode }` to load the test extension, or undefined
 */
async function launchApp(workspace, chromium, launch) {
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
	writeUserSettings(userDataDir, launch.explainSettings);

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
		// All installed extensions stay disabled; an extension under development never is.
		'--disable-extensions',
	];
	const env = {};
	for (const [k, v] of Object.entries(process.env)) {
		// Do not inherit an outer VS Code / Electron session (e.g. when run from its terminal),
		// nor a test-extension configuration from the caller.
		if (k.startsWith('VSCODE_') || k.startsWith('NOESIS_E2E_') || k === 'ELECTRON_RUN_AS_NODE' || k === 'ELECTRON_NO_ATTACH_CONSOLE') {
			continue;
		}
		env[k] = v;
	}
	env.VSCODE_SKIP_PRELAUNCH = '1';
	env.VSCODE_PORTABLE = portable;
	env.VSCODE_SKIP_BUILTIN_EXTENSIONS = SKIPPED_BUILTINS;
	if (launch.extension) {
		const extensionEnv = {
			NOESIS_E2E_LM_MODE: launch.extension.mode,
			NOESIS_E2E_LM_RECORD: recordFile,
			NOESIS_E2E_LM_RESPONSE: responseFile,
		};
		Object.assign(env, extensionEnv);
		// Also handed to the extension host explicitly, independent of environment inheritance.
		args.push(`--extensionDevelopmentPath=${EXTENSION_DIR}`, `--extensionEnvironment=${JSON.stringify(extensionEnv)}`);
	}
	report.launch.extension = launch.extension ? { path: EXTENSION_DIR, mode: launch.extension.mode, record: recordFile } : null;
	report.launch.skippedBuiltinExtensions = SKIPPED_BUILTINS;

	report.launch.command = ['bash', ...args].join(' ');
	log(`launch: ${report.launch.command}`);
	const logFd = fs.openSync(report.launch.log, 'a');
	const child = spawn('bash', args, { cwd: REPO, env, detached: true, stdio: ['ignore', logFd, logFd] });
	fs.closeSync(logFd);
	let resolveExit;
	const exited = new Promise(r => { resolveExit = r; });
	// Kept locally: the exit event can arrive after stopApp() cleared `app`.
	const current = { child, pgid: child.pid, exited, exitInfo: undefined };
	app = current;
	if (child.pid) { launchedGroups.push(child.pid); }
	const launchReport = report.launch;
	child.on('exit', (code, signal) => {
		current.exitInfo = { code, signal };
		launchReport.exitCode = code;
		launchReport.signal = signal;
		log(`app process exited (code=${code}, signal=${signal})`);
		resolveExit();
	});
	child.on('error', e => {
		report.harnessErrors.push(`spawn error: ${e.message}`);
		current.exitInfo = { code: -1, signal: null };
		resolveExit();
	});

	// Wait for the CDP endpoint.
	const endpoint = `http://127.0.0.1:${port}`;
	const cdpDeadline = Date.now() + 120_000;
	for (; ;) {
		if (current.exitInfo) {
			throw new Error(`The app exited before the debugging port opened. launch.log tail:\n${readTail(report.launch.log)}`);
		}
		try {
			const res = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2000) });
			if (res.ok) {
				log(`CDP endpoint ready: ${JSON.stringify(await res.json()).slice(0, 200)}`);
				break;
			}
		} catch { /* not yet */ }
		if (Date.now() > cdpDeadline) {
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
		const dialogs = [...document.querySelectorAll('.monaco-dialog-box')].filter(visible).map(d => norm(d.innerText).slice(0, 4000));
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
			dialogs,
			quickInputVisible: visible(qi),
			title: document.title,
			activeElement: ae ? `${ae.tagName.toLowerCase()}.${[...ae.classList].join('.')}` : null,
		};
	}, HOOKS);
}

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

/** The visible quick input title, or null if no titled quick input is shown. */
async function quickInputTitle() {
	return page.evaluate(sel => {
		const w = document.querySelector(sel);
		if (!w || !w.getClientRects().length || getComputedStyle(w).display === 'none') {
			return null;
		}
		const title = w.querySelector('.quick-input-title');
		const text = title && title.getClientRects().length ? (title.innerText || '').replace(/\s+/g, ' ').trim() : '';
		return text || null;
	}, QI);
}

async function waitQuickInputClosed(timeout = 5000) {
	const until = Date.now() + timeout;
	while (Date.now() < until) {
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
	const until = Date.now() + timeout;
	let prev = '';
	let rows = null;
	await delay(250);
	while (Date.now() < until) {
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

function hashTree(treeRoot) {
	const out = {};
	const walk = rel => {
		const abs = path.join(treeRoot, rel);
		for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
			const r = rel ? `${rel}/${ent.name}` : ent.name;
			const a = path.join(treeRoot, r);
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

/** Names, types and file bytes only (no permission bits): "byte-identical". */
function contentOnly(tree) {
	return Object.fromEntries(Object.entries(tree).map(([k, v]) => [k, v.replace(/:mode[0-7]+$/, '')]));
}

async function waitFor(description, predicate, timeout = 12000) {
	const until = Date.now() + timeout;
	let value;
	do {
		throwIfCancelled();
		value = await predicate();
		if (value) { return value; }
		await delay(50);
	} while (Date.now() < until);
	throw new Error('Timed out: ' + description);
}

async function command(id, label) {
	await openPalette('>' + id);
	const rows = await settledRows();
	const row = rows.find(r => label.test(r.aria || r.text));
	assert(row, 'Command missing: ' + id + '; rows: ' + short(rows));
	report.commandLabels[id] = row.aria || row.text;
	await clickRow(row);
}

async function clearNotifications() {
	await command('notifications.clearAll', /clear all notifications/i);
	assert(await waitQuickInputClosed(), 'Notification command did not close');
}

async function state(expected, timeout) {
	return waitFor('walkthrough state ' + expected, async () => {
		const p = await probe();
		return p.state === expected && p;
	}, timeout);
}

async function noWalkthrough() {
	await waitFor('no surface or highlight anywhere', async () => {
		const p = await probe();
		return p.surfaces.length === 0 && p.allHighlights === 0;
	}, 2000);
}

async function watchRequest() {
	await page.evaluate(() => {
		window.explainE2eObservation?.observer.disconnect();
		const observation = { consent: false, walkthrough: false };
		const scan = () => {
			const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
			const dialogs = [...document.querySelectorAll('.monaco-dialog-box, [role="dialog"]')].filter(visible);
			observation.consent ||= dialogs.some(el => /Send code to|Send once|Always for this workspace/.test(el.textContent));
			observation.walkthrough ||= !!document.querySelector('.noesis-walkthrough-surface, .noesis-walkthrough-highlight');
		};
		observation.observer = new MutationObserver(scan);
		observation.observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
		window.explainE2eObservation = observation;
		scan();
	});
}

async function observation() {
	return page.evaluate(() => ({
		consent: window.explainE2eObservation.consent,
		walkthrough: window.explainE2eObservation.walkthrough,
	}));
}

async function dismissFirstRunNoise() {
	const until = Date.now() + 20_000;
	let clean = 0;
	while (Date.now() < until && clean < 3) {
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

/**
 * Runs "Noesis: Select Explain Model" through the palette, requires `model`
 * in the list (name, vendor and extension detail), accepts it and requires
 * the USER settings file to select it with provider `languageModel`.
 */
async function selectExplainModel(id, model, settingsFile) {
	await command('noesis.explain.selectModel', /Noesis.*Select Explain Model/i);
	// Listing resolves native models, which may activate the providing extension.
	await waitFor('Select Explain Model quick pick', async () => (await quickInputTitle())?.includes('Select Explain Model'), 30000);
	const matches = row => {
		const text = row.text + ' ' + row.aria;
		return text.includes(model.label) && text.includes(model.vendorDisplayName) && text.includes(model.extensionId) && text.includes(model.detail);
	};
	const rows = await settledRows(found => found.some(matches), 15000);
	report.modelLists[id] = rows.map(row => row.text || row.aria);
	log(`${id}: Select Explain Model rows ${short(report.modelLists[id])}`);
	assert(!rows.some(row => /copilot/i.test(row.text + ' ' + row.aria)), 'A Copilot model is listed; Copilot must not be loaded: ' + short(rows));
	const row = rows.find(matches);
	assert(row, `Model ${model.label} (${model.extensionId}, "${model.detail}") is not listed: ${short(rows)}`);
	await clickRow(row);
	assert(await waitQuickInputClosed(), 'Select Explain Model did not close');
	const selected = `Explain will use ${model.label} (${model.vendorDisplayName}) by default.`;
	await waitFor('notification: ' + selected, async () => (await probe()).notifications.some(text => text.includes(selected)));
	const settings = await waitFor('USER settings select ' + model.id, () => {
		try {
			const value = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
			return value['noesis.explain.languageModel.id'] === model.id && value['noesis.explain.provider'] === 'languageModel' && value;
		} catch {
			return false;
		}
	});
	report.notes.push(`${id}: USER settings ${settingsFile} now has noesis.explain.provider=${settings['noesis.explain.provider']}, noesis.explain.languageModel.id=${settings['noesis.explain.languageModel.id']}`);
	await clearNotifications();
}

/**
 * Same keyboard flow as explain.e2e.mjs: select order.mjs lines 6–12, ask a
 * question, accept the default Standard depth. With more than one native
 * model a per-explanation model step follows; its preselected default is
 * accepted (and noted). Returns once the explanation request has started.
 */
async function explain(workspace, id) {
	await ui.press('Control+P');
	await ui.waitForSelector(QI_INPUT, { state: 'visible' });
	await ui.fill(QI_INPUT, path.join(workspace, 'order.mjs'));
	await settledRows(rows => rows.some(r => /order\.mjs/.test(r.text + r.aria)));
	await ui.press('Enter');
	assert(await waitQuickInputClosed(), 'Quick open did not close');
	await waitFor('order.mjs active', async () => (await probe()).activeTab === 'order.mjs');
	// An active tab does not imply keyboard focus after quick open.
	await command('workbench.action.focusActiveEditorGroup', /focus active editor group/i);
	assert(await waitQuickInputClosed(), 'Focus editor command did not close');
	await waitFor('keyboard focus inside the active editor', () => page.evaluate(() => {
		const group = document.querySelector('.part.editor .editor-group-container.active');
		return !!group && [...group.querySelectorAll('.monaco-editor')].some(editor => editor.contains(document.activeElement));
	}));
	// Real keyboard selection, no editor/model/service API calls.
	await ui.press('Control+Home');
	await waitFor('cursor at line 1, column 1 before navigation', async () =>
		/\bLn\s+1,\s*Col\s+1\b/.test(await page.locator('#status\\.editor\\.selection').innerText()));
	for (let i = 0; i < 5; i++) { await ui.press('ArrowDown'); }
	await ui.press('Home');
	await waitFor('cursor at line 6, column 1 before selection', async () =>
		/\bLn\s+6,\s*Col\s+1\b/.test(await page.locator('#status\\.editor\\.selection').innerText()));
	for (let i = 0; i < 6; i++) { await ui.press('Shift+ArrowDown'); }
	await ui.press('Shift+End');
	const lines = fs.readFileSync(path.join(workspace, 'order.mjs'), 'utf8').split('\n');
	const selected = lines.slice(5, 12).join('\n');
	// The status bar counts Unicode code points (the sample contains an emoji).
	const selectedCount = [...selected].length;
	await waitFor('documented selection character count', async () => {
		const text = await page.locator('#status\\.editor\\.selection').innerText();
		return text.includes(selectedCount + ' selected');
	});
	await noWalkthrough();
	await watchRequest();
	await command('noesis.explain.explainSelection', /Noesis.*Explain with Noesis/i);
	await waitFor('question input', async () => (await page.locator(QI).innerText()).includes('Explain with Noesis — Question'));
	const excerpt = selected.replace(/\s+/g, ' ');
	let expectedExcerpt = '';
	for (const character of excerpt) {
		if (expectedExcerpt.length + character.length > 160) { break; }
		expectedExcerpt += character;
	}
	assert((await page.locator(QI).innerText()).includes('Selected code: ' + expectedExcerpt), 'Explain did not capture the documented selection');
	await ui.fill(QI_INPUT, 'How does this order become a paid record?');
	await ui.press('Enter');
	await waitFor('depth input', async () => (await page.locator(QI).innerText()).includes('Explain with Noesis — Depth'));
	await waitFor('Standard is the default focused depth', async () => {
		const focused = page.locator(QI + ' .monaco-list-row.focused');
		return await focused.count() === 1 && /Standard \(~5 steps\)/.test(await focused.innerText());
	});
	await ui.press('Enter'); // accept the default; do not choose a depth manually
	// The explanation has started once a model step, a dialog, a surface or a
	// notification other than model loading appears.
	const started = await waitFor('explanation started (or model step)', async () => {
		if ((await quickInputTitle())?.includes('Explain with Noesis — Model')) {
			return 'modelStep';
		}
		const p = await probe();
		if (p.quickInputVisible) {
			return false;
		}
		return (p.dialogs.length || p.surfaces.length || p.notifications.some(text => !text.includes('Loading Explain models'))) && 'started';
	}, 30000);
	if (started === 'modelStep') {
		await waitFor('"Use default model" is the focused model item', async () => {
			const focused = page.locator(QI + ' .monaco-list-row.focused');
			return await focused.count() === 1 && /Use default model/.test(await focused.innerText());
		});
		const rows = await quickInputRows();
		report.notes.push(`${id}: Explain showed the per-explanation model step (more than one native model); accepted the default. Rows: ${short(rows?.map(r => r.text))}`);
		assert(!rows?.some(row => /copilot/i.test(row.text + ' ' + row.aria)), 'A Copilot model is offered: ' + short(rows));
		await ui.press('Enter');
		assert(await waitQuickInputClosed(), 'Model step did not close');
	}
}

async function highlightedLines() {
	return page.evaluate(() => {
		const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
		const group = document.querySelector('.part.editor .editor-group-container.active');
		const editor = group && [...group.querySelectorAll('.editor-container .monaco-editor')].find(visible);
		if (!editor) { return []; }
		const highlights = [...editor.querySelectorAll('.noesis-walkthrough-highlight')].filter(visible).map(el => el.getBoundingClientRect());
		return [...new Set([...editor.querySelectorAll('.line-numbers')].filter(visible).filter(el => {
			const rect = el.getBoundingClientRect();
			const middle = rect.top + rect.height / 2;
			return highlights.some(h => middle >= h.top && middle < h.bottom);
		}).map(el => Number(el.textContent.trim())).filter(Number.isInteger))].sort((a, b) => a - b);
	});
}

// Same expected table as explain.e2e.mjs scenario a (fixtures/explain/README.md).
const expectedSteps = [
	{ file: 'order.mjs', lines: [7, 8, 9] },
	{ file: 'pricing.mjs', lines: [11, 12] },
	{ file: 'order.mjs', lines: [10, 11, 12] },
];

/** Preview, then every step against the expected table, completion and Stop. */
async function previewAndSteps(id) {
	const preview = await state('preview', 30000);
	assert(preview.surfaceText.includes('Explain the order flow'), 'Wrong preview');
	assert.equal(preview.allHighlights, 0, 'Preview must not highlight source');
	await command('noesis.walkthrough.start', /Noesis.*Start/i);
	const draft = JSON.parse(fs.readFileSync(responseFile, 'utf8'));
	for (const [index, expected] of expectedSteps.entries()) {
		await waitFor('step ' + (index + 1), async () => {
			const p = await probe();
			return p.state === 'playing' && p.stepId === 'step-' + (index + 1) &&
				p.activeTab === expected.file &&
				p.surfaceText.includes(draft.steps[index].claims[0].text);
		});
		await waitFor('exact highlighted lines ' + short(expected.lines), async () =>
			JSON.stringify(await highlightedLines()) === JSON.stringify(expected.lines));
		await page.screenshot({ path: path.join(OUT, id + '-step-' + (index + 1) + '.png') });
		await command('noesis.walkthrough.next', /Noesis.*Next/i);
	}
	await state('completed');
	await waitFor('completed removes highlights', async () => (await probe()).allHighlights === 0, 2000);
	await command('noesis.walkthrough.stop', /Noesis.*Stop/i);
	await noWalkthrough();
}

function readRecord() {
	try {
		return JSON.parse(fs.readFileSync(recordFile, 'utf8'));
	} catch {
		return undefined;
	}
}

/** Waits for the disclosure consent dialog and checks its wording (explainConsentService.ts). */
async function consentDialog(id, model) {
	const text = await waitFor('disclosure consent dialog', async () => (await probe()).dialogs.find(d => d.includes('Send code to')), 30000);
	report.consentDialogs[id] = text;
	log(`${id}: consent dialog: ${text}`);
	for (const expected of [
		`Send code to ${model.vendorDisplayName}?`,
		`Language model provider: ${model.vendorDisplayName} (vendor ${model.vendor})`,
		`Provided by extension: ${model.extensionId}`,
		`Model: ${model.label} (${model.id})`,
		'The extension decides where the code is sent; treat it as remote.',
		'order.mjs, lines',
		'Secret redaction is best effort',
	]) {
		assert(text.includes(expected), `Consent dialog lacks "${expected}": ${text}`);
	}
	const buttons = await page.evaluate(() => {
		const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
		const box = [...document.querySelectorAll('.monaco-dialog-box')].filter(visible).find(el => el.textContent.includes('Send code to'));
		return box ? [...box.querySelectorAll('.monaco-button')].filter(visible).map(b => (b.innerText || '').replace(/\s+/g, ' ').trim()) : [];
	});
	for (const label of ['Send once', 'Always for this workspace', 'Cancel']) {
		assert(buttons.includes(label), `Consent dialog lacks the "${label}" button: ${short(buttons)}`);
	}
}

async function clickConsentButton(label) {
	const box = page.locator('.monaco-dialog-box').filter({ hasText: 'Send code to' }).first();
	await ui.clickLocator(box.locator('.monaco-button').filter({ hasText: new RegExp('^\\s*' + label + '\\s*$') }).first(), { timeout: 5000 });
	await waitFor('consent dialog closed', async () => !(await probe()).dialogs.some(d => d.includes('Send code to')), 5000);
}

/** g. In-process `noesis-fixture` vendor (registered while fixture.responseFile is set). */
async function fixtureVendorScenario(workspace, settingsFile) {
	await selectExplainModel('g', FIXTURE_MODEL, settingsFile);
	await explain(workspace, 'g');
	await previewAndSteps('g');
	assert.equal((await observation()).consent, false, 'The local noesis-fixture model unexpectedly requested consent');
}

/** h. Extension vendor; consent denied: nothing reaches the provider. */
async function consentDeniedScenario(workspace, settingsFile) {
	await selectExplainModel('h', E2E_MODEL, settingsFile);
	const listed = readRecord();
	assert(listed?.activated && listed.providerRegistered, 'The test extension did not activate or register its provider: ' + short(listed));
	await explain(workspace, 'h');
	await consentDialog('h', E2E_MODEL);
	await clickConsentButton('Cancel');
	const denied = 'Explanation cancelled. No source was sent to the provider.';
	await waitFor('notification: ' + denied, async () => (await probe()).notifications.some(text => text.includes(denied)));
	// Observe beyond the denial, rather than passing on initial absence.
	await delay(1000);
	await noWalkthrough();
	assert.equal((await observation()).walkthrough, false, 'A walkthrough appeared after consent was denied');
	const record = readRecord();
	report.records.h = record;
	assert(record, 'Missing extension record ' + recordFile);
	assert.equal(record.requests, 0, 'The provider received a request although consent was denied');
}

/** i. Extension vendor; consent accepted: data parts are dropped, the walkthrough is correct. */
async function consentAcceptedScenario(workspace, settingsFile) {
	await selectExplainModel('i', E2E_MODEL, settingsFile);
	await explain(workspace, 'i');
	await consentDialog('i', E2E_MODEL);
	await clickConsentButton('Send once');
	await previewAndSteps('i');
	assert.equal((await observation()).consent, true, 'The consent dialog was not observed');
	const record = await waitFor('extension record shows the completed request', () => {
		const value = readRecord();
		return value?.requestsCompleted === 1 && value;
	}, 5000);
	report.records.i = record;
	assert.equal(record.requests, 1, 'Expected exactly one provider request');
	assert.equal(record.lastRequest.modelId, 'explain');
	assert.equal(record.lastRequest.messageCount, 2, 'Expected one system and one user message');
	assert.deepEqual(record.lastRequest.roles, ['system', 'user']);
	assert.deepEqual(record.lastRequest.contentPartKinds, [['text'], ['text']], 'Expected text-only messages');
	assert.equal(record.lastRequest.toolsOffered, false, 'Tools were offered to the provider');
	assert(record.textPartsSent >= 2, 'Expected several streamed text parts');
	assert.equal(record.dataPartsSent, 2, 'The provider did not stream its data parts');
	assert.equal(record.cancellationObserved, false);
	assert.deepEqual(record.errors, []);
}

/** The cancellable "Explain with Noesis" progress notification (toast, else the notification center). */
async function cancelExplainNotification(id) {
	const cancel = /^\s*Cancel\s*$/;
	const toast = page.locator('.notifications-toasts .notification-toast').filter({ hasText: 'Explain with Noesis' });
	if (await toast.count() && await toast.first().isVisible()) {
		await ui.clickLocator(toast.first().locator('.monaco-button').filter({ hasText: cancel }).first(), { timeout: 5000 });
		report.notes.push(`${id}: cancelled through the progress notification toast`);
		return;
	}
	await command('notifications.showList', /notifications.*show notifications|show notifications/i);
	const item = page.locator('.notifications-center .notification-list-item').filter({ hasText: 'Explain with Noesis' });
	await ui.clickLocator(item.first().locator('.monaco-button').filter({ hasText: cancel }).first(), { timeout: 5000 });
	report.notes.push(`${id}: cancelled through the notification center`);
}

const ERROR_NOTIFICATION = /fail|could not|not a valid|did not respond|exceeded|no walkthrough|choose another model|not available|unexpected/i;

/** j. Hanging extension model; the user cancels the in-progress Explain notification. */
async function cancellationScenario(workspace, settingsFile) {
	await selectExplainModel('j', E2E_MODEL, settingsFile);
	await explain(workspace, 'j');
	await consentDialog('j', E2E_MODEL);
	await clickConsentButton('Send once');
	await waitFor('the provider received the request', () => readRecord()?.requests === 1, 15000);
	await waitFor('"Explain with Noesis" progress notification', async () => (await probe()).notifications.some(text => text.includes('Explain with Noesis')), 5000);
	await cancelExplainNotification('j');
	const record = await waitFor('the provider observed cancellation', () => {
		const value = readRecord();
		return value?.cancellationObserved === true && value;
	}, 10000);
	await waitFor('progress notification gone', async () => !(await probe()).notifications.some(text => text.includes('Explain with Noesis')), 5000);
	// Observe a further second: no late preview, highlight or error.
	await delay(1000);
	await noWalkthrough();
	assert.equal((await observation()).walkthrough, false, 'A walkthrough appeared after cancellation');
	const notifications = (await probe()).notifications;
	assert(!notifications.some(text => ERROR_NOTIFICATION.test(text)), 'An error notification appeared after cancellation: ' + short(notifications));
	report.records.j = readRecord() ?? record;
	assert.equal(report.records.j.requests, 1, 'Expected exactly one provider request');
	assert.equal(report.records.j.hangTimedOut, false, 'The provider hang timed out instead of being cancelled');
	assert.equal(report.records.j.requestsCompleted, 0);
}

/** Wait for the process group, not just scripts/code.sh, before integrity checks. */
async function stopApp() {
	if (browser) {
		await browser.close().catch(error => log('CDP disconnect: ' + error.message));
		browser = undefined;
	}
	page = undefined;
	if (!app?.pgid) { return; }
	killGroup(app.pgid, 'SIGTERM');
	for (let i = 0; i < 25 && processGroupAlive(app.pgid); i++) { await delay(200); }
	if (processGroupAlive(app.pgid)) { killGroup(app.pgid, 'SIGKILL'); }
	for (let i = 0; i < 25 && processGroupAlive(app.pgid); i++) { await delay(200); }
	assert(!processGroupAlive(app.pgid), 'App process group survived shutdown');
	app = undefined;
}

function finish() {
	for (const [id, name] of Object.entries(names)) {
		if (!report.scenarios.some(s => s.id === id)) {
			report.scenarios.push({ id, name, status: 'FAIL', error: 'not run' });
		}
	}
	report.scenarios.sort((a, b) => a.id.localeCompare(b.id));
	fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, '\t'));
	log('\n================ SUMMARY ================');
	for (const s of report.scenarios) { log(s.status + '  ' + s.id + '. ' + s.name + (s.error ? '\n    ' + s.error : '')); }
	log('Report and logs: ' + OUT);
	return report.harnessErrors.length || report.scenarios.some(s => s.status !== 'PASS') ? 1 : 0;
}

async function scenario(id, fn) {
	try {
		await fn();
		report.scenarios.push({ id, name: names[id], status: 'PASS' });
	} catch (error) {
		report.scenarios.push({ id, name: names[id], status: 'FAIL', error: String(error.stack ?? error) });
		if (page && !page.isClosed()) {
			await page.screenshot({ path: path.join(OUT, id + '-FAIL.png'), timeout: 5000 }).catch(() => {});
			const p = await probe().catch(() => undefined);
			if (p) {
				report.notes.push(`${id} failure state: ${short({ state: p.state, dialogs: p.dialogs, notifications: p.notifications, quickInputVisible: p.quickInputVisible, activeTab: p.activeTab })}`);
			}
		}
		if (recordFile && !report.records[id]) {
			report.records[id] = readRecord() ?? null;
		}
	}
}

// A stuck Playwright/launch/cleanup call cannot leave the app running indefinitely.
function abort(reason, code) {
	if (app?.pgid) { killGroup(app.pgid, 'SIGKILL'); }
	report.harnessErrors.push(reason);
	finish();
	process.exit(code);
}
process.on('SIGINT', () => abort('interrupted', 130));
process.on('SIGTERM', () => abort('terminated', 143));
// Four launches (g–j) at 180 s each, plus 60 s for shutdown, the integrity check and the report.
const SCENARIO_MS = 180000;
const WATCHDOG_MS = 4 * SCENARIO_MS + 60000;
const watchdog = setTimeout(() => abort(`${WATCHDOG_MS / 1000} second run deadline exceeded`, 1), WATCHDOG_MS);

const workspaces = [];
const launchedGroups = [];
const sample = path.resolve(HERE, '../fixtures/walkthrough-sample');
const fixtures = path.resolve(HERE, '../fixtures/explain');
const EXTENSION_DIR = path.resolve(HERE, '../fixtures/native/lm-vendor-extension');
let sourceBefore;
try {
	for (const file of [
		...['order.mjs', 'pricing.mjs', 'fulfillment.py'].map(name => path.join(sample, name)),
		path.join(fixtures, 'order-flow.draft.json'),
		path.join(EXTENSION_DIR, 'package.json'),
		path.join(EXTENSION_DIR, 'extension.js'),
	]) {
		assert(fs.statSync(file, { throwIfNoEntry: false })?.isFile(), 'Missing required fixture file in the harness checkout: ' + file);
	}
	sourceBefore = hashTree(sample);
	const chromium = await loadChromium();
	const draft = path.resolve(fixtures, 'order-flow.draft.json');
	for (const [id, launch, run] of [
		// The fixture vendor only exists while fixture.responseFile is set; the provider starts as `none`.
		['g', { explainSettings: { 'noesis.explain.fixture.responseFile': draft } }, fixtureVendorScenario],
		// No fixture file: the test extension's model is the only native model.
		['h', { explainSettings: {}, extension: { mode: 'answer' } }, consentDeniedScenario],
		['i', { explainSettings: {}, extension: { mode: 'answer' } }, consentAcceptedScenario],
		['j', { explainSettings: {}, extension: { mode: 'hang' } }, cancellationScenario],
	]) {
		deadline = Date.now() + SCENARIO_MS;
		await scenario(id, async () => {
			tmpRoot = path.join(root, id);
			const workspace = path.join(tmpRoot, 'workspace');
			fs.cpSync(sample, workspace, { recursive: true });
			workspaces.push({ id, workspace, before: hashTree(workspace) });
			responseFile = draft;
			recordFile = launch.extension ? path.join(OUT, id + '-lm-record.json') : undefined;
			if (recordFile) {
				fs.rmSync(recordFile, { force: true });
			}
			report.launch = { scenario: id, log: path.join(OUT, id + '-launch.log') };
			report.launches.push(report.launch);
			await launchApp(workspace, chromium, launch);
			const settingsFile = path.join(tmpRoot, 'portable/user-data/User/settings.json');
			await dismissFirstRunNoise();
			await run(workspace, settingsFile);
		});
		await stopApp();
		recordFile = undefined;
	}
} catch (error) {
	log('HARNESS ERROR: ' + String(error.message ?? error));
	report.harnessErrors.push(String(error.stack ?? error));
} finally {
	await stopApp().catch(error => report.harnessErrors.push(String(error)));
	deadline = Infinity;
	await scenario('k', async () => {
		assert(launchedGroups.every(pgid => !processGroupAlive(pgid)), 'Integrity requires every app process group to have exited');
		assert.equal(workspaces.length, 4, 'All four workspaces must have been exercised');
		assert(sourceBefore, 'Original workspace was not hashed');
		report.integrity = { sourceBefore, sourceAfter: hashTree(sample), copies: [] };
		assert.deepEqual(diffTrees(sourceBefore, report.integrity.sourceAfter), { added: [], removed: [], changed: [] }, 'The sample changed');
		for (const { id, workspace, before } of workspaces) {
			const after = hashTree(workspace);
			report.integrity.copies.push({ scenario: id, workspace, before, after });
			assert.deepEqual(diffTrees(before, after), { added: [], removed: [], changed: [] }, workspace);
			assert.deepEqual(diffTrees(contentOnly(sourceBefore), contentOnly(after)), { added: [], removed: [], changed: [] }, workspace + ' differs from the sample');
		}
	});
	clearTimeout(watchdog);
}
const exitCode = finish();
if (opts['keep-temp']) {
	log('Temporary profiles and workspace copies: ' + root);
} else {
	fs.rmSync(root, { recursive: true, force: true });
}
process.exitCode = exitCode;
