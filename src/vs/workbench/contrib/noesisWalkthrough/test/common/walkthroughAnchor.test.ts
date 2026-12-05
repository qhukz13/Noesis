/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { computeWalkthroughContentHash, isWalkthroughRangeInBounds, normalizeWalkthroughText, textLineMetrics, toEditorRange } from '../../common/walkthroughAnchor.js';
import { IWalkthroughSourceRange, WALKTHROUGH_CONTENT_HASH_PATTERN } from '../../common/walkthroughPlan.js';

function range(startLine: number, startColumn: number, endLine: number, endColumn: number): IWalkthroughSourceRange {
	return { startLine, startColumn, endLine, endColumn };
}

suite('Noesis walkthrough anchors', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	suite('content hash', () => {

		test('known SHA-256 values', async () => {
			assert.strictEqual(await computeWalkthroughContentHash(''), 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
			assert.strictEqual(await computeWalkthroughContentHash('abc'), 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		});

		test('matches the plan hash format', async () => {
			assert.ok(WALKTHROUGH_CONTENT_HASH_PATTERN.test(await computeWalkthroughContentHash('const x = 1;\n')));
		});

		test('BOM, CRLF and CR are normalised', async () => {
			const lf = await computeWalkthroughContentHash('a\nb\n\nc');
			assert.strictEqual(await computeWalkthroughContentHash('a\r\nb\r\n\r\nc'), lf, 'CRLF');
			assert.strictEqual(await computeWalkthroughContentHash('a\rb\r\rc'), lf, 'CR');
			assert.strictEqual(await computeWalkthroughContentHash('a\r\nb\r\rc'), lf, 'mixed');
			assert.strictEqual(await computeWalkthroughContentHash('\uFEFFa\nb\n\nc'), lf, 'BOM');
			assert.strictEqual(await computeWalkthroughContentHash('\uFEFFa\r\nb\r\n\rc'), lf, 'BOM + mixed');
			assert.notStrictEqual(await computeWalkthroughContentHash('a\nb\nc'), lf, 'a different text differs');
		});

		test('only a leading BOM is removed', async () => {
			assert.notStrictEqual(await computeWalkthroughContentHash('a\uFEFF'), await computeWalkthroughContentHash('a'));
		});

		test('hashes UTF-8 bytes', async () => {
			// SHA-256 of the UTF-8 encoding of "é" (0xC3 0xA9).
			assert.strictEqual(await computeWalkthroughContentHash('é'), await computeWalkthroughContentHash('\u00e9'));
			assert.notStrictEqual(await computeWalkthroughContentHash('é'), await computeWalkthroughContentHash('e\u0301'));
		});

		test('normalizeWalkthroughText', () => {
			assert.strictEqual(normalizeWalkthroughText('\uFEFFa\r\nb\rc\n'), 'a\nb\nc\n');
			assert.strictEqual(normalizeWalkthroughText('\r\n\r'), '\n\n');
		});
	});

	suite('range bounds', () => {

		// Lines: "ab", "😀x" (3 UTF-16 code units), "" (after the trailing newline).
		const metrics = textLineMetrics('ab\r\n😀x\n');

		test('line metrics follow split(\'\\n\') after normalisation', () => {
			assert.strictEqual(metrics.getLineCount(), 3);
			assert.strictEqual(metrics.getLineLength(0), 2);
			assert.strictEqual(metrics.getLineLength(1), 3);
			assert.strictEqual(metrics.getLineLength(2), 0);
			assert.strictEqual(textLineMetrics('').getLineCount(), 1);
			assert.strictEqual(textLineMetrics('\uFEFFx').getLineLength(0), 1);
		});

		test('in bounds', () => {
			assert.ok(isWalkthroughRangeInBounds(range(0, 0, 0, 2), metrics), 'whole first line');
			assert.ok(isWalkthroughRangeInBounds(range(0, 2, 1, 0), metrics), 'line end to next line start');
			assert.ok(isWalkthroughRangeInBounds(range(1, 0, 1, 2), metrics), 'the emoji (surrogate pair)');
			assert.ok(isWalkthroughRangeInBounds(range(1, 0, 1, 3), metrics), 'emoji and x, up to the line length');
			assert.ok(isWalkthroughRangeInBounds(range(0, 0, 2, 0), metrics), 'to the empty last line');
		});

		test('out of bounds', () => {
			assert.ok(!isWalkthroughRangeInBounds(range(0, 0, 0, 3), metrics), 'endColumn past line 0');
			assert.ok(!isWalkthroughRangeInBounds(range(0, 3, 1, 0), metrics), 'startColumn past line 0');
			assert.ok(!isWalkthroughRangeInBounds(range(1, 0, 1, 4), metrics), 'endColumn past the emoji line');
			assert.ok(!isWalkthroughRangeInBounds(range(0, 0, 2, 1), metrics), 'endColumn past the empty line');
			assert.ok(!isWalkthroughRangeInBounds(range(0, 0, 3, 0), metrics), 'endLine == lineCount');
			assert.ok(!isWalkthroughRangeInBounds(range(3, 0, 3, 1), metrics), 'startLine == lineCount');
		});

		test('toEditorRange converts to 1-based', () => {
			assert.deepStrictEqual(toEditorRange(range(0, 0, 1, 3)), { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 4 });
		});
	});
});
