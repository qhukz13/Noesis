/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise, timeout } from '../../../../../base/common/async.js';
import { Emitter } from '../../../../../base/common/event.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';
import { upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { ICodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { ICodeEditorService } from '../../../../../editor/browser/services/codeEditorService.js';
import { ITextModel } from '../../../../../editor/common/model.js';
import { IModelContentChangedEvent } from '../../../../../editor/common/textModelEvents.js';
import { IConfigurationChangeEvent } from '../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { ExtensionIdentifier, IExtensionDescription } from '../../../../../platform/extensions/common/extensions.js';
import { NullLogService } from '../../../../../platform/log/common/log.js';
import { IProductService } from '../../../../../platform/product/common/productService.js';
import { AuthenticationSession, AuthenticationSessionsChangeEvent, IAuthenticationService } from '../../../../services/authentication/common/authentication.js';
import { ExtensionActivationReason, IExtensionService } from '../../../../services/extensions/common/extensions.js';
import { ILifecycleService, LifecyclePhase } from '../../../../services/lifecycle/common/lifecycle.js';
import { IViewsService } from '../../../../services/views/common/viewsService.js';
import { ChatViewId, IChatWidget, IChatWidgetService } from '../../../chat/browser/chat.js';
import { CopilotActivationContribution } from '../../browser/copilotActivation.js';
import { CopilotActivationSettingId, CopilotActivationTrigger } from '../../common/noesisPerformance.js';

const COPILOT = 'GitHub.copilot-chat';

class Fixture {
	readonly configuration: TestConfigurationService;
	readonly activations: { id: string; reason: ExtensionActivationReason }[] = [];
	readonly sessionQueries: string[] = [];
	readonly onDidAddWidget: Emitter<IChatWidget>;
	readonly onDidChangeWidgetVisibility: Emitter<IChatWidget>;
	readonly onDidChangeViewVisibility: Emitter<{ id: string; visible: boolean }>;
	readonly onCodeEditorAdd: Emitter<ICodeEditor>;
	readonly onCodeEditorRemove: Emitter<ICodeEditor>;
	readonly onDidChangeSessions: Emitter<{ providerId: string; label: string; event: AuthenticationSessionsChangeEvent }>;
	readonly onDidChangeExtensions: Emitter<{ readonly added: readonly IExtensionDescription[]; readonly removed: readonly IExtensionDescription[] }>;
	readonly eventually = new DeferredPromise<void>();

	widgets: IChatWidget[] = [];
	visibleViews = new Set<string>();
	editors: ICodeEditor[] = [];
	sessions = new Map<string, number>();
	extensions: IExtensionDescription[] = [upcastPartial<IExtensionDescription>({ identifier: new ExtensionIdentifier(COPILOT) })];

	constructor(private readonly store: Pick<DisposableStore, 'add'>, settings: Record<string, unknown> = {}) {
		this.configuration = new TestConfigurationService(settings);
		this.onDidAddWidget = store.add(new Emitter());
		this.onDidChangeWidgetVisibility = store.add(new Emitter());
		this.onDidChangeViewVisibility = store.add(new Emitter());
		this.onCodeEditorAdd = store.add(new Emitter());
		this.onCodeEditorRemove = store.add(new Emitter());
		this.onDidChangeSessions = store.add(new Emitter());
		this.onDidChangeExtensions = store.add(new Emitter());
		store.add(this.configuration.onDidChangeConfigurationEmitter);
	}

	create(): CopilotActivationContribution {
		const extensionService = upcastPartial<IExtensionService>({
			whenInstalledExtensionsRegistered: async () => true,
			onDidChangeExtensions: this.onDidChangeExtensions.event,
			activateById: async (id: ExtensionIdentifier, reason: ExtensionActivationReason) => {
				this.activations.push({ id: id.value, reason });
			},
		});
		Object.defineProperty(extensionService, 'extensions', { get: () => this.extensions });
		return this.store.add(new CopilotActivationContribution(
			this.configuration,
			extensionService,
			upcastPartial<IProductService>({
				defaultChatAgent: upcastPartial<NonNullable<IProductService['defaultChatAgent']>>({
					chatExtensionId: COPILOT,
					provider: upcastPartial<NonNullable<IProductService['defaultChatAgent']>['provider']>({ default: { id: 'github', name: 'GitHub' }, enterprise: { id: 'github-enterprise', name: 'GHE' } }),
				}),
			}),
			upcastPartial<ILifecycleService>({
				when: (phase: LifecyclePhase) => phase === LifecyclePhase.Eventually ? this.eventually.p : Promise.resolve(),
			}),
			upcastPartial<IAuthenticationService>({
				onDidChangeSessions: this.onDidChangeSessions.event,
				isAuthenticationProviderRegistered: (id: string) => this.sessions.has(id),
				getSessions: async (id: string) => {
					this.sessionQueries.push(id);
					return Array.from({ length: this.sessions.get(id) ?? 0 }, () => upcastPartial<AuthenticationSession>({}));
				},
			}),
			upcastPartial<IChatWidgetService>({
				onDidAddWidget: this.onDidAddWidget.event,
				onDidChangeWidgetVisibility: this.onDidChangeWidgetVisibility.event,
				getAllWidgets: () => this.widgets,
			}),
			upcastPartial<IViewsService>({
				onDidChangeViewVisibility: this.onDidChangeViewVisibility.event,
				isViewVisible: (id: string) => this.visibleViews.has(id),
			}),
			upcastPartial<ICodeEditorService>({
				onCodeEditorAdd: this.onCodeEditorAdd.event,
				onCodeEditorRemove: this.onCodeEditorRemove.event,
				listCodeEditors: () => this.editors,
			}),
			new NullLogService(),
		));
	}

	editor(uri: URI, languageId: string, isSimpleWidget = false): { editor: ICodeEditor; type: (isFlush?: boolean) => void } {
		const onDidChangeModelContent = this.store.add(new Emitter<IModelContentChangedEvent>());
		const editor = upcastPartial<ICodeEditor>({
			isSimpleWidget,
			onDidChangeModelContent: onDidChangeModelContent.event,
			getModel: () => upcastPartial<ITextModel>({ uri, getLanguageId: () => languageId }),
		});
		return { editor, type: (isFlush = false) => onDidChangeModelContent.fire(upcastPartial<IModelContentChangedEvent>({ isFlush })) };
	}

	setSetting(key: string, value: unknown): void {
		this.configuration.setUserConfiguration(key, value);
		this.configuration.onDidChangeConfigurationEmitter.fire(upcastPartial<IConfigurationChangeEvent>({ affectsConfiguration: (k: string) => k === key }));
	}
}

const settle = () => timeout(0);
const FILE = URI.file('/workspace/a.ts');

suite('Noesis CopilotActivationContribution', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	test('onFirstUse (default) does not activate at startup', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		f.eventually.complete();
		await settle();
		assert.strictEqual(contribution.requested, undefined);
		assert.deepStrictEqual(f.activations, []);
	});

	test('startup activates when startup finished, with the onStartupFinished reason', async () => {
		const f = new Fixture(store, { [CopilotActivationSettingId]: 'startup' });
		const contribution = f.create();
		await settle();
		assert.deepStrictEqual(f.activations, [], 'not before Eventually');
		f.eventually.complete();
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.Startup);
		assert.deepStrictEqual(f.activations.map(a => [a.id, a.reason.activationEvent, a.reason.startup]), [[COPILOT, 'onStartupFinished', false]]);
	});

	test('startup mode ignores first-use triggers before startup finished', async () => {
		const f = new Fixture(store, { [CopilotActivationSettingId]: 'startup' });
		f.create();
		f.onDidAddWidget.fire(upcastPartial<IChatWidget>({ visible: true }));
		await settle();
		assert.deepStrictEqual(f.activations, []);
		f.eventually.complete();
		await settle();
		assert.strictEqual(f.activations.length, 1);
	});

	test('switching the setting to startup activates immediately', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		f.setSetting(CopilotActivationSettingId, 'startup');
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.SettingChanged);
		assert.strictEqual(f.activations.length, 1);
	});

	test('a visible chat widget (view, editor, quick or inline chat) activates', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		const widget = { visible: false };
		f.onDidAddWidget.fire(upcastPartial<IChatWidget>(widget));
		await settle();
		assert.deepStrictEqual(f.activations, [], 'a hidden widget is not a use');
		widget.visible = true;
		f.onDidChangeWidgetVisibility.fire(upcastPartial<IChatWidget>(widget));
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.ChatWidget);
		assert.deepStrictEqual(f.activations.map(a => a.reason.activationEvent), ['onNoesisFirstUse:chatWidget']);
	});

	test('a chat widget already visible when the contribution starts activates', async () => {
		const f = new Fixture(store);
		f.widgets = [upcastPartial<IChatWidget>({ visible: true })];
		const contribution = f.create();
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.ChatWidget);
		assert.strictEqual(f.onDidChangeSessions.hasListeners(), false);
		assert.strictEqual(f.onCodeEditorAdd.hasListeners(), false);
	});

	test('a chat view restored visible activates and leaves no trigger listeners', async () => {
		const f = new Fixture(store);
		f.visibleViews.add(ChatViewId);
		const contribution = f.create();
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.ChatView);
		assert.strictEqual(f.activations.length, 1);
		for (const emitter of [f.onDidAddWidget, f.onDidChangeViewVisibility, f.onCodeEditorAdd, f.onDidChangeSessions]) {
			assert.strictEqual(emitter.hasListeners(), false);
		}
	});

	test('the chat view becoming visible activates', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		f.onDidChangeViewVisibility.fire({ id: ChatViewId, visible: false });
		f.onDidChangeViewVisibility.fire({ id: 'workbench.view.explorer', visible: true });
		await settle();
		assert.deepStrictEqual(f.activations, []);
		f.onDidChangeViewVisibility.fire({ id: ChatViewId, visible: true });
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.ChatView);
	});

	test('the sessions views becoming visible activate', async () => {
		for (const id of ['sessions.workbench.view.sessionsView', 'workbench.view.agentSessions.changes']) {
			const f = new Fixture(store);
			const contribution = f.create();
			f.onDidChangeViewVisibility.fire({ id, visible: true });
			await settle();
			assert.strictEqual(contribution.requested, CopilotActivationTrigger.SessionsView, id);
			assert.strictEqual(f.activations.length, 1, id);
		}
	});

	test('a GitHub sign-in activates; other providers and removals do not', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		f.onDidChangeSessions.fire({ providerId: 'microsoft', label: 'x', event: { added: [upcastPartial<AuthenticationSession>({})], removed: [], changed: [] } });
		f.onDidChangeSessions.fire({ providerId: 'github', label: 'x', event: { added: [], removed: [upcastPartial<AuthenticationSession>({})], changed: [] } });
		await settle();
		assert.deepStrictEqual(f.activations, []);
		f.onDidChangeSessions.fire({ providerId: 'github', label: 'x', event: { added: [upcastPartial<AuthenticationSession>({})], removed: [], changed: [] } });
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.SignIn);
	});

	test('a GitHub Enterprise sign-in activates', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		f.onDidChangeSessions.fire({ providerId: 'github-enterprise', label: 'x', event: { added: [upcastPartial<AuthenticationSession>({})], removed: [], changed: [] } });
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.SignIn);
	});

	test('the first edit activates when a GitHub session exists', async () => {
		const f = new Fixture(store);
		f.sessions.set('github', 1);
		const { editor, type } = f.editor(FILE, 'typescript');
		f.editors = [editor];
		const contribution = f.create();
		await settle();
		assert.deepStrictEqual(f.sessionQueries, [], 'no session query before an edit');
		type();
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.Edit);
		assert.strictEqual(f.activations.length, 1);
	});

	test('edits never activate without a GitHub session, and the session is queried once', async () => {
		const f = new Fixture(store);
		const contribution = f.create();
		const { editor, type } = f.editor(FILE, 'typescript');
		f.onCodeEditorAdd.fire(editor);
		type();
		await settle();
		type();
		type();
		await settle();
		assert.strictEqual(contribution.requested, undefined);
		assert.deepStrictEqual(f.activations, []);
		assert.deepStrictEqual(f.sessionQueries, ['github']);

		// A later sign-in is the trigger for this user
		f.onDidChangeSessions.fire({ providerId: 'github', label: 'x', event: { added: [upcastPartial<AuthenticationSession>({})], removed: [], changed: [] } });
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.SignIn);
	});

	test('edits that cannot show inline suggestions do not activate or query sessions', async () => {
		const f = new Fixture(store, {
			'github.copilot.enable': { '*': true, markdown: false },
		});
		f.sessions.set('github', 1);
		const contribution = f.create();
		const cases = [
			f.editor(FILE, 'markdown'), // disabled for the language
			f.editor(URI.parse('output:extension-output'), 'log'), // not a document scheme
			f.editor(FILE, 'typescript', true), // simple widget (e.g. chat input)
		];
		for (const { editor, type } of cases) {
			f.onCodeEditorAdd.fire(editor);
			type();
		}
		const reload = f.editor(FILE, 'typescript');
		f.onCodeEditorAdd.fire(reload.editor);
		reload.type(true); // flush (reload from disk), not a user edit
		await settle();
		assert.strictEqual(contribution.requested, undefined);
		assert.deepStrictEqual(f.sessionQueries, []);
	});

	test('edits do not activate when inline suggestions or AI features are disabled', async () => {
		for (const [key, value] of [['editor.inlineSuggest.enabled', false], ['chat.disableAIFeatures', true], ['github.copilot.enable', { '*': false }]] as const) {
			const f = new Fixture(store, { [key]: value });
			f.sessions.set('github', 1);
			const contribution = f.create();
			const { editor, type } = f.editor(FILE, 'typescript');
			f.onCodeEditorAdd.fire(editor);
			type();
			await settle();
			assert.strictEqual(contribution.requested, undefined, key);
			assert.deepStrictEqual(f.sessionQueries, [], key);
		}
	});

	test('activation is requested once and listeners are disposed', async () => {
		const f = new Fixture(store);
		f.sessions.set('github', 1);
		const contribution = f.create();
		const { editor, type } = f.editor(FILE, 'typescript');
		f.onCodeEditorAdd.fire(editor);
		f.onDidAddWidget.fire(upcastPartial<IChatWidget>({ visible: true }));
		f.onDidChangeViewVisibility.fire({ id: ChatViewId, visible: true });
		f.onDidChangeSessions.fire({ providerId: 'github', label: 'x', event: { added: [upcastPartial<AuthenticationSession>({})], removed: [], changed: [] } });
		type();
		f.setSetting(CopilotActivationSettingId, 'startup');
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.ChatWidget);
		assert.strictEqual(f.activations.length, 1);
		assert.deepStrictEqual(f.sessionQueries, []);
		for (const emitter of [f.onDidAddWidget, f.onDidChangeWidgetVisibility, f.onDidChangeViewVisibility, f.onCodeEditorAdd, f.onCodeEditorRemove, f.onDidChangeSessions]) {
			assert.strictEqual(emitter.hasListeners(), false);
		}
	});

	test('an extension that is not available yet is activated when it is added (e.g. after workspace trust)', async () => {
		const f = new Fixture(store);
		const copilot = f.extensions[0];
		f.extensions = [];
		const contribution = f.create();
		f.onDidAddWidget.fire(upcastPartial<IChatWidget>({ visible: true }));
		await settle();
		assert.strictEqual(contribution.requested, CopilotActivationTrigger.ChatWidget);
		assert.deepStrictEqual(f.activations, [], 'activateById is not called for an unknown extension');

		f.extensions = [copilot];
		f.onDidChangeExtensions.fire({ added: [upcastPartial<IExtensionDescription>({ identifier: new ExtensionIdentifier('vscode.git') })], removed: [] });
		await settle();
		assert.deepStrictEqual(f.activations, []);
		f.onDidChangeExtensions.fire({ added: [copilot], removed: [] });
		await settle();
		assert.strictEqual(f.activations.length, 1);
	});

	test('nothing is activated after disposal', async () => {
		const f = new Fixture(store, { [CopilotActivationSettingId]: 'startup' });
		const contribution = f.create();
		contribution.dispose();
		f.eventually.complete();
		await settle();
		assert.deepStrictEqual(f.activations, []);
	});
});
