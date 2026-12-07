/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../../base/common/cancellation.js';
import { Emitter, Event } from '../../../../../../base/common/event.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { mock } from '../../../../../../base/test/common/mock.js';
import { ExtensionIdentifier } from '../../../../../../platform/extensions/common/extensions.js';
import { MockContextKeyService } from '../../../../../../platform/keybinding/test/common/mockKeybindingService.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { TestNotificationService } from '../../../../../../platform/notification/test/common/testNotificationService.js';
import { NullOpenerService } from '../../../../../../platform/opener/test/common/nullOpenerService.js';
import { IProductService } from '../../../../../../platform/product/common/productService.js';
import { IQuickInputService } from '../../../../../../platform/quickinput/common/quickInput.js';
import { IRequestService } from '../../../../../../platform/request/common/request.js';
import { TestSecretStorageService } from '../../../../../../platform/secrets/test/common/testSecretStorageService.js';
import { NullTelemetryService } from '../../../../../../platform/telemetry/common/telemetryUtils.js';
import { IExtensionService } from '../../../../../services/extensions/common/extensions.js';
import { TestStorageService, TestUserDataProfileService } from '../../../../../test/common/workbenchTestServices.js';
import { IChatMessage, IChatResponsePart, ILanguageModelChatMetadata, ILanguageModelChatMetadataAndIdentifier, ILanguageModelChatProvider, ILanguageModelChatRequestOptions, ILanguageModelChatResponse, LanguageModelsService } from '../../../../chat/common/languageModels.js';
import { ILanguageModelsConfigurationService } from '../../../../chat/common/languageModelsConfiguration.js';

/** A real `LanguageModelsService` with inert collaborators, as in the upstream language model tests. */
export function createTestLanguageModelsService(store: Pick<DisposableStore, 'add'>): LanguageModelsService {
	const storage = store.add(new TestStorageService());
	return store.add(new LanguageModelsService(
		new class extends mock<IExtensionService>() {
			override activateByEvent() { return Promise.resolve(); }
		},
		new NullLogService(),
		storage,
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
}

export function modelMetadata(vendor: string, id: string, extension = 'acme.models', overrides: Partial<ILanguageModelChatMetadata> = {}): ILanguageModelChatMetadata {
	return {
		extension: new ExtensionIdentifier(extension),
		vendor,
		id,
		name: `Model ${id}`,
		family: 'test-family',
		version: '1',
		maxInputTokens: 100_000,
		maxOutputTokens: 8_000,
		isDefaultForLocation: {},
		...overrides,
	};
}

/** A response that streams `parts` in order and then completes. */
export function streamOf(parts: readonly (IChatResponsePart | IChatResponsePart[])[]): ILanguageModelChatResponse {
	return {
		stream: (async function* () {
			for (const part of parts) {
				yield part;
			}
		})(),
		result: Promise.resolve({}),
	};
}

export interface IRecordedChatRequest {
	readonly modelId: string;
	readonly messages: IChatMessage[];
	readonly from: ExtensionIdentifier | undefined;
	readonly options: ILanguageModelChatRequestOptions;
	readonly token: CancellationToken;
}

/** A scriptable extension-like vendor provider. */
export class TestLanguageModelVendor implements ILanguageModelChatProvider {
	private readonly _onDidChange: Emitter<void>;
	readonly onDidChange: Event<void>;
	readonly requests: IRecordedChatRequest[] = [];
	respond: (request: IRecordedChatRequest) => Promise<ILanguageModelChatResponse> = async () => streamOf([{ type: 'text', value: 'ok' }]);

	constructor(store: Pick<DisposableStore, 'add'>, public models: ILanguageModelChatMetadataAndIdentifier[]) {
		this._onDidChange = store.add(new Emitter<void>());
		this.onDidChange = this._onDidChange.event;
	}

	/** Replaces the model list and lets the service re-resolve it. */
	change(models: ILanguageModelChatMetadataAndIdentifier[]): void {
		this.models = models;
		this._onDidChange.fire();
	}

	async provideLanguageModelChatInfo(): Promise<ILanguageModelChatMetadataAndIdentifier[]> {
		return this.models;
	}

	sendChatRequest(modelId: string, messages: IChatMessage[], from: ExtensionIdentifier | undefined, options: ILanguageModelChatRequestOptions, token: CancellationToken): Promise<ILanguageModelChatResponse> {
		const request = { modelId, messages, from, options, token };
		this.requests.push(request);
		return this.respond(request);
	}

	async provideTokenCount(): Promise<number> {
		return 1;
	}
}

/** Adds a vendor descriptor and registers `provider` for it, like an extension contribution would. */
export function registerTestVendor(store: Pick<DisposableStore, 'add'>, service: LanguageModelsService, vendor: string, provider: ILanguageModelChatProvider, displayName = `${vendor} display`): void {
	service.deltaLanguageModelChatProviderDescriptors([{ vendor, displayName, configuration: undefined, managementCommand: undefined, when: undefined }], []);
	store.add(service.registerLanguageModelProvider(vendor, provider));
}
