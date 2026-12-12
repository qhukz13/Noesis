/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Emitter } from '../../../../../base/common/event.js';
import { constObservable, observableValue } from '../../../../../base/common/observable.js';
import { mock } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { NullAgentHostService } from '../../../../../platform/agentHost/browser/nullAgentHostService.js';
import { IAgentHostEnablementService } from '../../../../../platform/agentHost/common/agentHostEnablementService.js';
import { IAgentHostService } from '../../../../../platform/agentHost/common/agentService.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { TestInstantiationService } from '../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { ILogService, NullLogService } from '../../../../../platform/log/common/log.js';
import { NoesisAgentHostPrewarmSettingId } from '../../../../services/agentHost/common/noesisAgentHostOnDemand.js';
import { IWorkbenchEnvironmentService } from '../../../../services/environment/common/environmentService.js';
import { IViewsService } from '../../../../services/views/common/viewsService.js';
import { ChatViewId, IChatWidget, IChatWidgetService } from '../../browser/chat.js';
import { ChatAgentLocation } from '../../common/constants.js';
import { NoesisAgentHostOnDemandContribution, NoesisSessionsViewId } from '../../electron-browser/noesisAgentHostOnDemand.contribution.js';

class CountingAgentHostService extends NullAgentHostService {
	startCount = 0;
	override startAgentHost(): void {
		this.startCount++;
	}
}

suite('NoesisAgentHostOnDemandContribution', () => {
	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	interface IOptions {
		readonly prewarm?: boolean;
		readonly enabled?: boolean;
		readonly remoteAuthority?: string;
		readonly isSessionsWindow?: boolean;
		readonly visibleViews?: readonly string[];
		readonly widgets?: readonly IChatWidget[];
	}

	function widget(location: ChatAgentLocation): IChatWidget {
		return new class extends mock<IChatWidget>() {
			override readonly location = location;
		}();
	}

	function create(options: IOptions = {}) {
		const instantiationService = disposables.add(new TestInstantiationService());
		const enabled = observableValue('enabled', options.enabled ?? true);
		const onDidChangeViewVisibility = disposables.add(new Emitter<{ id: string; visible: boolean }>());
		const onDidAddWidget = disposables.add(new Emitter<IChatWidget>());
		const configurationService = new TestConfigurationService({ [NoesisAgentHostPrewarmSettingId]: options.prewarm ?? false });
		disposables.add(configurationService.onDidChangeConfigurationEmitter);
		const agentHostService = new CountingAgentHostService();
		const visibleViews = new Set(options.visibleViews ?? []);

		instantiationService.stub(IAgentHostService, agentHostService);
		instantiationService.stub(IAgentHostEnablementService, new class extends mock<IAgentHostEnablementService>() {
			override readonly enabled = enabled;
			override readonly managedSandboxEnforced = constObservable(false);
			override readonly managedSandboxAllowsBypass = constObservable(false);
		}());
		instantiationService.stub(IConfigurationService, configurationService);
		instantiationService.stub(IWorkbenchEnvironmentService, { remoteAuthority: options.remoteAuthority, isSessionsWindow: options.isSessionsWindow ?? false });
		instantiationService.stub(IViewsService, new class extends mock<IViewsService>() {
			override readonly onDidChangeViewVisibility = onDidChangeViewVisibility.event;
			override isViewVisible(id: string) { return visibleViews.has(id); }
		}());
		instantiationService.stub(IChatWidgetService, new class extends mock<IChatWidgetService>() {
			override readonly onDidAddWidget = onDidAddWidget.event;
			override getAllWidgets() { return options.widgets ?? []; }
		}());
		instantiationService.stub(ILogService, new NullLogService());

		const contribution = disposables.add(instantiationService.createInstance(NoesisAgentHostOnDemandContribution));
		return {
			contribution,
			agentHostService,
			showView: (id: string, visible = true) => onDidChangeViewVisibility.fire({ id, visible }),
			addWidget: (w: IChatWidget) => onDidAddWidget.fire(w),
			setEnabled: (value: boolean) => enabled.set(value, undefined),
			setPrewarm: (value: boolean) => {
				configurationService.setUserConfiguration(NoesisAgentHostPrewarmSettingId, value);
				configurationService.onDidChangeConfigurationEmitter.fire({
					source: ConfigurationTarget.USER, affectedKeys: new Set([NoesisAgentHostPrewarmSettingId]), change: { keys: [], overrides: [] },
					affectsConfiguration: key => key === NoesisAgentHostPrewarmSettingId,
				});
			},
		};
	}

	test('does not start the agent host at creation', () => {
		const { agentHostService } = create();
		assert.strictEqual(agentHostService.startCount, 0);
	});

	test('starts when the chat view becomes visible', () => {
		const { agentHostService, showView } = create();
		showView('workbench.view.explorer');
		showView(ChatViewId, false);
		const beforeChat = agentHostService.startCount;
		showView(ChatViewId);
		assert.deepStrictEqual([beforeChat, agentHostService.startCount], [0, 1]);
	});

	test('starts when the sessions view becomes visible', () => {
		const { agentHostService, showView } = create();
		showView(NoesisSessionsViewId);
		assert.strictEqual(agentHostService.startCount, 1);
	});

	test('starts when a chat widget is added, but not for inline chat', () => {
		const { agentHostService, addWidget } = create();
		addWidget(widget(ChatAgentLocation.EditorInline));
		addWidget(widget(ChatAgentLocation.Terminal));
		const beforeChat = agentHostService.startCount;
		addWidget(widget(ChatAgentLocation.Chat));
		assert.deepStrictEqual([beforeChat, agentHostService.startCount], [0, 1]);
	});

	test('starts at creation when the chat view or a chat widget was restored', () => {
		const restoredView = create({ visibleViews: [ChatViewId] });
		const restoredWidget = create({ widgets: [widget(ChatAgentLocation.Chat)] });
		const inlineOnly = create({ widgets: [widget(ChatAgentLocation.EditorInline)] });
		assert.deepStrictEqual(
			[restoredView.agentHostService.startCount, restoredWidget.agentHostService.startCount, inlineOnly.agentHostService.startCount],
			[1, 1, 0],
		);
	});

	test('starts only once', () => {
		const { agentHostService, showView, addWidget } = create();
		showView(ChatViewId);
		showView(NoesisSessionsViewId);
		addWidget(widget(ChatAgentLocation.Chat));
		showView(ChatViewId, false);
		showView(ChatViewId);
		assert.strictEqual(agentHostService.startCount, 1);
	});

	test('does not start while the Agent Host is disabled, and starts once it is enabled after use', () => {
		const { agentHostService, showView, setEnabled } = create({ enabled: false });
		showView(ChatViewId);
		const whileDisabled = agentHostService.startCount;
		setEnabled(true);
		assert.deepStrictEqual([whileDisabled, agentHostService.startCount], [0, 1]);
	});

	test('does not start when enabled without any use', () => {
		const { agentHostService, setEnabled } = create({ enabled: false });
		setEnabled(true);
		assert.strictEqual(agentHostService.startCount, 0);
	});

	test('does not start in a remote window', () => {
		const { agentHostService, showView, addWidget } = create({ remoteAuthority: 'ssh-remote+test', visibleViews: [ChatViewId] });
		showView(ChatViewId);
		addWidget(widget(ChatAgentLocation.Chat));
		assert.strictEqual(agentHostService.startCount, 0);
	});

	test('leaves the start to the upstream prewarm when the setting is on', () => {
		const { agentHostService, showView } = create({ prewarm: true });
		showView(ChatViewId);
		assert.strictEqual(agentHostService.startCount, 0);
	});

	test('starts when the setting is turned on', () => {
		const { agentHostService, setPrewarm } = create();
		setPrewarm(true);
		assert.strictEqual(agentHostService.startCount, 1);
	});

	test('does not start after disposal', () => {
		const { contribution, agentHostService, showView } = create();
		contribution.dispose();
		showView(ChatViewId);
		assert.strictEqual(agentHostService.startCount, 0);
	});
});
