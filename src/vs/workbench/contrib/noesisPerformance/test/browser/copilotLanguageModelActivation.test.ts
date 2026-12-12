/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Event } from '../../../../../base/common/event.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { mock } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { MockContextKeyService } from '../../../../../platform/keybinding/test/common/mockKeybindingService.js';
import { NullLogService } from '../../../../../platform/log/common/log.js';
import { TestNotificationService } from '../../../../../platform/notification/test/common/testNotificationService.js';
import { NullOpenerService } from '../../../../../platform/opener/test/common/nullOpenerService.js';
import { IProductService } from '../../../../../platform/product/common/productService.js';
import { IQuickInputService } from '../../../../../platform/quickinput/common/quickInput.js';
import { IRequestService } from '../../../../../platform/request/common/request.js';
import { TestSecretStorageService } from '../../../../../platform/secrets/test/common/testSecretStorageService.js';
import { NullTelemetryService } from '../../../../../platform/telemetry/common/telemetryUtils.js';
import { IExtensionService } from '../../../../services/extensions/common/extensions.js';
import { TestStorageService, TestUserDataProfileService } from '../../../../test/common/workbenchTestServices.js';
import { LanguageModelsService } from '../../../chat/common/languageModels.js';
import { ILanguageModelsConfigurationService } from '../../../chat/common/languageModelsConfiguration.js';
import { LanguageModelExplainProvider } from '../../../noesisExplain/common/providers/languageModelProvider.js';
import { modelMetadata, TestLanguageModelVendor } from '../../../noesisExplain/test/common/providers/languageModelTestUtils.js';

/**
 * PERF-07: Copilot no longer activates at startup. Its models must still be
 * listed and usable because listing activates the vendor's extension through
 * the implicit `onLanguageModelChatProvider:copilot` event (generated from its
 * `languageModelChatProviders` contribution). Here the "extension" registers
 * its provider only when that event is sent, as a lazily activated extension
 * does.
 */
suite('Noesis Copilot lazy activation: language models', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	function setup(disposables: DisposableStore) {
		const events: string[] = [];
		let registered = false;
		const vendor = new TestLanguageModelVendor(disposables, [
			{ identifier: 'copilot/gpt-test', metadata: modelMetadata('copilot', 'gpt-test', 'GitHub.copilot-chat') },
		]);
		const extensionService = new class extends mock<IExtensionService>() {
			override async activateByEvent(event: string) {
				events.push(event);
				if (event === 'onLanguageModelChatProvider:copilot' && !registered) {
					registered = true;
					disposables.add(service.registerLanguageModelProvider('copilot', vendor));
				}
			}
		};
		const service: LanguageModelsService =disposables.add(new LanguageModelsService(
			extensionService,
			new NullLogService(),
			disposables.add(new TestStorageService()),
			new MockContextKeyService(),
			new class extends mock<ILanguageModelsConfigurationService>() {
				override onDidChangeLanguageModelGroups = Event.None;
				override getLanguageModelsProviderGroups() { return []; }
			},
			new class extends mock<IQuickInputService>() { },
			new TestSecretStorageService(),
			new class extends mock<IProductService>() { override readonly version = '1.100.0'; },
			new class extends mock<IRequestService>() { },
			new TestNotificationService(),
			NullOpenerService,
			NullTelemetryService,
			new TestUserDataProfileService(),
		));
		// The contribution point is known before the extension is activated
		service.deltaLanguageModelChatProviderDescriptors([{ vendor: 'copilot', displayName: 'Copilot', configuration: undefined, managementCommand: undefined, when: undefined }], []);
		return { service, events, isRegistered: () => registered };
	}

	test('vscode.lm.selectChatModels({ vendor: "copilot" }) activates Copilot and resolves its models', async () => {
		const { service, events, isRegistered } = setup(store.add(new DisposableStore()));
		assert.strictEqual(isRegistered(), false);
		const ids = await service.selectLanguageModels({ vendor: 'copilot' });
		assert.ok(events.includes('onLanguageModelChatProvider:copilot'));
		assert.deepStrictEqual(ids, ['copilot/gpt-test']);
	});

	test('the Explain model picker lists Copilot models without prior activation', async () => {
		const { service, events } = setup(store.add(new DisposableStore()));
		const provider = new LanguageModelExplainProvider(undefined, new TestConfigurationService(), service);
		const models = await provider.listModels(CancellationToken.None);
		assert.ok(events.includes('onLanguageModelChatProvider:copilot'));
		assert.deepStrictEqual(models.map(m => [m.id, m.vendor]), [['copilot/gpt-test', 'copilot']]);
	});
});
