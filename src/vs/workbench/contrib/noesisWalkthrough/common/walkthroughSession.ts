/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Pure walkthrough session state machine. Environment independent: anchor
 * verification and editor navigation are injected through
 * {@link IWalkthroughSessionHost}, so the session is unit-testable without an
 * editor.
 *
 * Epoch rule: every action (start, next, previous, resume, pause, stale
 * notification, stop) advances {@link WalkthroughSession.epoch} and cancels the
 * previous action's token. Asynchronous results of an older epoch are ignored.
 */

import { CancellationToken, CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../base/common/errors.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IWalkthroughAnchorView, IWalkthroughView, WalkthroughSessionState } from './walkthrough.js';
import { toEditorRange } from './walkthroughAnchor.js';
import { IWalkthroughPlan, IWalkthroughStep, WalkthroughAnchorStatus } from './walkthroughPlan.js';

/** Verification and navigation, provided by the workbench service (or a test). */
export interface IWalkthroughSessionHost {
	/**
	 * Verifies every reference of the step (primary, related, evidence). The
	 * first failing status wins. Must not navigate. When retainForReveal is false,
	 * release verification resources immediately (diagnostic re-check only).
	 */
	verifyStep(step: IWalkthroughStep, token: CancellationToken, retainForReveal?: boolean): Promise<IWalkthroughAnchorView>;

	/**
	 * Opens and reveals an already verified step. Returns `ok`, or the reason
	 * the step could not be shown. Must not change the selection.
	 */
	revealStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughAnchorView>;

	/** Synchronous freshness check at publication, after all asynchronous host calls. */
	checkStep?(step: IWalkthroughStep): IWalkthroughAnchorView;
}

const OK: IWalkthroughAnchorView = Object.freeze({ status: WalkthroughAnchorStatus.Ok });

export class WalkthroughSession extends Disposable {

	private readonly _onDidChange = this._register(new Emitter<void>());
	/** Fires whenever {@link view} changes. */
	readonly onDidChange: Event<void> = this._onDidChange.event;

	private _state: WalkthroughSessionState = WalkthroughSessionState.Preview;
	private _stepIndex = 0;
	private _anchor: IWalkthroughAnchorView = OK;
	private _stopped = false;
	private _epoch = 0;
	private _cts: CancellationTokenSource | undefined;
	private _pendingEpoch: number | undefined;
	private _view: IWalkthroughView | undefined;

	/**
	 * @param plan the validated plan
	 * @param steps the plan's steps in linear order (see `orderedSteps` of the validator)
	 */
	constructor(
		readonly plan: IWalkthroughPlan,
		readonly steps: readonly IWalkthroughStep[],
		private readonly _host: IWalkthroughSessionHost,
	) {
		super();
		if (steps.length === 0) {
			throw new Error('A walkthrough session needs at least one step');
		}
		this._view = this._computeView();
	}

	get state(): WalkthroughSessionState | undefined {
		return this._stopped ? undefined : this._state;
	}

	get stepIndex(): number {
		return this._stepIndex;
	}

	/** The current step, or `undefined` once stopped. */
	get step(): IWalkthroughStep | undefined {
		return this._stopped ? undefined : this.steps[this._stepIndex];
	}

	/** Advances with every action; late results of an older epoch are ignored. */
	get epoch(): number {
		return this._epoch;
	}

	/** Current presentation model; `undefined` once stopped. */
	get view(): IWalkthroughView | undefined {
		return this._view;
	}

	/** Whether the current step is verified and may be highlighted (`playing` or `paused`). */
	get isVerified(): boolean {
		return !this._stopped && (this._state === WalkthroughSessionState.Playing || this._state === WalkthroughSessionState.Paused);
	}

	/** From `preview`: verify and reveal the entry step. */
	start(): Promise<void> {
		if (this._stopped || this._state !== WalkthroughSessionState.Preview) {
			return Promise.resolve();
		}
		return this._display(0);
	}

	/** Following step, or `completed` from the last step. */
	next(): Promise<void> {
		if (!this._isNavigable()) {
			return Promise.resolve();
		}
		if (this._stepIndex === this.steps.length - 1) {
			this._beginAction();
			this._set(WalkthroughSessionState.Completed, this._stepIndex, OK);
			return Promise.resolve();
		}
		return this._display(this._stepIndex + 1);
	}

	/** Preceding step; from `completed` the last step. */
	previous(): Promise<void> {
		if (this._stopped) {
			return Promise.resolve();
		}
		if (this._state === WalkthroughSessionState.Completed) {
			return this._display(this.steps.length - 1);
		}
		if (!this._isNavigable() || this._stepIndex === 0) {
			return Promise.resolve();
		}
		return this._display(this._stepIndex - 1);
	}

	/** Whether a start/next/previous/resume is in flight. */
	get hasPendingMovement(): boolean {
		return this._pendingEpoch !== undefined && this._pendingEpoch === this._epoch;
	}

	/**
	 * Cancels any pending movement (whatever the current state) and moves
	 * `playing` → `paused`. Returns whether the state changed.
	 */
	pause(): boolean {
		if (this._stopped) {
			return false;
		}
		if (this._state === WalkthroughSessionState.Playing) {
			this._beginAction();
			this._set(WalkthroughSessionState.Paused, this._stepIndex, this._anchor);
			return true;
		}
		if (this.hasPendingMovement) {
			// E.g. a delayed resume or next from `paused`: the user took over, it must not land.
			this._beginAction();
		}
		return false;
	}

	/** From `paused` or `stale`: revalidate and re-reveal the current step. */
	resume(): Promise<void> {
		if (this._stopped || (this._state !== WalkthroughSessionState.Paused && this._state !== WalkthroughSessionState.Stale)) {
			return Promise.resolve();
		}
		return this._display(this._stepIndex);
	}

	/**
	 * A document cited by the current step changed. From `playing` or `paused`
	 * the step becomes `stale` immediately (no range is shown any more); the
	 * step is then re-verified to report the precise anchor status.
	 */
	async citedContentChanged(): Promise<void> {
		if (!this.isVerified) {
			return;
		}
		const { epoch, token } = this._beginAction();
		this._set(WalkthroughSessionState.Stale, this._stepIndex, { status: WalkthroughAnchorStatus.HashMismatch, message: localize('noesisWalkthrough.citedDocumentEdited', "A cited document was edited during the walkthrough.") });
		const step = this.steps[this._stepIndex];
		const anchor = await this._call(() => this._host.verifyStep(step, token, false));
		if (!anchor || epoch !== this._epoch || anchor.status === WalkthroughAnchorStatus.Ok) {
			// Edited back to the snapshot content: still stale until the user resumes or moves.
			return;
		}
		this._set(WalkthroughSessionState.Stale, this._stepIndex, anchor);
	}

	/** Ends the session: cancels pending work; {@link view} becomes `undefined`. */
	stop(): void {
		if (this._stopped) {
			return;
		}
		this._end();
		this._onDidChange.fire();
	}

	override dispose(): void {
		this._end();
		super.dispose();
	}

	private _end(): void {
		this._epoch++;
		this._cts?.dispose(true);
		this._cts = undefined;
		this._stopped = true;
		this._view = undefined;
	}

	private _isNavigable(): boolean {
		return !this._stopped && (this._state === WalkthroughSessionState.Playing || this._state === WalkthroughSessionState.Paused || this._state === WalkthroughSessionState.Stale);
	}

	private _beginAction(): { epoch: number; token: CancellationToken } {
		this._cts?.dispose(true);
		this._cts = new CancellationTokenSource();
		return { epoch: ++this._epoch, token: this._cts.token };
	}

	private async _display(index: number): Promise<void> {
		const { epoch, token } = this._beginAction();
		this._pendingEpoch = epoch;
		try {
			await this._doDisplay(index, epoch, token);
		} finally {
			if (this._pendingEpoch === epoch) {
				this._pendingEpoch = undefined;
			}
		}
	}

	private async _doDisplay(index: number, epoch: number, token: CancellationToken): Promise<void> {
		const step = this.steps[index];

		const verified = await this._call(() => this._host.verifyStep(step, token));
		if (epoch !== this._epoch || !verified) {
			return;
		}
		if (verified.status !== WalkthroughAnchorStatus.Ok) {
			this._set(WalkthroughSessionState.Stale, index, verified);
			return;
		}

		const revealed = await this._call(() => this._host.revealStep(step, token));
		if (epoch !== this._epoch || !revealed) {
			return;
		}
		if (revealed.status !== WalkthroughAnchorStatus.Ok) {
			this._set(WalkthroughSessionState.Stale, index, revealed);
			return;
		}
		const finalAnchor = this._host.checkStep?.(step) ?? OK;
		this._set(finalAnchor.status === WalkthroughAnchorStatus.Ok ? WalkthroughSessionState.Playing : WalkthroughSessionState.Stale, index, finalAnchor);
	}

	/** Runs a host call; errors other than cancellation become `unreadable`, cancellation yields `undefined`. */
	private async _call(fn: () => Promise<IWalkthroughAnchorView>): Promise<IWalkthroughAnchorView | undefined> {
		try {
			return await fn();
		} catch (e) {
			if (isCancellationError(e)) {
				return undefined;
			}
			return { status: WalkthroughAnchorStatus.Unreadable, message: e instanceof Error ? e.message : String(e) };
		}
	}

	private _set(state: WalkthroughSessionState, index: number, anchor: IWalkthroughAnchorView): void {
		if (this._stopped) {
			return;
		}
		this._state = state;
		this._stepIndex = index;
		this._anchor = anchor;
		this._view = this._computeView();
		this._onDidChange.fire();
	}

	private _computeView(): IWalkthroughView {
		const step = this.steps[this._stepIndex];
		const state = this._state;
		const verified = state === WalkthroughSessionState.Playing || state === WalkthroughSessionState.Paused;
		const navigable = verified || state === WalkthroughSessionState.Stale;
		return Object.freeze({
			state,
			planId: this.plan.id,
			planTitle: this.plan.title,
			coverageGaps: this.plan.coverageGaps,
			stepIndex: this._stepIndex,
			stepCount: this.steps.length,
			stepId: step.id,
			stepTitle: step.title,
			claims: step.claims,
			relativePath: step.primary.relativePath,
			range: verified ? toEditorRange(step.primary.range) : undefined,
			anchor: this._anchor,
			canGoNext: navigable,
			canGoPrevious: (navigable && this._stepIndex > 0) || state === WalkthroughSessionState.Completed,
		});
	}
}
