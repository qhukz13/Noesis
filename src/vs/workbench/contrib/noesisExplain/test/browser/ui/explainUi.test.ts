/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { spy } from 'sinon';
import { DeferredPromise } from '../../../../../../base/common/async.js';
import { CancellationToken } from '../../../../../../base/common/cancellation.js';
import { Emitter, Event } from '../../../../../../base/common/event.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { hasKey } from '../../../../../../base/common/types.js';
import { URI } from '../../../../../../base/common/uri.js';
import { upcastPartial } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { ICodeEditor } from '../../../../../../editor/browser/editorBrowser.js';
import { ICodeEditorService } from '../../../../../../editor/browser/services/codeEditorService.js';
import { Selection } from '../../../../../../editor/common/core/selection.js';
import { EditorType } from '../../../../../../editor/common/editorCommon.js';
import { createTextModel } from '../../../../../../editor/test/common/testTextModel.js';
import { isIMenuItem, MenuId, MenuRegistry } from '../../../../../../platform/actions/common/actions.js';
import { ICommandService } from '../../../../../../platform/commands/common/commands.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IDialogService } from '../../../../../../platform/dialogs/common/dialogs.js';
import { TestInstantiationService } from '../../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { ILabelService } from '../../../../../../platform/label/common/label.js';
import { ILogService } from '../../../../../../platform/log/common/log.js';
import { INotification, INotificationService, IPromptChoice, NotificationMessage, Severity } from '../../../../../../platform/notification/common/notification.js';
import { TestNotificationService } from '../../../../../../platform/notification/test/common/testNotificationService.js';
import { IProgressService, IProgressStep, ProgressLocation } from '../../../../../../platform/progress/common/progress.js';
import { IInputBox, IQuickInputHideEvent, IQuickInputService, IQuickPick, IQuickPickDidAcceptEvent, IQuickPickItem, QuickInputHideReason } from '../../../../../../platform/quickinput/common/quickInput.js';
import { ISecretStorageService } from '../../../../../../platform/secrets/common/secrets.js';
import { IWorkspaceContextService, toWorkspaceFolder } from '../../../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../../../services/editor/common/editorService.js';
import { IPreferencesService } from '../../../../../services/preferences/common/preferences.js';
import { TestQuickInputService } from '../../../../../test/browser/workbenchTestServices.js';
import { IWalkthroughService } from '../../../../noesisWalkthrough/browser/walkthroughService.js';
import { WalkthroughPlanIssueCode } from '../../../../noesisWalkthrough/common/walkthroughPlan.js';
import { EXPLAIN_SELECT_MODEL_COMMAND_ID, ExplainSelectionAction, RevokeExplainConsentAction, SelectExplainModelAction, SetExplainApiKeyAction } from '../../../browser/ui/explainUi.contribution.js';
import { EXPLAIN_API_KEY_SECRET, EXPLAIN_MAX_QUESTION_LENGTH, ExplainCommandIds, ExplainErrorCode, ExplainIssueCode, ExplainSettings, ExplainPhase, IExplainLanguageModel, IExplainProgress, IExplainRequest, IExplainResult } from '../../../common/explain.js';
import { IExplainService } from '../../../common/explainService.js';

class Notifications extends TestNotificationService {
	readonly entries: { severity: Severity; message: NotificationMessage; choices: IPromptChoice[] }[] = [];
	override notify(notification: INotification) {
		this.entries.push({ severity: notification.severity, message: notification.message, choices: [] });
		return super.notify(notification);
	}
	override prompt(severity: Severity, message: NotificationMessage, choices: IPromptChoice[]) {
		this.entries.push({ severity, message, choices });
		return super.prompt(severity, message, choices);
	}
}

class ExplainService implements IExplainService {
	declare readonly _serviceBrand: undefined;
	readonly onDidChange = Event.None;
	busy = false;
	readonly requests: IExplainRequest[] = [];
	token: CancellationToken | undefined;
	revoked = 0;
	result: IExplainResult = { ok: true, planText: '{"plan":"from-provider"}', issues: [], disclosure: { providerId: 'fixture', providerDisplayName: 'Fixture', remote: false, files: [], totalBytes: 0, totalRedactions: 0, excluded: [] } };
	duringExplain: (() => void) | undefined;
	async explain(request: IExplainRequest, progress: (value: IExplainProgress) => void, token: CancellationToken): Promise<IExplainResult> {
		this.requests.push(request);
		this.token = token;
		for (const phase of [ExplainPhase.Collecting, ExplainPhase.AwaitingConsent, ExplainPhase.Generating, ExplainPhase.Compiling, ExplainPhase.Done]) { progress({ phase }); }
		this.duringExplain?.();
		return this.result;
	}
	async revokeConsent(): Promise<void> { this.revoked++; }
	models: readonly IExplainLanguageModel[] = [];
	listed = 0;
	async getLanguageModels(token: CancellationToken): Promise<readonly IExplainLanguageModel[]> {
		assert.ok(token);
		this.listed++;
		return this.models;
	}
}

/** Records every settings write with its target. */
class Configuration extends TestConfigurationService {
	readonly writes: { key: string; value: unknown; target: unknown }[] = [];
	override updateValue(key: string, value: unknown, target?: unknown): Promise<void> {
		this.writes.push({ key, value, target });
		return super.updateValue(key, value);
	}
}

/** Scripted native input events: hide models Escape; accept exercises validation. */
class QuickInputs extends TestQuickInputService {
	question: string | undefined = '';
	escapeDepth = false;
	replace = false;
	oversizeFirst = false;
	readonly boxes: IInputBox[] = [];
	readonly pickers: { title?: string; items: readonly IQuickPickItem[]; activeItems: readonly IQuickPickItem[] }[] = [];
	/** Optional script per picker: return an item to accept it, `null` for Escape, `undefined` for the default behaviour. */
	choose: ((title: string, items: readonly IQuickPickItem[]) => IQuickPickItem | null | undefined) | undefined;
	constructor(private readonly store: Pick<DisposableStore, 'add'>) { super(); }
	override createInputBox(): IInputBox {
		const accept = this.store.add(new Emitter<void>());
		const hide = this.store.add(new Emitter<IQuickInputHideEvent>());
		const change = this.store.add(new Emitter<string>());
		const box = upcastPartial<IInputBox>({
			value: '', onDidAccept: accept.event, onDidHide: hide.event, onDidChangeValue: change.event,
			hide: () => hide.fire({ reason: QuickInputHideReason.Other }), dispose: () => { },
			show: () => {
				assert.ok(box.title);
				assert.ok(box.placeholder);
				if (this.question === undefined) { hide.fire({ reason: QuickInputHideReason.Gesture }); return; }
				if (this.oversizeFirst) {
					box.value = 'x'.repeat(EXPLAIN_MAX_QUESTION_LENGTH + 1);
					change.fire(box.value);
					accept.fire();
					assert.ok(box.validationMessage);
				}
				box.value = this.question;
				change.fire(box.value);
				accept.fire();
			},
		});
		this.boxes.push(box);
		return box;
	}
	override createQuickPick<T extends IQuickPickItem>(): IQuickPick<T, { useSeparators: boolean }> {
		const accept = this.store.add(new Emitter<IQuickPickDidAcceptEvent>());
		const hide = this.store.add(new Emitter<IQuickInputHideEvent>());
		const picker = upcastPartial<IQuickPick<T, { useSeparators: boolean }>>({
			items: [], activeItems: [], selectedItems: [], onDidAccept: accept.event, onDidHide: hide.event,
			hide: () => hide.fire({ reason: QuickInputHideReason.Other }), dispose: () => { },
			show: () => {
				assert.ok(picker.ariaLabel);
				const scripted = this.choose?.(picker.title ?? '', picker.items);
				if (scripted === null) { hide.fire({ reason: QuickInputHideReason.Gesture }); return; }
				if (scripted) {
					picker.selectedItems = [scripted as T];
					accept.fire({ inBackground: false });
					return;
				}
				if (this.escapeDepth && picker.items.length === 3) { hide.fire({ reason: QuickInputHideReason.Gesture }); return; }
				const selected = this.replace && picker.items.length === 2 ? picker.items[1] : picker.activeItems[0];
				picker.selectedItems = [selected];
				accept.fire({ inBackground: false });
			},
		});
		this.pickers.push(picker);
		return picker;
	}
}

suite('Noesis Explain UI', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();
	const folder = URI.file('/workspace');
	const resource = URI.file('/workspace/source.ts');
	let services: TestInstantiationService;
	let quick: QuickInputs;
	let explain: ExplainService;
	let notifications: Notifications;
	let opened: Parameters<IWalkthroughService['openPlanFromText']>[];
	let details: string[];
	let settings: string[];
	let secrets: Map<string, string>;
	let reports: IProgressStep[];
	let cancel: (() => void) | undefined;
	let model: ReturnType<typeof createTextModel>;
	let selection: Selection;
	let logService: ILogService;
	let configuration: Configuration;
	let executed: string[];

	setup(() => {
		services = store.add(new TestInstantiationService());
		configuration = new Configuration();
		executed = [];
		services.stub(IConfigurationService, configuration);
		services.stub(ICommandService, upcastPartial<ICommandService>({ executeCommand: async (id: string) => { executed.push(id); return undefined; } }));
		quick = new QuickInputs(store);
		explain = new ExplainService();
		notifications = new Notifications();
		opened = []; details = []; settings = []; reports = []; secrets = new Map(); cancel = undefined;
		model = store.add(createTextModel('a😀bc\nsecond', null, undefined, resource));
		selection = new Selection(1, 2, 1, 5);
		const editor = upcastPartial<ICodeEditor>({ getEditorType: () => EditorType.ICodeEditor, getModel: () => model, getSelection: () => selection });
		services.stub(ICodeEditorService, upcastPartial<ICodeEditorService>({ getFocusedCodeEditor: () => editor }));
		services.stub(IEditorService, upcastPartial<IEditorService>({ activeTextEditorControl: editor }));
		services.stub(IWorkspaceContextService, upcastPartial<IWorkspaceContextService>({ getWorkspaceFolder: uri => uri.toString() === resource.toString() ? toWorkspaceFolder(folder) : null }));
		services.stub(IQuickInputService, quick);
		logService = upcastPartial<ILogService>({ error: () => { } });
		services.stub(ILogService, logService);
		services.stub(ILabelService, upcastPartial<ILabelService>({ getUriLabel: (uri, options) => {
			assert.strictEqual(uri, resource);
			assert.strictEqual(options?.relative, true);
			return 'source.ts';
		} }));
		services.stub(IExplainService, explain);
		services.stub(INotificationService, notifications);
		services.stub(IWalkthroughService, upcastPartial<IWalkthroughService>({ openPlanFromText: async (...args) => { opened.push(args); return { ok: true }; } }));
		services.stub(IDialogService, upcastPartial<IDialogService>({ info: async (_message, detail) => { details.push(detail ?? ''); } }));
		services.stub(IPreferencesService, upcastPartial<IPreferencesService>({ openSettings: async options => { settings.push(options?.query ?? ''); return undefined; } }));
		services.stub(IProgressService, upcastPartial<IProgressService>({ withProgress: async (options, task, onCancel) => {
			assert.strictEqual(options.location, ProgressLocation.Notification);
			assert.strictEqual(options.cancellable, true);
			cancel = onCancel;
			return task({ report: value => reports.push(value) });
		} }));
		services.stub(ISecretStorageService, upcastPartial<ISecretStorageService>({
			set: async (key, value) => { secrets.set(key, value); }, delete: async key => { secrets.delete(key); },
		}));
	});

	const run = () => services.invokeFunction(accessor => new ExplainSelectionAction().run(accessor));
	const setKey = () => services.invokeFunction(accessor => new SetExplainApiKeyAction().run(accessor));

	test('commands are in the palette; editor menu is workspace scoped', () => {
		const palette = MenuRegistry.getMenuItems(MenuId.CommandPalette);
		for (const id of Object.values(ExplainCommandIds)) {
			assert.ok(palette.some(item => isIMenuItem(item) && item.command.id === id));
		}
		const entry = MenuRegistry.getMenuItems(MenuId.EditorContext).find(item => isIMenuItem(item) && item.command.id === ExplainCommandIds.explainSelection);
		assert.ok(isIMenuItem(entry));
		assert.strictEqual(entry.group, 'navigation');
		assert.strictEqual(entry.when?.serialize(), 'noesis.explain.inWorkspace');
	});

	test('UTF-16 selection, Standard budget, phases and preview handoff', async () => {
		quick.question = 'Why?';
		await run();
		assert.deepStrictEqual(explain.requests, [{ resource, workspaceFolder: folder, selection: { startLine: 0, startColumn: 1, endLine: 0, endColumn: 4 }, question: 'Why?', depth: 'standard' }]);
		assert.strictEqual(quick.boxes[0].prompt, 'Selected code: 😀b');
		assert.ok(quick.pickers[0].activeItems[0].description?.includes('64 KiB'));
		assert.deepStrictEqual(reports.map(report => report.message), ['Collecting context…', 'Waiting for your approval…', 'Generating…', 'Compiling…', '']);
		assert.strictEqual(opened.length, 1);
		assert.strictEqual(opened[0][0], explain.result.ok ? explain.result.planText : '');
		assert.strictEqual(opened[0][1].scheme, 'noesis-explain');
		assert.strictEqual(opened[0][2], folder);
		assert.strictEqual(opened[0][3], explain.token);
		assert.match(String(notifications.entries[0].message), /does not verify/);
	});

	test('Escape at question or depth never calls explain', async () => {
		quick.question = undefined;
		await run();
		quick.question = '';
		quick.escapeDepth = true;
		await run();
		assert.strictEqual(explain.requests.length, 0);
		assert.strictEqual(notifications.entries.length, 0);
	});

	for (const [source, expected] of [
		['a'.repeat(160), 'a'.repeat(160)],
		['a'.repeat(159) + '😀x', 'a'.repeat(159) + '…'],
		['a'.repeat(158) + '😀x', 'a'.repeat(158) + '😀…'],
	]) {
		test('selection excerpt preserves Unicode at boundary: ' + source.length, async () => {
			model.setValue(source);
			selection = new Selection(1, 1, 1, source.length + 1);
			await run();
			assert.strictEqual(quick.boxes[0].prompt, 'Selected code: ' + expected);
		});
	}

	test('cursor prompt uses the workspace-relative label', async () => {
		selection = new Selection(1, 2, 1, 2);
		await run();
		assert.strictEqual(quick.boxes[0].prompt, 'Explain code around the cursor in source.ts.');
		assert.deepStrictEqual(explain.requests[0].selection, { startLine: 0, startColumn: 1, endLine: 0, endColumn: 1 });
	});

	test('oversize question cannot be accepted until corrected', async () => {
		quick.oversizeFirst = true;
		quick.question = 'corrected';
		await run();
		assert.strictEqual(explain.requests[0].question, 'corrected');
	});

	test('missing workspace source gives guidance before inputs', async () => {
		services.stub(IWorkspaceContextService, upcastPartial<IWorkspaceContextService>({ getWorkspaceFolder: () => null }));
		await run();
		assert.strictEqual(quick.boxes.length, 0);
		assert.strictEqual(explain.requests.length, 0);
		assert.match(String(notifications.entries[0].message), /workspace folder/);
	});

	test('palette uses the active text editor when focus has moved', async () => {
		services.stub(ICodeEditorService, upcastPartial<ICodeEditorService>({ getFocusedCodeEditor: () => null }));
		await run();
		assert.strictEqual(explain.requests.length, 1);
	});

	test('focused editor outside workspace falls back to active workspace source', async () => {
		const otherModel = store.add(createTextModel('SCM message', null, undefined, URI.file('/outside/input.txt')));
		const focused = upcastPartial<ICodeEditor>({ getModel: () => otherModel, getSelection: () => new Selection(1, 1, 1, 4) });
		services.stub(ICodeEditorService, upcastPartial<ICodeEditorService>({ getFocusedCodeEditor: () => focused }));
		await run();
		assert.strictEqual(explain.requests.length, 1);
		assert.strictEqual(explain.requests[0].resource, resource);
		assert.deepStrictEqual(explain.requests[0].selection, { startLine: 0, startColumn: 1, endLine: 0, endColumn: 4 });
	});

	test('unexpected explain errors are logged and show a generic notification', async () => {
		const logged = spy(logService, 'error');
		const failure = new Error('Unexpected provider failure');
		explain.duringExplain = () => { throw failure; };
		try {
			await run();
			assert.strictEqual(logged.callCount, 1);
			assert.strictEqual(logged.firstCall.args[1], failure);
			assert.strictEqual(notifications.entries.length, 1);
			assert.strictEqual(notifications.entries[0].severity, Severity.Error);
			assert.ok(!String(notifications.entries[0].message).includes(failure.message));
		} finally { logged.restore(); }
	});

	const cases = [
		[ExplainErrorCode.NoProvider, Severity.Warning, 'Open Settings'],
		[ExplainErrorCode.ConsentDenied, Severity.Info, undefined],
		[ExplainErrorCode.Network, Severity.Error, 'Open Settings'],
		[ExplainErrorCode.RequestFailed, Severity.Error, 'Open Settings'],
		[ExplainErrorCode.HttpStatus, Severity.Error, 'Open Settings'],
		[ExplainErrorCode.Timeout, Severity.Error, 'Open Settings'],
		[ExplainErrorCode.ResponseTooLarge, Severity.Error, 'Open Settings'],
		[ExplainErrorCode.MalformedOutput, Severity.Error, 'Show Details'],
		[ExplainErrorCode.NoValidSteps, Severity.Error, 'Show Details'],
		[ExplainErrorCode.ContextEmpty, Severity.Warning, undefined],
	] satisfies [ExplainErrorCode, Severity, string | undefined][];
	for (const [code, severity, action] of cases) {
		test('failure ' + code, async () => {
			explain.result = { ok: false, error: { code, message: 'Provider diagnostic', httpStatus: 429 }, issues: [{ code: ExplainIssueCode.Schema, message: 'Missing steps' }] };
			await run();
			assert.strictEqual(opened.length, 0);
			assert.strictEqual(notifications.entries.length, 1);
			const notification = notifications.entries[0];
			assert.strictEqual(notification.severity, severity);
			assert.deepStrictEqual(notification.choices.map(choice => choice.label), action ? [action] : []);
			if (code === ExplainErrorCode.HttpStatus) { assert.match(String(notification.message), /429/); }
			if (code === ExplainErrorCode.NoProvider) { assert.match(String(notification.message), /Provider diagnostic/); }
			if (code === ExplainErrorCode.RequestFailed) {
				assert.strictEqual(notification.message, 'The language model request failed. Try again or choose another model.');
			}
			if (action) {
				await notification.choices[0].run();
				if (action === 'Open Settings') { assert.deepStrictEqual(settings, ['noesis.explain']); }
				else { assert.deepStrictEqual(details, ['schema: Missing steps']); }
			}
		});
	}

	test('cancelled result is silent', async () => {
		explain.result = { ok: false, error: { code: ExplainErrorCode.Cancelled, message: '' }, issues: [] };
		await run();
		assert.strictEqual(notifications.entries.length, 0);
		assert.strictEqual(opened.length, 0);
	});

	test('notification cancellation reaches service and suppresses a late success', async () => {
		explain.duringExplain = () => cancel?.();
		await run();
		assert.strictEqual(explain.token?.isCancellationRequested, true);
		assert.strictEqual(opened.length, 0);
		assert.strictEqual(notifications.entries.length, 0);
	});

	test('a rejected request after cancellation is also silent', async () => {
		const logged = spy(logService, 'error');
		explain.duringExplain = () => { cancel?.(); throw new Error('Request aborted'); };
		try {
			await run();
			assert.strictEqual(notifications.entries.length, 0);
			assert.strictEqual(opened.length, 0);
			assert.strictEqual(logged.callCount, 0);
		} finally { logged.restore(); }
	});

	test('dropped issues have details and correctness caveat', async () => {
		assert.ok(explain.result.ok);
		explain.result = { ...explain.result, issues: [{ code: ExplainIssueCode.QuoteMismatch, message: 'Quote was not found' }] };
		await run();
		assert.strictEqual(notifications.entries[0].severity, Severity.Info);
		assert.match(String(notifications.entries[0].message), /1 item was dropped.*does not verify/);
		await notifications.entries[0].choices[0].run();
		assert.deepStrictEqual(details, ['quoteMismatch: Quote was not found']);
	});

	test('multiple dropped issues use plural wording and retain all details', async () => {
		assert.ok(explain.result.ok);
		explain.result = { ...explain.result, issues: [
			{ code: ExplainIssueCode.QuoteMismatch, message: 'Quote was not found' },
			{ code: ExplainIssueCode.UnknownFile, message: 'File was not disclosed' },
		] };
		await run();
		assert.strictEqual(notifications.entries[0].severity, Severity.Info);
		assert.match(String(notifications.entries[0].message), /2 items were dropped.*does not verify/);
		await notifications.entries[0].choices[0].run();
		assert.deepStrictEqual(details, ['quoteMismatch: Quote was not found\nunknownFile: File was not disclosed']);
	});

	test('preview rejection displays walkthrough issue codes and messages', async () => {
		services.stub(IWalkthroughService, upcastPartial<IWalkthroughService>({ openPlanFromText: async () => ({
			ok: false, issues: [{ code: WalkthroughPlanIssueCode.InvalidRange, message: 'Range is empty' }],
		}) }));
		await run();
		assert.strictEqual(notifications.entries.length, 1);
		assert.strictEqual(notifications.entries[0].severity, Severity.Error);
		assert.strictEqual(notifications.entries[0].choices[0].label, 'Show Details');
		await notifications.entries[0].choices[0].run();
		assert.deepStrictEqual(details, ['invalid-range: Range is empty']);
	});

	test('busy defaults to keeping current request; replacement requires acceptance', async () => {
		explain.busy = true;
		await run();
		assert.strictEqual(explain.requests.length, 0);
		quick.replace = true;
		quick.escapeDepth = true;
		await run();
		assert.strictEqual(explain.requests.length, 0);
		quick.escapeDepth = false;
		await run();
		assert.strictEqual(explain.requests.length, 1);
	});

	test('key is masked, stored, cleared; Escape leaves it untouched', async () => {
		quick.question = 'secret-test-value';
		await setKey();
		assert.strictEqual(quick.boxes[0].password, true);
		assert.strictEqual(secrets.get(EXPLAIN_API_KEY_SECRET), 'secret-test-value');
		quick.question = undefined;
		await setKey();
		assert.strictEqual(secrets.get(EXPLAIN_API_KEY_SECRET), 'secret-test-value');
		quick.question = '';
		await setKey();
		assert.strictEqual(secrets.has(EXPLAIN_API_KEY_SECRET), false);
		assert.ok(!JSON.stringify(notifications.entries).includes('secret-test-value'));
	});

	test('key input trims pasted whitespace and whitespace-only input clears it', async () => {
		quick.question = '  secret-test-value\r\n';
		await setKey();
		assert.strictEqual(secrets.get(EXPLAIN_API_KEY_SECRET), 'secret-test-value');
		quick.question = ' \t\r\n';
		await setKey();
		assert.strictEqual(secrets.has(EXPLAIN_API_KEY_SECRET), false);
		assert.ok(!JSON.stringify(notifications.entries).includes('secret-test-value'));
	});

	test('secret storage exception never exposes the key', async () => {
		const logs = [spy(console, 'log'), spy(console, 'info'), spy(console, 'warn'), spy(console, 'error'), spy(console, 'debug'), spy(console, 'trace'), spy(logService, 'error')];
		quick.question = 'secret-test-value';
		services.stub(ISecretStorageService, upcastPartial<ISecretStorageService>({ set: async () => { throw new Error('secret-test-value'); } }));
		try {
			await setKey();
			assert.strictEqual(notifications.entries[0].severity, Severity.Error);
			assert.ok(!JSON.stringify(notifications.entries).includes('secret-test-value'));
			assert.ok(logs.every(log => !log.called));
		} finally {
			for (const log of logs) { log.restore(); }
		}
	});

	test('revokeConsent confirms completion', async () => {
		await services.invokeFunction(accessor => new RevokeExplainConsentAction().run(accessor));
		assert.strictEqual(explain.revoked, 1);
		assert.strictEqual(notifications.entries[0].severity, Severity.Info);
	});

	suite('model selection', () => {
		const lm = (id: string, modelName: string, remote = true): IExplainLanguageModel => ({ id, modelName, vendor: 'vendor-' + id, vendorDisplayName: 'Vendor ' + modelName, extensionId: 'publisher.ext-' + id, remote });
		const models = [lm('a', 'Model A'), lm('b', 'Model B'), lm('noesis-fixture/explain', 'Fixture', false)];
		const selectModel = () => services.invokeFunction(accessor => new SelectExplainModelAction().run(accessor));
		const useLanguageModel = async (id?: string) => {
			await configuration.setUserConfiguration(ExplainSettings.provider, 'languageModel');
			if (id) { await configuration.setUserConfiguration(ExplainSettings.languageModelId, id); }
		};

		test('select model command is in the palette', () => {
			assert.ok(MenuRegistry.getMenuItems(MenuId.CommandPalette).some(item => isIMenuItem(item) && item.command.id === EXPLAIN_SELECT_MODEL_COMMAND_ID));
		});

		test('lists models with vendor, extension and remote/local detail and marks the default', async () => {
			explain.models = models;
			await configuration.setUserConfiguration(ExplainSettings.languageModelId, 'b');
			quick.choose = () => null;
			await selectModel();
			const picker = quick.pickers[0];
			assert.deepStrictEqual(picker.items.map(item => [item.label, item.description, item.detail]), [
				['Model A', 'Vendor Model A', 'publisher.ext-a · Remote: Noesis asks before sending code'],
				['Model B', 'Vendor Model B — current default', 'publisher.ext-b · Remote: Noesis asks before sending code'],
				['Fixture', 'Vendor Fixture', 'publisher.ext-noesis-fixture/explain · Local test model'],
			]);
			assert.strictEqual(picker.activeItems[0], picker.items[1]);
		});

		test('accepting writes the model and provider to USER settings only', async () => {
			explain.models = models;
			quick.choose = (_title, items) => items[2];
			await selectModel();
			assert.deepStrictEqual(configuration.writes, [
				{ key: ExplainSettings.languageModelId, value: 'noesis-fixture/explain', target: ConfigurationTarget.USER },
				{ key: ExplainSettings.provider, value: 'languageModel', target: ConfigurationTarget.USER },
			]);
			assert.strictEqual(notifications.entries[0].severity, Severity.Info);
			assert.match(String(notifications.entries[0].message), /Fixture/);
		});

		test('model picker reads user settings despite workspace, folder and memory overrides', async () => {
			explain.models = models;
			const user = new TestConfigurationService({ [ExplainSettings.provider]: 'languageModel', [ExplainSettings.languageModelId]: 'a' });
			await configuration.setUserConfiguration(ExplainSettings.provider, 'fixture');
			await configuration.setUserConfiguration(ExplainSettings.languageModelId, 'b');
			configuration.inspect = <T>(key: string) => {
				const untrusted = configuration.getValue<T>(key);
				return { ...user.inspect<T>(key), value: untrusted, workspaceValue: untrusted, workspaceFolderValue: untrusted, memoryValue: untrusted };
			};
			quick.choose = () => null;
			await selectModel();
			assert.strictEqual(quick.pickers[0].activeItems[0].label, 'Model A');
			quick.choose = undefined;
			await run();
			assert.strictEqual(quick.pickers[2].activeItems[0].label, 'Use default model (Model A)');
			await user.setUserConfiguration(ExplainSettings.provider, 'fixture');
			await configuration.setUserConfiguration(ExplainSettings.provider, 'languageModel');
			await run();
			assert.strictEqual(quick.pickers.length, 4);
			assert.strictEqual(explain.listed, 2);
			assert.deepStrictEqual(configuration.writes, []);
		});

		test('Escape in the model command writes nothing', async () => {
			explain.models = models;
			quick.choose = () => null;
			await selectModel();
			assert.deepStrictEqual(configuration.writes, []);
			assert.strictEqual(notifications.entries.length, 0);
		});

		test('empty model list explains where models come from', async () => {
			await selectModel();
			assert.strictEqual(quick.pickers.length, 0);
			assert.deepStrictEqual(configuration.writes, []);
			assert.strictEqual(notifications.entries.length, 1);
			assert.strictEqual(notifications.entries[0].severity, Severity.Info);
			const message = String(notifications.entries[0].message);
			assert.match(message, /No native language models/);
			assert.match(message, /VSIX/);
			assert.match(message, /fixture and openaiCompatible/);
		});

		test('listing failure in the command is reported without writes', async () => {
			const logged = spy(logService, 'error');
			explain.getLanguageModels = async () => { throw new Error('boom'); };
			try {
				await selectModel();
				assert.deepStrictEqual(configuration.writes, []);
				assert.strictEqual(notifications.entries[0].severity, Severity.Error);
			} finally { logged.restore(); }
		});

		for (const flow of ['command', 'explanation'] as const) {
			test(`cancelling model loading in the ${flow} ignores late results`, async () => {
				await useLanguageModel('a');
				const started = new DeferredPromise<CancellationToken>();
				const loaded = new DeferredPromise<readonly IExplainLanguageModel[]>();
				explain.getLanguageModels = token => {
					void started.complete(token);
					return loaded.p;
				};
				const running = flow === 'command' ? selectModel() : run();
				const token = await started.p;
				cancel?.();
				assert.strictEqual(token.isCancellationRequested, true);
				await running;
				await loaded.complete(models);
				assert.strictEqual(quick.pickers.length, flow === 'command' ? 0 : 1);
				assert.deepStrictEqual(explain.requests, []);
				assert.deepStrictEqual(configuration.writes, []);
				assert.deepStrictEqual(notifications.entries, []);
			});
		}

		test('override step: default first and preselected; another model sets modelId for that request only', async () => {
			explain.models = models;
			await useLanguageModel('a');
			quick.choose = (title, items) => title.includes('Model') ? items.find(item => item.label === 'Model B') : undefined;
			await run();
			const picker = quick.pickers[1];
			assert.deepStrictEqual(picker.items.map(item => item.label), ['Use default model (Model A)', 'Model B', 'Fixture']);
			assert.strictEqual(picker.activeItems[0], picker.items[0]);
			assert.strictEqual(explain.requests[0].modelId, 'b');
			assert.deepStrictEqual(configuration.writes, []);
			quick.choose = undefined;
			await run();
			assert.ok(!hasKey(explain.requests[1], { modelId: true }));
			assert.deepStrictEqual(configuration.writes, []);
		});

		test('override default label names an unset or unknown configured model', async () => {
			explain.models = models;
			await useLanguageModel();
			await run();
			assert.strictEqual(quick.pickers[1].items[0].label, 'Use default model (not set)');
			await configuration.setUserConfiguration(ExplainSettings.languageModelId, 'removed');
			await run();
			assert.strictEqual(quick.pickers[3].items[0].label, 'Use default model (removed)');
			assert.strictEqual(quick.pickers[3].items.length, 4);
		});

		test('override step is skipped for other providers and for a single model', async () => {
			explain.models = models;
			await configuration.setUserConfiguration(ExplainSettings.provider, 'fixture');
			await run();
			assert.strictEqual(quick.pickers.length, 1);
			assert.strictEqual(explain.listed, 0);
			explain.models = [models[0]];
			await useLanguageModel('a');
			await run();
			assert.strictEqual(quick.pickers.length, 2);
			assert.strictEqual(explain.listed, 1);
			assert.ok(explain.requests.every(request => !hasKey(request, { modelId: true })));
		});

		test('Escape at the model step cancels the whole flow', async () => {
			explain.models = models;
			await useLanguageModel('a');
			quick.choose = title => title.includes('Model') ? null : undefined;
			await run();
			assert.strictEqual(explain.requests.length, 0);
			assert.strictEqual(notifications.entries.length, 0);
			assert.deepStrictEqual(configuration.writes, []);
		});

		test('unknown model failure offers Select Model', async () => {
			await useLanguageModel('removed');
			explain.result = { ok: false, error: { code: ExplainErrorCode.NoProvider, message: 'The language model "removed" is not available.' }, issues: [] };
			await run();
			const notification = notifications.entries[0];
			assert.strictEqual(notification.severity, Severity.Warning);
			assert.strictEqual(notification.message, 'The language model "removed" is not available. Choose another model or check the Explain provider settings.');
			assert.deepStrictEqual(notification.choices.map(choice => choice.label), ['Select Model', 'Open Settings']);
			await notification.choices[0].run();
			assert.deepStrictEqual(executed, [EXPLAIN_SELECT_MODEL_COMMAND_ID]);
		});

		test('native request failure keeps its honest message and offers Select Model', async () => {
			await useLanguageModel('a');
			explain.result = { ok: false, error: { code: ExplainErrorCode.RequestFailed, message: 'Provider diagnostic' }, issues: [] };
			await run();
			const notification = notifications.entries[0];
			assert.strictEqual(notification.severity, Severity.Error);
			assert.strictEqual(notification.message, 'The language model request failed. Try again or choose another model.');
			assert.deepStrictEqual(notification.choices.map(choice => choice.label), ['Select Model', 'Open Settings']);
			await notification.choices[0].run();
			assert.deepStrictEqual(executed, [EXPLAIN_SELECT_MODEL_COMMAND_ID]);
			assert.deepStrictEqual(opened, []);
		});
	});
});
