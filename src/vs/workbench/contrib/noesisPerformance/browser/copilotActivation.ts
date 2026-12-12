/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, DisposableMap, DisposableStore } from '../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../base/common/network.js';
import { URI } from '../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { ICodeEditorService } from '../../../../editor/browser/services/codeEditorService.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ExtensionIdentifier } from '../../../../platform/extensions/common/extensions.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IProductService } from '../../../../platform/product/common/productService.js';
import { IWorkbenchContribution } from '../../../common/contributions.js';
import { IAuthenticationService } from '../../../services/authentication/common/authentication.js';
import { IExtensionService } from '../../../services/extensions/common/extensions.js';
import { ILifecycleService, LifecyclePhase } from '../../../services/lifecycle/common/lifecycle.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { ChatViewId, IChatWidget, IChatWidgetService } from '../../chat/browser/chat.js';
import { CopilotActivationMode, CopilotActivationSettingId, CopilotActivationTrigger, readCopilotActivationMode } from '../common/noesisPerformance.js';

/** The Agents window sessions view (`src/vs/workbench/contrib/sessions/browser/views/sessionsView.ts`), not imported to keep this module light. */
const SessionsViewId = 'sessions.workbench.view.sessionsView';
/** Prefix of the agent sessions views and containers (e.g. `workbench.view.agentSessions.changes`). */
const AgentSessionsViewIdPrefix = 'workbench.view.agentSessions';

/** Documents in which an edit can request an inline suggestion. */
const InlineSuggestionSchemes: ReadonlySet<string> = new Set([Schemas.file, Schemas.untitled, Schemas.vscodeRemote, Schemas.vscodeNotebookCell]);

const CopilotEnableSettingId = 'github.copilot.enable';
const InlineSuggestEnabledSettingId = 'editor.inlineSuggest.enabled';
const DisableAIFeaturesSettingId = 'chat.disableAIFeatures';

function viewTrigger(viewId: string): CopilotActivationTrigger | undefined {
	if (viewId === ChatViewId) {
		return CopilotActivationTrigger.ChatView;
	}
	if (viewId === SessionsViewId || viewId.startsWith(AgentSessionsViewIdPrefix)) {
		return CopilotActivationTrigger.SessionsView;
	}
	return undefined;
}

/**
 * Activates the default chat extension (GitHub Copilot Chat) at startup or on
 * its first real use, depending on `noesis.performance.copilotActivation`
 * (PERF-07).
 *
 * The extension no longer declares `onStartupFinished`. Language model
 * listing/requests (`onLanguageModelChatProvider:copilot`), chat requests
 * (`IChatService.activateDefaultAgent`), chat sessions (`onChatSession:*`),
 * Copilot commands (`onCommand:*`), URIs, speech and its file systems still
 * activate it implicitly. This contribution covers what has no implicit
 * activation event: a chat widget or the sessions view becoming visible, the
 * first edit of a signed-in user (inline suggestions) and a GitHub sign-in.
 *
 * Activation is requested once. After that, the only remaining listener
 * re-requests it when the extension is (re-)added to the extension host, e.g.
 * after workspace trust enables it, as `onStartupFinished` did.
 */
export class CopilotActivationContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.noesisCopilotActivation';

	private readonly extensionId: ExtensionIdentifier | undefined;
	private readonly triggers = this._register(new DisposableStore());
	private requestedTrigger: CopilotActivationTrigger | undefined;
	private sessionCheck: Promise<void> | undefined;

	constructor(
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IExtensionService private readonly extensionService: IExtensionService,
		@IProductService private readonly productService: IProductService,
		@ILifecycleService private readonly lifecycleService: ILifecycleService,
		@IAuthenticationService private readonly authenticationService: IAuthenticationService,
		@IChatWidgetService private readonly chatWidgetService: IChatWidgetService,
		@IViewsService private readonly viewsService: IViewsService,
		@ICodeEditorService private readonly codeEditorService: ICodeEditorService,
		@ILogService private readonly logService: ILogService,
	) {
		super();

		const chatExtensionId = productService.defaultChatAgent?.chatExtensionId;
		if (!chatExtensionId) {
			return;
		}
		this.extensionId = new ExtensionIdentifier(chatExtensionId);

		this.triggers.add(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(CopilotActivationSettingId) && this.mode() === CopilotActivationMode.Startup) {
				this.request(CopilotActivationTrigger.SettingChanged);
			}
		}));

		if (this.mode() === CopilotActivationMode.Startup) {
			// Same moment as the extension host's `onStartupFinished` (after the eager extensions, at the latest Eventually)
			this.lifecycleService.when(LifecyclePhase.Eventually).then(() => this.request(CopilotActivationTrigger.Startup));
			return;
		}

		this.registerChatTriggers();
		this.registerViewTriggers();
		this.registerSignInTrigger();
		this.registerEditTrigger();
		// After all listeners exist, so that a request disposes all of them
		this.checkAlreadyInUse();
	}

	/** The trigger that requested activation, if any. */
	get requested(): CopilotActivationTrigger | undefined {
		return this.requestedTrigger;
	}

	private mode(): CopilotActivationMode {
		return readCopilotActivationMode(this.configurationService.getValue(CopilotActivationSettingId));
	}

	private registerChatTriggers(): void {
		// Chat view, chat editor, quick chat, inline chat, terminal and notebook chat all host a registered `ChatWidget`
		const onWidget = (widget: IChatWidget) => {
			if (widget.visible) {
				this.request(CopilotActivationTrigger.ChatWidget);
			}
		};
		this.triggers.add(this.chatWidgetService.onDidAddWidget(onWidget));
		this.triggers.add(this.chatWidgetService.onDidChangeWidgetVisibility(onWidget));
	}

	private registerViewTriggers(): void {
		this.triggers.add(this.viewsService.onDidChangeViewVisibility(({ id, visible }) => {
			const trigger = visible ? viewTrigger(id) : undefined;
			if (trigger) {
				this.request(trigger);
			}
		}));
	}

	/** A chat widget or view restored visible before this contribution started counts as a use. */
	private checkAlreadyInUse(): void {
		if (this.chatWidgetService.getAllWidgets().some(widget => widget.visible)) {
			this.request(CopilotActivationTrigger.ChatWidget);
			return;
		}
		for (const id of [ChatViewId, SessionsViewId]) {
			const trigger = viewTrigger(id);
			if (trigger && this.viewsService.isViewVisible(id)) {
				this.request(trigger);
				return;
			}
		}
	}

	private authenticationProviderIds(): string[] {
		const provider = this.productService.defaultChatAgent?.provider;
		return [provider?.default?.id ?? 'github', provider?.enterprise?.id].filter((id): id is string => !!id);
	}

	private registerSignInTrigger(): void {
		const providerIds = this.authenticationProviderIds();
		this.triggers.add(this.authenticationService.onDidChangeSessions(({ providerId, event }) => {
			if (providerIds.includes(providerId) && event.added?.length) {
				this.request(CopilotActivationTrigger.SignIn);
			}
		}));
	}

	private registerEditTrigger(): void {
		const editors = this.triggers.add(new DisposableMap<ICodeEditor>());
		const watch = (editor: ICodeEditor) => {
			if (editor.isSimpleWidget || editors.has(editor)) {
				return;
			}
			editors.set(editor, editor.onDidChangeModelContent(e => {
				if (!e.isFlush) {
					this.onEdit(editor);
				}
			}));
		};
		this.triggers.add(this.codeEditorService.onCodeEditorAdd(watch));
		this.triggers.add(this.codeEditorService.onCodeEditorRemove(editor => editors.deleteAndDispose(editor)));
		for (const editor of this.codeEditorService.listCodeEditors()) {
			watch(editor);
		}
	}

	private onEdit(editor: ICodeEditor): void {
		if (this.requestedTrigger || this.sessionCheck) {
			return;
		}
		const model = editor.getModel();
		if (!model || !InlineSuggestionSchemes.has(model.uri.scheme) || !this.inlineSuggestionsEnabled(model.getLanguageId(), model.uri)) {
			return;
		}
		// Checked once: a later sign-in is covered by the sign-in trigger
		this.sessionCheck = this.hasGitHubSession().then(hasSession => {
			if (hasSession && !this._store.isDisposed) {
				this.request(CopilotActivationTrigger.Edit);
			}
		});
	}

	private inlineSuggestionsEnabled(languageId: string, resource: URI): boolean {
		if (this.configurationService.getValue<boolean>(DisableAIFeaturesSettingId) === true) {
			return false;
		}
		if (this.configurationService.getValue<boolean>(InlineSuggestEnabledSettingId, { overrideIdentifier: languageId, resource }) === false) {
			return false;
		}
		const enablement = this.configurationService.getValue<unknown>(CopilotEnableSettingId);
		if (!enablement || typeof enablement !== 'object') {
			return true;
		}
		const byLanguage = enablement as Record<string, unknown>;
		const value = typeof byLanguage[languageId] === 'boolean' ? byLanguage[languageId] : byLanguage['*'];
		return value !== false;
	}

	/** Whether a GitHub session already exists. Never prompts and never reads or logs the session itself. */
	private async hasGitHubSession(): Promise<boolean> {
		const [defaultId, enterpriseId] = this.authenticationProviderIds();
		const providerIds = [defaultId];
		if (enterpriseId && this.authenticationService.isAuthenticationProviderRegistered(enterpriseId)) {
			providerIds.push(enterpriseId);
		}
		for (const providerId of providerIds) {
			try {
				const sessions = await this.authenticationService.getSessions(providerId, undefined, { silent: true });
				if (sessions.length > 0) {
					return true;
				}
			} catch {
				// No provider or no access: treat as signed out
			}
		}
		return false;
	}

	private request(trigger: CopilotActivationTrigger): void {
		if (this.requestedTrigger || !this.extensionId || this._store.isDisposed) {
			return;
		}
		this.requestedTrigger = trigger;
		this.triggers.clear();

		const extensionId = this.extensionId;
		this.logService.info(`[noesis] Activating ${extensionId.value} (trigger: ${trigger}).`);
		const activationEvent = trigger === CopilotActivationTrigger.Startup ? 'onStartupFinished' : `onNoesisFirstUse:${trigger}`;
		const activate = async () => {
			await this.extensionService.whenInstalledExtensionsRegistered();
			if (this._store.isDisposed || !this.extensionService.extensions.some(e => ExtensionIdentifier.equals(e.identifier, extensionId))) {
				return; // not installed, disabled or untrusted: activated when added below
			}
			try {
				await this.extensionService.activateById(extensionId, { startup: false, extensionId, activationEvent });
			} catch (error) {
				this.logService.warn(`[noesis] Could not activate ${extensionId.value}: ${error instanceof Error ? error.message : String(error)}`);
			}
		};
		this._register(this.extensionService.onDidChangeExtensions(({ added }) => {
			if (added.some(e => ExtensionIdentifier.equals(e.identifier, extensionId))) {
				void activate();
			}
		}));
		void activate();
	}
}
