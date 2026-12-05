/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Remote disclosure consent. Before any context is sent to a remote provider
 * the user confirms it once, or remembers it for one workspace folder, one
 * endpoint origin and one model. A change of any of the three needs consent
 * again. Remembered consent is revocable (`noesis.explain.revokeConsent`).
 */

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { IExplainDisclosureSummary } from './explain.js';

export type ExplainConsentDecision = 'once' | 'always' | 'deny';

export const IExplainConsentService = createDecorator<IExplainConsentService>('noesisExplainConsentService');

export interface IExplainConsentService {
	readonly _serviceBrand: undefined;

	/**
	 * Asks the user whether `summary` may be sent. `always` also remembers the
	 * consent for the summary's workspace folder, origin and model. Resolves
	 * `deny` if the user cancels or `token` is cancelled.
	 */
	confirm(summary: IExplainDisclosureSummary, token: CancellationToken): Promise<ExplainConsentDecision>;

	/** Whether consent is remembered for the summary's workspace folder, endpoint origin and model. */
	hasRemembered(summary: IExplainDisclosureSummary): boolean;

	/** Forgets every remembered consent. */
	revokeAll(): Promise<void>;
}

/** One remembered consent. */
export interface IExplainConsentEntry {
	readonly workspaceFolder: string;
	readonly origin: string;
	readonly model: string;
}

/** The remembered-consent entry of `summary`, or undefined if it cannot be remembered (not remote, no endpoint or no folder). */
export function explainConsentEntry(summary: IExplainDisclosureSummary): IExplainConsentEntry | undefined {
	if (!summary.remote || !summary.endpoint || !summary.workspaceFolder) {
		return undefined;
	}
	return { workspaceFolder: summary.workspaceFolder.toString(), origin: summary.endpoint.origin, model: summary.endpoint.model };
}

export function isSameExplainConsentEntry(a: IExplainConsentEntry, b: IExplainConsentEntry): boolean {
	return a.workspaceFolder === b.workspaceFolder && a.origin === b.origin && a.model === b.model;
}

/** Parses stored entries; malformed and legacy host-only entries are ignored (fail closed). */
export function parseExplainConsentEntries(raw: string | undefined): IExplainConsentEntry[] {
	if (!raw) {
		return [];
	}
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(json)) {
		return [];
	}
	const entries: IExplainConsentEntry[] = [];
	for (const item of json) {
		if (typeof item === 'object' && item !== null
			&& typeof item.workspaceFolder === 'string' && typeof item.origin === 'string' && typeof item.model === 'string') {
			entries.push({ workspaceFolder: item.workspaceFolder, origin: item.origin, model: item.model });
		}
	}
	return entries;
}
