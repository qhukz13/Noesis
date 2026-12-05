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
 *   or a multi-line secret string is replaced line by line).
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

/** A string delimiter: one quote character, or three (`"""`, `'''`). */
interface IDelimiter {
	readonly quote: number;
	readonly triple: boolean;
}

function delimiterLength(delimiter: IDelimiter): number {
	return delimiter.triple ? 3 : 1;
}

/** Whether a `"` or `'` at `i` starts a triple delimiter. */
function isTripleAt(line: string, i: number): boolean {
	const quote = line.charCodeAt(i);
	return (quote === 0x22 || quote === 0x27) && line.charCodeAt(i + 1) === quote && line.charCodeAt(i + 2) === quote;
}

/**
 * Finds the next unescaped delimiter of a kind at or after a position in
 * O(1), from a table built once per line and delimiter kind in O(line length)
 * (built lazily: only for the kinds actually used). A quote is escaped if an
 * odd run of backslashes precedes it; a triple delimiter is three quotes of
 * which the first is unescaped.
 */
class QuoteFinder {
	private readonly _next = new Map<number, Int32Array>();
	private _escaped: Uint8Array | undefined;

	constructor(private readonly _line: string) { }

	/** Index of the first unescaped closing `delimiter` at or after `from`, or the line length if none. */
	close(delimiter: IDelimiter, from: number): number {
		return this._table(delimiter.quote, delimiter.triple)[Math.min(from, this._line.length)];
	}

	private _table(quote: number, triple: boolean): Int32Array {
		const key = triple ? -quote : quote;
		let table = this._next.get(key);
		if (!table) {
			const line = this._line;
			const n = line.length;
			// Escape state left to right, then the "next" table right to left.
			let escaped = this._escaped;
			if (!escaped) {
				escaped = this._escaped = new Uint8Array(n);
				let backslashes = 0;
				for (let j = 0; j < n; j++) {
					escaped[j] = backslashes % 2;
					backslashes = line.charCodeAt(j) === 0x5c ? backslashes + 1 : 0;
				}
			}
			table = new Int32Array(n + 1);
			table[n] = n;
			for (let j = n - 1; j >= 0; j--) {
				const match = line.charCodeAt(j) === quote && escaped[j] === 0 && (!triple || (line.charCodeAt(j + 1) === quote && line.charCodeAt(j + 2) === quote));
				table[j] = match ? j : table[j + 1];
			}
			this._next.set(key, table);
		}
		return table;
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
	readonly open: IOpenDelimiter | undefined;
}

/** A string left open at the end of a line: its content start and delimiter. */
interface IOpenDelimiter extends IDelimiter {
	readonly start: number;
}

/**
 * Returns the `[start, end)` value ranges of secret assignments in `line`, in
 * order and non-overlapping.
 */
export function findExplainSecretAssignments(line: string): { readonly start: number; readonly end: number }[] {
	return scanSecretAssignments(line, new QuoteFinder(line)).ranges;
}

/** Scans `line` from `from` on (the quote table covers the whole line, so escapes before `from` count). */
function scanSecretAssignments(line: string, quotes: QuoteFinder, from = 0): IAssignmentScan {
	const ranges: IRange[] = [];
	let open: IAssignmentScan['open'];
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
			from = value.end + (value.triple ? 3 : 1);
		} else if (value && !open) {
			// No unescaped closing delimiter follows, so any later assignment lies
			// inside this string: the first open value is the outermost one.
			open = { start: value.start, quote: value.quote, triple: value.triple };
		}
	}
	return { ranges, open };
}

/**
 * Parses `['"]? gap (: annotation)? gap (:= | = | :) gap quote value quote` at `i`.
 * The quote may be tripled (`"""…"""`, `'''…'''`). `end` is -1 if the string
 * is not closed on the line.
 */
function parseAssignmentValue(line: string, i: number, quotes: QuoteFinder): { start: number; end: number; quote: number; triple: boolean } | undefined {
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
	// Checked before the empty-string case: `"""` is a delimiter, not `""` plus a quote.
	const triple = isTripleAt(line, i);
	const start = i + (triple ? 3 : 1);
	const end = quotes.close({ quote, triple }, start);
	if (end >= line.length) {
		return { start, end: -1, quote, triple }; // Unterminated.
	}
	if (end === start) {
		return undefined; // Empty.
	}
	return { start, end, quote, triple };
}

/** Finds `pattern` (a global PEM marker pattern) in `line` at or after `from`. */
function findPem(pattern: RegExp, line: string, from: number): { readonly index: number; readonly end: number } | undefined {
	pattern.lastIndex = from;
	const match = pattern.exec(line);
	return match ? { index: match.index, end: match.index + match[0].length } : undefined;
}

/** Ranges of every token match in `line` at or after `start`, sorted by start. */
function findTokens(line: string, start: number): IRange[] {
	const ranges: IRange[] = [];
	for (const pattern of TOKEN_PATTERNS) {
		let from = start;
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
 * The string still open at the end of `line` when it is read from `from`
 * (outside any string) on: its content start and delimiter (triple quotes
 * included). A backslash escapes the next character, as in {@link QuoteFinder}.
 */
function findOpenString(line: string, from: number): IOpenDelimiter | undefined {
	let quote = -1;
	let triple = false;
	let start = -1;
	for (let j = from; j < line.length; j++) {
		const code = line.charCodeAt(j);
		if (code === 0x5c /* \ */) {
			j++;
		} else if (quote < 0) {
			if (isQuote(code)) {
				quote = code;
				triple = isTripleAt(line, j);
				if (triple) {
					j += 2;
				}
				start = j + 1;
			}
		} else if (code === quote && (!triple || isTripleAt(line, j))) {
			if (triple) {
				j += 2;
			}
			quote = -1;
		}
	}
	return quote >= 0 ? { start, quote, triple } : undefined;
}

/** A secret string that continues on the following lines. */
interface IOpenSecretString {
	/** The delimiter that closes it (unescaped). */
	readonly delimiter: IDelimiter;
	readonly startLine: number;
	/** A secret-named assignment opened it or lies in it: counted once. */
	readonly assignment: boolean;
	/** A PEM BEGIN marker lies in it: counted once. */
	pem: boolean;
}

/**
 * Redacts `text` (LF separated). Never adds or removes lines.
 *
 * On each line (or the part of it outside a multi-line state, see below)
 * three kinds of secret ranges are detected independently: private keys
 * (BEGIN…END on the line, e.g. a string with `\n` escapes, several per line
 * included), secret assignment values and tokens. Their union is replaced,
 * one marker per merged range, so a value enclosing a key
 * (`secret = "x-----BEGIN…END-----y"`) is hidden as a whole.
 *
 * Multi-line states, fail closed:
 * - Open secret string: a secret-named assignment, or any string containing a
 *   BEGIN marker, whose string is not closed on its line. Its content is hidden
 *   to the end of the line, every following line is replaced in full, and the
 *   line with the unescaped closing delimiter of the same kind (one quote, or
 *   a triple `"""`/`'''` for a string opened by one) is hidden
 *   up to that delimiter; scanning resumes after it. A string left open by a
 *   non-secret line becomes secret when a BEGIN marker appears in it.
 * - Key block: a BEGIN marker outside any string with no END on its line;
 *   every line is hidden in full up to and including the END marker.
 * Either state left open at the end of the text hides everything to the end.
 *
 * Counting: every key and every assignment value once (keys and assignments in
 * an open secret string once per string), and tokens only outside both.
 *
 * Linear in the text length apart from sorting each line's matches.
 */
export function redactExplainText(text: string): IExplainRedactedText {
	const lines = text.split('\n');
	const out: string[] = [];
	const redactions: IExplainRedaction[] = [];
	const record = (kind: ExplainRedactionKind, startLine: number, endLine: number) => redactions.push({ kind, startLine, endLine });

	let secret: IOpenSecretString | undefined = undefined;
	let block: { readonly startLine: number } | undefined = undefined;
	// Delimiter of a (not secret) string left open by the previous line.
	let pending: IDelimiter | undefined = undefined;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const quotes = new QuoteFinder(line);
		const ranges: IRange[] = [];
		let p = 0; // Start of normal scanning.
		let stringFrom = 0; // Where string tracking starts, outside any string.
		let stillPending = false;

		const pendingDelimiter: IDelimiter | undefined = pending;
		pending = undefined;
		if (!secret && !block && pendingDelimiter) {
			const close = quotes.close(pendingDelimiter, 0);
			const begin = findPem(PEM_BEGIN, line, 0);
			if (begin && begin.index < close) {
				secret = { delimiter: pendingDelimiter, startLine: i, assignment: false, pem: true };
			} else if (close < line.length) {
				stringFrom = close + delimiterLength(pendingDelimiter);
			} else {
				stringFrom = line.length;
				stillPending = true;
			}
		}

		// 1. The part of the line still inside a multi-line state.
		if (secret) {
			const close = quotes.close(secret.delimiter, 0);
			if (!secret.pem) {
				const begin = findPem(PEM_BEGIN, line, 0);
				secret.pem = !!begin && begin.index < close;
			}
			if (close >= line.length) {
				out.push(EXPLAIN_REDACTED);
				continue;
			}
			if (close > 0) {
				ranges.push({ start: 0, end: close });
			}
			if (secret.assignment) {
				record(ExplainRedactionKind.Assignment, secret.startLine, i);
			}
			if (secret.pem) {
				record(ExplainRedactionKind.PrivateKey, secret.startLine, i);
			}
			p = stringFrom = close + delimiterLength(secret.delimiter);
			secret = undefined;
		} else if (block) {
			const end = findPem(PEM_END, line, 0);
			if (!end) {
				out.push(EXPLAIN_REDACTED);
				continue;
			}
			ranges.push({ start: 0, end: end.end });
			record(ExplainRedactionKind.PrivateKey, block.startLine, i);
			block = undefined;
			p = stringFrom = end.end;
		}

		// 2. Normal scanning of the rest: single-line keys and a key block
		// left open at the end of the line, assignment values, the open string.
		const keys: IRange[] = [];
		let lastBegin = -1;
		let openBegin = -1;
		for (let q = p; ;) {
			const begin = findPem(PEM_BEGIN, line, q);
			if (!begin) {
				break;
			}
			lastBegin = begin.index;
			const end = findPem(PEM_END, line, begin.end);
			if (!end) {
				openBegin = begin.index;
				break;
			}
			keys.push({ start: begin.index, end: end.end });
			q = end.end;
		}
		const scan = scanSecretAssignments(line, quotes, p);
		const assignments = scan.ranges.filter(range => !isMarker(line, range));
		const open = findOpenString(line, stringFrom);

		// A secret-named value, or a string containing a BEGIN marker, left
		// open: the outermost (earliest) one opens a secret string. Not inside
		// a key block opened before it, which already hides everything.
		let trigger = scan.open;
		if (open && lastBegin >= open.start && (!trigger || open.start < trigger.start)) {
			trigger = open;
		}
		if (trigger && openBegin >= 0 && openBegin < trigger.start) {
			trigger = undefined;
		}
		const s = trigger ? trigger.start : line.length;

		// 3. Count; what lies in the opened secret string is counted when it closes.
		for (const key of keys) {
			if (key.start < s) {
				record(ExplainRedactionKind.PrivateKey, i, i);
			}
		}
		for (const assignment of assignments) {
			if (assignment.start < s) {
				record(ExplainRedactionKind.Assignment, i, i);
			}
		}

		// 4. The state for the next line.
		if (trigger) {
			secret = { delimiter: { quote: trigger.quote, triple: trigger.triple }, startLine: i, assignment: !!scan.open || assignments.some(range => range.start >= s), pem: lastBegin >= s };
			if (s < line.length) {
				ranges.push({ start: s, end: line.length });
			}
		} else if (openBegin >= 0) {
			block = { startLine: i };
			keys.push({ start: openBegin, end: line.length });
		} else {
			pending = open ? { quote: open.quote, triple: open.triple } : stillPending ? pendingDelimiter : undefined;
		}

		// 5. Tokens, counted only outside everything above.
		const tokens = findTokens(line, p);
		const countedTokens = uncovered(tokens, union([...ranges, ...keys, ...assignments].sort(byStart))).length;
		for (let k = 0; k < countedTokens; k++) {
			record(ExplainRedactionKind.Token, i, i);
		}

		// 6. Replace every merged range with one marker.
		const merged = union([...ranges, ...keys, ...assignments, ...tokens].sort(byStart));
		if (!merged.length) {
			out.push(line);
			continue;
		}
		let result = '';
		let last = 0;
		for (const range of merged) {
			result += line.substring(last, range.start) + EXPLAIN_REDACTED;
			last = range.end;
		}
		out.push(result + line.substring(last));
	}

	// Unterminated: everything to the end of the text was redacted.
	const lastLine = lines.length - 1;
	if (secret) {
		if (secret.assignment) {
			record(ExplainRedactionKind.Assignment, secret.startLine, lastLine);
		}
		if (secret.pem) {
			record(ExplainRedactionKind.PrivateKey, secret.startLine, lastLine);
		}
	}
	if (block) {
		record(ExplainRedactionKind.PrivateKey, block.startLine, lastLine);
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
