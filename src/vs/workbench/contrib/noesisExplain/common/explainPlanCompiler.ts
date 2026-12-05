/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Trusted compiler: untrusted draft plan + the SAME `IExplainContext` that was
 * sent → walkthrough plan text (schema version 1).
 *
 * Trust boundary:
 * - The draft can only name context file ids and 1-based line numbers. A file
 *   id not in the context is `unknownFile`; lines outside that file's
 *   disclosed window are `lineOutOfRange`. Nothing else in the draft selects
 *   a location: no paths, URIs, hashes, ranges or step ids are read from it.
 * - Ranges are computed here, in zero-based UTF-16 code units, from the
 *   unredacted window (`sourceText`) of the same snapshot: from the first
 *   non-whitespace column of the first non-blank cited line to the end of
 *   `endLine` (exclusive end). Whitespace-only citations are `emptyRange`.
 * - `contentHash` is the context file's hash, which the collector computed
 *   with the walkthrough hash helper from the same snapshot as `sourceText`.
 * - Quotes must occur (after whitespace normalisation) in the cited lines of
 *   both the disclosed text and the source text; otherwise the claim is
 *   dropped (`quoteMismatch`).
 * - The result is checked with `validateWalkthroughPlan` before it is
 *   returned; `openPlanFromText` validates it again, and every anchor is
 *   re-verified against the live document at playback.
 *
 * Pure and synchronous: no I/O, no browser or node imports.
 */

import { getForbiddenPathReason, validateWalkthroughPlan } from '../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import {
	IWalkthroughClaim,
	IWalkthroughPlan,
	IWalkthroughSourceRange,
	IWalkthroughSourceRef,
	IWalkthroughStep,
	WALKTHROUGH_CONTENT_HASH_PATTERN,
	WALKTHROUGH_PLAN_ROOT_SELF,
	WALKTHROUGH_PLAN_SCHEMA_VERSION,
	WalkthroughClaimBasis,
	WalkthroughPlanLimits,
} from '../../noesisWalkthrough/common/walkthroughPlan.js';
import { ExplainIssueCode, IExplainIssue } from './explain.js';
import { IExplainContext, IExplainContextFile } from './explainContext.js';
import { ExplainDraftClaimBasis, IExplainDraftPlan } from './explainDraftPlan.js';

export interface IExplainCompileOptions {
	/** The depth's `maxSteps`; surviving steps beyond it are dropped (`tooManySteps`). */
	readonly maxSteps: number;
	/** Plan id of the compiled plan. */
	readonly planId: string;
}

export type ExplainCompileResult =
	| { readonly ok: true; readonly planText: string; readonly plan: IWalkthroughPlan; readonly issues: readonly IExplainIssue[] }
	| { readonly ok: false; readonly issues: readonly IExplainIssue[] };

/** Issues kept per compilation; further issues are counted in one summary issue. */
const MAX_ISSUES = 100;

/**
 * Draft basis → walkthrough v1 claim basis.
 *
 * - `code` means "directly visible in the cited lines", which is exactly the
 *   v1 `source-observation` basis; such claims must keep at least one
 *   verified evidence reference (`noEvidence` otherwise).
 * - `inference` maps to v1 `inference` and stays labelled as an inference.
 * - v1 `documented-intent` is never produced: the model cannot be trusted to
 *   tell documented intent from its own reading, and the walkthrough must not
 *   present model output as stated intent.
 */
const BASIS_MAP: Readonly<Record<ExplainDraftClaimBasis, WalkthroughClaimBasis>> = {
	code: 'source-observation',
	inference: 'inference',
};

/** Collapses whitespace runs to one space and trims. */
export function normalizeExplainQuoteWhitespace(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

class Issues {
	readonly list: IExplainIssue[] = [];
	private _dropped = 0;

	add(code: ExplainIssueCode, path: string, message: string): void {
		if (this.list.length < MAX_ISSUES) {
			this.list.push({ code, path, message });
		} else {
			this._dropped++;
		}
	}

	result(): readonly IExplainIssue[] {
		return this._dropped
			? [...this.list, { code: ExplainIssueCode.LimitExceeded, message: `${this._dropped} further issues were not reported.` }]
			: this.list;
	}
}

interface IResolvedSpan {
	readonly file: IExplainContextFile;
	readonly startLine: number;
	readonly endLine: number;
	readonly ref: IWalkthroughSourceRef;
}

/** Lines `[startLine, endLine]` (1-based, document numbering) of a window text. */
function windowLines(file: IExplainContextFile, text: string, startLine: number, endLine: number): string[] {
	return text.split('\n').slice(startLine - file.startLine, endLine - file.startLine + 1);
}

/** Computes the zero-based UTF-16 range of the cited lines in `sourceText`, or undefined if they are whitespace only. */
export function computeExplainRange(file: IExplainContextFile, startLine: number, endLine: number): IWalkthroughSourceRange | undefined {
	const lines = windowLines(file, file.sourceText, startLine, endLine);
	for (let i = 0; i < lines.length; i++) {
		const column = lines[i].search(/\S/);
		if (column !== -1) {
			return {
				startLine: startLine + i - 1,
				startColumn: column,
				endLine: endLine - 1,
				endColumn: lines[lines.length - 1].length,
			};
		}
	}
	return undefined;
}

class Compiler {

	private readonly _files = new Map<string, IExplainContextFile>();
	readonly issues = new Issues();

	constructor(context: IExplainContext) {
		for (const file of context.files) {
			// Only files whose trusted metadata is well formed (and whose window
			// texts have the declared line count) can be cited.
			const lineCount = file.endLine - file.startLine + 1;
			if (WALKTHROUGH_CONTENT_HASH_PATTERN.test(file.contentHash)
				&& file.relativePath.length > 0 && !getForbiddenPathReason(file.relativePath)
				&& Number.isSafeInteger(file.startLine) && file.startLine >= 1 && lineCount >= 1
				&& file.sourceText.split('\n').length === lineCount && file.text.split('\n').length === lineCount
				&& !this._files.has(file.id)) {
				this._files.set(file.id, file);
			}
		}
	}

	/** Resolves a cited span against the context, reporting why it cannot be used. */
	span(fileId: string, startLine: number, endLine: number, path: string): IResolvedSpan | undefined {
		const file = this._files.get(fileId);
		if (!file) {
			this.issues.add(ExplainIssueCode.UnknownFile, path, `'${fileId}' is not a file of the disclosed context.`);
			return undefined;
		}
		if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine > endLine || startLine < file.startLine || endLine > file.endLine) {
			this.issues.add(ExplainIssueCode.LineOutOfRange, path, `Lines ${startLine}-${endLine} are outside the disclosed lines ${file.startLine}-${file.endLine} of ${file.id}.`);
			return undefined;
		}
		const range = computeExplainRange(file, startLine, endLine);
		if (!range) {
			this.issues.add(ExplainIssueCode.EmptyRange, path, `Lines ${startLine}-${endLine} of ${file.id} contain only whitespace.`);
			return undefined;
		}
		return {
			file, startLine, endLine,
			ref: {
				workspaceRootId: WALKTHROUGH_PLAN_ROOT_SELF,
				relativePath: file.relativePath,
				snapshot: { kind: 'buffer', contentHash: file.contentHash },
				range,
			},
		};
	}

	/** Whether the normalised quote occurs in the span's disclosed text AND its source text. */
	quoteMatches(quote: string, span: IResolvedSpan): boolean {
		const disclosed = normalizeExplainQuoteWhitespace(windowLines(span.file, span.file.text, span.startLine, span.endLine).join('\n'));
		const source = normalizeExplainQuoteWhitespace(windowLines(span.file, span.file.sourceText, span.startLine, span.endLine).join('\n'));
		return disclosed.includes(quote) && source.includes(quote);
	}

	compile(draft: IExplainDraftPlan, options: IExplainCompileOptions): ExplainCompileResult {
		const maxSteps = Math.max(1, Math.min(Math.floor(options.maxSteps), WalkthroughPlanLimits.maxSteps));
		const accepted: { title: string; primary: IResolvedSpan; claims: IWalkthroughClaim[] }[] = [];
		const seenSpans = new Set<string>();
		const citedFileIds = new Set<string>();

		draft.steps.forEach((step, i) => {
			const path = `steps[${i}]`;
			if (accepted.length >= maxSteps) {
				this.issues.add(ExplainIssueCode.TooManySteps, path, `Only ${maxSteps} steps are kept at this depth.`);
				return;
			}
			const title = step.title.trim();
			if (!title) {
				this.issues.add(ExplainIssueCode.EmptyTitle, `${path}.title`, 'The step title is blank.');
				return;
			}
			const primary = this.span(step.file, step.startLine, step.endLine, path);
			if (!primary) {
				return;
			}
			const spanKey = `${primary.file.id}:${step.startLine}:${step.endLine}`;
			if (seenSpans.has(spanKey)) {
				this.issues.add(ExplainIssueCode.DuplicateStep, path, `An earlier step already cites ${primary.file.id} lines ${step.startLine}-${step.endLine}.`);
				return;
			}

			// One reference is the primary; evidence shares the rest of the per-step budget.
			let refBudget = WalkthroughPlanLimits.maxRefsPerStep - 1;
			const claims: IWalkthroughClaim[] = [];
			const claimFileIds = new Set<string>([primary.file.id]);
			step.claims.forEach((claim, j) => {
				const claimPath = `${path}.claims[${j}]`;
				const text = claim.text.trim();
				if (!text) {
					this.issues.add(ExplainIssueCode.EmptyClaim, `${claimPath}.text`, 'The claim text is blank.');
					return;
				}
				const evidence: IResolvedSpan[] = [];
				const seenEvidence = new Set<string>();
				claim.evidence.forEach((item, k) => {
					const evidencePath = `${claimPath}.evidence[${k}]`;
					const span = this.span(item.file, item.startLine, item.endLine, evidencePath);
					if (!span) {
						return;
					}
					const key = `${span.file.id}:${span.startLine}:${span.endLine}`;
					if (seenEvidence.has(key)) {
						return; // An exact repeat adds nothing.
					}
					seenEvidence.add(key);
					evidence.push(span);
				});

				if (evidence.length > refBudget) {
					this.issues.add(ExplainIssueCode.LimitExceeded, `${claimPath}.evidence`, `Evidence beyond ${WalkthroughPlanLimits.maxRefsPerStep} source references per step was dropped.`);
					evidence.length = Math.max(0, refBudget);
				}

				const quote = claim.quote === undefined ? '' : normalizeExplainQuoteWhitespace(claim.quote);
				if (quote) {
					// The quote must occur within one cited span: an evidence span, or the step's own lines.
					const spans = [...evidence, primary];
					if (!spans.some(span => this.quoteMatches(quote, span))) {
						this.issues.add(ExplainIssueCode.QuoteMismatch, `${claimPath}.quote`, 'The quote does not occur in the cited lines.');
						return;
					}
				}

				const basis = BASIS_MAP[claim.basis];
				if (basis === 'source-observation' && evidence.length === 0) {
					this.issues.add(ExplainIssueCode.NoEvidence, claimPath, 'A code claim has no verified evidence.');
					return;
				}
				refBudget -= evidence.length;
				for (const span of evidence) {
					claimFileIds.add(span.file.id);
				}
				claims.push({
					text,
					basis,
					evidence: evidence.map(span => span.ref),
					limitations: claim.limitations.map(l => l.trim()).filter(l => l.length > 0),
				});
			});

			if (claims.length === 0) {
				this.issues.add(ExplainIssueCode.NoClaims, path, 'No claim of the step survived.');
				return;
			}
			seenSpans.add(spanKey);
			for (const id of claimFileIds) {
				citedFileIds.add(id);
			}
			accepted.push({ title, primary, claims: claims.slice(0, WalkthroughPlanLimits.maxClaimsPerStep) });
		});

		if (accepted.length === 0) {
			return { ok: false, issues: this.issues.result() };
		}

		const steps: IWalkthroughStep[] = accepted.map((step, i) => {
			const id = `step-${i + 1}`;
			const base = { id, title: step.title, primary: step.primary.ref, claims: step.claims, related: [], requires: [] };
			return i + 1 < accepted.length ? { ...base, next: `step-${i + 2}` } : base;
		});

		// Scope: the disclosed window of each cited file, in context order.
		const scope: IWalkthroughSourceRef[] = [];
		for (const file of this._files.values()) {
			if (citedFileIds.has(file.id) && scope.length < WalkthroughPlanLimits.maxScopeRefs) {
				const range = computeExplainRange(file, file.startLine, file.endLine);
				if (range) {
					scope.push({ workspaceRootId: WALKTHROUGH_PLAN_ROOT_SELF, relativePath: file.relativePath, snapshot: { kind: 'buffer', contentHash: file.contentHash }, range });
				}
			}
		}

		const title = draft.title.trim() || accepted[0].title;
		const plan: IWalkthroughPlan = {
			schemaVersion: WALKTHROUGH_PLAN_SCHEMA_VERSION,
			id: options.planId,
			revision: 1,
			title: title.substring(0, WalkthroughPlanLimits.maxStringLength),
			scope,
			coverageGaps: draft.coverageGaps.map(g => g.trim()).filter(g => g.length > 0).slice(0, WalkthroughPlanLimits.maxCoverageGaps),
			entryStepId: steps[0].id,
			steps,
		};
		const planText = JSON.stringify(plan, undefined, '\t');

		const validation = validateWalkthroughPlan(planText);
		if (validation.issues) {
			for (const issue of validation.issues) {
				this.issues.add(ExplainIssueCode.Schema, issue.path ?? '', `The compiled plan is invalid (${issue.code}): ${issue.message}`);
			}
			return { ok: false, issues: this.issues.result() };
		}
		return { ok: true, planText, plan: validation.plan, issues: this.issues.result() };
	}
}

/**
 * Compiles a parsed draft against the context it was produced from. Never
 * throws for any draft. `ok: false` means no step survived (`noValidSteps`);
 * `issues` then says why.
 */
export function compileExplainDraftPlan(draft: IExplainDraftPlan, context: IExplainContext, options: IExplainCompileOptions): ExplainCompileResult {
	return new Compiler(context).compile(draft, options);
}
