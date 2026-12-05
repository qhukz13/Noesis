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

/**
 * Returns the `[start, end)` value ranges of secret assignments in `line`, in
 * order and non-overlapping.
 */
export function findExplainSecretAssignments(line: string): { readonly start: number; readonly end: number }[] {
	const ranges: { start: number; end: number }[] = [];
	const quotes = new QuoteFinder(line);
	SECRET_NAME_KEYWORD.lastIndex = 0;
	for (let match = SECRET_NAME_KEYWORD.exec(line); match; match = SECRET_NAME_KEYWORD.exec(line)) {
		// The rest of the name. A later keyword inside the same name would give
		// the same result, so the next search starts after the name.
		let i = match.index + match[0].length;
		while (i < line.length && isNameChar(line.charCodeAt(i))) {
			i++;
		}
		SECRET_NAME_KEYWORD.lastIndex = i;

		const value = parseAssignmentValue(line, i, quotes);
		if (value) {
			ranges.push(value);
			SECRET_NAME_KEYWORD.lastIndex = value.end + 1;
		}
	}
	return ranges;
}

/** Parses `['"]? gap (: annotation)? gap (:= | = | :) gap quote value quote` at `i`. */
function parseAssignmentValue(line: string, i: number, quotes: QuoteFinder): { start: number; end: number } | undefined {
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
	const start = i + 1;
	const end = quotes.next(line.charCodeAt(i), start);
	if (end >= line.length || end === start) {
		return undefined; // Unterminated or empty.
	}
	return { start, end };
}

/** Redacts one line (no PEM handling); returns the line and the redaction kinds applied. */
function redactLine(line: string, kinds: ExplainRedactionKind[]): string {
	// Assignments first, so a value is replaced as a whole even if it also
	// contains a token or a literal redaction marker.
	const ranges = findExplainSecretAssignments(line);
	if (ranges.length) {
		let out = '';
		let last = 0;
		for (const { start, end } of ranges) {
			const value = line.substring(start, end);
			if (value === EXPLAIN_REDACTED) {
				continue; // Nothing secret left to hide.
			}
			out += line.substring(last, start) + EXPLAIN_REDACTED;
			last = end;
			kinds.push(ExplainRedactionKind.Assignment);
		}
		line = out + line.substring(last);
	}
	for (const pattern of TOKEN_PATTERNS) {
		pattern.lastIndex = 0;
		line = line.replace(pattern, () => {
			kinds.push(ExplainRedactionKind.Token);
			return EXPLAIN_REDACTED;
		});
	}
	return line;
}

/**
 * Redacts `text` (LF separated). Never adds or removes lines.
 */
export function redactExplainText(text: string): IExplainRedactedText {
	const lines = text.split('\n');
	const out: string[] = [];
	const redactions: IExplainRedaction[] = [];

	// Each line is split into segments: text outside a PEM block goes through
	// assignment/token redaction, every BEGIN…END span (on one line, e.g. a
	// string with `\n` escapes, or across lines) becomes one marker. After an
	// END the scan continues on the same line, so a further key, single-line
	// or the start of a multi-line block, is redacted too. Every character is
	// scanned once: linear in the text length.
	let blockStart = -1; // First line of the open PEM block, or -1.
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		let result = '';
		let p = 0;
		const segment = (end: number) => {
			const kinds: ExplainRedactionKind[] = [];
			result += redactLine(line.substring(p, end), kinds);
			for (const kind of kinds) {
				redactions.push({ kind, startLine: i, endLine: i });
			}
		};
		for (; ;) {
			if (blockStart >= 0) {
				const end = findPem(PEM_END, line, p);
				result += EXPLAIN_REDACTED;
				if (!end) {
					break; // The block continues on the next line.
				}
				redactions.push({ kind: ExplainRedactionKind.PrivateKey, startLine: blockStart, endLine: i });
				blockStart = -1;
				p = end.end;
				continue;
			}
			const begin = findPem(PEM_BEGIN, line, p);
			if (!begin) {
				segment(line.length);
				break;
			}
			segment(begin.index);
			blockStart = i;
			p = begin.end;
		}
		out.push(result);
	}
	if (blockStart >= 0) {
		// Unterminated: everything to the end of the text was redacted.
		redactions.push({ kind: ExplainRedactionKind.PrivateKey, startLine: blockStart, endLine: lines.length - 1 });
	}
	return { text: out.join('\n'), redactions };
}

/** Finds `pattern` (a global PEM marker pattern) in `line` at or after `from`. */
function findPem(pattern: RegExp, line: string, from: number): { readonly index: number; readonly end: number } | undefined {
	pattern.lastIndex = from;
	const match = pattern.exec(line);
	return match ? { index: match.index, end: match.index + match[0].length } : undefined;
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
