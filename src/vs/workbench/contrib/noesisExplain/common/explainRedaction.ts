/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Best-effort secret redaction of text that is about to be disclosed to an
 * explanation model.
 *
 * Guarantees:
 * - Line preserving: the result has exactly as many `\n`-separated lines as
 *   the input; redaction only replaces characters inside a line (a PEM block
 *   is replaced line by line).
 * - Deterministic and pure: no I/O, no browser or node imports.
 *
 * It is NOT a guarantee that no secret is disclosed: it recognises private-key
 * blocks, a few common token formats and quoted `password|secret|token|api_key`
 * assignments. Sensitive files are excluded by the collector before this runs.
 */

/** Text that replaces a redacted secret. */
export const EXPLAIN_REDACTED = '[REDACTED]';

export const enum ExplainRedactionKind {
	PrivateKey = 'privateKey',
	Token = 'token',
	Assignment = 'assignment',
}

/** One redaction, by zero-based line span (inclusive) of the redacted text. */
export interface IExplainRedaction {
	readonly kind: ExplainRedactionKind;
	readonly startLine: number;
	readonly endLine: number;
}

export interface IExplainRedactedText {
	/** The redacted text; same line count as the input. */
	readonly text: string;
	/** Every redaction in line order. */
	readonly redactions: readonly IExplainRedaction[];
}

// Global so that searches can start at an offset (`lastIndex`) without copying the line.
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

/**
 * Common token formats. Each pattern is anchored on a word boundary so that
 * identifiers merely containing the prefix are not redacted.
 */
const TOKEN_PATTERNS: readonly RegExp[] = [
	// OpenAI style keys: sk-..., sk-proj-..., sk-ant-...
	/\bsk-[A-Za-z0-9_-]{20,}/g,
	// GitHub tokens: ghp_, gho_, ghu_, ghs_, ghr_ and fine-grained PATs.
	/\bgh[pousr]_[A-Za-z0-9]{20,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}/g,
	// AWS access key ids.
	/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
	// Slack tokens.
	/\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
	// Google API keys.
	/\bAIza[0-9A-Za-z_-]{35}/g,
];

/**
 * `password = "…"`, `apiKey: '…'`, `client_secret := "…"` and similar. The
 * name may carry a prefix or suffix (`DB_PASSWORD`, `tokenValue`) and a type
 * annotation (`secret: string = '…'`).
 *
 * The value is the string literal opened by the first quote after the
 * operator and closed by the same, unescaped, quote character: other quote
 * types and escaped quotes inside it (`"can't"`, `'a\'b'`) belong to the value.
 * The WHOLE value is replaced, whatever it contains.
 *
 * Implemented as a linear scanner, not one regular expression: the text is
 * untrusted and up to 2 MiB, and a backtracking pattern over arbitrary name
 * prefixes is quadratic on lines such as `'a.'.repeat(100000)`. Every scan
 * step moves forward; gaps and type annotations are bounded.
 */
const SECRET_NAME_KEYWORD = /password|passwd|secret|token|api[_-]?key/gi;

/** Longest whitespace run accepted around the operator. */
const MAX_ASSIGNMENT_GAP = 64;
/** Longest type annotation accepted between the name and `=`. */
const MAX_ASSIGNMENT_ANNOTATION = 64;

function isNameChar(code: number): boolean {
	return (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f /* _ */ || code === 0x24 /* $ */;
}

function isIdentifierStart(code: number): boolean {
	return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f;
}

function isGapChar(code: number): boolean {
	return code === 0x20 || code === 0x09 || code === 0x0b || code === 0x0c || code === 0x0d || code === 0xa0;
}

function isAnnotationChar(code: number): boolean {
	// Name characters plus `.`, `<`, `>`, `[`, `]`, `|` and space.
	return isNameChar(code) || code === 0x2e || code === 0x3c || code === 0x3e || code === 0x5b || code === 0x5d || code === 0x7c || code === 0x20;
}

function isQuote(code: number): boolean {
	return code === 0x22 /* " */ || code === 0x27 /* ' */ || code === 0x60 /* ` */;
}

/**
 * Finds the next unescaped quote of a kind at or after a position in O(1),
 * from a table built once per line and quote kind in O(line length) (built
 * lazily: only for lines with a candidate assignment and only for the quote
 * kinds actually used). A quote is escaped if an odd run of backslashes
 * precedes it.
 */
class QuoteFinder {
	private readonly _next = new Map<number, Int32Array>();

	constructor(private readonly _line: string) { }

	/** Index of the first unescaped `quote` at or after `from`, or the line length if none. */
	next(quote: number, from: number): number {
		let table = this._next.get(quote);
		if (!table) {
			const n = this._line.length;
			// Escape state left to right, then the "next" table right to left.
			const escaped = new Uint8Array(n);
			let backslashes = 0;
			for (let j = 0; j < n; j++) {
				escaped[j] = backslashes % 2;
				backslashes = this._line.charCodeAt(j) === 0x5c ? backslashes + 1 : 0;
			}
			table = new Int32Array(n + 1);
			table[n] = n;
			for (let j = n - 1; j >= 0; j--) {
				table[j] = this._line.charCodeAt(j) === quote && escaped[j] === 0 ? j : table[j + 1];
			}
			this._next.set(quote, table);
		}
		return table[Math.min(from, this._line.length)];
	}
}

/** Skips at most {@link MAX_ASSIGNMENT_GAP} whitespace characters; returns -1 if the run is longer. */
function skipGap(line: string, i: number): number {
	const limit = i + MAX_ASSIGNMENT_GAP;
	while (i < line.length && isGapChar(line.charCodeAt(i))) {
		if (i >= limit) {
			return -1;
		}
		i++;
	}
	return i;
}

/** A `[start, end)` character range of one line. */
interface IRange {
	start: number;
	end: number;
}

interface IAssignmentScan {
	/** Terminated, non-empty values, in order and non-overlapping. */
	readonly ranges: IRange[];
	/** The first value whose string is not closed on the line: it runs from `start` to the end of the line. */
	readonly open: { readonly start: number; readonly quote: number } | undefined;
}

/**
 * Returns the `[start, end)` value ranges of secret assignments in `line`, in
 * order and non-overlapping.
 */
export function findExplainSecretAssignments(line: string): { readonly start: number; readonly end: number }[] {
	return scanSecretAssignments(line, new QuoteFinder(line)).ranges;
}

function scanSecretAssignments(line: string, quotes: QuoteFinder): IAssignmentScan {
	const ranges: IRange[] = [];
	let open: IAssignmentScan['open'];
	let from = 0;
	for (; ;) {
		SECRET_NAME_KEYWORD.lastIndex = from;
		const match = SECRET_NAME_KEYWORD.exec(line);
		if (!match) {
			break;
		}
		// The rest of the name. A later keyword inside the same name would give
		// the same result, so the next search starts after the name.
		let i = match.index + match[0].length;
		while (i < line.length && isNameChar(line.charCodeAt(i))) {
			i++;
		}
		from = i;

		const value = parseAssignmentValue(line, i, quotes);
		if (value && value.end >= 0) {
			ranges.push({ start: value.start, end: value.end });
			from = value.end + 1;
		} else if (value && !open) {
			// No unescaped closing quote follows, so any later assignment lies
			// inside this string: the first open value is the outermost one.
			open = { start: value.start, quote: value.quote };
		}
	}
	return { ranges, open };
}

/**
 * Parses `['"]? gap (: annotation)? gap (:= | = | :) gap quote value quote` at `i`.
 * `end` is -1 if the string is not closed on the line.
 */
function parseAssignmentValue(line: string, i: number, quotes: QuoteFinder): { start: number; end: number; quote: number } | undefined {
	// The closing quote of a quoted key: `"api_key": "…"`.
	if (i < line.length && (line.charCodeAt(i) === 0x22 || line.charCodeAt(i) === 0x27)) {
		i++;
	}
	i = skipGap(line, i);
	if (i < 0 || i >= line.length) {
		return undefined;
	}

	// A type annotation, `name: Type = "…"`, is skipped if an operator follows it.
	if (line.charCodeAt(i) === 0x3a /* : */ && line.charCodeAt(i + 1) !== 0x3d /* = */) {
		let j = skipGap(line, i + 1);
		if (j >= 0 && j < line.length && isIdentifierStart(line.charCodeAt(j))) {
			const limit = j + MAX_ASSIGNMENT_ANNOTATION;
			while (j < line.length && j < limit && isAnnotationChar(line.charCodeAt(j))) {
				j++;
			}
			const op = line.charCodeAt(j);
			if (op === 0x3d /* = */ || op === 0x3a /* : */) {
				i = j;
			}
		}
	}

	if (line.charCodeAt(i) === 0x3a && line.charCodeAt(i + 1) === 0x3d) {
		i += 2; // :=
	} else if (line.charCodeAt(i) === 0x3d || line.charCodeAt(i) === 0x3a) {
		i += 1; // = or :
	} else {
		return undefined;
	}

	i = skipGap(line, i);
	if (i < 0 || i >= line.length || !isQuote(line.charCodeAt(i))) {
		return undefined;
	}
	const quote = line.charCodeAt(i);
	const start = i + 1;
	const end = quotes.next(quote, start);
	if (end >= line.length) {
		return { start, end: -1, quote }; // Unterminated.
	}
	if (end === start) {
		return undefined; // Empty.
	}
	return { start, end, quote };
}

/** Finds `pattern` (a global PEM marker pattern) in `line` at or after `from`. */
function findPem(pattern: RegExp, line: string, from: number): { readonly index: number; readonly end: number } | undefined {
	pattern.lastIndex = from;
	const match = pattern.exec(line);
	return match ? { index: match.index, end: match.index + match[0].length } : undefined;
}

/** Ranges of every token match in the complete line, sorted by start. */
function findTokens(line: string): IRange[] {
	const ranges: IRange[] = [];
	for (const pattern of TOKEN_PATTERNS) {
		let from = 0;
		for (; ;) {
			pattern.lastIndex = from;
			const match = pattern.exec(line);
			if (!match) {
				break;
			}
			from = match.index + match[0].length;
			ranges.push({ start: match.index, end: from });
		}
	}
	return ranges.sort(byStart);
}

function byStart(a: IRange, b: IRange): number {
	return a.start - b.start;
}

/** Merges ranges sorted by start where they overlap or touch. */
function union(sorted: readonly IRange[]): IRange[] {
	const merged: IRange[] = [];
	for (const range of sorted) {
		const last = merged[merged.length - 1];
		if (last && range.start <= last.end) {
			last.end = Math.max(last.end, range.end);
		} else {
			merged.push({ start: range.start, end: range.end });
		}
	}
	return merged;
}

/**
 * The ranges of `sorted` (sorted by start) overlapping neither a range of
 * `covered` (sorted, non-overlapping) nor an earlier returned range: one
 * forward sweep.
 */
function uncovered(sorted: readonly IRange[], covered: readonly IRange[]): IRange[] {
	const result: IRange[] = [];
	let k = 0;
	let lastEnd = -1;
	for (const range of sorted) {
		while (k < covered.length && covered[k].end <= range.start) {
			k++;
		}
		if ((k < covered.length && covered[k].start < range.end) || range.start < lastEnd) {
			continue;
		}
		result.push(range);
		lastEnd = range.end;
	}
	return result;
}

function isMarker(line: string, range: IRange): boolean {
	return range.end - range.start === EXPLAIN_REDACTED.length && line.startsWith(EXPLAIN_REDACTED, range.start);
}

/**
 * Redacts `text` (LF separated). Never adds or removes lines.
 *
 * Per line, three kinds of secret ranges are detected independently on the
 * COMPLETE original line: private-key blocks (a BEGIN…END span on one line,
 * e.g. a string with `\n` escapes, or the parts of a multi-line block,
 * including several blocks per line), secret assignment values and tokens.
 * Their union is replaced, one marker per merged range, so a value enclosing
 * a key (`secret = "x-----BEGIN…END-----y"`) is hidden as a whole.
 *
 * Each secret is counted once: a private key; an assignment value only if it
 * does not overlap a key; a token only if it overlaps neither (nor an
 * already counted token).
 *
 * Linear in the text length apart from sorting each line's matches.
 */
export function redactExplainText(text: string): IExplainRedactedText {
	const lines = text.split('\n');
	const out: string[] = [];
	const redactions: IExplainRedaction[] = [];

	// The open PEM block: its first line and, if it began inside a secret string
	// not closed on that line, the string's quote, so that the END line is
	// redacted up to the closing quote.
	let block: { readonly startLine: number; quote: number } | undefined = undefined;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const quotes = new QuoteFinder(line);

		// 1. Private-key ranges, sorted and non-overlapping. A block still open
		// from the previous line covers the line from its start.
		const pem: IRange[] = [];
		let from = 0; // Start of the current block's range on this line.
		let p = 0;
		for (; ;) {
			if (block) {
				const end = findPem(PEM_END, line, p);
				if (!end) {
					pem.push({ start: from, end: line.length });
					break; // The block continues on the next line.
				}
				let rangeEnd = end.end;
				if (block.quote >= 0 && quotes.next(block.quote, from) >= end.index) {
					// The key is part of a secret string: hide it up to its closing quote.
					rangeEnd = quotes.next(block.quote, rangeEnd);
				}
				pem.push({ start: from, end: rangeEnd });
				redactions.push({ kind: ExplainRedactionKind.PrivateKey, startLine: block.startLine, endLine: i });
				block = undefined;
				p = rangeEnd;
				continue;
			}
			const begin = findPem(PEM_BEGIN, line, p);
			if (!begin) {
				break;
			}
			block = { startLine: i, quote: -1 };
			from = begin.index;
			p = begin.end;
		}

		// 2. Assignment values and tokens, on the complete line. A line entirely
		// inside a block is not scanned: everything on it is hidden anyway.
		let assignments: IRange[] = [];
		let tokens: IRange[] = [];
		if (!(pem.length === 1 && pem[0].start === 0 && pem[0].end === line.length)) {
			const scan = scanSecretAssignments(line, quotes);
			// A value that is exactly the marker hides nothing.
			assignments = scan.ranges.filter(range => !isMarker(line, range));
			const lastKey = pem[pem.length - 1];
			if (scan.open && lastKey && lastKey.start >= scan.open.start) {
				// A key inside a secret string that is not closed on this line:
				// the string's whole content on the line is secret.
				let start = scan.open.start;
				for (let prev = pem.pop(); prev; prev = pem.pop()) {
					if (prev.end <= start) {
						pem.push(prev);
						break;
					}
					start = Math.min(start, prev.start);
				}
				pem.push({ start, end: line.length });
				if (block && block.startLine === i) {
					block.quote = scan.open.quote;
				}
			}
			tokens = findTokens(line);
		}

		// 3. Count each secret once.
		const countedAssignments = uncovered(assignments, pem).length;
		for (let k = 0; k < countedAssignments; k++) {
			redactions.push({ kind: ExplainRedactionKind.Assignment, startLine: i, endLine: i });
		}
		const countedTokens = uncovered(tokens, union([...pem, ...assignments].sort(byStart))).length;
		for (let k = 0; k < countedTokens; k++) {
			redactions.push({ kind: ExplainRedactionKind.Token, startLine: i, endLine: i });
		}

		// 4. Replace every merged range with one marker.
		const ranges = union([...pem, ...assignments, ...tokens].sort(byStart));
		if (!ranges.length) {
			out.push(line);
			continue;
		}
		let result = '';
		let last = 0;
		for (const range of ranges) {
			result += line.substring(last, range.start) + EXPLAIN_REDACTED;
			last = range.end;
		}
		out.push(result + line.substring(last));
	}
	if (block) {
		// Unterminated: everything to the end of the text was redacted.
		redactions.push({ kind: ExplainRedactionKind.PrivateKey, startLine: block.startLine, endLine: lines.length - 1 });
	}
	return { text: out.join('\n'), redactions };
}

/** Number of redactions intersecting the zero-based inclusive line span. */
export function countExplainRedactions(redactions: readonly IExplainRedaction[], startLine: number, endLine: number): number {
	let count = 0;
	for (const r of redactions) {
		if (r.startLine <= endLine && r.endLine >= startLine) {
			count++;
		}
	}
	return count;
}
