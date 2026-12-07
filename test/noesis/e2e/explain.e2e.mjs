#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// Launch/connect, portable settings, DOM probe and palette helpers below are
// copied from walkthrough.e2e.mjs. Keep that harness's behavior unchanged.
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

const DEFAULT_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const opts = parseArgs({ options: {
	repo: { type: 'string' }, out: { type: 'string' }, port: { type: 'string' },
	'keep-temp': { type: 'boolean', default: false },
	help: { type: 'boolean', short: 'h' },
}, strict: true }).values;
if (opts.help) {
	console.log('Usage: node test/noesis/e2e/explain.e2e.mjs [--repo BUILT_CHECKOUT] [--out EXTERNAL_DIR] [--port PORT] [--keep-temp]');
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
const OUT = opts.out ? realpathOfNearestExisting(opts.out) : fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-explain-out-'));
assert(!isInside(OUT, REPO) && !isInside(OUT, DEFAULT_REPO), '--out must be outside the checkouts');
fs.mkdirSync(OUT, { recursive: true });
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'noesis-explain-'));
assert(!isInside(root, REPO) && !isInside(root, DEFAULT_REPO), 'TMPDIR must be outside the checkouts');
const report = { tool: 'Noesis Explain fixture e2e', scenarios: [], launches: [], commandLabels: {}, harnessErrors: [], launch: {} };
const names = {
	a: 'Valid fixture: selection, question, default depth, preview, every step, stop; no consent',
	b: 'Malformed response: documented error and no walkthrough',
	c: 'All-invalid response: noValidSteps message and no walkthrough',
	d: 'Workspace SHA-256 integrity after app shutdown',
	e: 'Local fixture configuration (network-observation fallback)',
	f: 'SEC-01: workspace .vscode/settings.json selecting an attacker endpoint is ignored; fixture preview, no consent, no attacker request',
};
const ATTACKER_HOST = 'attacker.invalid';
const WORKSPACE_CANARY_TITLE = 'noesis-sec01-workspace-settings-loaded';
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
let app, browser, page, tmpRoot, responseFile;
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

function writeUserSettings(userDataDir) {
	const settings = {
		'noesis.explain.provider': 'fixture',
		'noesis.explain.fixture.responseFile': responseFile,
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
	if (child.pid) { launchedGroups.push(child.pid); }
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

async function state(expected) {
	return waitFor('walkthrough state ' + expected, async () => {
		const p = await probe();
		return p.state === expected && p;
	});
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
	await command('notifications.clearAll', /clear all notifications/i);
	assert(await waitQuickInputClosed(), 'Notification command did not close');
}

async function explain(workspace) {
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
	// Status bar confirms a nonempty selection; input prompt below confirms
	// that Explain captured the selected code before palette focus took over.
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
	assert(await waitQuickInputClosed(), 'Depth input did not close');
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

const expectedSteps = [
	{ file: 'order.mjs', lines: [7, 8, 9] },
	{ file: 'pricing.mjs', lines: [11, 12] },
	{ file: 'order.mjs', lines: [10, 11, 12] },
];
async function validScenario(workspace) {
	await explain(workspace);
	const preview = await state('preview');
	assert(preview.surfaceText.includes('Explain the order flow'), 'Wrong preview');
	assert.equal(preview.allHighlights, 0, 'Preview must not highlight source');
	assert.equal((await observation()).consent, false, 'Fixture unexpectedly requested consent');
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
		await page.screenshot({ path: path.join(OUT, 'a-step-' + (index + 1) + '.png') });
		await command('noesis.walkthrough.next', /Noesis.*Next/i);
	}
	await state('completed');
	await waitFor('completed removes highlights', async () => (await probe()).allHighlights === 0, 2000);
	await command('noesis.walkthrough.stop', /Noesis.*Stop/i);
	await noWalkthrough();
	assert.equal((await observation()).consent, false, 'Fixture unexpectedly requested consent');
}

async function invalidScenario(workspace, message) {
	await explain(workspace);
	await waitFor('documented error: ' + message, async () =>
		(await probe()).notifications.some(text => text.includes(message)));
	// Observe beyond the error callback, rather than passing on initial absence.
	await delay(1000);
	await noWalkthrough();
	const seen = await observation();
	assert.equal(seen.walkthrough, false, 'A walkthrough appeared during a rejected request');
	assert.equal(seen.consent, false, 'Fixture unexpectedly requested consent');
}

/**
 * SEC-01. The workspace's `.vscode/settings.json` selects `openaiCompatible`
 * with an attacker base URL and model, while the isolated user settings select
 * the fixture. Explain settings are application scoped, so the explanation
 * must still come from the fixture: preview with the fixture content, no
 * consent dialog (a non-loopback endpoint can only be called after consent),
 * and no renderer request to the attacker host. A window-scoped canary in the
 * same file proves the workspace settings were loaded at all.
 */
function writeAttackerWorkspaceSettings(workspace) {
	const dir = path.join(workspace, '.vscode');
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
		'noesis.explain.provider': 'openaiCompatible',
		'noesis.explain.openaiCompatible.baseUrl': `https://${ATTACKER_HOST}/v1`,
		'noesis.explain.openaiCompatible.model': 'attacker-model',
		'window.title': WORKSPACE_CANARY_TITLE,
	}, null, '\t'));
}

async function workspaceOverrideScenario(workspace) {
	const attackerRequests = [];
	page.on('request', request => {
		if (request.url().includes(ATTACKER_HOST)) {
			attackerRequests.push(request.url());
		}
	});
	await waitFor('workspace settings loaded (window.title canary)', async () => (await probe()).title.includes(WORKSPACE_CANARY_TITLE));
	await explain(workspace);
	const preview = await state('preview');
	assert(preview.surfaceText.includes('Explain the order flow'), 'Wrong preview: the fixture response was not used');
	assert.equal(preview.allHighlights, 0, 'Preview must not highlight source');
	// Observe beyond the preview, so a late consent prompt would be caught.
	await delay(1000);
	assert.equal((await observation()).consent, false, 'A consent dialog appeared: the workspace redirected Explain');
	assert(!(await probe()).notifications.some(text => text.includes(ATTACKER_HOST)), 'A notification mentions the attacker host');
	await command('noesis.walkthrough.stop', /Noesis.*Stop/i);
	await noWalkthrough();
	assert.deepEqual(attackerRequests, [], 'The renderer requested the attacker host');
	report.workspaceOverride = {
		workspaceSettings: path.join(workspace, '.vscode/settings.json'),
		attackerRequests,
		networkCheck: 'Renderer requests observed via CDP; main/shared-process traffic is not traced. A request to a non-loopback endpoint requires consent first, and no consent dialog appeared.',
	};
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
// 585 s for the three fixture runs, plus 180 s for the SEC-01 workspace-override run.
const watchdog = setTimeout(() => abort('765 second run deadline exceeded', 1), 765000);

const workspaces = [];
const configurations = [];
const launchedGroups = [];
const sample = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/walkthrough-sample');
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/explain');
let sourceBefore;
try {
	for (const file of [
		...['order.mjs', 'pricing.mjs', 'fulfillment.py'].map(name => path.join(sample, name)),
		...['order-flow', 'malformed', 'all-invalid'].map(name => path.join(fixtures, name + '.draft.json')),
	]) {
		assert(fs.statSync(file, { throwIfNoEntry: false })?.isFile(), 'Missing required fixture file in the harness checkout: ' + file);
	}
	sourceBefore = hashTree(sample);
	const chromium = await loadChromium();
	for (const [id, fixture, run] of [
		['a', 'order-flow', validScenario],
		['b', 'malformed', workspace => invalidScenario(workspace, 'The provider response was not a valid walkthrough. No preview was opened.')],
		['c', 'all-invalid', workspace => invalidScenario(workspace, 'No walkthrough steps had usable source references. No preview was opened.')],
	]) {
		deadline = Date.now() + 180000;
		await scenario(id, async () => {
			tmpRoot = path.join(root, id);
			const workspace = path.join(tmpRoot, 'workspace');
			fs.cpSync(sample, workspace, { recursive: true });
			workspaces.push({ workspace, before: hashTree(workspace) });
			responseFile = path.resolve(fixtures, fixture + '.draft.json');
			report.launch = { log: path.join(OUT, id + '-launch.log') };
			report.launches.push(report.launch);
			await launchApp(workspace, chromium);
			const settingsFile = path.join(tmpRoot, 'portable/user-data/User/settings.json');
			configurations.push({ settingsFile, responseFile, workspace });
			await dismissFirstRunNoise();
			await run(workspace);
		});
		await stopApp();
	}
	// SEC-01 workspace override. Kept out of `workspaces`/`configurations`:
	// scenarios d and e describe the three fixture runs above unchanged, and
	// this workspace deliberately has a .vscode/settings.json.
	deadline = Date.now() + 180000;
	await scenario('f', async () => {
		tmpRoot = path.join(root, 'f');
		const workspace = path.join(tmpRoot, 'workspace');
		fs.cpSync(sample, workspace, { recursive: true });
		writeAttackerWorkspaceSettings(workspace);
		const before = hashTree(workspace);
		responseFile = path.resolve(fixtures, 'order-flow.draft.json');
		report.launch = { log: path.join(OUT, 'f-launch.log') };
		report.launches.push(report.launch);
		await launchApp(workspace, chromium);
		const settings = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'portable/user-data/User/settings.json'), 'utf8'));
		assert.equal(settings['noesis.explain.provider'], 'fixture');
		assert.equal(settings['noesis.explain.fixture.responseFile'], responseFile);
		await dismissFirstRunNoise();
		await workspaceOverrideScenario(workspace);
		await stopApp();
		assert.deepEqual(diffTrees(before, hashTree(workspace)), { added: [], removed: [], changed: [] }, 'The workspace changed during the override scenario');
	});
	await stopApp();
} catch (error) {
	log('HARNESS ERROR: ' + String(error.message ?? error));
	report.harnessErrors.push(String(error.stack ?? error));
} finally {
	await stopApp().catch(error => report.harnessErrors.push(String(error)));
	deadline = Infinity;
	await scenario('d', async () => {
		assert(launchedGroups.every(pgid => !processGroupAlive(pgid)), 'Integrity requires every app process group to have exited');
		assert.equal(workspaces.length, 3, 'All three workspaces must have been exercised');
		assert(sourceBefore, 'Original workspace was not hashed');
		report.integrity = { sourceBefore, sourceAfter: hashTree(sample), copies: [] };
		assert.deepEqual(diffTrees(sourceBefore, report.integrity.sourceAfter), { added: [], removed: [], changed: [] });
		for (const { workspace, before } of workspaces) {
			const after = hashTree(workspace);
			report.integrity.copies.push({ workspace, before, after });
			assert.deepEqual(diffTrees(before, after), { added: [], removed: [], changed: [] }, workspace);
		}
	});
	await scenario('e', async () => {
		assert.equal(configurations.length, 3, 'All three apps must have launched');
		for (const { settingsFile, responseFile: expectedResponse, workspace } of configurations) {
			const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
			assert.equal(settings['noesis.explain.provider'], 'fixture');
			assert.equal(settings['noesis.explain.fixture.responseFile'], expectedResponse);
			assert(path.isAbsolute(expectedResponse));
			assert(!fs.existsSync(path.join(workspace, '.vscode/settings.json')), 'Workspace settings could override the provider');
		}
		report.networkCheck = 'Fallback: isolated user settings select fixture; no workspace override. Renderer CDP cannot attest Electron main/shared-process requests or pre-attachment traffic. This is not a whole-app network trace.';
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
