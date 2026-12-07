/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { Event } from '../../../../base/common/event.js';
import { URI } from '../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { IWalkthroughView } from '../common/walkthrough.js';
import { IWalkthroughPlanIssue } from '../common/walkthroughPlan.js';

export const IWalkthroughService = createDecorator<IWalkthroughService>('noesisWalkthroughService');

export type WalkthroughOpenResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly issues: readonly IWalkthroughPlanIssue[] };

/**
 * Owns the walkthrough session: plan loading and validation, anchor
 * verification, editor navigation and restoration. The presenter (UI) owns
 * all visuals and only reads {@link view} and {@link editor}.
 *
 * Behavioural guarantees:
 *
 * 1. **Open.** A successful {@link openPlan} leaves the session in `preview`;
 *    nothing navigates until {@link start}. Opening another plan first stops
 *    the current session. A failed open leaves any current session untouched.
 *
 * 2. **Editor.** {@link editor} is defined only while that editor currently
 *    shows the verified current step's resource. Before {@link onDidChange}
 *    fires for a verified step, the service has opened and revealed it. The
 *    presenter owns ALL visuals (decorations, annotation, controls); it must
 *    clear them whenever {@link editor} or {@link view} is undefined or the
 *    editor changes, and must never change the selection or the active editor
 *    itself.
 *
 * 3. **Navigation ownership.** The service owns navigation and restoration. A
 *    user-initiated selection change, or switching away from the step's
 *    editor, pauses the session (`paused`; {@link editor} becomes undefined if
 *    the step's resource is no longer shown there). Scrolling and focusing the
 *    annotation do not pause.
 *
 * 4. **Movement.** {@link next} on the last step moves to `completed`
 *    ({@link editor} undefined). {@link previous} from `completed` returns to
 *    the last step, `playing`. {@link next}/{@link previous} from `paused` or
 *    `stale` are explicit user actions: they move and revalidate.
 *    {@link resume} revalidates and re-reveals.
 *
 * 5. **Staleness.** Any failed anchor makes the step `stale`: `view.range` and
 *    {@link editor} are undefined and no guessed range is ever highlighted. The
 *    user may still go previous/next or stop. An edit to a cited document while
 *    `playing` or `paused` makes the step `stale`.
 *
 * 6. **Stop.** {@link stop} cancels pending work, sets {@link view} to
 *    undefined and restores the editor/view state captured at {@link start} if
 *    the user has not taken navigation over since. It never closes tabs,
 *    modifies documents or restores into a changed document. Late asynchronous
 *    results that arrive after stop or after a newer action have no effect
 *    (each action advances an epoch).
 */
export interface IWalkthroughService {
	readonly _serviceBrand: undefined;

	/** Fires whenever {@link view} or {@link editor} changes. */
	readonly onDidChange: Event<void>;

	/** Current presentation model; `undefined` when no session exists (stopped). */
	readonly view: IWalkthroughView | undefined;

	/** Editor showing the verified current step, see guarantee 2. */
	readonly editor: ICodeEditor | undefined;

	/**
	 * Reads and validates a `*.walkthrough.json` plan. On success the session
	 * is in `preview`; on failure the issues are returned and any current
	 * session is untouched.
	 */
	openPlan(resource: URI, token: CancellationToken): Promise<WalkthroughOpenResult>;

	/**
	 * Validates walkthrough plan text that is not stored in a file (e.g. a plan
	 * compiled from model output) exactly like {@link openPlan}: same validator,
	 * same limits (including the UTF-8 byte size limit), same outcome (`preview`
	 * on success; issues and an untouched session on failure). Nothing is
	 * written to disk.
	 *
	 * @param origin Synthetic URI (e.g. scheme `noesis-explain`) identifying the
	 * plan's origin for labels and diagnostics. It is never read or written.
	 * @param workspaceFolder Must be the URI of an open workspace folder; plan
	 * root `"."` resolves to it.
	 *
	 * Shares the load generation of {@link openPlan}: a newer `openPlan`,
	 * `openPlanFromText` or {@link stop} cancels a pending one, and vice versa.
	 * The result is always delivered asynchronously.
	 */
	openPlanFromText(text: string, origin: URI, workspaceFolder: URI, token: CancellationToken): Promise<WalkthroughOpenResult>;

	/** From `preview`: capture editor state, verify and reveal the entry step. */
	start(): Promise<void>;

	/** Move to the following step, or to `completed` from the last step. */
	next(): Promise<void>;

	/** Move to the preceding step; from `completed` return to the last step. */
	previous(): Promise<void>;

	/** Pause playback; keeps the current step. */
	pause(): void;

	/** Revalidate and re-reveal the current step. */
	resume(): Promise<void>;

	/** End the session, see guarantee 6. */
	stop(): void;
}
