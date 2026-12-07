/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IRange } from '../../../../editor/common/core/range.js';
import { IWalkthroughClaim, WalkthroughAnchorStatus } from './walkthroughPlan.js';

/**
 * Walkthrough session state. "Stopped" (no session) is represented by
 * `IWalkthroughService.view === undefined`, not by a state value.
 */
export const enum WalkthroughSessionState {
	/** A plan is loaded; nothing navigates until `start()`. */
	Preview = 'preview',
	/** The current step is verified and shown in its editor. */
	Playing = 'playing',
	/** The user took navigation over, or paused explicitly. */
	Paused = 'paused',
	/** An anchor of the current step failed verification. Never highlight a guessed range. */
	Stale = 'stale',
	/** `next()` was invoked on the last step. */
	Completed = 'completed',
}

export interface IWalkthroughAnchorView {
	readonly status: WalkthroughAnchorStatus;
	/** Human readable detail for a non-`ok` status. */
	readonly message?: string;
}

/**
 * Plain-data presentation model of the current session. Produced by the
 * service, consumed by the presenter. Contains no services or disposables.
 */
export interface IWalkthroughView {
	readonly state: WalkthroughSessionState;
	readonly planId: string;
	readonly planTitle: string;
	readonly coverageGaps: readonly string[];
	/** Zero-based index of the current step. */
	readonly stepIndex: number;
	readonly stepCount: number;
	readonly stepId: string;
	readonly stepTitle: string;
	readonly claims: readonly IWalkthroughClaim[];
	/** Workspace-relative path of the current step's primary reference. */
	readonly relativePath: string;
	/**
	 * 1-based editor range of the primary reference. Defined only when the
	 * step's anchors are verified; always undefined while `stale`.
	 */
	readonly range: IRange | undefined;
	readonly anchor: IWalkthroughAnchorView;
	readonly canGoNext: boolean;
	readonly canGoPrevious: boolean;
}

/** Command ids. `open` accepts an optional plan `URI` argument. */
export const WalkthroughCommandId = Object.freeze({
	Open: 'noesis.walkthrough.open',
	Start: 'noesis.walkthrough.start',
	Next: 'noesis.walkthrough.next',
	Previous: 'noesis.walkthrough.previous',
	Pause: 'noesis.walkthrough.pause',
	Resume: 'noesis.walkthrough.resume',
	Stop: 'noesis.walkthrough.stop',
});

/** Context key holding `''` (no session) or the current {@link WalkthroughSessionState}. */
export const WALKTHROUGH_STATE_CONTEXT_KEY = 'noesisWalkthroughState';

/** Value of {@link WALKTHROUGH_STATE_CONTEXT_KEY} when no session exists. */
export const WALKTHROUGH_STATE_NONE = '';

export type WalkthroughAction = 'start' | 'next' | 'previous' | 'pause' | 'resume' | 'stop';

/**
 * DOM hooks for automated verification. These are stable contract, not styling.
 *
 * - Every presenter surface (annotation or non-editor notice, including the
 *   preview, stale and completed states) has class {@link surfaceClass} and the
 *   attributes {@link stateAttribute} (session state) and {@link stepIdAttribute}.
 * - Every control button carries {@link actionAttribute} with a {@link WalkthroughAction}.
 * - Highlighted source lines/range use decoration class {@link highlightClass}.
 */
export const WalkthroughDomHooks = Object.freeze({
	surfaceClass: 'noesis-walkthrough-surface',
	stateAttribute: 'data-state',
	stepIdAttribute: 'data-step-id',
	actionAttribute: 'data-noesis-action',
	highlightClass: 'noesis-walkthrough-highlight',
});
