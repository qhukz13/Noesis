/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../base/common/errors.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, IReference, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { ResourceMap } from '../../../../base/common/map.js';
import { isEqual, joinPath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { ICodeEditor, getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { ICodeEditorViewState, ScrollType } from '../../../../editor/common/editorCommon.js';
import { EndOfLinePreference, ITextModel } from '../../../../editor/common/model.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { localize } from '../../../../nls.js';
import { FileOperationResult, IFileService, toFileOperationResult } from '../../../../platform/files/common/files.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IWorkspaceContextService, IWorkspaceFolder } from '../../../../platform/workspace/common/workspace.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { GroupIdentifier, IEditorPane } from '../../../common/editor.js';
import { IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWalkthroughAnchorView, IWalkthroughView, WalkthroughSessionState } from '../common/walkthrough.js';
import { computeWalkthroughContentHash, isWalkthroughRangeInBounds, toEditorRange } from '../common/walkthroughAnchor.js';
import { IWalkthroughPlanIssue, IWalkthroughSourceRef, IWalkthroughStep, WALKTHROUGH_PLAN_ROOT_SELF, WalkthroughAnchorStatus, WalkthroughPlanIssueCode, WalkthroughPlanLimits } from '../common/walkthroughPlan.js';
import { validateWalkthroughPlan } from '../common/walkthroughPlanValidator.js';
import { IWalkthroughSessionHost, WalkthroughSession } from '../common/walkthroughSession.js';
import { IWalkthroughService, WalkthroughOpenResult } from './walkthroughService.js';

const OK: IWalkthroughAnchorView = Object.freeze({ status: WalkthroughAnchorStatus.Ok });

function unknownRoot(workspaceRootId: string): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.UnknownRoot, message: localize('noesisWalkthrough.unknownRoot', "'{0}' is not an open workspace folder.", workspaceRootId) };
}

function unreadable(path: string): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.Unreadable, message: localize('noesisWalkthrough.unreadable', "'{0}' could not be read.", path) };
}

function tooLarge(path: string): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.TooLarge, message: localize('noesisWalkthrough.tooLarge', "'{0}' is larger than {1} bytes.", path, WalkthroughPlanLimits.maxSourceFileBytes) };
}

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
 */
export class WalkthroughService extends Disposable implements IWalkthroughService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private _session: WalkthroughSession | undefined;
	private readonly _sessionStore = this._register(new MutableDisposable<DisposableStore>());

	/** Workspace folder containing the plan file (root `"."`). */
	private _planFolder: IWorkspaceFolder | undefined;

	/** Model references and content listeners of the last verified step. */
	private readonly _stepResources = this._register(new MutableDisposable<DisposableStore>());
	private _stepResourcesFor: IWalkthroughStep | undefined;

	private _revealed: IRevealedEditor | undefined;
	private readonly _revealedListeners = this._register(new MutableDisposable<DisposableStore>());
	/** > 0 while the service itself opens or reveals; events then are not the user's. */
	private _revealing = 0;

	private _editor: ICodeEditor | undefined;

	private _captured: ICapturedEditorState | undefined;
	/** Set by a user-initiated selection change or editor switch; reset by every service reveal. */
	private _userTookOver = false;

	private readonly _host: IWalkthroughSessionHost = {
		verifyStep: (step, token) => this._verifyStep(step, token),
		revealStep: (step, token) => this._revealStep(step, token),
	};

	constructor(
		@IFileService private readonly _fileService: IFileService,
		@IWorkspaceContextService private readonly _workspaceContextService: IWorkspaceContextService,
		@ITextModelService private readonly _textModelService: ITextModelService,
		@IEditorService private readonly _editorService: IEditorService,
		@IEditorGroupsService private readonly _editorGroupsService: IEditorGroupsService,
	) {
		super();
		this._register(this._editorService.onDidActiveEditorChange(() => this._onDidActiveEditorChange()));
	}

	get view(): IWalkthroughView | undefined {
		return this._session?.view;
	}

	get editor(): ICodeEditor | undefined {
		return this._editor;
	}

	//#region Plan

	async openPlan(resource: URI, token: CancellationToken): Promise<WalkthroughOpenResult> {
		const read = await this._readPlanText(resource, token);
		if (typeof read !== 'string') {
			return { ok: false, issues: [read] };
		}
		if (token.isCancellationRequested) {
			return { ok: false, issues: [{ code: WalkthroughPlanIssueCode.ParseError, message: 'Opening the plan was cancelled.' }] };
		}
		const result = validateWalkthroughPlan(read);
		if (result.issues) {
			return { ok: false, issues: result.issues };
		}

		this.stop();

		const store = new DisposableStore();
		const session = store.add(new WalkthroughSession(result.plan, result.orderedSteps, this._host));
		store.add(session.onDidChange(() => this._onSessionChange()));
		this._sessionStore.value = store;
		this._session = session;
		this._planFolder = this._workspaceContextService.getWorkspaceFolder(resource) ?? undefined;
		this._userTookOver = false;
		this._captured = undefined;
		this._onDidChange.fire();
		return { ok: true };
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
			const content = await this._fileService.readFile(resource, { limits: { size: maxBytes } }, token);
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
		if (!session || session.state !== WalkthroughSessionState.Preview) {
			return;
		}
		this._captured = this._captureEditorState();
		this._userTookOver = false;
		await session.start();
	}

	async next(): Promise<void> {
		await this._session?.next();
	}

	async previous(): Promise<void> {
		await this._session?.previous();
	}

	pause(): void {
		this._session?.pause();
	}

	async resume(): Promise<void> {
		await this._session?.resume();
	}

	stop(): void {
		const session = this._session;
		if (!session) {
			return;
		}
		const captured = this._captured;
		const restore = !!captured && !this._userTookOver;

		// Disposing the session cancels pending work and advances its epoch.
		this._session = undefined;
		this._sessionStore.clear();
		this._stepResources.clear();
		this._stepResourcesFor = undefined;
		this._revealedListeners.clear();
		this._revealed = undefined;
		this._editor = undefined;
		this._captured = undefined;
		this._planFolder = undefined;
		this._userTookOver = false;
		this._onDidChange.fire();

		if (captured && restore) {
			this._restoreEditorState(captured).catch(() => { /* best effort, never fatal */ });
		}
	}

	//#endregion

	//#region Session host: verification

	private async _verifyStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		const store = new DisposableStore();
		const models = new ResourceMap<ITextModel>();
		try {
			const refs: IWalkthroughSourceRef[] = [step.primary, ...step.related];
			for (const claim of step.claims) {
				refs.push(...claim.evidence);
			}
			for (const ref of refs) {
				const anchor = await this._verifyRef(ref, store, models, token);
				if (token.isCancellationRequested) {
					throw new CancellationError();
				}
				if (anchor.status !== WalkthroughAnchorStatus.Ok) {
					store.dispose();
					this._stepResources.clear();
					this._stepResourcesFor = undefined;
					return anchor;
				}
			}
			for (const model of models.values()) {
				store.add(model.onDidChangeContent(() => this._onCitedContentChanged(step)));
			}
			this._stepResources.value = store;
			this._stepResourcesFor = step;
			return OK;
		} catch (e) {
			store.dispose();
			throw e;
		}
	}

	private _resolveRoot(workspaceRootId: string): IWorkspaceFolder | undefined {
		if (workspaceRootId === WALKTHROUGH_PLAN_ROOT_SELF) {
			return this._planFolder;
		}
		const matches = this._workspaceContextService.getWorkspace().folders.filter(folder => folder.name === workspaceRootId);
		// Ambiguous names are treated as unknown rather than guessed.
		return matches.length === 1 ? matches[0] : undefined;
	}

	private _resolveRef(ref: IWalkthroughSourceRef): URI | undefined {
		const folder = this._resolveRoot(ref.workspaceRootId);
		return folder ? joinPath(folder.uri, ...ref.relativePath.split('/')) : undefined;
	}

	private async _verifyRef(ref: IWalkthroughSourceRef, store: DisposableStore, models: ResourceMap<ITextModel>, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		const path = ref.relativePath;
		const folder = this._resolveRoot(ref.workspaceRootId);
		if (!folder) {
			return unknownRoot(ref.workspaceRootId);
		}

		// Stat every segment below the root: no symbolic link may be traversed.
		let resource = folder.uri;
		let isFile = false;
		let size = 0;
		for (const segment of path.split('/')) {
			resource = joinPath(resource, segment);
			try {
				const stat = await this._fileService.stat(resource);
				if (stat.isSymbolicLink) {
					return { status: WalkthroughAnchorStatus.Symlink, message: localize('noesisWalkthrough.symlink', "'{0}' goes through a symbolic link.", path) };
				}
				isFile = stat.isFile;
				size = stat.size;
			} catch (e) {
				const result = e instanceof Error ? toFileOperationResult(e) : FileOperationResult.FILE_OTHER_ERROR;
				if (result === FileOperationResult.FILE_NOT_FOUND || result === FileOperationResult.FILE_NOT_DIRECTORY) {
					return { status: WalkthroughAnchorStatus.MissingFile, message: localize('noesisWalkthrough.missingFile', "'{0}' does not exist.", path) };
				}
				return unreadable(path);
			}
			if (token.isCancellationRequested) {
				throw new CancellationError();
			}
		}
		if (!isFile) {
			return { status: WalkthroughAnchorStatus.Unreadable, message: localize('noesisWalkthrough.notAFile', "'{0}' is not a file.", path) };
		}
		if (size > WalkthroughPlanLimits.maxSourceFileBytes) {
			return tooLarge(path);
		}

		// Resolve the text model so that open (possibly dirty) buffers are what is checked.
		let model = models.get(resource);
		if (!model) {
			let reference: IReference<IResolvedTextEditorModel>;
			try {
				reference = await this._textModelService.createModelReference(resource);
			} catch {
				return unreadable(path);
			}
			store.add(reference);
			if (token.isCancellationRequested) {
				throw new CancellationError();
			}
			model = reference.object.textEditorModel;
			models.set(resource, model);
		}
		if (model.getValueLength() > WalkthroughPlanLimits.maxSourceFileBytes) {
			return tooLarge(path);
		}

		// Text models drop the BOM and treat CR, LF and CRLF as line breaks.
		const hash = await computeWalkthroughContentHash(model.getValue(EndOfLinePreference.LF));
		if (token.isCancellationRequested) {
			throw new CancellationError();
		}
		if (hash !== ref.snapshot.contentHash) {
			return { status: WalkthroughAnchorStatus.HashMismatch, message: localize('noesisWalkthrough.hashMismatch', "'{0}' changed since this walkthrough was written.", path) };
		}
		const textModel = model;
		const inBounds = isWalkthroughRangeInBounds(ref.range, {
			getLineCount: () => textModel.getLineCount(),
			getLineLength: line => textModel.getLineLength(line + 1),
		});
		if (!inBounds) {
			return { status: WalkthroughAnchorStatus.RangeOutOfBounds, message: localize('noesisWalkthrough.outOfBounds', "The cited range is outside of '{0}'.", path) };
		}
		return OK;
	}

	//#endregion

	//#region Session host: navigation

	private async _revealStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		const resource = this._resolveRef(step.primary);
		const notShown = { status: WalkthroughAnchorStatus.Unreadable, message: localize('noesisWalkthrough.notShown', "'{0}' could not be shown in a text editor.", step.primary.relativePath) };
		if (!resource) {
			return unknownRoot(step.primary.workspaceRootId);
		}

		this._revealing++;
		let pane: IEditorPane | undefined;
		try {
			// No selection option: opening must not change the selection.
			pane = await this._editorService.openEditor({ resource, options: { revealIfOpened: true } });
		} finally {
			this._revealing--;
		}
		if (token.isCancellationRequested) {
			throw new CancellationError();
		}

		const editor = getCodeEditor(pane?.getControl());
		const model = editor?.getModel();
		if (!editor || !model || !isEqual(model.uri, resource)) {
			return notShown;
		}

		this._revealing++;
		try {
			// Reveal only: the selection is never set or changed.
			editor.revealRangeInCenterIfOutsideViewport(toEditorRange(step.primary.range), ScrollType.Smooth);
		} finally {
			this._revealing--;
		}

		this._setRevealed({ editor, resource, step });
		this._userTookOver = false;
		return OK;
	}

	private _setRevealed(revealed: IRevealedEditor): void {
		this._revealed = revealed;
		const store = new DisposableStore();
		const editor = revealed.editor;
		store.add(editor.onDidChangeCursorSelection(e => {
			if (this._revealing > 0) {
				return;
			}
			// Only keyboard and mouse are the user; api, model, restoreState etc. are not.
			if (e.source === 'keyboard' || e.source === 'mouse') {
				this._onUserNavigation();
			}
		}));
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

	private _onDidActiveEditorChange(): void {
		const revealed = this._revealed;
		if (this._revealing > 0 || !this._session || !revealed) {
			return;
		}
		const active = getCodeEditor(this._editorService.activeTextEditorControl);
		if (active !== revealed.editor || !isEqual(revealed.editor.getModel()?.uri, revealed.resource)) {
			this._onUserNavigation();
		}
		this._updateEditor();
	}

	/** The user moved the selection or switched editors: they own navigation now. */
	private _onUserNavigation(): void {
		this._userTookOver = true;
		if (!this._session?.pause()) {
			this._updateEditor();
		}
	}

	private _onCitedContentChanged(step: IWalkthroughStep): void {
		const session = this._session;
		if (session && session.isVerified && session.step === step && this._stepResourcesFor === step) {
			session.citedContentChanged();
		}
	}

	private _onSessionChange(): void {
		const session = this._session;
		if (session && !session.isVerified && session.state === WalkthroughSessionState.Completed) {
			this._stepResources.clear();
			this._stepResourcesFor = undefined;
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
	private async _restoreEditorState(captured: ICapturedEditorState): Promise<void> {
		const group = this._editorGroupsService.getGroup(captured.groupId);
		if (!group || captured.input.isDisposed() || !group.contains(captured.input) || !this._isCapturedDocumentUnchanged(captured)) {
			return;
		}
		const pane = await group.openEditor(captured.input);
		if (!captured.viewState || !captured.model || (this._session && this._session.state !== WalkthroughSessionState.Preview)) {
			return;
		}
		const editor = getCodeEditor(pane?.getControl());
		if (editor && editor.getModel() === captured.model && this._isCapturedDocumentUnchanged(captured)) {
			editor.restoreViewState(captured.viewState);
		}
	}

	//#endregion
}

registerSingleton(IWalkthroughService, WalkthroughService, InstantiationType.Delayed);
