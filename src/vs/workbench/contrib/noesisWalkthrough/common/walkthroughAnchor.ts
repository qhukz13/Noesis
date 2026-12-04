/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Pure anchor helpers: content hashing and range bounds. Environment
 * independent; SHA-256 uses `globalThis.crypto.subtle`, which exists in the
 * renderer and in Node.
 */

import { IRange } from '../../../../editor/common/core/range.js';
import { IWalkthroughSourceRange, WALKTHROUGH_CONTENT_HASH_PREFIX } from './walkthroughPlan.js';

/** Removes a leading BOM and normalises CRLF and CR line breaks to LF. */
export function normalizeWalkthroughText(text: string): string {
	if (text.charCodeAt(0) === 0xFEFF) {
		text = text.substring(1);
	}
	return text.replace(/\r\n?/g, '\n');
}

/**
 * Computes the `contentHash` of a document text: `sha256:` + lowercase hex
 * SHA-256 of the UTF-8 bytes of the normalised text.
 */
export async function computeWalkthroughContentHash(text: string): Promise<string> {
	const bytes = new TextEncoder().encode(normalizeWalkthroughText(text));
	const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
	const view = new Uint8Array(digest);
	let hex = '';
	for (let i = 0; i < view.length; i++) {
		hex += view[i].toString(16).padStart(2, '0');
	}
	return WALKTHROUGH_CONTENT_HASH_PREFIX + hex;
}

/** Minimal line metrics of a document, implemented by text models and by {@link textLineMetrics}. */
export interface IWalkthroughLineMetrics {
	/** Number of lines (`text.split('\n').length` after normalisation). */
	getLineCount(): number;
	/** Length in UTF-16 code units of the zero-based line `line`, without line break. */
	getLineLength(line: number): number;
}

/** Line metrics of a plain text, counted after {@link normalizeWalkthroughText}. */
export function textLineMetrics(text: string): IWalkthroughLineMetrics {
	const lines = normalizeWalkthroughText(text).split('\n');
	return {
		getLineCount: () => lines.length,
		getLineLength: line => lines[line].length,
	};
}

/**
 * Whether the zero-based, end-exclusive `range` lies within the document:
 * `startLine < lineCount`, `endLine < lineCount`,
 * `startColumn <= length(startLine)` and `endColumn <= length(endLine)`.
 */
export function isWalkthroughRangeInBounds(range: IWalkthroughSourceRange, metrics: IWalkthroughLineMetrics): boolean {
	const lineCount = metrics.getLineCount();
	if (range.startLine >= lineCount || range.endLine >= lineCount) {
		return false;
	}
	return range.startColumn <= metrics.getLineLength(range.startLine)
		&& range.endColumn <= metrics.getLineLength(range.endLine);
}

/** Converts a zero-based plan range to a 1-based editor range. */
export function toEditorRange(range: IWalkthroughSourceRange): IRange {
	return {
		startLineNumber: range.startLine + 1,
		startColumn: range.startColumn + 1,
		endLineNumber: range.endLine + 1,
		endColumn: range.endColumn + 1,
	};
}
