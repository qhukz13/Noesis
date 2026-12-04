/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Pure, synchronous validation of walkthrough plan text (format version 1).
 *
 * Plans are untrusted data: every property is checked, unknown properties are
 * rejected, and the returned plan is built from fresh objects that only carry
 * the known properties. No browser or node imports.
 */

import {
	IWalkthroughClaim,
	IWalkthroughPlan,
	IWalkthroughPlanIssue,
	IWalkthroughSourceRange,
	IWalkthroughSourceRef,
	IWalkthroughStep,
	WALKTHROUGH_CLAIM_BASES,
	WALKTHROUGH_CONTENT_HASH_PATTERN,
	WALKTHROUGH_PLAN_SCHEMA_VERSION,
	WalkthroughClaimBasis,
	WalkthroughPlanIssueCode,
	WalkthroughPlanLimits,
} from './walkthroughPlan.js';

export type WalkthroughPlanValidationResult =
	| {
		/** The validated plan. `plan.steps` is in file order. */
		readonly plan: IWalkthroughPlan;
		/** Steps in linear order: `entryStepId`, then following `next`. */
		readonly orderedSteps: readonly IWalkthroughStep[];
		readonly issues?: undefined;
	}
	| {
		readonly plan?: undefined;
		readonly orderedSteps?: undefined;
		/** Non-empty, in a deterministic order. */
		readonly issues: readonly IWalkthroughPlanIssue[];
	};

/** Number of bytes of `text` encoded as UTF-8 (lone surrogates count as U+FFFD). */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x80) {
			bytes += 1;
		} else if (code < 0x800) {
			bytes += 2;
		} else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
			const low = text.charCodeAt(i + 1);
			if (low >= 0xDC00 && low <= 0xDFFF) {
				bytes += 4;
				i++;
			} else {
				bytes += 3;
			}
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

/**
 * Returns why `relativePath` is a forbidden path, or `undefined` if it is an
 * acceptable `/`-separated relative path.
 */
export function getForbiddenPathReason(relativePath: string): string | undefined {
	if (relativePath.startsWith('/')) {
		return 'absolute paths are not allowed';
	}
	if (relativePath.includes('\\')) {
		return 'backslashes are not allowed';
	}
	if (/^[a-zA-Z]:/.test(relativePath)) {
		return 'drive letters are not allowed';
	}
	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(relativePath)) {
		return 'URI schemes are not allowed';
	}
	for (const segment of relativePath.split('/')) {
		if (segment === '') {
			return 'empty path segments are not allowed';
		}
		if (segment === '.' || segment === '..') {
			return `'${segment}' path segments are not allowed`;
		}
	}
	return undefined;
}

const PLAN_KEYS = ['schemaVersion', 'id', 'revision', 'title', 'scope', 'coverageGaps', 'entryStepId', 'steps'];
const STEP_KEYS = ['id', 'title', 'primary', 'claims', 'related', 'requires', 'next'];
const CLAIM_KEYS = ['text', 'basis', 'evidence', 'limitations'];
const REF_KEYS = ['workspaceRootId', 'relativePath', 'snapshot', 'range'];
const SNAPSHOT_KEYS = ['kind', 'contentHash'];
const RANGE_KEYS = ['startLine', 'startColumn', 'endLine', 'endColumn'] as const;

/** Properties that exist in the long-term design but are not supported in v1. */
const UNSUPPORTED_KEYS: { readonly [key: string]: string } = {
	diagramId: 'diagrams are not supported in schema version 1',
	branches: 'branches are not supported in schema version 1',
};

type JsonObject = { readonly [key: string]: unknown };

function isObject(value: unknown): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: JsonObject, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

class PlanReader {

	readonly issues: IWalkthroughPlanIssue[] = [];

	report(code: WalkthroughPlanIssueCode, path: string, message: string): void {
		this.issues.push(path ? { code, path, message } : { code, message });
	}

	/** Checks the object's own keys: all required present, nothing else. */
	checkKeys(obj: JsonObject, path: string, allowed: readonly string[], required: readonly string[]): void {
		for (const key of Object.keys(obj)) {
			if (allowed.includes(key)) {
				continue;
			}
			const unsupported = hasOwn(UNSUPPORTED_KEYS, key) ? UNSUPPORTED_KEYS[key] : undefined;
			this.report(WalkthroughPlanIssueCode.Schema, join(path, key), unsupported ?? `unknown property '${key}'`);
		}
		for (const key of required) {
			if (!hasOwn(obj, key)) {
				this.report(WalkthroughPlanIssueCode.Schema, join(path, key), `missing required property '${key}'`);
			}
		}
	}

	object(value: unknown, path: string): JsonObject | undefined {
		if (!isObject(value)) {
			this.report(WalkthroughPlanIssueCode.Schema, path, 'expected an object');
			return undefined;
		}
		return value;
	}

	string(value: unknown, path: string, nonEmpty: boolean): string | undefined {
		if (typeof value !== 'string') {
			this.report(WalkthroughPlanIssueCode.Schema, path, 'expected a string');
			return undefined;
		}
		if (value.length > WalkthroughPlanLimits.maxStringLength) {
			this.report(WalkthroughPlanIssueCode.LimitExceeded, path, `string longer than ${WalkthroughPlanLimits.maxStringLength} characters`);
			return undefined;
		}
		if (nonEmpty && value.length === 0) {
			this.report(WalkthroughPlanIssueCode.Schema, path, 'expected a non-empty string');
			return undefined;
		}
		return value;
	}

	/**
	 * Reads an array. When `max`/`min` are given and violated, a
	 * `limit-exceeded` issue is reported and the items are not read.
	 */
	array(value: unknown, path: string, limits?: { min?: number; max?: number }): readonly unknown[] | undefined {
		if (!Array.isArray(value)) {
			this.report(WalkthroughPlanIssueCode.Schema, path, 'expected an array');
			return undefined;
		}
		if (limits?.max !== undefined && value.length > limits.max) {
			this.report(WalkthroughPlanIssueCode.LimitExceeded, path, `more than ${limits.max} entries`);
			return undefined;
		}
		if (limits?.min !== undefined && value.length < limits.min) {
			this.report(WalkthroughPlanIssueCode.LimitExceeded, path, `fewer than ${limits.min} entries`);
			return undefined;
		}
		return value;
	}

	stringArray(value: unknown, path: string, nonEmpty: boolean, limits?: { max?: number }): string[] | undefined {
		const items = this.array(value, path, limits);
		if (!items) {
			return undefined;
		}
		const result: string[] = [];
		let ok = true;
		items.forEach((item, i) => {
			const str = this.string(item, `${path}[${i}]`, nonEmpty);
			if (str === undefined) {
				ok = false;
			} else {
				result.push(str);
			}
		});
		return ok ? result : undefined;
	}

	range(value: unknown, path: string): IWalkthroughSourceRange | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		this.checkKeys(obj, path, RANGE_KEYS, RANGE_KEYS);
		const values: number[] = [];
		let typesOk = true;
		for (const key of RANGE_KEYS) {
			if (!hasOwn(obj, key)) {
				typesOk = false;
				continue;
			}
			const v = obj[key];
			if (typeof v !== 'number') {
				this.report(WalkthroughPlanIssueCode.Schema, join(path, key), 'expected a number');
				typesOk = false;
				continue;
			}
			values.push(v);
		}
		if (!typesOk) {
			return undefined;
		}
		const [startLine, startColumn, endLine, endColumn] = values;
		for (let i = 0; i < RANGE_KEYS.length; i++) {
			const v = values[i];
			if (!Number.isSafeInteger(v)) {
				this.report(WalkthroughPlanIssueCode.InvalidRange, join(path, RANGE_KEYS[i]), 'expected an integer');
				return undefined;
			}
			if (v < 0) {
				this.report(WalkthroughPlanIssueCode.InvalidRange, join(path, RANGE_KEYS[i]), 'expected a non-negative value');
				return undefined;
			}
		}
		if (endLine < startLine || (endLine === startLine && endColumn < startColumn)) {
			this.report(WalkthroughPlanIssueCode.InvalidRange, path, 'the range is reversed');
			return undefined;
		}
		if (endLine === startLine && endColumn === startColumn) {
			this.report(WalkthroughPlanIssueCode.InvalidRange, path, 'the range is empty');
			return undefined;
		}
		return { startLine, startColumn, endLine, endColumn };
	}

	sourceRef(value: unknown, path: string): IWalkthroughSourceRef | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		const before = this.issues.length;
		this.checkKeys(obj, path, REF_KEYS, REF_KEYS);

		const workspaceRootId = hasOwn(obj, 'workspaceRootId') ? this.string(obj.workspaceRootId, join(path, 'workspaceRootId'), true) : undefined;

		let relativePath: string | undefined;
		if (hasOwn(obj, 'relativePath')) {
			relativePath = this.string(obj.relativePath, join(path, 'relativePath'), false);
			if (relativePath !== undefined) {
				const reason = getForbiddenPathReason(relativePath);
				if (reason) {
					this.report(WalkthroughPlanIssueCode.ForbiddenPath, join(path, 'relativePath'), reason);
					relativePath = undefined;
				}
			}
		}

		let contentHash: string | undefined;
		if (hasOwn(obj, 'snapshot')) {
			const snapshotPath = join(path, 'snapshot');
			const snapshot = this.object(obj.snapshot, snapshotPath);
			if (snapshot) {
				this.checkKeys(snapshot, snapshotPath, SNAPSHOT_KEYS, SNAPSHOT_KEYS);
				if (hasOwn(snapshot, 'kind') && snapshot.kind !== 'buffer') {
					this.report(WalkthroughPlanIssueCode.Schema, join(snapshotPath, 'kind'), snapshot.kind === 'git'
						? `snapshot kind 'git' is not supported in schema version 1`
						: `expected snapshot kind 'buffer'`);
				}
				if (hasOwn(snapshot, 'contentHash')) {
					const hash = this.string(snapshot.contentHash, join(snapshotPath, 'contentHash'), false);
					if (hash !== undefined) {
						if (WALKTHROUGH_CONTENT_HASH_PATTERN.test(hash)) {
							contentHash = hash;
						} else {
							this.report(WalkthroughPlanIssueCode.Schema, join(snapshotPath, 'contentHash'), `expected 'sha256:' followed by 64 lowercase hex digits`);
						}
					}
				}
			}
		}

		const range = hasOwn(obj, 'range') ? this.range(obj.range, join(path, 'range')) : undefined;

		if (this.issues.length !== before || workspaceRootId === undefined || relativePath === undefined || contentHash === undefined || range === undefined) {
			return undefined;
		}
		return { workspaceRootId, relativePath, snapshot: { kind: 'buffer', contentHash }, range };
	}

	sourceRefs(value: unknown, path: string, limits?: { max?: number }): IWalkthroughSourceRef[] | undefined {
		const items = this.array(value, path, limits);
		if (!items) {
			return undefined;
		}
		const result: IWalkthroughSourceRef[] = [];
		let ok = true;
		items.forEach((item, i) => {
			const ref = this.sourceRef(item, `${path}[${i}]`);
			if (ref) {
				result.push(ref);
			} else {
				ok = false;
			}
		});
		return ok ? result : undefined;
	}

	claim(value: unknown, path: string): IWalkthroughClaim | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		const before = this.issues.length;
		this.checkKeys(obj, path, CLAIM_KEYS, CLAIM_KEYS);
		const text = hasOwn(obj, 'text') ? this.string(obj.text, join(path, 'text'), true) : undefined;
		let basis: WalkthroughClaimBasis | undefined;
		if (hasOwn(obj, 'basis')) {
			const raw = obj.basis;
			basis = WALKTHROUGH_CLAIM_BASES.find(b => b === raw);
			if (!basis) {
				this.report(WalkthroughPlanIssueCode.Schema, join(path, 'basis'), `expected one of ${WALKTHROUGH_CLAIM_BASES.join(', ')}`);
			}
		}
		const evidence = hasOwn(obj, 'evidence') ? this.sourceRefs(obj.evidence, join(path, 'evidence')) : undefined;
		const limitations = hasOwn(obj, 'limitations') ? this.stringArray(obj.limitations, join(path, 'limitations'), false) : undefined;
		if (this.issues.length !== before || text === undefined || basis === undefined || evidence === undefined || limitations === undefined) {
			return undefined;
		}
		return { text, basis, evidence, limitations };
	}

	step(value: unknown, path: string): IWalkthroughStep | undefined {
		const obj = this.object(value, path);
		if (!obj) {
			return undefined;
		}
		const before = this.issues.length;
		this.checkKeys(obj, path, STEP_KEYS, STEP_KEYS.filter(k => k !== 'next'));
		const id = hasOwn(obj, 'id') ? this.string(obj.id, join(path, 'id'), true) : undefined;
		const title = hasOwn(obj, 'title') ? this.string(obj.title, join(path, 'title'), false) : undefined;
		const primary = hasOwn(obj, 'primary') ? this.sourceRef(obj.primary, join(path, 'primary')) : undefined;

		let claims: IWalkthroughClaim[] | undefined;
		if (hasOwn(obj, 'claims')) {
			const items = this.array(obj.claims, join(path, 'claims'), { max: WalkthroughPlanLimits.maxClaimsPerStep });
			if (items) {
				claims = [];
				items.forEach((item, i) => {
					const claim = this.claim(item, `${join(path, 'claims')}[${i}]`);
					if (claim) {
						claims?.push(claim);
					}
				});
				if (claims.length !== items.length) {
					claims = undefined;
				}
			}
		}

		const related = hasOwn(obj, 'related') ? this.sourceRefs(obj.related, join(path, 'related')) : undefined;
		const requires = hasOwn(obj, 'requires') ? this.stringArray(obj.requires, join(path, 'requires'), true) : undefined;
		const next = hasOwn(obj, 'next') ? this.string(obj.next, join(path, 'next'), true) : undefined;

		// Reference count over everything that parsed as an array, so the limit is reported even if items are invalid.
		let refCount = hasOwn(obj, 'primary') ? 1 : 0;
		if (Array.isArray(obj.related)) {
			refCount += obj.related.length;
		}
		if (Array.isArray(obj.claims) && obj.claims.length <= WalkthroughPlanLimits.maxClaimsPerStep) {
			for (const claim of obj.claims) {
				if (isObject(claim) && Array.isArray(claim.evidence)) {
					refCount += claim.evidence.length;
				}
			}
		}
		if (refCount > WalkthroughPlanLimits.maxRefsPerStep) {
			this.report(WalkthroughPlanIssueCode.LimitExceeded, path, `more than ${WalkthroughPlanLimits.maxRefsPerStep} source references (primary, related and evidence)`);
		}

		if (this.issues.length !== before || id === undefined || title === undefined || primary === undefined || claims === undefined || related === undefined || requires === undefined) {
			return undefined;
		}
		return next === undefined
			? { id, title, primary, claims, related, requires }
			: { id, title, primary, claims, related, requires, next };
	}
}

function join(path: string, key: string): string {
	return path ? `${path}.${key}` : key;
}

/**
 * Validates walkthrough plan text. Never throws. Returns either the validated
 * plan with its linear step order, or a non-empty list of issues.
 */
export function validateWalkthroughPlan(text: string): WalkthroughPlanValidationResult {
	const size = utf8ByteLength(text);
	if (size > WalkthroughPlanLimits.maxPlanFileBytes) {
		return fail({ code: WalkthroughPlanIssueCode.LimitExceeded, message: `The plan is ${size} bytes; the limit is ${WalkthroughPlanLimits.maxPlanFileBytes} bytes.` });
	}

	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch (e) {
		return fail({ code: WalkthroughPlanIssueCode.ParseError, message: `The plan is not valid JSON: ${e instanceof Error ? e.message : String(e)}` });
	}

	const reader = new PlanReader();
	const root = reader.object(json, '');
	if (!root) {
		return fail(...reader.issues);
	}

	// The version decides how everything else is read: check it first.
	if (!hasOwn(root, 'schemaVersion')) {
		return fail({ code: WalkthroughPlanIssueCode.Schema, path: 'schemaVersion', message: `missing required property 'schemaVersion'` });
	}
	if (typeof root.schemaVersion !== 'number') {
		return fail({ code: WalkthroughPlanIssueCode.Schema, path: 'schemaVersion', message: 'expected a number' });
	}
	if (root.schemaVersion !== WALKTHROUGH_PLAN_SCHEMA_VERSION) {
		return fail({ code: WalkthroughPlanIssueCode.UnsupportedVersion, path: 'schemaVersion', message: `schema version ${root.schemaVersion} is not supported; expected ${WALKTHROUGH_PLAN_SCHEMA_VERSION}` });
	}

	reader.checkKeys(root, '', PLAN_KEYS, PLAN_KEYS);

	const id = hasOwn(root, 'id') ? reader.string(root.id, 'id', true) : undefined;

	let revision: number | undefined;
	if (hasOwn(root, 'revision')) {
		if (typeof root.revision !== 'number' || !Number.isSafeInteger(root.revision) || root.revision < 1) {
			reader.report(WalkthroughPlanIssueCode.Schema, 'revision', 'expected an integer >= 1');
		} else {
			revision = root.revision;
		}
	}

	const title = hasOwn(root, 'title') ? reader.string(root.title, 'title', false) : undefined;
	const scope = hasOwn(root, 'scope') ? reader.sourceRefs(root.scope, 'scope', { max: WalkthroughPlanLimits.maxScopeRefs }) : undefined;
	const coverageGaps = hasOwn(root, 'coverageGaps') ? reader.stringArray(root.coverageGaps, 'coverageGaps', false, { max: WalkthroughPlanLimits.maxCoverageGaps }) : undefined;
	const entryStepId = hasOwn(root, 'entryStepId') ? reader.string(root.entryStepId, 'entryStepId', true) : undefined;

	let steps: IWalkthroughStep[] | undefined;
	if (hasOwn(root, 'steps')) {
		const items = reader.array(root.steps, 'steps', { min: WalkthroughPlanLimits.minSteps, max: WalkthroughPlanLimits.maxSteps });
		if (items) {
			steps = [];
			items.forEach((item, i) => {
				const step = reader.step(item, `steps[${i}]`);
				if (step) {
					steps?.push(step);
				}
			});
			if (steps.length !== items.length) {
				steps = undefined;
			}
		}
	}

	if (reader.issues.length || id === undefined || revision === undefined || title === undefined || scope === undefined || coverageGaps === undefined || entryStepId === undefined || steps === undefined) {
		return fail(...reader.issues);
	}

	const graph = checkGraph(entryStepId, steps);
	if (graph.issues) {
		return fail(...graph.issues);
	}

	const plan: IWalkthroughPlan = {
		schemaVersion: WALKTHROUGH_PLAN_SCHEMA_VERSION,
		id,
		revision,
		title,
		scope,
		coverageGaps,
		entryStepId,
		steps,
	};
	return { plan, orderedSteps: graph.ordered };
}

function checkGraph(entryStepId: string, steps: readonly IWalkthroughStep[]): { readonly ordered: readonly IWalkthroughStep[]; readonly issues?: undefined } | { readonly ordered?: undefined; readonly issues: IWalkthroughPlanIssue[] } {
	const issues: IWalkthroughPlanIssue[] = [];

	const byId = new Map<string, IWalkthroughStep>();
	const indexById = new Map<string, number>();
	steps.forEach((step, i) => {
		if (byId.has(step.id)) {
			issues.push({ code: WalkthroughPlanIssueCode.DuplicateId, path: `steps[${i}].id`, message: `step id '${step.id}' is also used by steps[${indexById.get(step.id)}]` });
		} else {
			byId.set(step.id, step);
			indexById.set(step.id, i);
		}
	});
	if (issues.length) {
		return { issues };
	}

	if (!byId.has(entryStepId)) {
		issues.push({ code: WalkthroughPlanIssueCode.MissingTarget, path: 'entryStepId', message: `no step has id '${entryStepId}'` });
	}
	steps.forEach((step, i) => {
		if (step.next !== undefined && !byId.has(step.next)) {
			issues.push({ code: WalkthroughPlanIssueCode.MissingTarget, path: `steps[${i}].next`, message: `no step has id '${step.next}'` });
		}
		step.requires.forEach((req, j) => {
			if (!byId.has(req)) {
				issues.push({ code: WalkthroughPlanIssueCode.MissingTarget, path: `steps[${i}].requires[${j}]`, message: `no step has id '${req}'` });
			}
		});
	});
	if (issues.length) {
		return { issues };
	}

	const ordered: IWalkthroughStep[] = [];
	const order = new Map<string, number>();
	let current: IWalkthroughStep | undefined = byId.get(entryStepId);
	while (current) {
		order.set(current.id, ordered.length);
		ordered.push(current);
		if (current.next === undefined) {
			break;
		}
		if (order.has(current.next)) {
			issues.push({ code: WalkthroughPlanIssueCode.Cycle, path: `steps[${indexById.get(current.id)}].next`, message: `'next' of step '${current.id}' returns to step '${current.next}'` });
			break;
		}
		current = byId.get(current.next);
	}
	steps.forEach((step, i) => {
		if (!order.has(step.id)) {
			issues.push({ code: WalkthroughPlanIssueCode.UnreachableStep, path: `steps[${i}]`, message: `step '${step.id}' is not reached from the entry step` });
		}
	});
	if (issues.length) {
		return { issues };
	}

	steps.forEach((step, i) => {
		const position = order.get(step.id)!;
		step.requires.forEach((req, j) => {
			if (order.get(req)! >= position) {
				issues.push({ code: WalkthroughPlanIssueCode.PrerequisiteOrder, path: `steps[${i}].requires[${j}]`, message: `required step '${req}' does not precede step '${step.id}'` });
			}
		});
	});
	if (issues.length) {
		return { issues };
	}
	return { ordered };
}

function fail(...issues: IWalkthroughPlanIssue[]): WalkthroughPlanValidationResult {
	return { issues: issues.length ? issues : [{ code: WalkthroughPlanIssueCode.Schema, message: 'The plan does not match the walkthrough plan schema.' }] };
}
