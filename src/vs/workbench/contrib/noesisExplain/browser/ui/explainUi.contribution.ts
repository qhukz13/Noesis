/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { raceCancellationError } from '../../../../../base/common/async.js';
import { CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { Disposable, DisposableStore } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';
import { ICodeEditor, getCodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { EditorContributionInstantiation, registerEditorContribution } from '../../../../../editor/browser/editorExtensions.js';
import { ICodeEditorService } from '../../../../../editor/browser/services/codeEditorService.js';
import { localize, localize2 } from '../../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService, RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';
import { IDialogService } from '../../../../../platform/dialogs/common/dialogs.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { ILogService } from '../../../../../platform/log/common/log.js';
import { INotificationService, Severity } from '../../../../../platform/notification/common/notification.js';
import { IProgressService, ProgressLocation } from '../../../../../platform/progress/common/progress.js';
import { IQuickInputService, IQuickPickItem } from '../../../../../platform/quickinput/common/quickInput.js';
import { ISecretStorageService } from '../../../../../platform/secrets/common/secrets.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { IPreferencesService } from '../../../../services/preferences/common/preferences.js';
import { IWalkthroughService } from '../../../noesisWalkthrough/browser/walkthroughService.js';
import { EXPLAIN_API_KEY_SECRET, EXPLAIN_MAX_QUESTION_LENGTH, EXPLAIN_ORIGIN_SCHEME, ExplainCommandIds, ExplainDepth, ExplainDepthBudgets, ExplainErrorCode, ExplainPhase, ExplainProviderIds, ExplainSettings, IExplainFailure, IExplainLanguageModel, IExplainRequest } from '../../common/explain.js';
import { IExplainService } from '../../common/explainService.js';
import { readExplainSetting } from '../../common/explainSettings.js';

const category = localize2('noesis', "Noesis");
const inWorkspace = new RawContextKey<boolean>('noesis.explain.inWorkspace', false);

/** Scoped to each editor, including the editor whose context menu is open. */
class ExplainEditorContext extends Disposable {
	constructor(editor: ICodeEditor, @IContextKeyService context: IContextKeyService, @IWorkspaceContextService workspace: IWorkspaceContextService) {
		super();
		const key = inWorkspace.bindTo(context);
		const update = () => {
			const resource = editor.getModel()?.uri;
			key.set(!!resource && !!workspace.getWorkspaceFolder(resource));
		};
		this._register(editor.onDidChangeModel(update));
		this._register(workspace.onDidChangeWorkspaceFolders(update));
		update();
	}
}
registerEditorContribution('noesis.explain.editorContext', ExplainEditorContext, EditorContributionInstantiation.AfterFirstRender);

/** Native inputs with explicit accessible names and deterministic disposal on Escape. */
async function input(quick: IQuickInputService, title: string, placeholder: string, prompt: string, password = false): Promise<string | undefined> {
	const store = new DisposableStore();
	try {
		const box = store.add(quick.createInputBox());
		box.title = title;
		box.placeholder = placeholder;
		box.prompt = prompt;
		box.password = password;
		return await new Promise<string | undefined>(resolve => {
			const validate = () => {
				box.validationMessage = !password && box.value.length > EXPLAIN_MAX_QUESTION_LENGTH
					? localize('questionTooLong', "Use at most {0} characters.", EXPLAIN_MAX_QUESTION_LENGTH) : undefined;
			};
			store.add(box.onDidChangeValue(validate));
			store.add(box.onDidAccept(() => {
				validate();
				if (!box.validationMessage) {
					resolve(box.value);
					box.hide();
				}
			}));
			store.add(box.onDidHide(() => resolve(undefined)));
			box.show();
		});
	} finally {
		store.dispose();
	}
}

async function pick<T extends IQuickPickItem>(quick: IQuickInputService, title: string, items: readonly T[], active: T): Promise<T | undefined> {
	const store = new DisposableStore();
	try {
		const picker = store.add(quick.createQuickPick<T>());
		picker.title = title;
		picker.ariaLabel = title;
		picker.items = items;
		picker.activeItems = [active];
		return await new Promise<T | undefined>(resolve => {
			store.add(picker.onDidAccept(() => {
				resolve(picker.selectedItems[0]);
				picker.hide();
			}));
			store.add(picker.onDidHide(() => resolve(undefined)));
			picker.show();
		});
	} finally {
		store.dispose();
	}
}

function showIssues(dialogs: IDialogService, issues: readonly { code: string; message: string }[]): Promise<void> {
	return dialogs.info(localize('detailsTitle', "Explanation Details"), issues.length
		? issues.map(issue => localize('issue', "{0}: {1}", issue.code, issue.message)).join('\n')
		: localize('noDetails', "The provider returned no additional details."));
}

/** Command id of {@link SelectExplainModelAction}; kept here because `common/` is owned by the service. */
export const EXPLAIN_SELECT_MODEL_COMMAND_ID = 'noesis.explain.selectModel';

/** True if the provider setting selects native language models. Display only: the service decides what is used. */
function usesLanguageModel(configuration: IConfigurationService): boolean {
	return readExplainSetting(configuration, ExplainSettings.provider) === ExplainProviderIds.languageModel;
}

/** The configured default native model id, or `undefined` if none is set. */
function defaultModelId(configuration: IConfigurationService): string | undefined {
	const value = readExplainSetting(configuration, ExplainSettings.languageModelId);
	return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

interface IModelPickItem extends IQuickPickItem {
	readonly model: IExplainLanguageModel | undefined;
}

function modelItem(model: IExplainLanguageModel, isDefault: boolean): IModelPickItem {
	return {
		model,
		label: model.modelName,
		description: isDefault ? localize('currentDefault', "{0} — current default", model.vendorDisplayName) : model.vendorDisplayName,
		detail: model.remote
			? localize('remoteModel', "{0} · Remote: Noesis asks before sending code", model.extensionId)
			: localize('localModel', "{0} · Local test model", model.extensionId),
	};
}

/** Allows cancellation while model-providing extensions are being activated. */
async function loadModels(service: IExplainService, progress: IProgressService): Promise<readonly IExplainLanguageModel[]> {
	const cancellation = new CancellationTokenSource();
	try {
		return await progress.withProgress({ location: ProgressLocation.Notification, title: localize('loadingModels', "Loading Explain models…"), cancellable: true, delay: 500 },
			() => raceCancellationError(service.getLanguageModels(cancellation.token), cancellation.token), () => cancellation.cancel());
	} finally { cancellation.dispose(); }
}

function showFailure(failure: IExplainFailure, notifications: INotificationService, preferences: IPreferencesService, dialogs: IDialogService, commands: ICommandService, nativeModel: boolean): void {
	const settings = { label: localize('settings', "Open Settings"), run: () => preferences.openSettings({ query: 'noesis.explain' }) };
	const details = { label: localize('details', "Show Details"), run: () => showIssues(dialogs, failure.issues) };
	const selectModel = { label: localize('selectModelAction', "Select Model"), run: () => commands.executeCommand(EXPLAIN_SELECT_MODEL_COMMAND_ID) };
	const code = failure.error.code;
	switch (code) {
		case ExplainErrorCode.Cancelled: return;
		case ExplainErrorCode.ConsentDenied:
			notifications.info(localize('denied', "Explanation cancelled. No source was sent to the provider.")); return;
		case ExplainErrorCode.NoProvider:
			// An unknown or removed native model is a noProvider failure; offer to choose another one.
			notifications.prompt(Severity.Warning, localize('noProvider', "{0} Choose another model or check the Explain provider settings.", failure.error.message), nativeModel ? [selectModel, settings] : [settings]); return;
		case ExplainErrorCode.RequestFailed:
			notifications.prompt(Severity.Error, localize('requestFailed', "The language model request failed. Try again or choose another model."), nativeModel ? [selectModel, settings] : [settings]); return;
		case ExplainErrorCode.Network:
			notifications.prompt(Severity.Error, localize('network', "Could not reach the Explain provider. Check your connection and provider endpoint."), [settings]); return;
		case ExplainErrorCode.HttpStatus:
			notifications.prompt(Severity.Error, localize('http', "The Explain provider returned HTTP {0}. Check its configuration and API key.", failure.error.httpStatus ?? localize('unknownStatus', "unknown")), [settings]); return;
		case ExplainErrorCode.Timeout:
			notifications.prompt(Severity.Error, localize('timeout', "The Explain provider did not respond in time. Try again or adjust the request timeout."), [settings]); return;
		case ExplainErrorCode.ResponseTooLarge:
			notifications.prompt(Severity.Error, localize('tooLarge', "The Explain provider response exceeded the size limit. Try a shallower depth or check the provider configuration."), [settings]); return;
		case ExplainErrorCode.MalformedOutput:
			notifications.prompt(Severity.Error, localize('malformed', "The provider response was not a valid walkthrough. No preview was opened."), [details]); return;
		case ExplainErrorCode.NoValidSteps:
			notifications.prompt(Severity.Error, localize('noSteps', "No walkthrough steps had usable source references. No preview was opened."), [details]); return;
		case ExplainErrorCode.ContextEmpty:
			notifications.warn(localize('empty', "No source context is available. The selected file may be excluded by disclosure rules, sensitive-file protection, or context limits. Choose another workspace source file.")); return;
		default: { const exhaustive: never = code; return exhaustive; }
	}
}

export class ExplainSelectionAction extends Action2 {
	constructor() {
		super({ id: ExplainCommandIds.explainSelection, title: localize2('explain', "Explain with Noesis"), category, f1: true,
			// Keep the palette available so invocation without a source explains how to proceed.
			menu: { id: MenuId.EditorContext, group: 'navigation', order: 1.5, when: inWorkspace } });
	}

	override async run(accessor: ServicesAccessor): Promise<void> {
		const notifications = accessor.get(INotificationService);
		const codeEditors = accessor.get(ICodeEditorService);
		const workspace = accessor.get(IWorkspaceContextService);
		const focusedEditor = codeEditors.getFocusedCodeEditor();
		const focusedResource = focusedEditor?.getModel()?.uri;
		const editor = focusedResource && workspace.getWorkspaceFolder(focusedResource)
			? focusedEditor : getCodeEditor(accessor.get(IEditorService).activeTextEditorControl);
		const model = editor?.getModel();
		const selection = editor?.getSelection();
		const folder = model && workspace.getWorkspaceFolder(model.uri);
		if (!model || !selection || !folder) {
			notifications.info(localize('needEditor', "Open a text file inside a workspace folder, then place the cursor or select code to explain."));
			return;
		}
		const resource = model.uri;
		// Snapshot the source before quick input takes focus. Monaco columns are already UTF-16.
		const range = { startLine: selection.startLineNumber - 1, startColumn: selection.startColumn - 1, endLine: selection.endLineNumber - 1, endColumn: selection.endColumn - 1 };
		const selectedText = model.getValueInRange(selection).replace(/\s+/g, ' ');
		let excerpt = '';
		// Iterate code points so the UTF-16 length limit cannot split a surrogate pair.
		for (const character of selectedText) {
			if (excerpt.length + character.length > 160) { break; }
			excerpt += character;
		}
		const contextPrompt = excerpt
			? excerpt.length < selectedText.length
				? localize('selectionContextTruncated', "Selected code: {0}…", excerpt)
				: localize('selectionContext', "Selected code: {0}", excerpt)
			: localize('cursorContext', "Explain code around the cursor in {0}.", accessor.get(ILabelService).getUriLabel(resource, { relative: true }));
		const quick = accessor.get(IQuickInputService);
		const service = accessor.get(IExplainService);
		const walkthrough = accessor.get(IWalkthroughService);
		const progress = accessor.get(IProgressService);
		const preferences = accessor.get(IPreferencesService);
		const dialogs = accessor.get(IDialogService);
		const log = accessor.get(ILogService);
		const configuration = accessor.get(IConfigurationService);
		const commands = accessor.get(ICommandService);
		try {
			if (service.busy) {
				// Default to keeping the current result in flight. Replace cancels it only when
				// explain() starts after all inputs, so Escape never discards ongoing work.
				const keep = { label: localize('keep', "Keep Running Explanation") };
				const replace = { label: localize('replace', "Replace Running Explanation") };
				if (await pick(quick, localize('busy', "An Explanation Is Running"), [keep, replace], keep) !== replace) { return; }
			}
			const question = await input(quick, localize('questionTitle', "Explain with Noesis — Question"), localize('questionPlaceholder', "What do you want to understand? (optional)"), contextPrompt);
			if (question === undefined) { return; }
			const depths = (['overview', 'standard', 'deep'] satisfies ExplainDepth[]).map(depth => ({
				depth,
				label: { overview: localize('overview', "Overview (~3 steps)"), standard: localize('standard', "Standard (~5 steps)"), deep: localize('deep', "Deep (~8 steps)") }[depth],
				description: localize('budget', "Up to {0} KiB context, {1} files, {2} output tokens", ExplainDepthBudgets[depth].maxContextBytes / 1024, ExplainDepthBudgets[depth].maxFiles, ExplainDepthBudgets[depth].maxOutputTokens),
			}));
			const depth = await pick(quick, localize('depthTitle', "Explain with Noesis — Depth"), depths, depths[1]);
			if (!depth) { return; }
			let modelId: string | undefined;
			if (usesLanguageModel(configuration)) {
				const models = await loadModels(service, progress);
				if (models.length > 1) {
					// Per-explanation override: never written to settings.
					const configured = defaultModelId(configuration);
					const defaultName = models.find(model => model.id === configured)?.modelName ?? configured ?? localize('defaultNotSet', "not set");
					const useDefault: IModelPickItem = { model: undefined, label: localize('useDefault', "Use default model ({0})", defaultName) };
					const items = [useDefault, ...models.filter(model => model.id !== configured).map(model => modelItem(model, false))];
					const choice = await pick(quick, localize('modelTitle', "Explain with Noesis — Model"), items, useDefault);
					if (!choice) { return; }
					modelId = choice.model?.id;
				}
			}
			const request: IExplainRequest = modelId === undefined
				? { resource, workspaceFolder: folder.uri, selection: range, question, depth: depth.depth }
				: { resource, workspaceFolder: folder.uri, selection: range, question, depth: depth.depth, modelId };
			const nativeModel = modelId !== undefined || usesLanguageModel(configuration);
			const cancellation = new CancellationTokenSource();
			try {
				await progress.withProgress({ location: ProgressLocation.Notification, title: localize('progressTitle', "Explain with Noesis"), cancellable: true }, async reporter => {
					const phases: Record<ExplainPhase, string> = {
						[ExplainPhase.Collecting]: localize('collecting', "Collecting context…"),
						[ExplainPhase.AwaitingConsent]: localize('consent', "Waiting for your approval…"),
						[ExplainPhase.Generating]: localize('generating', "Generating…"),
						[ExplainPhase.Compiling]: localize('compiling', "Compiling…"),
						[ExplainPhase.Done]: '',
					};
					const result = await service.explain(request, update => reporter.report({ message: phases[update.phase] }), cancellation.token);
					if (cancellation.token.isCancellationRequested) { return; }
					if (!result.ok) { showFailure(result, notifications, preferences, dialogs, commands, nativeModel); return; }
					const opened = await walkthrough.openPlanFromText(result.planText, URI.from({ scheme: EXPLAIN_ORIGIN_SCHEME, path: '/explanation.walkthrough.json' }), folder.uri, cancellation.token);
					if (cancellation.token.isCancellationRequested) { return; }
					if (!opened.ok) {
						notifications.prompt(Severity.Error, localize('previewFailed', "The generated walkthrough could not be opened."), [{ label: localize('details', "Show Details"), run: () => showIssues(dialogs, opened.issues) }]);
						return;
					}
					const caveat = localize('caveat', "Source matching does not verify the explanation's correctness.");
					if (result.issues.length) {
						const message = result.issues.length === 1
							? localize('droppedOne', "1 item was dropped. {0}", caveat)
							: localize('dropped', "{0} items were dropped. {1}", result.issues.length, caveat);
						notifications.prompt(Severity.Info, message, [{ label: localize('details', "Show Details"), run: () => showIssues(dialogs, result.issues) }]);
					} else { notifications.info(caveat); }
				}, () => cancellation.cancel());
			} catch (error) {
				if (!cancellation.token.isCancellationRequested) { throw error; }
			} finally { cancellation.dispose(); }
		} catch (error) {
			if (!isCancellationError(error)) {
				log.error('Noesis Explain: unexpected explanation failure', error);
				notifications.error(localize('unexpected', "Could not complete the explanation. Try again."));
			}
		}
	}
}

export class SetExplainApiKeyAction extends Action2 {
	constructor() { super({ id: ExplainCommandIds.setApiKey, title: localize2('setKey', "Set API Key for Explain Provider"), category, f1: true }); }
	override async run(accessor: ServicesAccessor): Promise<void> {
		const quick = accessor.get(IQuickInputService);
		const secrets = accessor.get(ISecretStorageService);
		const notifications = accessor.get(INotificationService);
		try {
			const value = (await input(quick, localize('keyTitle', "Set API Key for Explain Provider"), localize('keyPlaceholder', "API key"), localize('keyPrompt', "Enter the provider API key. Leave empty to clear the stored key."), true))?.trim();
			if (value === undefined) { return; }
			if (value === '') { await secrets.delete(EXPLAIN_API_KEY_SECRET); }
			else { await secrets.set(EXPLAIN_API_KEY_SECRET, value); }
			notifications.info(value === '' ? localize('keyCleared', "Explain provider API key cleared.") : localize('keySaved', "Explain provider API key saved."));
		} catch { notifications.error(localize('keyFailed', "Could not update the Explain provider API key. Try again.")); }
	}
}

export class RevokeExplainConsentAction extends Action2 {
	constructor() { super({ id: ExplainCommandIds.revokeConsent, title: localize2('revoke', "Revoke Remote Disclosure Consent"), category, f1: true }); }
	override async run(accessor: ServicesAccessor): Promise<void> {
		const service = accessor.get(IExplainService);
		const notifications = accessor.get(INotificationService);
		try {
			await service.revokeConsent();
			notifications.info(localize('revoked', "Remote disclosure consent revoked. Future remote explanations will ask for approval."));
		} catch { notifications.error(localize('revokeFailed', "Could not revoke remote disclosure consent. Try again.")); }
	}
}

/**
 * Chooses the default native model. Writes only USER-target settings: the Explain settings are
 * application scoped, so a workspace must never choose where its source is sent.
 */
export class SelectExplainModelAction extends Action2 {
	constructor() { super({ id: EXPLAIN_SELECT_MODEL_COMMAND_ID, title: localize2('selectModel', "Select Explain Model"), category, f1: true }); }
	override async run(accessor: ServicesAccessor): Promise<void> {
		const quick = accessor.get(IQuickInputService);
		const service = accessor.get(IExplainService);
		const configuration = accessor.get(IConfigurationService);
		const notifications = accessor.get(INotificationService);
		const log = accessor.get(ILogService);
		const progress = accessor.get(IProgressService);
		try {
			const models = await loadModels(service, progress);
			if (!models.length) {
				notifications.info(localize('noModels', "No native language models are available. Models come from installed extensions; install a model-providing extension manually from a VSIX. The fixture and openaiCompatible Explain providers remain available."));
				return;
			}
			const configured = defaultModelId(configuration);
			const items = models.map(model => modelItem(model, model.id === configured));
			const choice = await pick(quick, localize('selectModelTitle', "Select Explain Model"), items, items.find(item => item.model?.id === configured) ?? items[0]);
			if (!choice?.model) { return; }
			await configuration.updateValue(ExplainSettings.languageModelId, choice.model.id, ConfigurationTarget.USER);
			await configuration.updateValue(ExplainSettings.provider, ExplainProviderIds.languageModel, ConfigurationTarget.USER);
			notifications.info(localize('modelSelected', "Explain will use {0} ({1}) by default.", choice.model.modelName, choice.model.vendorDisplayName));
		} catch (error) {
			if (!isCancellationError(error)) {
				log.error('Noesis Explain: could not select the Explain model', error);
				notifications.error(localize('selectModelFailed', "Could not update the Explain model. Try again."));
			}
		}
	}
}

registerAction2(ExplainSelectionAction);
registerAction2(SetExplainApiKeyAction);
registerAction2(RevokeExplainConsentAction);
registerAction2(SelectExplainModelAction);
