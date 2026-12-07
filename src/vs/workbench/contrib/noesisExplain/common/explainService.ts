/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { Event } from '../../../../base/common/event.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { IExplainLanguageModel, IExplainProgress, IExplainRequest, IExplainResult } from './explain.js';

export const IExplainService = createDecorator<IExplainService>('noesisExplainService');

/**
 * Turns an explain request into a compiled, validated walkthrough plan text.
 * Interface only; the implementation is V2-02.
 *
 * Guarantees the implementation must keep:
 * - Read-only: reads documents and workspace files; never writes files, runs
 *   shells or git, or executes editor commands.
 * - Discloses only the `IExplainContext` it reports in
 *   {@link IExplainProgress.disclosure}; for a remote provider only after
 *   consent for that endpoint.
 * - Never throws for expected failures; returns `{ ok: false, error }`.
 *   Cancellation resolves with `cancelled`.
 * - At most one explanation runs at a time; a new `explain` cancels the
 *   previous one, which resolves with `cancelled`.
 * - Does not open the plan; the caller passes `planText` to
 *   `IWalkthroughService.openPlanFromText`.
 */
export interface IExplainService {
	readonly _serviceBrand: undefined;

	/** Fires when {@link busy} changes. */
	readonly onDidChange: Event<void>;

	/** True while an explanation is running. */
	readonly busy: boolean;

	explain(request: IExplainRequest, onProgress: (progress: IExplainProgress) => void, token: CancellationToken): Promise<IExplainResult>;

	/**
	 * The selectable native language models (`ILanguageModelsService`) an
	 * explanation can use, via `noesis.explain.languageModel.id` or
	 * {@link IExplainRequest.modelId}. Resolves the native model list (which may
	 * activate model-providing extensions); sends nothing. Empty if the native
	 * bridge is not available. Never rejects except for cancellation.
	 */
	getLanguageModels(token: CancellationToken): Promise<readonly IExplainLanguageModel[]>;

	/** Forgets every recorded remote disclosure consent. */
	revokeConsent(): Promise<void>;
}
