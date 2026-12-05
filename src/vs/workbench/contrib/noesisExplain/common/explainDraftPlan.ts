/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Draft walkthrough plan: the ONLY thing an explanation model may return.
 *
 * The draft is untrusted. It refers to disclosed context files by id (`F1`)
 * and to 1-based inclusive line numbers as shown in the line-numbered context.
 * It has NO fields for hashes, ranges, step ids, URIs, workspace roots,
 * commands or the `next` chain: trusted code (the compiler) derives all of
 * those from the `IExplainContext` that was sent.
 *
 * {@link parseExplainDraftPlan} checks structure only: types, required and
 * unknown properties, lengths, counts, integer line numbers and the total
 * input size. Meaning (does `F3` exist, are the lines inside its window, does
 * the quote match, is a claim blank) is the compiler's job and drops items
 * instead of rejecting the draft.
 *
 * Pure and environment independent: no I/O, no browser or node imports.
 */

import { utf8ByteLength } from '../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { ExplainIssueCode, IExplainIssue } from './explain.js';
import { EXPLAIN_CONTEXT_FILE_ID_PATTERN } from './explainContext.js';

export type ExplainDraftClaimBasis = 'code' | 'inference';

export const EXPLAIN_DRAFT_CLAIM_BASES: readonly ExplainDraftClaimBasis[] = ['code', 'inference'];

/** A line span of a disclosed context file, 1-based inclusive. */
export interface IExplainDraftEvidence {
	/** Context file id, e.g. `F2`. */
	readonly file: string;
	readonly startLine: number;
	readonly endLine: number;
}

export interface IExplainDraftClaim {
	readonly text: string;
	/** `code`: directly visible in the cited lines. `inference`: reasoned beyond them. */
	readonly basis: ExplainDraftClaimBasis;
	readonly evidence: readonly IExplainDraftEvidence[];
	/** Empty if absent in the input. */
	readonly limitations: readonly string[];
	/** Verbatim excerpt the compiler must find in the cited disclosed lines. */
	readonly quote?: string;
}

export interface IExplainDraftStep {
	readonly title: string;
	/** Context file id of the step's primary location. */
	readonly file: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly claims: readonly IExplainDraftClaim[];
}

export interface IExplainDraftPlan {
	readonly title: string;
	readonly summary?: string;
	readonly coverageGaps: readonly string[];
	/** In presentation order; the compiler builds the `next` chain from it. */
	readonly steps: readonly IExplainDraftStep[];
}

/** Structural limits of a draft. All lengths are UTF-16 code units; sizes are UTF-8 bytes. */
export interface IExplainDraftLimits {
	/** Raw input size, checked before anything else. */
	readonly maxInputBytes: number;
	/** Hard structural cap; the depth's smaller `maxSteps` is applied by the compiler. */
	readonly maxSteps: number;
	readonly maxClaimsPerStep: number;
	readonly maxEvidencePerClaim: number;
	readonly maxCoverageGaps: number;
	readonly maxLimitationsPerClaim: number;
	/** Plan and step titles. */
	readonly maxTitleLength: number;
	/** Summary, claim text, coverage gaps and limitations. */
	readonly maxTextLength: number;
	readonly maxQuoteLength: number;
	/** Largest accepted line number. */
	readonly maxLine: number;
	/** Issues reported before the parser stops collecting. */
	readonly maxIssues: number;
}

export const DEFAULT_EXPLAIN_DRAFT_LIMITS: IExplainDraftLimits = Object.freeze({
	maxInputBytes: 64 * 1024,
	maxSteps: 16,
	maxClaimsPerStep: 6,
	maxEvidencePerClaim: 4,
	maxCoverageGaps: 16,
	maxLimitationsPerClaim: 4,
	maxTitleLength: 200,
	maxTextLength: 2000,
	maxQuoteLength: 500,
	maxLine: 10_000_000,
	maxIssues: 50,
});

export type ExplainDraftParseResult =
	| { readonly draft: IExplainDraftPlan; readonly issues?: undefined }
	| { readonly draft?: undefined; readonly issues: readonly IExplainIssue[] };

const PLAN_KEYS = ['title', 'summary', 'coverageGaps', 'steps'];
const PLAN_REQUIRED = ['title', 'coverageGaps', 'steps'];
const STEP_KEYS = ['title', 'file', 'startLine', 'endLine', 'claims'];
const CLAIM_KEYS = ['text', 'basis', 'evidence', 'limitations', 'quote'];
const CLAIM_REQUIRED = ['text', 'basis', 'evidence'];
const EVIDENCE_KEYS = ['file', 'startLine', 'endLine'];

/** One optional surrounding markdown code fence with an optional info word, e.g. ```` ```json ````. */
const CODE_FENCE = /^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```$/;

type JsonObject = { readonly [key: string]: unknown };

function isObject(value: unknown): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: JsonObject, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

function join(path: string, key: string): string {
	return path ? `${path}.${key}` : key;
}

/**
 * Removes surrounding whitespace and at most one markdown code fence that
 * encloses the whole text. Nothing else is altered.
 */
export function stripExplainCodeFence(text: string): string {
	const trimmed = text.trim();
	const match = CODE_FENCE.exec(trimmed);
	return match ? match[1] : trimmed;
}

class DraftReader {

	readonly issues: IExplainIssue[] = [];

	constructor(private readonly _limits: IExplainDraftLimits) { }

	report(code: ExplainIssueCode, path: string, message: string): void {
		if (this.issues.length < this._limits.maxIssues) {
			this.issues.push(path ? { code, path, message } : { code, message });
		}
	}

	/** Reports unknown and missing keys; returns false if any. */
	keys(obj: JsonObject, path: string, allowed: readonly string[], required: readonly string[]): boolean {
		let ok = true;
		for (const key of Object.keys(obj)) {
			if (!allowed.includes(key)) {
				this.report(ExplainIssueCode.Schema, join(path, key), `unknown property '${key}'`);
				ok = false;
			}
		}
		for (const key of required) {
			if (!hasOwn(obj, key)) {
				this.report(ExplainIssueCode.Schema, join(path, key), `missing required property '${key}'`);
				ok = false;
			}
		}
		return ok;
	}

	object(value: unknown, path: string): JsonObject | undefined {
		if (!isObject(value)) {
			this.report(ExplainIssueCode.Schema, path, 'expected an object');
			return undefined;
		}
		return value;
	}

	string(value: unknown, path: string, maxLength: number): string | undefined {
		if (typeof value !== 'string') {
			this.report(ExplainIssueCode.Schema, path, 'expected a string');
			return undefined;
		}
		if (value.length > maxLength) {
			this.report(ExplainIssueCode.LimitExceeded, path, `string longer than ${maxLength} characters`);
			return undefined;
		}
		return value;
	}

	array(value: unknown, path: string, max: number): readonly unknown[] | undefined {
		if (!Array.isArray(value)) {
			this.report(ExplainIssueCode.Schema, path, 'expected an array');
			return undefined;
		}
		if (value.length > max) {
			this.report(ExplainIssueCode.LimitExceeded, path, `more than ${max} entries`);
			return undefined;
		}
		return value;
	}

	/** Reads every item; returns undefined if any item failed. */
	items<T>(value: unknown, path: string, max: number, read: (item: unknown, path: string) => T | undefined): T[] | undefined {
		const items = this.array(value, path, max);
		if (!items) {
			return undefined;
		}
		const result: T[] = [];
		items.forEach((item, i) => {
			const parsed = read(item, `${path}[${i}]`);
			if (parsed !== undefined) {
				result.push(parsed);
			}
		});
		return result.length === items.length ? result : undefined;
	}

	fileId(value: unknown, path: string): string | undefined {
		if (typeof value !== 'string') {
			this.report(ExplainIssueCode.Schema, path, 'expected a string');
			return undefined;
		}
		// The pattern bounds the length: any non-id string is a schema error.
		if (!EXPLAIN_CONTEXT_FILE_ID_PATTERN.test(value)) {
			this.report(ExplainIssueCode.Schema, path, `expected a context file id such as 'F1'`);
			return undefined;
		}
		return value;
	}

	line(value: unknown, path: string): number | undefined {
		if (typeof value !== 'number') {
			this.report(ExplainIssueCode.Schema, path, 'expected a number');
			return undefined;
		}
		if (!Number.isSafeInteger(value) || value < 1) {
			this.report(ExplainIssueCode.Schema, path, 'expected a positive integer line number');
			return undefined;
		}
		if (value > this._limits.maxLine) {
			this.report(ExplainIssueCode.LimitExceeded, path, `line number greater than ${this._limits.maxLine}`);
			return undefined;
		}
		return value;
	}

	/** Reads `file`, `startLine`, `endLine` of an already key-checked object. */
	span(obj: JsonObject, path: string): { file: string; startLine: number; endLine: number } | undefined {
		const file = hasOwn(obj, 'file') ? this.fileId(obj.file, join(path, 'file')) : undefined;
		const startLine = hasOwn(obj, 'startLine') ? this.line(obj.startLine, join(path, 'startLine')) : undefined;
		const endLine = hasOwn(obj, 'endLine') ? this.line(obj.endLine, join(path, 'endLine')) : undefined;
		if (file === undefined || startLine === undefined || endLine === undefined) {
			return undefined;
		}
		if (startLine > endLine) {
			this.report(ExplainIssueCode.Schema, path, 'startLine is greater than endLine');
			return undefined;
		}
		return { file, startLine, endLine };
	}

	evidence(value: unknown, path: string): IExplainDraftEvidence | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		const keysOk = this.keys(obj, path, EVIDENCE_KEYS, EVIDENCE_KEYS);
		const span = this.span(obj, path);
		return keysOk && span ? span : undefined;
	}

	claim(value: unknown, path: string): IExplainDraftClaim | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		const l = this._limits;
		const keysOk = this.keys(obj, path, CLAIM_KEYS, CLAIM_REQUIRED);
		const text = hasOwn(obj, 'text') ? this.string(obj.text, join(path, 'text'), l.maxTextLength) : undefined;
		let basis: ExplainDraftClaimBasis | undefined;
		if (hasOwn(obj, 'basis')) {
			const raw = obj.basis;
			basis = EXPLAIN_DRAFT_CLAIM_BASES.find(b => b === raw);
			if (!basis) {
				this.report(ExplainIssueCode.Schema, join(path, 'basis'), `expected one of ${EXPLAIN_DRAFT_CLAIM_BASES.join(', ')}`);
			}
		}
		const evidence = hasOwn(obj, 'evidence') ? this.items(obj.evidence, join(path, 'evidence'), l.maxEvidencePerClaim, (item, p) => this.evidence(item, p)) : undefined;
		const limitations = hasOwn(obj, 'limitations')
			? this.items(obj.limitations, join(path, 'limitations'), l.maxLimitationsPerClaim, (item, p) => this.string(item, p, l.maxTextLength))
			: [];
		let quote: string | undefined;
		let quoteOk = true;
		if (hasOwn(obj, 'quote')) {
			quote = this.string(obj.quote, join(path, 'quote'), l.maxQuoteLength);
			quoteOk = quote !== undefined;
		}
		if (!keysOk || text === undefined || basis === undefined || evidence === undefined || limitations === undefined || !quoteOk) {
			return undefined;
		}
		return quote === undefined ? { text, basis, evidence, limitations } : { text, basis, evidence, limitations, quote };
	}

	step(value: unknown, path: string): IExplainDraftStep | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		const keysOk = this.keys(obj, path, STEP_KEYS, STEP_KEYS);
		const title = hasOwn(obj, 'title') ? this.string(obj.title, join(path, 'title'), this._limits.maxTitleLength) : undefined;
		const span = this.span(obj, path);
		const claims = hasOwn(obj, 'claims') ? this.items(obj.claims, join(path, 'claims'), this._limits.maxClaimsPerStep, (item, p) => this.claim(item, p)) : undefined;
		if (!keysOk || title === undefined || !span || claims === undefined) {
			return undefined;
		}
		return { title, file: span.file, startLine: span.startLine, endLine: span.endLine, claims };
	}

	plan(value: unknown): IExplainDraftPlan | undefined {
		const obj = this.object(value, '');
		if (!obj) {
			return undefined;
		}
		const l = this._limits;
		const keysOk = this.keys(obj, '', PLAN_KEYS, PLAN_REQUIRED);
		const title = hasOwn(obj, 'title') ? this.string(obj.title, 'title', l.maxTitleLength) : undefined;
		let summary: string | undefined;
		let summaryOk = true;
		if (hasOwn(obj, 'summary')) {
			summary = this.string(obj.summary, 'summary', l.maxTextLength);
			summaryOk = summary !== undefined;
		}
		const coverageGaps = hasOwn(obj, 'coverageGaps') ? this.items(obj.coverageGaps, 'coverageGaps', l.maxCoverageGaps, (item, p) => this.string(item, p, l.maxTextLength)) : undefined;
		const steps = hasOwn(obj, 'steps') ? this.items(obj.steps, 'steps', l.maxSteps, (item, p) => this.step(item, p)) : undefined;
		if (steps !== undefined && steps.length === 0) {
			this.report(ExplainIssueCode.Schema, 'steps', 'expected at least one step');
			return undefined;
		}
		if (!keysOk || title === undefined || !summaryOk || coverageGaps === undefined || steps === undefined) {
			return undefined;
		}
		return summary === undefined ? { title, coverageGaps, steps } : { title, summary, coverageGaps, steps };
	}
}

/**
 * Parses and structurally validates draft plan text returned by a model.
 * Never throws. On success the draft is built from fresh objects carrying only
 * the known properties; otherwise a non-empty issue list is returned.
 *
 * The only leniency is surrounding whitespace and one enclosing markdown code
 * fence ({@link stripExplainCodeFence}).
 */
export function parseExplainDraftPlan(text: string, limits: IExplainDraftLimits = DEFAULT_EXPLAIN_DRAFT_LIMITS): ExplainDraftParseResult {
	const size = utf8ByteLength(text);
	if (size > limits.maxInputBytes) {
		return { issues: [{ code: ExplainIssueCode.LimitExceeded, message: `The response is ${size} bytes; the limit is ${limits.maxInputBytes} bytes.` }] };
	}

	let json: unknown;
	try {
		json = JSON.parse(stripExplainCodeFence(text));
	} catch (e) {
		return { issues: [{ code: ExplainIssueCode.ParseError, message: `The response is not valid JSON: ${e instanceof Error ? e.message : String(e)}` }] };
	}

	const reader = new DraftReader(limits);
	const draft = reader.plan(json);
	if (draft && reader.issues.length === 0) {
		return { draft };
	}
	return { issues: reader.issues.length ? reader.issues : [{ code: ExplainIssueCode.Schema, message: 'The response does not match the draft plan schema.' }] };
}
