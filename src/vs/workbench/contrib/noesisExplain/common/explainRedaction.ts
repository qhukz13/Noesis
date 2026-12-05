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

const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;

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
 */
const ASSIGNMENT_PATTERN = /\b([A-Za-z0-9_$.-]*(?:password|passwd|secret|token|api[_-]?key)[A-Za-z0-9_$]*)(['"]?\s*(?::\s*[A-Za-z_][\w.<>[\]| ]*?)?\s*(?::=|=|:)\s*)(["'`])((?:\\.|(?!\3)[^\\\n])+)\3/gi;

/** Redacts one line (no PEM handling); returns the line and the redaction kinds applied. */
function redactLine(line: string, kinds: ExplainRedactionKind[]): string {
	// Assignments first, so a value is replaced as a whole even if it also
	// contains a token or a literal redaction marker.
	ASSIGNMENT_PATTERN.lastIndex = 0;
	line = line.replace(ASSIGNMENT_PATTERN, (match: string, name: string, op: string, quote: string, value: string) => {
		if (value === EXPLAIN_REDACTED) {
			return match; // Nothing secret left to hide.
		}
		kinds.push(ExplainRedactionKind.Assignment);
		return `${name}${op}${quote}${EXPLAIN_REDACTED}${quote}`;
	});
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

	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		const begin = PEM_BEGIN.exec(line);
		if (begin) {
			const prefix = line.substring(0, begin.index);
			const sameLineEnd = PEM_END.exec(line.substring(begin.index));
			if (sameLineEnd) {
				// Whole block on one line (e.g. a string literal with `\n` escapes).
				const endIndex = begin.index + sameLineEnd.index + sameLineEnd[0].length;
				const kinds: ExplainRedactionKind[] = [];
				const rest = redactLine(line.substring(endIndex), kinds);
				out.push(`${redactLine(prefix, kinds)}${EXPLAIN_REDACTED}${rest}`);
				redactions.push({ kind: ExplainRedactionKind.PrivateKey, startLine: i, endLine: i });
				for (const kind of kinds) {
					redactions.push({ kind, startLine: i, endLine: i });
				}
				i++;
				continue;
			}
			// Multi-line block: redact up to and including the END line, or to the end of the text.
			// Text kept before BEGIN and after END is redacted like any other line.
			const startLine = i;
			const prefixKinds: ExplainRedactionKind[] = [];
			out.push(`${redactLine(prefix, prefixKinds)}${EXPLAIN_REDACTED}`);
			i++;
			let suffixLine = -1;
			const suffixKinds: ExplainRedactionKind[] = [];
			while (i < lines.length) {
				const end = PEM_END.exec(lines[i]);
				if (end) {
					out.push(`${EXPLAIN_REDACTED}${redactLine(lines[i].substring(end.index + end[0].length), suffixKinds)}`);
					suffixLine = i;
					i++;
					break;
				}
				out.push(EXPLAIN_REDACTED);
				i++;
			}
			for (const kind of prefixKinds) {
				redactions.push({ kind, startLine, endLine: startLine });
			}
			redactions.push({ kind: ExplainRedactionKind.PrivateKey, startLine, endLine: i - 1 });
			for (const kind of suffixKinds) {
				redactions.push({ kind, startLine: suffixLine, endLine: suffixLine });
			}
			continue;
		}
		const kinds: ExplainRedactionKind[] = [];
		out.push(redactLine(line, kinds));
		for (const kind of kinds) {
			redactions.push({ kind, startLine: i, endLine: i });
		}
		i++;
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
