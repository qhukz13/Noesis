// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, mkdtempSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, 'fixtures/walkthrough-sample');
const plans = path.join(root, '.noesis/walkthroughs');
const expected = JSON.parse(readFileSync(path.join(here, 'expected.json'), 'utf8'));
const maxSource = 2 * 1024 * 1024;

/** Independent verifier: deliberately does not import the anchor CLI or src/. */
function validate(raw) {
	const fail = code => { throw new Error(code); };
	const check = (condition, code = 'schema') => { if (!condition) { fail(code); } };
	const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
	const str = value => { check(typeof value === 'string'); check(value.length <= 4000, 'limit-exceeded'); };
	const array = (value, max = Infinity) => { check(Array.isArray(value)); check(value.length <= max, 'limit-exceeded'); };
	const strings = (value, max) => { array(value, max); value.forEach(str); };
	const ref = value => {
		check(object(value)); str(value.workspaceRootId); str(value.relativePath);
		check(value.relativePath.length > 0 && !/[\\:\x00-\x1f]/u.test(value.relativePath) &&
			value.relativePath.split('/').every(part => part && part !== '.' && part !== '..'), 'forbidden-path');
		check(object(value.snapshot) && value.snapshot.kind === 'buffer');
		check(typeof value.snapshot.contentHash === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value.snapshot.contentHash));
		check(object(value.range), 'invalid-range');
		const { startLine: sl, startColumn: sc, endLine: el, endColumn: ec } = value.range;
		check([sl, sc, el, ec].every(n => Number.isSafeInteger(n) && n >= 0) && (el > sl || (el === sl && ec > sc)), 'invalid-range');
	};
	check(Buffer.byteLength(raw, 'utf8') <= 256 * 1024, 'limit-exceeded');
	let plan;
	try { plan = JSON.parse(raw); } catch { fail('parse-error'); }
	check(object(plan));
	check(Number.isInteger(plan.schemaVersion));
	check(plan.schemaVersion === 1, 'unsupported-version');
	str(plan.id); str(plan.title); str(plan.entryStepId);
	check(Number.isSafeInteger(plan.revision) && plan.revision >= 1);
	array(plan.scope, 32); plan.scope.forEach(ref); strings(plan.coverageGaps, 32);
	array(plan.steps, 50); check(plan.steps.length >= 1, 'limit-exceeded');
	for (const step of plan.steps) {
		check(object(step)); str(step.id); str(step.title); ref(step.primary);
		array(step.claims, 8); array(step.related); strings(step.requires);
		if (step.next !== undefined) { str(step.next); }
		for (const claim of step.claims) {
			check(object(claim)); str(claim.text);
			check(['source-observation', 'documented-intent', 'inference'].includes(claim.basis));
			array(claim.evidence); claim.evidence.forEach(ref); strings(claim.limitations);
		}
		step.related.forEach(ref);
		check(stepRefs(step).length <= 16, 'limit-exceeded');
	}
	const ids = new Map(plan.steps.map(step => [step.id, step]));
	check(ids.size === plan.steps.length, 'duplicate-id');
	check(ids.has(plan.entryStepId), 'missing-target');
	for (const step of plan.steps) {
		check((step.next === undefined || ids.has(step.next)) && step.requires.every(id => ids.has(id)), 'missing-target');
	}
	// Detect prerequisite cycles separately, including disconnected components.
	const visiting = new Set(); const visited = new Set();
	const visit = id => {
		check(!visiting.has(id), 'cycle');
		if (visited.has(id)) { return; }
		visiting.add(id); ids.get(id).requires.forEach(visit); visiting.delete(id); visited.add(id);
	};
	ids.forEach(step => visit(step.id));
	// Check next cycles anywhere, then reachability from the declared entry.
	for (const first of ids.keys()) {
		const seen = new Set();
		for (let id = first; id !== undefined; id = ids.get(id).next) {
			check(!seen.has(id), 'cycle'); seen.add(id);
		}
	}
	const order = [];
	for (let id = plan.entryStepId; id !== undefined; id = ids.get(id).next) { order.push(id); }
	check(order.length === plan.steps.length, 'unreachable-step');
	for (const step of plan.steps) {
		check(step.requires.every(id => order.indexOf(id) < order.indexOf(step.id)), 'prerequisite-order');
	}
	return plan;
}

/** All anchors contributing to a step, including claim evidence and related refs. */
function stepRefs(step) { return [step.primary, ...step.related, ...step.claims.flatMap(claim => claim.evidence)]; }

/** Resolve normalized file text and UTF-16 positions without following symlinks. */
function anchor(ref, workspace = root) {
	if (ref.workspaceRootId !== '.') { return 'unknown-root'; }
	try {
		let file = workspace;
		for (const part of ref.relativePath.split('/')) {
			file = path.join(file, part);
			if (lstatSync(file).isSymbolicLink()) { return 'symlink'; }
		}
		const stat = lstatSync(file);
		if (!stat.isFile()) { return 'unreadable'; }
		if (stat.size > maxSource) { return 'too-large'; }
		const text = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
		const hash = `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
		if (hash !== ref.snapshot.contentHash) { return 'hash-mismatch'; }
		const lines = text.split('\n');
		const r = ref.range;
		if (r.startLine >= lines.length || r.endLine >= lines.length || r.startColumn > lines[r.startLine].length || r.endColumn > lines[r.endLine].length) {
			return 'range-out-of-bounds';
		}
		return 'ok';
	} catch (error) { return error.code === 'ENOENT' ? 'missing-file' : 'unreadable'; }
}

/** Return the format issue or each step's first failing anchor. */
function inspect(raw, workspace = root) {
	let plan;
	try { plan = validate(raw); } catch (error) { return { loads: false, issue: error.message }; }
	return { loads: true, steps: Object.fromEntries(plan.steps.map(step => [step.id,
		stepRefs(step).map(ref => anchor(ref, workspace)).find(status => status !== 'ok') ?? 'ok'])) };
}

const baseRaw = readFileSync(path.join(plans, 'order-flow.walkthrough.json'), 'utf8');
const base = JSON.parse(baseRaw);

test('every plan is listed, with no missing or extra expectations', () => {
	assert.deepEqual(readdirSync(plans).filter(name => name.endsWith('.walkthrough.json')).sort(), Object.keys(expected).sort());
});
for (const [name, result] of Object.entries(expected)) {
	test(name, () => {
		const raw = readFileSync(path.join(plans, name), 'utf8');
		assert.deepEqual(inspect(raw), result);
		if (result.loads) {
			const plan = validate(raw);
			assert.deepEqual(plan.scope.map(ref => anchor(ref)), plan.scope.map(() => 'ok'));
			for (const step of plan.steps) {
				const statuses = stepRefs(step).map(ref => anchor(ref));
				assert.equal(statuses.filter(status => status !== 'ok').length, result.steps[step.id] === 'ok' ? 0 : 1);
			}
		}
	});
}

// Each variant differs from the baseline in precisely one field (or insertion).
const variants = {
	'stale': plan => { plan.steps[1].primary.snapshot.contentHash = `sha256:${'0'.repeat(64)}`; },
	'missing-file': plan => { plan.steps[2].primary.relativePath = 'missing.mjs'; },
	'out-of-bounds': plan => { plan.steps[3].primary.range.endLine = 999; },
	'invalid-forbidden-path': plan => { plan.steps[0].primary.relativePath = '../outside.mjs'; },
	'invalid-cycle': plan => { plan.steps[4].next = plan.entryStepId; },
	'invalid-duplicate-id': plan => { plan.steps.push(structuredClone(plan.steps[4])); },
	'invalid-unsupported-version': plan => { plan.schemaVersion = 2; },
	'invalid-invalid-range': plan => { plan.steps[0].primary.range.startLine = -1; }
};
for (const [name, change] of Object.entries(variants)) {
	test(`${name} contains only its intentional defect`, () => {
		const copy = structuredClone(base); change(copy);
		assert.deepEqual(JSON.parse(readFileSync(path.join(plans, `${name}.walkthrough.json`), 'utf8')), copy);
	});
}
test('parse-error contains only a trailing comma', () => {
	assert.equal(readFileSync(path.join(plans, 'invalid-parse-error.walkthrough.json'), 'utf8'), `${baseRaw.slice(0, -2)},\n}\n`);
});

test('schema, graph, path, range and size boundaries are enforced', () => {
	const cases = [
		['schema', p => { p.revision = 0; }],
		['schema', p => { p.steps[0].claims[0].basis = 'guess'; }],
		['missing-target', p => { p.steps[0].next = 'absent'; }],
		['unreachable-step', p => { delete p.steps[0].next; }],
		['prerequisite-order', p => { p.steps[0].requires = ['price']; p.steps[1].requires = []; }],
		['cycle', p => { p.steps[0].requires = ['price']; }],
		['invalid-range', p => { p.steps[0].primary.range.endColumn = 0; p.steps[0].primary.range.endLine = 4; }],
		['invalid-range', p => { p.steps[0].primary.range.startColumn = 0.5; }],
		['forbidden-path', p => { p.steps[0].primary.relativePath = 'C:\\secret'; }],
		['forbidden-path', p => { p.steps[0].primary.relativePath = '/secret'; }],
		['limit-exceeded', p => { p.title = 'x'.repeat(4001); }],
		['limit-exceeded', p => { p.steps = []; }],
		['limit-exceeded', p => { p.steps = Array(51).fill(p.steps[0]); }],
		['limit-exceeded', p => { p.scope = Array(33).fill(p.scope[0]); }],
		['limit-exceeded', p => { p.coverageGaps = Array(33).fill('gap'); }],
		['limit-exceeded', p => { p.steps[0].claims = Array(9).fill(p.steps[0].claims[0]); }],
		['limit-exceeded', p => { p.steps[0].related = Array(16).fill(p.steps[0].primary); }]
	];
	for (const [issue, change] of cases) {
		const copy = structuredClone(base); change(copy);
		assert.deepEqual(inspect(JSON.stringify(copy)), { loads: false, issue });
	}
	assert.deepEqual(inspect(' '.repeat(256 * 1024 + 1)), { loads: false, issue: 'limit-exceeded' });
});

test('CLI normalization, UTF-16 columns, anchor statuses, explicit refresh and disposable demos', () => {
	const temp = mkdtempSync(path.join(tmpdir(), 'noesis-fixtures-test-'));
	try {
		const demo = path.join(temp, 'demo');
		const script = path.join(here, 'demo-workspace.sh');
		assert.equal(execFileSync('bash', [script, demo], { encoding: 'utf8' }).trim(), demo);
		assert.notEqual(spawnSync('bash', [script, demo]).status, 0);
		assert.notEqual(spawnSync('bash', [script, path.join(root, 'must-not-create')]).status, 0);
		assert.notEqual(spawnSync('bash', [script], { env: { ...process.env, TMPDIR: root } }).status, 0);
		const auto = execFileSync('bash', [script], { env: { ...process.env, TMPDIR: temp }, encoding: 'utf8' }).trim();
		assert.equal(path.dirname(auto), temp);
		assert.deepEqual(readdirSync(auto).sort(), readdirSync(root).sort());
		const cli = path.join(here, 'anchor.mjs');
		const run = args => JSON.parse(execFileSync(process.execPath, [cli, ...args], { cwd: demo, encoding: 'utf8' }));
		const original = readFileSync(path.join(demo, 'order.mjs'), 'utf8');
		const printed = run(['order.mjs', '11', '11']);
		const line = original.split('\n')[10];
		assert.equal(printed.sourceRef.range.endColumn, line.length);
		assert.notEqual(line.length, [...line].length);
		assert.equal(printed.contentHash, base.steps[2].primary.snapshot.contentHash);
		assert.equal(anchor(printed.sourceRef, demo), 'ok');
		// CRLF, bare CR and BOM normalize to the same snapshot.
		for (const eol of ['\r\n', '\r']) {
			writeFileSync(path.join(demo, 'order.mjs'), '\uFEFF' + original.replaceAll('\n', eol));
			assert.deepEqual(run(['order.mjs', '11', '11']), printed);
		}
		const ref = structuredClone(printed.sourceRef);
		ref.range.endColumn++;
		assert.equal(anchor(ref, demo), 'range-out-of-bounds');
		ref.workspaceRootId = 'other'; assert.equal(anchor(ref, demo), 'unknown-root');
		ref.workspaceRootId = '.'; ref.relativePath = 'link.mjs';
		symlinkSync(path.join(demo, 'order.mjs'), path.join(demo, 'link.mjs'));
		assert.equal(anchor(ref, demo), 'symlink');
		ref.relativePath = 'huge'; writeFileSync(path.join(demo, 'huge'), Buffer.alloc(maxSource + 1));
		assert.equal(anchor(ref, demo), 'too-large');
		ref.relativePath = '.noesis'; assert.equal(anchor(ref, demo), 'unreadable');
		for (const args of [['order.mjs', '0', '1'], ['order.mjs', '1', '999'], ['../outside'], ['link.mjs']]) {
			assert.notEqual(spawnSync(process.execPath, [cli, ...args], { cwd: demo }).status, 0);
		}
		const planFile = path.join(demo, '.noesis/walkthroughs/order-flow.walkthrough.json');
		assert.equal(readFileSync(planFile, 'utf8'), baseRaw);
		writeFileSync(path.join(demo, 'order.mjs'), `${original}\n// Demo edit\n`);
		assert.equal(inspect(readFileSync(planFile, 'utf8'), demo).steps.record, 'hash-mismatch');
		execFileSync(process.execPath, [cli, '--refresh', planFile]);
		assert.deepEqual(inspect(readFileSync(planFile, 'utf8'), demo), expected['order-flow.walkthrough.json']);
		const refreshed = JSON.parse(readFileSync(planFile, 'utf8'));
		for (const ref of [...refreshed.scope, ...refreshed.steps.flatMap(stepRefs)]) {
			if (ref.relativePath === 'order.mjs') { ref.snapshot.contentHash = printed.contentHash; }
		}
		assert.deepEqual(refreshed, base); // Refresh changes hashes only.
		const missingPlan = path.join(demo, '.noesis/walkthroughs/missing-file.walkthrough.json');
		const before = readFileSync(missingPlan, 'utf8');
		assert.notEqual(spawnSync(process.execPath, [cli, '--refresh', missingPlan]).status, 0);
		assert.equal(readFileSync(missingPlan, 'utf8'), before);
		assert.equal(readFileSync(path.join(root, 'order.mjs'), 'utf8'), original);
		assert.equal(readFileSync(path.join(plans, 'order-flow.walkthrough.json'), 'utf8'), baseRaw);
	} finally { rmSync(temp, { recursive: true, force: true }); }
});
