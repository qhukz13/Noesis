/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Sequencer } from '../../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../base/common/errors.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { isEqual, joinPath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { ICodeEditor, getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { ICodeEditorViewState, ScrollType } from '../../../../editor/common/editorCommon.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { localize } from '../../../../nls.js';
import { EditorActivation } from '../../../../platform/editor/common/editor.js';
import { FileOperationResult, IFileService, toFileOperationResult } from '../../../../platform/files/common/files.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IWorkspaceContextService, IWorkspaceFolder } from '../../../../platform/workspace/common/workspace.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { GroupIdentifier, IEditorPane } from '../../../common/editor.js';
import { IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { ITextEditorService } from '../../../services/textfile/common/textEditorService.js';
import { IWalkthroughAnchorView, IWalkthroughView, WalkthroughSessionState } from '../common/walkthrough.js';
import { toEditorRange } from '../common/walkthroughAnchor.js';
import { changedAnchor, unknownRootAnchor, WalkthroughAnchorVerifier, WalkthroughStepLease } from '../common/walkthroughAnchorVerifier.js';
import { IWalkthroughPlanIssue, IWalkthroughStep, WALKTHROUGH_PLAN_ROOT_SELF, WalkthroughAnchorStatus, WalkthroughPlanIssueCode, WalkthroughPlanLimits } from '../common/walkthroughPlan.js';
import { validateWalkthroughPlan } from '../common/walkthroughPlanValidator.js';
import { IWalkthroughSessionHost, WalkthroughSession } from '../common/walkthroughSession.js';
import { IWalkthroughService, WalkthroughOpenResult } from './walkthroughService.js';

const OK: IWalkthroughAnchorView = Object.freeze({ status: WalkthroughAnchorStatus.Ok });

/** Editor state captured at `start()`, restored on `stop()` (guarantee 6). */
interface ICapturedEditorState {
	readonly groupId: GroupIdentifier;
	readonly input: EditorInput;
	readonly model: ITextModel | undefined;
	readonly alternativeVersionId: number | undefined;
	readonly viewState: ICodeEditorViewState | undefined;
}

/** The code editor the service last revealed a step in. */
interface IRevealedEditor {
	readonly editor: ICodeEditor;
	readonly resource: URI;
	readonly step: IWalkthroughStep;
}

/**
 * Walkthrough service: plan loading, anchor verification, navigation and
 * restoration. Owns no visuals; see {@link IWalkthroughService}.
 *
 * Ordering rules:
 * - Plan loads carry a load id; `stop()` and newer loads cancel them, and an
 *   obsolete load never installs its session.
 * - Every editor navigation (step reveal and stop restoration)
 *   runs on one sequencer and is skipped if it became obsolete before it
 *   started; restoration is tied to the navigation generation of its `stop()`.
 * - Cited models are observed from acquisition (see {@link WalkthroughStepLease});
 *   an edit before the step is published makes it stale.
 */
export class WalkthroughService extends Disposable implements IWalkthroughService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private _session: WalkthroughSession | undefined;
	private readonly _sessionStore = this._register(new MutableDisposable<DisposableStore>());

	/** Workspace folder containing the plan file (root `"."`). */
	private _planFolder: IWorkspaceFolder | undefined;

	private _loadId = 0;
	private _loadCts: CancellationTokenSource | undefined;

	/** Advanced by start, stop and navigation takeover; guards restoration. */
	private _navGeneration = 0;
	private readonly _navQueue = new Sequencer();
	private _restoration: Promise<void> = Promise.resolve();

	private readonly _verifier: WalkthroughAnchorVerifier;
	/** Lease of the last verification that has not been shown yet. */
	private readonly _candidate = this._register(new MutableDisposable<WalkthroughStepLease>());
	/** Lease of the shown step; its edits make the step stale. */
	private readonly _lease = this._register(new MutableDisposable<WalkthroughStepLease>());
	private readonly _leaseListener = this._register(new MutableDisposable());

	private _revealed: IRevealedEditor | undefined;
	private readonly _activeSelectionListener = this._register(new MutableDisposable());
	private readonly _revealedListeners = this._register(new MutableDisposable<DisposableStore>());
	/** > 0 while the service itself opens, reveals or restores; events then are not the user's. */
	private _revealing = 0;
	private _openingResource: URI | undefined;
	private _restoringResource: URI | undefined;

	private _editor: ICodeEditor | undefined;

	private _captured: ICapturedEditorState | undefined;
	/** Navigation may be owned even when there was no editor to capture. */
	private _started = false;
	/** Set by a user-initiated selection change or editor switch; reset only at start. */
	private _userTookOver = false;

	private readonly _host: IWalkthroughSessionHost = {
		verifyStep: (step, token, retainForReveal) => this._verifyStep(step, token, retainForReveal),
		revealStep: (step, token) => this._revealStep(step, token),
		checkStep: step => this._lease.value?.step === step && this._lease.value.isUnchanged() ? OK : changedAnchor(),
	};

	constructor(
		@IFileService private readonly _fileService: IFileService,
		@IWorkspaceContextService private readonly _workspaceContextService: IWorkspaceContextService,
		@ITextModelService textModelService: ITextModelService,
		@IEditorService private readonly _editorService: IEditorService,
		@IEditorGroupsService private readonly _editorGroupsService: IEditorGroupsService,
		@ITextEditorService private readonly _textEditorService: ITextEditorService,
	) {
		super();
		this._verifier = new WalkthroughAnchorVerifier(_fileService, textModelService, id => this._resolveRoot(id)?.uri);
		this._register(this._editorService.onDidActiveEditorChange(() => this._onDidActiveEditorChange()));
	}

	get view(): IWalkthroughView | undefined {
		return this._session?.view;
	}

	get editor(): ICodeEditor | undefined {
		return this._editor;
	}

	override dispose(): void {
		this._loadCts?.dispose(true);
		this._loadCts = undefined;
		this._navGeneration++;
		this._loadId++;
		this._session = undefined;
		this._started = false;
		super.dispose();
	}

	//#region Plan

	openPlan(resource: URI, token: CancellationToken): Promise<WalkthroughOpenResult> {
		return this._loadPlan(
			loadToken => this._readPlanText(resource, loadToken),
			() => this._workspaceContextService.getWorkspaceFolder(resource) ?? undefined,
			token);
	}

	openPlanFromText(text: string, origin: URI, workspaceFolder: URI, token: CancellationToken): Promise<WalkthroughOpenResult> {
		const findFolder = () => this._workspaceContextService.getWorkspace().folders.find(folder => isEqual(folder.uri, workspaceFolder));
		return this._loadPlan(
			async () => findFolder()
				? text
				: { code: WalkthroughPlanIssueCode.ParseError, message: `The workspace folder '${workspaceFolder.toString()}' of plan '${origin.toString()}' is not open.` },
			findFolder,
			token);
	}

	/**
	 * The one plan load path for files and text: `readText` supplies the text,
	 * then the shared validator (with its byte-size limit) runs. Loads share
	 * `_loadId`/`_loadCts`, so a newer load or `stop()` cancels a pending one
	 * and an obsolete load never installs its session. `readText` is always
	 * awaited, so even a text load settles asynchronously. Nothing is written.
	 */
	private async _loadPlan(
		readText: (token: CancellationToken) => Promise<string | IWalkthroughPlanIssue>,
		resolvePlanFolder: () => IWorkspaceFolder | undefined,
		token: CancellationToken,
	): Promise<WalkthroughOpenResult> {
		const loadId = ++this._loadId;
		this._loadCts?.dispose(true);
		const cts = this._loadCts = new CancellationTokenSource(token);
		try {
			const read = await readText(cts.token);
			if (loadId !== this._loadId || cts.token.isCancellationRequested) {
				return { ok: false, issues: [{ code: WalkthroughPlanIssueCode.ParseError, message: 'Opening the plan was cancelled.' }] };
			}
			if (typeof read !== 'string') {
				return { ok: false, issues: [read] };
			}
			const result = validateWalkthroughPlan(read);
			if (result.issues) {
				return { ok: false, issues: result.issues };
			}

			// This load is complete; replacing the current session stops it first.
			this._loadCts = undefined;
			this.stop();
			// stop fires synchronously; listeners may themselves stop or open a plan.
			if (this._loadId !== loadId + 1 || cts.token.isCancellationRequested) {
				return { ok: false, issues: [{ code: WalkthroughPlanIssueCode.ParseError, message: 'Opening the plan was cancelled.' }] };
			}

			const store = new DisposableStore();
			const session = store.add(new WalkthroughSession(result.plan, result.orderedSteps, this._host));
			store.add(session.onDidChange(() => this._onSessionChange(session)));
			this._sessionStore.value = store;
			this._session = session;
			this._planFolder = resolvePlanFolder();
			this._userTookOver = false;
			this._captured = undefined;
			this._onDidChange.fire();
			return { ok: true };
		} finally {
			if (this._loadCts === cts) {
				this._loadCts = undefined;
			}
			cts.dispose();
		}
	}

	private async _readPlanText(resource: URI, token: CancellationToken): Promise<string | IWalkthroughPlanIssue> {
		const maxBytes = WalkthroughPlanLimits.maxPlanFileBytes;
		try {
			const stat = await this._fileService.stat(resource);
			if (!stat.isFile) {
				return { code: WalkthroughPlanIssueCode.ParseError, message: 'The plan is not a file.' };
			}
			if (stat.size > maxBytes) {
				return { code: WalkthroughPlanIssueCode.LimitExceeded, message: `The plan is ${stat.size} bytes; the limit is ${maxBytes} bytes.` };
			}
			if (token.isCancellationRequested) {
				return '';
			}
			const content = await this._fileService.readFile(resource, { limits: { size: maxBytes } }, token);
			if (content.value.byteLength > maxBytes) {
				return { code: WalkthroughPlanIssueCode.LimitExceeded, message: `The plan exceeds the limit of ${maxBytes} bytes.` };
			}
			// Strict UTF-8; a BOM is removed by the decoder.
			return new TextDecoder('utf-8', { fatal: true }).decode(content.value.buffer);
		} catch (e) {
			if (e instanceof Error && toFileOperationResult(e) === FileOperationResult.FILE_TOO_LARGE) {
				return { code: WalkthroughPlanIssueCode.LimitExceeded, message: `The plan exceeds the limit of ${maxBytes} bytes.` };
			}
			return { code: WalkthroughPlanIssueCode.ParseError, message: `The plan could not be read as UTF-8 text: ${e instanceof Error ? e.message : String(e)}` };
		}
	}

	//#endregion

	//#region Actions

	async start(): Promise<void> {
		const session = this._session;
		if (!session || session.state !== WalkthroughSessionState.Preview || session.hasPendingMovement) {
			return;
		}
		const generation = ++this._navGeneration;
		this._started = true;
		// Observe user takeover immediately, including while older navigation settles.
		this._captured = this._captureEditorState();
		this._userTookOver = false;
		this._trackActiveSelection();
		await this._navQueue.queue(async () => { });
		if (generation !== this._navGeneration || this._session !== session || session.state !== WalkthroughSessionState.Preview) {
			return;
		}
		// A pending setInput can temporarily pair the new input with the old model.
		// Capture the settled pair before this session starts navigating.
		this._captured = this._captureEditorState();
		await session.start();
	}

	async next(): Promise<void> {
		await this._session?.next();
	}

	async previous(): Promise<void> {
		await this._session?.previous();
	}

	pause(): void {
		this._candidate.clear();
		this._navGeneration++;
		this._session?.pause();
	}

	async resume(): Promise<void> {
		await this._session?.resume();
	}

	/** Clears the session synchronously; the returned promise joins queued restoration. */
	stop(): Promise<void> {
		// A pending plan load must not install its session after stop.
		this._loadId++;
		this._loadCts?.dispose(true);
		this._loadCts = undefined;

		const session = this._session;
		if (!session) {
			return this._restoration;
		}
		const generation = ++this._navGeneration;
		const captured = this._userTookOver ? undefined : this._captured;

		// Disposing the session cancels pending work and advances its epoch.
		this._session = undefined;
		this._sessionStore.clear();
		this._candidate.clear();
		this._lease.clear();
		this._leaseListener.clear();
		this._revealedListeners.clear();
		this._activeSelectionListener.clear();
		this._revealed = undefined;
		this._editor = undefined;
		this._captured = undefined;
		this._started = false;
		this._planFolder = undefined;
		this._userTookOver = false;
		this._onDidChange.fire();

		if (captured) {
			// Queued behind any in-flight reveal, so the restoration is the last navigation.
			return this._restoration = this._navQueue.queue(() => this._restoreEditorState(captured, generation)).catch(() => { /* best effort, never fatal */ });
		}
		return this._restoration = this._navQueue.queue(async () => { });
	}

	//#endregion

	//#region Session host

	private _resolveRoot(workspaceRootId: string): IWorkspaceFolder | undefined {
		if (workspaceRootId === WALKTHROUGH_PLAN_ROOT_SELF) {
			return this._planFolder;
		}
		const matches = this._workspaceContextService.getWorkspace().folders.filter(folder => folder.name === workspaceRootId);
		// Ambiguous names are treated as unknown rather than guessed.
		return matches.length === 1 ? matches[0] : undefined;
	}

	private async _verifyStep(step: IWalkthroughStep, token: CancellationToken, retainForReveal = true): Promise<IWalkthroughAnchorView> {
		this._candidate.clear();
		const { anchor, lease } = await this._verifier.verifyStep(step, token);
		if (lease) {
			if (token.isCancellationRequested) {
				lease.dispose();
				throw new CancellationError();
			}
			if (retainForReveal) {
				this._candidate.value = lease;
			} else {
				lease.dispose();
			}
		}
		return anchor;
	}

	private _revealStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		return this._navQueue.queue(() => this._doRevealStep(step, token));
	}

	private async _doRevealStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		if (token.isCancellationRequested) {
			throw new CancellationError();
		}
		const lease = this._candidate.value;
		if (!lease || lease.step !== step || !lease.isUnchanged()) {
			if (lease?.step === step) {
				this._candidate.clear();
			}
			return changedAnchor();
		}
		try {
			const root = this._resolveRoot(step.primary.workspaceRootId);
			if (!root) {
				return unknownRootAnchor(step.primary.workspaceRootId);
			}
			const resource = joinPath(root.uri, ...step.primary.relativePath.split('/'));

			// Input resolution can run arbitrary asynchronous work. Finish it before
			// the guarded navigation commit. Typed inputs and an explicit existing
			// group bypass the editor resolver and asynchronous group creation.
			const input = await this._textEditorService.resolveTextEditor({ resource });
			if (token.isCancellationRequested) {
				throw new CancellationError();
			}
			if (!lease.isUnchanged()) {
				return changedAnchor();
			}
			// Resolve an existing group before committing navigation. Keep the typed
			// input and explicit group so editor resolution cannot navigate late.
			const existing = this._editorService.findEditors(resource)[0];
			const group = (existing && this._editorGroupsService.getGroup(existing.groupId)) ?? this._editorGroupsService.activeGroup;
			this._openingResource = resource;
			this._revealing++;
			let pane: IEditorPane | undefined;
			try {
				// Pinned: never replace (close) the user's preview tab. No selection
				// option: opening must not change the selection.
				pane = await this._editorService.openEditor(input, { pinned: true, preserveFocus: true, activation: EditorActivation.PRESERVE }, group.id);
			} finally {
				this._revealing--;
				this._openingResource = undefined;
			}
			if (token.isCancellationRequested) {
				throw new CancellationError();
			}

			const editor = getCodeEditor(pane?.getControl());
			const model = editor?.getModel();
			if (!editor || !model || !isEqual(model.uri, resource)) {
				return { status: WalkthroughAnchorStatus.Unreadable, message: localize('noesisWalkthrough.notShown', "'{0}' could not be shown in a text editor.", step.primary.relativePath) };
			}
			// Edited while the editor was opening: never highlight unverified content.
			if (this._candidate.value !== lease || lease.getModel(resource) !== model || !lease.isUnchanged()) {
				return changedAnchor();
			}

			this._revealing++;
			try {
				// Reveal only: the selection is never set or changed.
				this._editorGroupsService.activateGroup(group);
				if (token.isCancellationRequested) {
					throw new CancellationError();
				}
				if (!lease.isUnchanged()) {
					return changedAnchor();
				}
				editor.revealRangeInCenterIfOutsideViewport(toEditorRange(step.primary.range), ScrollType.Smooth);
			} finally {
				this._revealing--;
			}

			// The session checks this lease again immediately before publishing playing.
			this._candidate.clearAndLeak();
			this._lease.value = lease;
			this._leaseListener.value = lease.onDidChangeContent(() => this._onCitedContentChanged(lease));
			this._setRevealed({ editor, resource, step });
			this._trackActiveSelection();
			return OK;
		} finally {
			// A successful reveal transfers ownership to _lease. Every other exit
			// (stale, cancellation, failed open) releases this verification's refs.
			if (this._candidate.value === lease) {
				this._candidate.clear();
			} else if (this._lease.value !== lease) {
				lease.dispose();
			}
		}
	}

	//#endregion

	//#region Editor tracking

	private _setRevealed(revealed: IRevealedEditor): void {
		this._revealed = revealed;
		const store = new DisposableStore();
		const editor = revealed.editor;

		store.add(editor.onDidChangeModel(() => this._updateEditor()));
		store.add(editor.onDidDispose(() => {
			if (this._revealed?.editor === editor) {
				this._revealed = undefined;
				this._revealedListeners.clear();
				this._updateEditor();
			}
		}));
		this._revealedListeners.value = store;
	}

	private _trackActiveSelection(): void {
		const editor = getCodeEditor(this._editorService.activeTextEditorControl);
		this._activeSelectionListener.value = editor?.onDidChangeCursorSelection(e => {
			if (((this._session && this._started) || this._restoringResource) && (e.source === 'keyboard' || e.source === 'mouse')) {
				this._onUserNavigation();
			}
		});
	}

	private _onDidActiveEditorChange(): void {
		this._trackActiveSelection();
		if (this._restoringResource && !isEqual(this._editorService.activeEditor?.resource, this._restoringResource)) {
			this._onUserNavigation();
		}
		if (!this._session) {
			return;
		}
		// An asynchronous open must not mask a user switching to another file.
		if (this._openingResource) {
			if (!isEqual(this._editorService.activeEditor?.resource, this._openingResource)) {
				this._onUserNavigation();
			}
			return;
		}
		if (this._revealing > 0) {
			return;
		}
		const revealed = this._revealed;
		if (revealed) {
			const active = getCodeEditor(this._editorService.activeTextEditorControl);
			if (active !== revealed.editor || !isEqual(revealed.editor.getModel()?.uri, revealed.resource)) {
				this._onUserNavigation();
			}
		} else if (this._started) {
			this._onUserNavigation();
		}
		this._updateEditor();
	}

	/** The user moved the selection or switched editors: they own navigation now. */
	private _onUserNavigation(): void {
		this._candidate.clear();
		this._userTookOver = true;
		this._navGeneration++;
		// Pauses when playing; cancels any pending movement in every state.
		if (!this._session?.pause()) {
			this._updateEditor();
		}
	}

	private _onCitedContentChanged(lease: WalkthroughStepLease): void {
		const session = this._session;
		if (session && this._lease.value === lease && session.isVerified && session.step === lease.step) {
			session.citedContentChanged();
		}
	}

	private _onSessionChange(session: WalkthroughSession): void {
		if (session !== this._session) {
			return;
		}
		if (!session.isVerified) {
			this._candidate.clear();
			// Only a shown, verified step needs its cited models observed.
			this._lease.clear();
			this._leaseListener.clear();
		}
		this._computeEditor();
		this._onDidChange.fire();
	}

	/** Recomputes {@link editor}; fires if it changed. */
	private _updateEditor(): void {
		if (this._computeEditor()) {
			this._onDidChange.fire();
		}
	}

	private _computeEditor(): boolean {
		const session = this._session;
		const revealed = this._revealed;
		let editor: ICodeEditor | undefined;
		if (session?.isVerified && revealed && revealed.step === session.step && isEqual(revealed.editor.getModel()?.uri, revealed.resource)) {
			editor = revealed.editor;
		}
		if (editor === this._editor) {
			return false;
		}
		this._editor = editor;
		return true;
	}

	//#endregion

	//#region Restoration

	private _captureEditorState(): ICapturedEditorState | undefined {
		const group = this._editorGroupsService.activeGroup;
		const input = group.activeEditor;
		if (!input) {
			return undefined;
		}
		const codeEditor = getCodeEditor(group.activeEditorPane?.getControl());
		const model = codeEditor?.getModel() ?? undefined;
		return {
			groupId: group.id,
			input,
			model,
			alternativeVersionId: model?.getAlternativeVersionId(),
			viewState: codeEditor?.saveViewState() ?? undefined,
		};
	}

	private _isCapturedDocumentUnchanged(captured: ICapturedEditorState): boolean {
		return !captured.model || (!captured.model.isDisposed() && captured.model.getAlternativeVersionId() === captured.alternativeVersionId);
	}

	/** Reopens the captured editor in its group. Never closes tabs or touches documents. */
	private async _restoreEditorState(captured: ICapturedEditorState, generation: number): Promise<void> {
		if (generation !== this._navGeneration) {
			return;
		}
		const group = this._editorGroupsService.getGroup(captured.groupId);
		if (!group || captured.input.isDisposed() || !group.contains(captured.input) || !this._isCapturedDocumentUnchanged(captured)) {
			return;
		}
		this._restoringResource = captured.input.resource;
		this._trackActiveSelection();
		this._revealing++;
		let pane: IEditorPane | undefined;
		try {
			pane = await this._editorService.openEditor(captured.input, { preserveFocus: true, activation: EditorActivation.PRESERVE }, group.id);
		} finally {
			this._revealing--;
			this._restoringResource = undefined;
		}
		if (generation !== this._navGeneration || !captured.viewState || !captured.model) {
			return;
		}
		const editor = getCodeEditor(pane?.getControl());
		if (editor && editor.getModel() === captured.model && this._isCapturedDocumentUnchanged(captured)) {
			editor.restoreViewState(captured.viewState);
			if (generation === this._navGeneration) {
				this._editorGroupsService.activateGroup(group);
			}
		}
	}

	//#endregion
}

registerSingleton(IWalkthroughService, WalkthroughService, InstantiationType.Delayed);
