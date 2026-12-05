/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Bounded workspace context disclosed to an explanation model (types only).
 *
 * The context is produced by trusted code (V2-02 collector) from one consistent
 * read of each document. It is the ONLY source the model sees, and the compiler
 * maps model output back against exactly this object: a draft step citing
 * `F2` lines 10-14 is resolved against `files[1]`, never against a re-read of
 * the file.
 *
 * Environment independent: no browser or node imports.
 */

import { URI } from '../../../../base/common/uri.js';

/** Pattern of a context file id: `F` followed by a positive decimal integer without leading zeros. */
export const EXPLAIN_CONTEXT_FILE_ID_PATTERN = /^F[1-9][0-9]{0,3}$/;

/** Returns the context file id of the 1-based `ordinal`, e.g. `F1`. */
export function explainContextFileId(ordinal: number): string {
	return `F${ordinal}`;
}

/**
 * One disclosed file window. Line numbers are 1-based and inclusive, in the
 * document's own numbering: the prompt shows every line of {@link text}
 * prefixed with its document line number, so the numbers the model cites are
 * directly comparable with {@link startLine}/{@link endLine}.
 *
 * Invariants (established by the collector, relied on by the compiler):
 * - `text` and `sourceText` have exactly `endLine - startLine + 1` lines
 *   (LF separated, no trailing terminator); redaction never adds or removes
 *   lines.
 * - `sourceText` and `contentHash` come from the same document version.
 */
export interface IExplainContextFile {
	/** Short stable id shown to the model: `F1`, `F2`, ... in {@link IExplainContext.files} order. */
	readonly id: string;
	/** `/`-separated path relative to {@link IExplainContext.workspaceFolder}; same rules as walkthrough `relativePath`. */
	readonly relativePath: string;
	/** First disclosed line, 1-based. */
	readonly startLine: number;
	/** Last disclosed line, 1-based inclusive. */
	readonly endLine: number;
	/** Number of lines in the whole document (for diagnostics; the window may be a part of it). */
	readonly documentLineCount: number;
	/**
	 * The exact snapshot text that was sent (after redaction, line numbers not
	 * included). Quotes are checked against this text.
	 */
	readonly text: string;
	/**
	 * The same window before redaction. NEVER sent; used only by trusted code to
	 * compute UTF-16 ranges against the real document.
	 */
	readonly sourceText: string;
	/**
	 * `sha256:<hex>` of the whole document in the walkthrough hash
	 * normalisation (BOM removed, CRLF/CR to LF), from the version `sourceText`
	 * was taken from. Becomes the walkthrough `snapshot.contentHash`.
	 */
	readonly contentHash: string;
	/** UTF-8 byte count of {@link text} (what was disclosed). */
	readonly bytes: number;
	/** Number of redactions applied to this window (0 if none). */
	readonly redactions: number;
	/** True if the window is narrower than the document because of a budget. */
	readonly truncated: boolean;
}

/** Why a candidate file was not disclosed. */
export const enum ExplainExclusionReason {
	/** Matched a sensitive-file rule (e.g. `.env`, key files) or `files.exclude`. */
	Sensitive = 'sensitive',
	/** Binary or not valid UTF-8 text. */
	Binary = 'binary',
	/** Larger than the per-file cap and not windowable. */
	TooLarge = 'tooLarge',
	/** The depth's file or byte budget was exhausted. */
	Budget = 'budget',
	/** Outside the workspace folder, a symbolic link, or unreadable. */
	Unavailable = 'unavailable',
}

export interface IExplainContextExclusion {
	readonly reason: ExplainExclusionReason;
	/** Number of candidates excluded for this reason. */
	readonly count: number;
}

/**
 * Ordered list of disclosed files plus totals. `files[i].id` is `F{i+1}`. The
 * selection's file, if disclosed, is always `F1`.
 */
export interface IExplainContext {
	/** Workspace folder all `relativePath`s are relative to (walkthrough root `"."`). */
	readonly workspaceFolder: URI;
	readonly files: readonly IExplainContextFile[];
	/** Sum of `files[].bytes`. */
	readonly totalBytes: number;
	/** Sum of `files[].redactions`. */
	readonly totalRedactions: number;
	/** Exclusion summary, one entry per reason with a non-zero count. */
	readonly excluded: readonly IExplainContextExclusion[];
}
