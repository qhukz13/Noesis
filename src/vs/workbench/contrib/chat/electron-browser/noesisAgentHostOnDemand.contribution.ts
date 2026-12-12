/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Noesis: starts the local Agent Host on first use of chat or agent sessions
// when `noesis.performance.agentHostPrewarm` is off (the default), instead of
// when the window opens. Requests that reach the agent host before any of
// these triggers start it through the client's on-demand gate (see
// `WorkbenchAgentHostService`). Assignment context is forwarded by
// `AgentHostPrewarmContribution` once the host has connected.

import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { autorun } from '../../../../base/common/observable.js';
import { IAgentHostEnablementService } from '../../../../platform/agentHost/common/agentHostEnablementService.js';
import { IAgentHostService } from '../../../../platform/agentHost/common/agentService.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { isNoesisAgentHostPrewarmEnabled, NoesisAgentHostPrewarmSettingId, shouldPrewarmNoesisAgentHost } from '../../../services/agentHost/common/noesisAgentHostOnDemand.js';
import { IWorkbenchEnvironmentService } from '../../../services/environment/common/environmentService.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { ChatViewId, IChatWidget, IChatWidgetService } from '../browser/chat.js';
import { ChatAgentLocation } from '../common/constants.js';

/**
 * The Agents window's sessions view (`SessionsViewId` in
 * `contrib/sessions/browser/views/sessionsView.ts`), repeated here so chat
 * does not import the sessions view module. A test keeps the two equal.
 */
export const NoesisSessionsViewId = 'sessions.workbench.view.sessionsView';

/** Views whose visibility counts as first use of chat or agent sessions. */
export const noesisAgentHostOnDemandViewIds: readonly string[] = [ChatViewId, NoesisSessionsViewId];

/** Chat widgets in this location can host agent-host session types (panel, chat editor, quick chat, Agents window). */
function isAgentHostCapableWidget(widget: IChatWidget): boolean {
	return widget.location === ChatAgentLocation.Chat;
}

export class NoesisAgentHostOnDemandContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.noesisAgentHostOnDemand';

	private readonly _triggers = this._register(new DisposableStore());
	private _started = false;

	constructor(
		@IAgentHostService private readonly _agentHostService: IAgentHostService,
		@IAgentHostEnablementService agentHostEnablementService: IAgentHostEnablementService,
		@IConfigurationService configurationService: IConfigurationService,
		@IWorkbenchEnvironmentService environmentService: IWorkbenchEnvironmentService,
		@IViewsService viewsService: IViewsService,
		@IChatWidgetService chatWidgetService: IChatWidgetService,
		@ILogService private readonly _logService: ILogService,
	) {
		super();
		// Remote windows use the remote agent host; with prewarm on,
		// AgentHostPrewarmContribution starts the host exactly as upstream does.
		if (environmentService.remoteAuthority || shouldPrewarmNoesisAgentHost(configurationService, environmentService.isSessionsWindow)) {
			return;
		}

		let requested: string | undefined;
		const request = (reason: string) => {
			requested ??= reason;
			if (agentHostEnablementService.enabled.get()) {
				this._start(requested);
			}
		};

		this._triggers.add(viewsService.onDidChangeViewVisibility(e => {
			if (e.visible && noesisAgentHostOnDemandViewIds.includes(e.id)) {
				request(`view ${e.id}`);
			}
		}));
		this._triggers.add(chatWidgetService.onDidAddWidget(widget => {
			if (isAgentHostCapableWidget(widget)) {
				request('chat widget');
			}
		}));
		this._triggers.add(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(NoesisAgentHostPrewarmSettingId) && isNoesisAgentHostPrewarmEnabled(configurationService)) {
				request('prewarm setting');
			}
		}));
		// Chat used while the Agent Host was disabled: start once it is enabled.
		this._triggers.add(autorun(reader => {
			if (agentHostEnablementService.enabled.read(reader) && requested) {
				this._start(requested);
			}
		}));

		// Restored state: the chat or sessions view, or a chat widget, may already exist.
		const visibleView = noesisAgentHostOnDemandViewIds.find(id => viewsService.isViewVisible(id));
		if (visibleView) {
			request(`view ${visibleView}`);
		} else if (chatWidgetService.getAllWidgets().some(isAgentHostCapableWidget)) {
			request('chat widget');
		}
	}

	private _start(reason: string): void {
		if (this._started) {
			return;
		}
		this._started = true;
		this._logService.info(`[AgentHost] Starting the Agent Host on first use (${reason})`);
		this._agentHostService.startAgentHost();
		// Disposing listeners while one of them is running is safe for emitters and autoruns.
		this._triggers.clear();
	}
}

registerWorkbenchContribution2(NoesisAgentHostOnDemandContribution.ID, NoesisAgentHostOnDemandContribution, WorkbenchPhase.BlockRestore);
