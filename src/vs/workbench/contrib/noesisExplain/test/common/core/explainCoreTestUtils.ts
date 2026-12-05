/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI } from '../../../../../../base/common/uri.js';
import { computeWalkthroughContentHash, normalizeWalkthroughText } from '../../../../noesisWalkthrough/common/walkthroughAnchor.js';
import { utf8ByteLength } from '../../../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { IExplainContext, IExplainContextFile } from '../../../common/explainContext.js';
import { IExplainDraftClaim, IExplainDraftEvidence, IExplainDraftPlan, IExplainDraftStep } from '../../../common/explainDraftPlan.js';
import { countExplainRedactions, redactExplainText } from '../../../common/explainRedaction.js';

export const TEST_WORKSPACE = URI.parse('explain-test:/workspace');

/**
 * Builds a context file the way the collector does: one normalised snapshot,
 * redacted as a whole, windowed to 1-based `[startLine, endLine]`.
 */
export async function contextFile(id: string, relativePath: string, documentText: string, startLine: number, endLine: number): Promise<IExplainContextFile> {
	const normalized = normalizeWalkthroughText(documentText);
	const lines = normalized.split('\n');
	const redacted = redactExplainText(normalized);
	const text = redacted.text.split('\n').slice(startLine - 1, endLine).join('\n');
	return {
		id,
		relativePath,
		startLine,
		endLine,
		documentLineCount: lines.length,
		text,
		sourceText: lines.slice(startLine - 1, endLine).join('\n'),
		contentHash: await computeWalkthroughContentHash(documentText),
		bytes: utf8ByteLength(text),
		redactions: countExplainRedactions(redacted.redactions, startLine - 1, endLine - 1),
		truncated: startLine > 1 || endLine < lines.length,
	};
}

export function contextOf(...files: IExplainContextFile[]): IExplainContext {
	return {
		workspaceFolder: TEST_WORKSPACE,
		files,
		totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
		totalRedactions: files.reduce((sum, f) => sum + f.redactions, 0),
		excluded: [],
	};
}

export function evidence(file: string, startLine: number, endLine = startLine): IExplainDraftEvidence {
	return { file, startLine, endLine };
}

export function codeClaim(text: string, evidenceItems: IExplainDraftEvidence[], quote?: string): IExplainDraftClaim {
	return quote === undefined
		? { text, basis: 'code', evidence: evidenceItems, limitations: [] }
		: { text, basis: 'code', evidence: evidenceItems, limitations: [], quote };
}

export function inferenceClaim(text: string, evidenceItems: IExplainDraftEvidence[] = []): IExplainDraftClaim {
	return { text, basis: 'inference', evidence: evidenceItems, limitations: ['Only part of the code was shown.'] };
}

export function draftStep(title: string, file: string, startLine: number, endLine: number, claims: IExplainDraftClaim[]): IExplainDraftStep {
	return { title, file, startLine, endLine, claims };
}

export function draftPlan(steps: IExplainDraftStep[], title = 'How main works'): IExplainDraftPlan {
	return { title, coverageGaps: ['Callers were not shown.'], steps };
}
