/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { computeWalkthroughContentHash, isWalkthroughRangeInBounds, textLineMetrics } from '../../../../noesisWalkthrough/common/walkthroughAnchor.js';
import { IWalkthroughSourceRange, WalkthroughPlanLimits } from '../../../../noesisWalkthrough/common/walkthroughPlan.js';
import { validateWalkthroughPlan } from '../../../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { ExplainIssueCode, IExplainIssue } from '../../../common/explain.js';
import { IExplainContext } from '../../../common/explainContext.js';
import { IExplainDraftPlan } from '../../../common/explainDraftPlan.js';
import { compileExplainDraftPlan, ExplainCompileResult } from '../../../common/explainPlanCompiler.js';
import { codeClaim, contextFile, contextOf, draftPlan, draftStep, evidence, inferenceClaim } from './explainCoreTestUtils.js';

const MAIN = [
	'import { helper } from \'./helper\';', // 1
	'', // 2
	'export function main(args: string[]) {', // 3
	'\tconst value = helper(args);', // 4
	'\treturn value * 2;', // 5
	'}', // 6
	'', // 7
	'   \t', // 8 (whitespace only)
	'export const apiKey = \'abcdef123\';', // 9 (redacted in the disclosed text)
	'export const name = \'main\';', // 10
].join('\n');

const HELPER = [
	'// helper module', // 1
	'export function helper(args: string[]) {', // 2
	'\treturn args.length;', // 3
	'}', // 4
].join('\n');

function compile(draft: IExplainDraftPlan, context: IExplainContext, maxSteps = 5): ExplainCompileResult {
	return compileExplainDraftPlan(draft, context, { maxSteps, planId: 'explanation-test' });
}

function codes(issues: readonly IExplainIssue[]): ExplainIssueCode[] {
	return issues.map(i => i.code);
}

/** A valid step that can be appended so a compile with a dropped item still succeeds. */
function validStep(title = 'Return value') {
	return draftStep(title, 'F1', 5, 5, [codeClaim('Doubles the value.', [evidence('F1', 5)])]);
}

suite('Noesis explain plan compiler', () => {

	let context: IExplainContext;

	setup(async () => {
		// F1 discloses lines 1-10 (all), F2 lines 2-4 of the helper.
		context = contextOf(
			await contextFile('F1', 'src/main.ts', MAIN, 1, 10),
			await contextFile('F2', 'src/helper.ts', HELPER, 2, 4),
		);
	});

	test('happy path: ids, next chain, UTF-16 ranges, hashes from the snapshot, basis mapping; output validates', async () => {
		const draft = draftPlan([
			draftStep('Entry point', 'F1', 3, 6, [
				codeClaim('main calls helper with its arguments.', [evidence('F1', 4)], 'helper(args)'),
				inferenceClaim('Probably called from a CLI.'),
			]),
			draftStep('The helper', 'F2', 2, 4, [codeClaim('Returns the argument count.', [evidence('F2', 3)], 'return   args.length;')]),
		]);
		const result = compile(draft, context);
		assert.ok(result.ok, JSON.stringify(result.issues));
		assert.deepStrictEqual(result.issues, []);

		const validated = validateWalkthroughPlan(result.planText);
		assert.ok(validated.plan, JSON.stringify(validated.issues));
		assert.deepStrictEqual(validated.plan, result.plan);
		assert.deepStrictEqual(validated.orderedSteps.map(s => s.id), ['step-1', 'step-2']);

		const plan = result.plan;
		assert.strictEqual(plan.schemaVersion, 1);
		assert.strictEqual(plan.id, 'explanation-test');
		assert.strictEqual(plan.revision, 1);
		assert.strictEqual(plan.title, 'How main works');
		assert.strictEqual(plan.entryStepId, 'step-1');
		assert.deepStrictEqual(plan.coverageGaps, ['Callers were not shown.']);
		assert.strictEqual(plan.steps[0].next, 'step-2');
		assert.strictEqual(plan.steps[1].next, undefined);

		const mainHash = await computeWalkthroughContentHash(MAIN);
		const helperHash = await computeWalkthroughContentHash(HELPER);
		const [first, second] = plan.steps;
		assert.deepStrictEqual(first.primary, {
			workspaceRootId: '.', relativePath: 'src/main.ts',
			snapshot: { kind: 'buffer', contentHash: mainHash },
			range: { startLine: 2, startColumn: 0, endLine: 5, endColumn: 1 },
		});
		assert.deepStrictEqual(first.claims[0].evidence[0].range, { startLine: 3, startColumn: 1, endLine: 3, endColumn: '\tconst value = helper(args);'.length });
		assert.strictEqual(first.claims[0].basis, 'source-observation');
		assert.strictEqual(first.claims[1].basis, 'inference');
		assert.deepStrictEqual(first.claims[1].evidence, []);
		assert.deepStrictEqual(first.claims[1].limitations, ['Only part of the code was shown.']);
		assert.strictEqual(second.primary.snapshot.contentHash, helperHash);
		assert.deepStrictEqual(second.primary.range, { startLine: 1, startColumn: 0, endLine: 3, endColumn: 1 });
		assert.deepStrictEqual(plan.scope.map(r => r.relativePath), ['src/main.ts', 'src/helper.ts']);

		// Every range lies within the real document.
		for (const step of plan.steps) {
			const doc = step.primary.relativePath === 'src/main.ts' ? MAIN : HELPER;
			assert.ok(isWalkthroughRangeInBounds(step.primary.range, textLineMetrics(doc)));
		}
	});

	test('unknownFile: a step or evidence citing a file id outside the context', () => {
		const result = compile(draftPlan([
			draftStep('Ghost', 'F3', 1, 1, [codeClaim('x', [evidence('F1', 3)])]),
			draftStep('Mixed', 'F1', 3, 3, [codeClaim('y', [evidence('F9', 1), evidence('F1', 3)])]),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.UnknownFile, ExplainIssueCode.UnknownFile]);
		assert.strictEqual(result.issues[0].path, 'steps[0]');
		assert.strictEqual(result.issues[1].path, 'steps[1].claims[0].evidence[0]');
		assert.strictEqual(result.plan.steps.length, 1);
		assert.strictEqual(result.plan.steps[0].claims[0].evidence.length, 1);
	});

	test('lineOutOfRange: lines outside the disclosed window, even if inside the document', () => {
		// F2 discloses only lines 2-4; line 1 exists in the document but was not sent.
		const result = compile(draftPlan([
			draftStep('Header', 'F2', 1, 2, [codeClaim('x', [evidence('F2', 2)])]),
			draftStep('Beyond', 'F1', 10, 11, [codeClaim('x', [evidence('F1', 10)])]),
			draftStep('Evidence', 'F2', 3, 3, [codeClaim('x', [evidence('F2', 1), evidence('F2', 3)])]),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.LineOutOfRange, ExplainIssueCode.LineOutOfRange, ExplainIssueCode.LineOutOfRange]);
		assert.strictEqual(result.plan.steps.length, 1);
		assert.strictEqual(result.plan.steps[0].primary.range.startLine, 2);
	});

	test('quoteMismatch: the quote must occur in the cited lines, after whitespace normalisation', () => {
		const result = compile(draftPlan([
			draftStep('Quotes', 'F1', 3, 6, [
				codeClaim('elsewhere', [evidence('F1', 4)], 'return value * 2;'), // on line 5, not the cited line 4 — but the step span 3-6 contains it
				codeClaim('invented', [evidence('F1', 4)], 'helper(argv)'),
				codeClaim('normalised', [evidence('F1', 4, 5)], 'helper(args);\n   return value'),
				codeClaim('other file', [evidence('F1', 4)], 'args.length'),
			]),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.QuoteMismatch, ExplainIssueCode.QuoteMismatch]);
		assert.deepStrictEqual(result.issues.map(i => i.path), ['steps[0].claims[1].quote', 'steps[0].claims[3].quote']);
		assert.deepStrictEqual(result.plan.steps[0].claims.map(c => c.text), ['elsewhere', 'normalised']);
	});

	test('quoteMismatch: a quote of redacted text matches neither the redaction marker nor the secret', () => {
		assert.ok(context.files[0].text.includes('[REDACTED]'));
		const result = compile(draftPlan([
			draftStep('Secret', 'F1', 9, 10, [
				codeClaim('marker', [evidence('F1', 9)], 'apiKey = \'[REDACTED]\''),
				codeClaim('secret', [evidence('F1', 9)], 'abcdef123'),
				codeClaim('fine', [evidence('F1', 9)], 'export const apiKey'),
			]),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.QuoteMismatch, ExplainIssueCode.QuoteMismatch]);
		assert.deepStrictEqual(result.plan.steps[0].claims.map(c => c.text), ['fine']);
	});

	test('tooManySteps: surviving steps beyond the depth maximum are dropped', () => {
		const result = compile(draftPlan([
			draftStep('Invalid', 'F7', 1, 1, [codeClaim('x', [evidence('F1', 3)])]),
			draftStep('One', 'F1', 3, 3, [codeClaim('x', [evidence('F1', 3)])]),
			draftStep('Two', 'F1', 4, 4, [codeClaim('x', [evidence('F1', 4)])]),
			draftStep('Three', 'F1', 5, 5, [codeClaim('x', [evidence('F1', 5)])]),
		]), context, 2);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.UnknownFile, ExplainIssueCode.TooManySteps]);
		assert.strictEqual(result.issues[1].path, 'steps[3]');
		assert.deepStrictEqual(result.plan.steps.map(s => s.title), ['One', 'Two']);
	});

	test('emptyTitle, emptyClaim, noClaims and noEvidence', () => {
		const result = compile(draftPlan([
			draftStep('   ', 'F1', 3, 3, [codeClaim('x', [evidence('F1', 3)])]),
			draftStep('Blank claims', 'F1', 4, 4, [codeClaim(' \n\t', [evidence('F1', 4)])]),
			draftStep('No evidence', 'F1', 3, 3, [
				codeClaim('nothing cited', []),
				codeClaim('only bad evidence', [evidence('F1', 99)]),
				inferenceClaim('inference without evidence is kept'),
			]),
			validStep('Trailing'),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [
			ExplainIssueCode.EmptyTitle,
			ExplainIssueCode.EmptyClaim,
			ExplainIssueCode.NoClaims,
			ExplainIssueCode.NoEvidence,
			ExplainIssueCode.LineOutOfRange,
			ExplainIssueCode.NoEvidence,
		]);
		assert.deepStrictEqual(result.plan.steps.map(s => s.title), ['No evidence', 'Trailing']);
		assert.deepStrictEqual(result.plan.steps[0].claims.map(c => c.basis), ['inference']);
	});

	test('emptyRange: whitespace-only citations; leading blank lines are skipped', () => {
		const result = compile(draftPlan([
			draftStep('Blank', 'F1', 7, 8, [codeClaim('x', [evidence('F1', 5)])]),
			draftStep('Blank evidence', 'F1', 9, 9, [codeClaim('x', [evidence('F1', 2), evidence('F1', 9)])]),
			draftStep('Starts blank', 'F1', 7, 9, [codeClaim('x', [evidence('F1', 9)])]),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.EmptyRange, ExplainIssueCode.EmptyRange]);
		assert.strictEqual(result.issues[1].path, 'steps[1].claims[0].evidence[0]');
		// Lines 7-9: the range starts at the first non-whitespace character (line 9).
		assert.deepStrictEqual(result.plan.steps[1].primary.range, { startLine: 8, startColumn: 0, endLine: 8, endColumn: 'export const apiKey = \'abcdef123\';'.length });
	});

	test('duplicateStep: the same file and lines as an earlier step', () => {
		const result = compile(draftPlan([
			validStep('First'),
			validStep('Again'),
			draftStep('Other file same lines', 'F2', 3, 3, [codeClaim('x', [evidence('F2', 3)])]),
		]), context);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.DuplicateStep]);
		assert.deepStrictEqual(result.plan.steps.map(s => s.title), ['First', 'Other file same lines']);
	});

	test('noValidSteps: no step survives', () => {
		const result = compile(draftPlan([
			draftStep('Ghost', 'F5', 1, 1, [codeClaim('x', [evidence('F5', 1)])]),
			draftStep('Out', 'F1', 50, 60, [codeClaim('x', [evidence('F1', 3)])]),
		]), context);
		assert.strictEqual(result.ok, false);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.UnknownFile, ExplainIssueCode.LineOutOfRange]);
	});

	test('evidence beyond the per-step reference limit is dropped and reported', () => {
		const claims = Array.from({ length: 6 }, (_, i) => codeClaim(`claim ${i}`, [evidence('F1', 3), evidence('F1', 4), evidence('F1', 5), evidence('F1', 6)]));
		const result = compile(draftPlan([draftStep('Many refs', 'F1', 3, 6, claims)]), context);
		assert.ok(result.ok);
		const step = result.plan.steps[0];
		const refs = 1 + step.claims.reduce((n, c) => n + c.evidence.length, 0);
		assert.ok(refs <= WalkthroughPlanLimits.maxRefsPerStep);
		assert.ok(codes(result.issues).includes(ExplainIssueCode.LimitExceeded));
		assert.ok(validateWalkthroughPlan(result.planText).plan);
	});

	test('a context file with malformed trusted metadata cannot be cited', async () => {
		const bad = { ...await contextFile('F1', 'src/main.ts', MAIN, 1, 10), contentHash: 'sha256:nothex' };
		const traversal = { ...await contextFile('F2', '../outside.ts', HELPER, 2, 4) };
		const result = compile(draftPlan([validStep(), draftStep('Out', 'F2', 3, 3, [codeClaim('x', [evidence('F2', 3)])])]), contextOf(bad, traversal));
		assert.strictEqual(result.ok, false);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.UnknownFile, ExplainIssueCode.UnknownFile]);
	});

	test('UTF-16 columns with astral and CJK characters', async () => {
		const doc = [
			'const s = \'😀😀\';', // 1
			'　\t中文 = \'𝒳\'; // 注释', // 2 (ideographic space + tab indent)
			'  🎉🎉', // 3
		].join('\n');
		const ctx = contextOf(await contextFile('F1', 'src/unicode.ts', doc, 1, 3));
		const result = compile(draftPlan([
			draftStep('Emoji', 'F1', 1, 1, [codeClaim('emoji', [evidence('F1', 1)], '\'😀😀\'')]),
			draftStep('CJK', 'F1', 2, 3, [codeClaim('cjk', [evidence('F1', 2)], '中文 = \'𝒳\'')]),
		]), ctx);
		assert.ok(result.ok, JSON.stringify(result.issues));
		const ranges: IWalkthroughSourceRange[] = result.plan.steps.map(s => s.primary.range);
		// Each emoji is two UTF-16 code units: 'const s = ' (10) + quote + 4 + quote + ';' = 17.
		assert.strictEqual('const s = \'😀😀\';'.length, 17);
		assert.deepStrictEqual(ranges[0], { startLine: 0, startColumn: 0, endLine: 0, endColumn: 17 });
		assert.deepStrictEqual(ranges[1], { startLine: 1, startColumn: 2, endLine: 2, endColumn: 6 });
		assert.strictEqual('  🎉🎉'.length, 6);
		assert.deepStrictEqual(result.plan.steps[1].claims[0].evidence[0].range, { startLine: 1, startColumn: 2, endLine: 1, endColumn: '　\t中文 = \'𝒳\'; // 注释'.length });
		for (const range of ranges) {
			assert.ok(isWalkthroughRangeInBounds(range, textLineMetrics(doc)));
		}
	});

	test('CRLF and BOM: lines and columns follow the walkthrough normalisation, the hash equals the walkthrough hash', async () => {
		const doc = '﻿first();\r\n\r\n  second();\r\nthird();\rfourth();';
		const ctx = contextOf(await contextFile('F1', 'src/crlf.ts', doc, 1, 5));
		assert.strictEqual(ctx.files[0].sourceText, 'first();\n\n  second();\nthird();\nfourth();');
		const result = compile(draftPlan([
			draftStep('First', 'F1', 1, 1, [codeClaim('first', [evidence('F1', 1)], 'first();')]),
			draftStep('Second', 'F1', 2, 3, [codeClaim('second', [evidence('F1', 3)], 'second();')]),
			draftStep('Fourth', 'F1', 5, 5, [codeClaim('fourth', [evidence('F1', 5)], 'fourth();')]),
		]), ctx);
		assert.ok(result.ok, JSON.stringify(result.issues));
		const hash = await computeWalkthroughContentHash(doc);
		assert.strictEqual(hash, await computeWalkthroughContentHash('first();\n\n  second();\nthird();\nfourth();'));
		for (const step of result.plan.steps) {
			assert.strictEqual(step.primary.snapshot.contentHash, hash);
			assert.ok(isWalkthroughRangeInBounds(step.primary.range, textLineMetrics(doc)));
		}
		assert.deepStrictEqual(result.plan.steps.map(s => s.primary.range), [
			{ startLine: 0, startColumn: 0, endLine: 0, endColumn: 8 }, // the BOM does not shift columns
			{ startLine: 2, startColumn: 2, endLine: 2, endColumn: 11 }, // no '\r' in the end column
			{ startLine: 4, startColumn: 0, endLine: 4, endColumn: 9 },
		]);
	});

	test('a partial window keeps document line numbers', async () => {
		const doc = Array.from({ length: 40 }, (_, i) => `line${i + 1}();`).join('\n');
		const ctx = contextOf(await contextFile('F1', 'src/long.ts', doc, 20, 25));
		const result = compile(draftPlan([
			draftStep('Middle', 'F1', 22, 23, [codeClaim('x', [evidence('F1', 23)], 'line23();')]),
			draftStep('Before window', 'F1', 19, 19, [codeClaim('x', [evidence('F1', 22)])]),
		]), ctx);
		assert.ok(result.ok);
		assert.deepStrictEqual(codes(result.issues), [ExplainIssueCode.LineOutOfRange]);
		assert.deepStrictEqual(result.plan.steps[0].primary.range, { startLine: 21, startColumn: 0, endLine: 22, endColumn: 9 });
	});

	test('deterministic for the same input', () => {
		const draft = draftPlan([validStep()]);
		const a = compile(draft, context);
		const b = compile(draft, context);
		assert.ok(a.ok && b.ok);
		assert.strictEqual(a.planText, b.planText);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
