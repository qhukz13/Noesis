/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../../base/common/errors.js';
import { Event } from '../../../../../base/common/event.js';
import { Disposable, DisposableStore, IDisposable, MutableDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ExtensionIdentifier } from '../../../../../platform/extensions/common/extensions.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { ILogService } from '../../../../../platform/log/common/log.js';
import { IChatMessage, IChatResponsePart, ILanguageModelChatMetadataAndIdentifier, ILanguageModelChatProvider, ILanguageModelChatRequestOptions, ILanguageModelChatResponse, ILanguageModelsService, IUserFriendlyLanguageModel } from '../../../chat/common/languageModels.js';
import { ExplainSettings, NOESIS_FIXTURE_LM_VENDOR } from '../explain.js';
import { readExplainSetting } from '../explainSettings.js';
import { FixtureExplainProvider } from './fixtureProvider.js';

/** Identifier of the single native fixture model (the `ILanguageModelsService` model identifier). */
export const NOESIS_FIXTURE_LM_MODEL_ID = `${NOESIS_FIXTURE_LM_VENDOR}/explain`;

/** Extension identity reported for the native fixture model. No extension is involved; the vendor is registered by workbench code. */
export const NOESIS_FIXTURE_LM_EXTENSION = new ExtensionIdentifier('noesis.explain-fixture');

/** The fixture file is streamed in (at most) this many text chunks. */
export const NOESIS_FIXTURE_LM_CHUNKS = 4;

/** Whether a native model is served, right now, by Noesis' own in-process fixture vendor. */
export interface INoesisFixtureVendorState {
	isServing(modelIdentifier: string): boolean;
}

/** Splits `text` into at most `count` non-empty chunks without splitting a surrogate pair. */
export function splitIntoChunks(text: string, count: number): string[] {
	if (!text) {
		return [];
	}
	const size = Math.max(1, Math.ceil(text.length / count));
	const chunks: string[] = [];
	let start = 0;
	while (start < text.length) {
		let end = Math.min(text.length, start + size);
		const code = text.charCodeAt(end - 1);
		if (end < text.length && code >= 0xd800 && code <= 0xdbff) {
			end++;
		}
		chunks.push(text.substring(start, end));
		start = end;
	}
	return chunks;
}

/**
 * The `noesis-fixture` native language model provider: one model whose answer
 * is the content of `noesis.explain.fixture.responseFile`, streamed in
 * {@link NOESIS_FIXTURE_LM_CHUNKS} chunks. No network; ignores the messages.
 */
class NoesisFixtureLanguageModelProvider implements ILanguageModelChatProvider {

	readonly onDidChange = Event.None;

	constructor(private readonly reader: FixtureExplainProvider) { }

	async provideLanguageModelChatInfo(): Promise<ILanguageModelChatMetadataAndIdentifier[]> {
		return [{
			identifier: NOESIS_FIXTURE_LM_MODEL_ID,
			metadata: {
				extension: NOESIS_FIXTURE_LM_EXTENSION,
				vendor: NOESIS_FIXTURE_LM_VENDOR,
				id: 'explain',
				name: 'Noesis Fixture',
				family: NOESIS_FIXTURE_LM_VENDOR,
				version: '1',
				maxInputTokens: 1_000_000,
				maxOutputTokens: 8192,
				isDefaultForLocation: {},
				isUserSelectable: true,
				capabilities: { toolCalling: false, vision: false },
			},
		}];
	}

	async sendChatRequest(modelId: string, _messages: IChatMessage[], _from: ExtensionIdentifier | undefined, _options: ILanguageModelChatRequestOptions, token: CancellationToken): Promise<ILanguageModelChatResponse> {
		if (modelId !== NOESIS_FIXTURE_LM_MODEL_ID) {
			throw new Error('Unknown fixture model.');
		}
		// Size-limited and cancellable; rejects with an ExplainProviderError the bridge passes on.
		const chunks = splitIntoChunks(await this.reader.readResponse(token), NOESIS_FIXTURE_LM_CHUNKS);
		let finished!: () => void;
		const result = new Promise<void>(resolve => { finished = resolve; });
		async function* stream(): AsyncIterable<IChatResponsePart> {
			try {
				for (const value of chunks) {
					// Cancellation is honoured between chunks.
					await Promise.resolve();
					if (token.isCancellationRequested) {
						throw new CancellationError();
					}
					yield { type: 'text', value };
				}
			} finally {
				finished();
			}
		}
		return { stream: stream(), result };
	}

	async provideTokenCount(_modelId: string, message: string | IChatMessage): Promise<number> {
		const text = typeof message === 'string' ? message : message.content.map(part => part.type === 'text' ? part.value : '').join('');
		return Math.ceil(text.length / 4);
	}
}

/**
 * Registers the `noesis-fixture` vendor with `ILanguageModelsService` (through
 * `deltaLanguageModelChatProviderDescriptors` + `registerLanguageModelProvider`)
 * only while `noesis.explain.fixture.responseFile` is set, so normal users never
 * see it. Tracks whether its own provider is the one serving the vendor: only
 * then is a `noesis-fixture` model treated as local.
 */
export class NoesisFixtureLanguageModelVendor extends Disposable implements INoesisFixtureVendorState {

	private readonly _registration = this._register(new MutableDisposable<DisposableStore>());
	private _serving = false;
	private readonly _reader: FixtureExplainProvider;

	constructor(
		@IConfigurationService private readonly _configurationService: IConfigurationService,
		@ILanguageModelsService private readonly _languageModels: ILanguageModelsService,
		@IInstantiationService instantiationService: IInstantiationService,
		@ILogService private readonly _logService: ILogService,
	) {
		super();
		this._reader = instantiationService.createInstance(FixtureExplainProvider);
		this._update();
		this._register(this._configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(ExplainSettings.fixtureResponseFile)) {
				this._update();
			}
		}));
	}

	isServing(modelIdentifier: string): boolean {
		return this._serving && modelIdentifier === NOESIS_FIXTURE_LM_MODEL_ID;
	}

	private _isConfigured(): boolean {
		const value = readExplainSetting(this._configurationService, ExplainSettings.fixtureResponseFile);
		return typeof value === 'string' && value.trim().length > 0;
	}

	private _update(): void {
		const configured = this._isConfigured();
		if (!configured) {
			this._registration.clear();
			return;
		}
		if (this._registration.value) {
			return;
		}
		if (this._languageModels.getVendors().some(v => v.vendor === NOESIS_FIXTURE_LM_VENDOR)) {
			this._logService.warn(`[noesisExplain] the '${NOESIS_FIXTURE_LM_VENDOR}' language model vendor is already registered by someone else; the native fixture vendor is not registered`);
			return;
		}

		const descriptor: IUserFriendlyLanguageModel = { vendor: NOESIS_FIXTURE_LM_VENDOR, displayName: 'Noesis Fixture', configuration: undefined, managementCommand: undefined, when: undefined };
		const store = new DisposableStore();
		let descriptorAdded = true;
		this._languageModels.deltaLanguageModelChatProviderDescriptors([descriptor], []);
		let provider: IDisposable;
		try {
			provider = this._languageModels.registerLanguageModelProvider(NOESIS_FIXTURE_LM_VENDOR, new NoesisFixtureLanguageModelProvider(this._reader));
		} catch {
			this._languageModels.deltaLanguageModelChatProviderDescriptors([], [descriptor]);
			this._logService.warn('[noesisExplain] the native fixture language model provider could not be registered');
			store.dispose();
			return;
		}
		// If the vendor disappears (e.g. removed through another descriptor change), our provider is gone too: fail closed.
		store.add(this._languageModels.onDidChangeLanguageModelVendors(vendors => {
			if (vendors.includes(NOESIS_FIXTURE_LM_VENDOR) && !this._languageModels.getVendors().some(v => v.vendor === NOESIS_FIXTURE_LM_VENDOR)) {
				this._serving = false;
				descriptorAdded = false;
			}
		}));
		store.add(toDisposable(() => {
			this._serving = false;
			provider.dispose();
			if (descriptorAdded) {
				descriptorAdded = false;
				this._languageModels.deltaLanguageModelChatProviderDescriptors([], [descriptor]);
			}
		}));
		this._serving = true;
		this._registration.value = store;
	}
}
