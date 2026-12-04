/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { URI } from '../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IWalkthroughView } from '../common/walkthrough.js';
import { WalkthroughPlanIssueCode } from '../common/walkthroughPlan.js';
import { IWalkthroughService, WalkthroughOpenResult } from './walkthroughService.js';

/**
 * Placeholder implementation (NW-01). Never creates a session. Replaced by
 * the engine in NW-02; this file is owned by Core.
 */
export class WalkthroughService extends Disposable implements IWalkthroughService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	get view(): IWalkthroughView | undefined {
		return undefined;
	}

	get editor(): ICodeEditor | undefined {
		return undefined;
	}

	async openPlan(_resource: URI, _token: CancellationToken): Promise<WalkthroughOpenResult> {
		return { ok: false, issues: [{ code: WalkthroughPlanIssueCode.ParseError, message: 'Walkthrough playback is not implemented yet.' }] };
	}

	async start(): Promise<void> { }

	async next(): Promise<void> { }

	async previous(): Promise<void> { }

	pause(): void { }

	async resume(): Promise<void> { }

	stop(): void { }
}

registerSingleton(IWalkthroughService, WalkthroughService, InstantiationType.Delayed);
