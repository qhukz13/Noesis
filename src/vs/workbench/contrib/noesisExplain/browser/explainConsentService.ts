/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IDisposable } from '../../../../base/common/lifecycle.js';
import Severity from '../../../../base/common/severity.js';
import { localize } from '../../../../nls.js';
import { IDialogService } from '../../../../platform/dialogs/common/dialogs.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { EXPLAIN_CONSENT_STORAGE_KEY, IExplainDisclosureSummary } from '../common/explain.js';
import { ExplainConsentDecision, explainConsentEntry, IExplainConsentService, isSameExplainConsentEntry, parseExplainConsentEntries } from '../common/explainConsent.js';

/**
 * Remembered consent is stored per profile (never per workspace, so a
 * workspace cannot grant itself consent) and for this machine only: consent to
 * disclose source is not synced to other machines.
 */
const CONSENT_SCOPE = StorageScope.PROFILE;
const CONSENT_TARGET = StorageTarget.MACHINE;

/** Builds the consent dialog detail: model, files with line ranges and bytes, totals. Contains no file content. */
export function explainConsentDetail(summary: IExplainDisclosureSummary): string {
	const lines: string[] = [];
	const native = summary.endpoint?.native;
	if (summary.endpoint && native) {
		// A native language model: the identity consent is bound to is vendor + providing extension + model.
		lines.push(localize('noesisExplain.consent.nativeVendor', "Language model provider: {0} (vendor {1})", native.vendorDisplayName, native.vendor));
		lines.push(localize('noesisExplain.consent.nativeExtension', "Provided by extension: {0}", native.extensionId));
		lines.push(localize('noesisExplain.consent.nativeModel', "Model: {0} ({1})", native.modelName, summary.endpoint.model));
		lines.push(localize('noesisExplain.consent.nativeRemote', "The extension decides where the code is sent; treat it as remote."));
	} else if (summary.endpoint) {
		lines.push(localize('noesisExplain.consent.origin', "Endpoint: {0}", summary.endpoint.origin));
		lines.push(localize('noesisExplain.consent.model', "Model: {0}", summary.endpoint.model));
	}
	lines.push(localize('noesisExplain.consent.files', "Files:"));
	for (const file of summary.files) {
		lines.push(localize('noesisExplain.consent.file', "  {0} {1}, lines {2}–{3}, {4} bytes", file.id, file.relativePath, file.startLine, file.endLine, file.bytes));
	}
	lines.push(localize('noesisExplain.consent.total', "Total: {0} bytes, {1} redactions", summary.totalBytes, summary.totalRedactions));
	lines.push(localize('noesisExplain.consent.bestEffort', "Secret redaction is best effort; review the files above before sending."));
	return lines.join('\n');
}

export class ExplainConsentService implements IExplainConsentService {

	declare readonly _serviceBrand: undefined;

	constructor(
		@IDialogService private readonly _dialogService: IDialogService,
		@IStorageService private readonly _storageService: IStorageService,
	) { }

	async confirm(summary: IExplainDisclosureSummary, token: CancellationToken): Promise<ExplainConsentDecision> {
		if (token.isCancellationRequested) {
			return 'deny';
		}
		const host = summary.endpoint?.host ?? summary.providerDisplayName;
		const entry = explainConsentEntry(summary);
		const buttons: { label: string; run: () => ExplainConsentDecision }[] = [
			{ label: localize({ key: 'noesisExplain.consent.once', comment: ['&& denotes a mnemonic'] }, "Send &&once"), run: () => 'once' },
		];
		if (entry) {
			buttons.push({ label: localize({ key: 'noesisExplain.consent.always', comment: ['&& denotes a mnemonic'] }, "&&Always for this workspace"), run: () => 'always' });
		}

		let listener: IDisposable | undefined;
		const cancelled = new Promise<ExplainConsentDecision>(resolve => {
			listener = token.onCancellationRequested(() => resolve('deny'));
		});
		let decision: ExplainConsentDecision;
		try {
			const prompt = this._dialogService.prompt<ExplainConsentDecision>({
				type: Severity.Warning,
				message: localize('noesisExplain.consent.title', "Send code to {0}?", host),
				detail: explainConsentDetail(summary),
				buttons,
				cancelButton: { label: localize('noesisExplain.consent.cancel', "Cancel"), run: () => 'deny' },
			}).then(result => result.result ?? 'deny', () => 'deny' as const);
			decision = await Promise.race([prompt, cancelled]);
		} finally {
			listener?.dispose();
		}
		if (token.isCancellationRequested) {
			return 'deny';
		}
		if (decision === 'always' && entry) {
			const entries = this._entries().filter(e => !isSameExplainConsentEntry(e, entry));
			entries.push(entry);
			this._storageService.store(EXPLAIN_CONSENT_STORAGE_KEY, JSON.stringify(entries), CONSENT_SCOPE, CONSENT_TARGET);
		}
		return decision;
	}

	hasRemembered(summary: IExplainDisclosureSummary): boolean {
		const entry = explainConsentEntry(summary);
		return !!entry && this._entries().some(e => isSameExplainConsentEntry(e, entry));
	}

	async revokeAll(): Promise<void> {
		this._storageService.remove(EXPLAIN_CONSENT_STORAGE_KEY, CONSENT_SCOPE);
	}

	private _entries() {
		return parseExplainConsentEntries(this._storageService.get(EXPLAIN_CONSENT_STORAGE_KEY, CONSENT_SCOPE));
	}
}
