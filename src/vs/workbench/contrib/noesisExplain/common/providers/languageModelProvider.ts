/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { raceCancellationError } from '../../../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { ExtensionIdentifier } from '../../../../../platform/extensions/common/extensions.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ChatMessageRole, IChatMessage, IChatResponsePart, ILanguageModelChatMetadata, ILanguageModelChatResponse, ILanguageModelsService } from '../../../chat/common/languageModels.js';
import { utf8ByteLength } from '../../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { ExplainErrorCode, ExplainProviderIds, ExplainSettings, IExplainLanguageModel, NOESIS_FIXTURE_LM_VENDOR } from '../explain.js';
import { ExplainProviderError, IExplainEndpoint, IExplainModelProvider, IExplainPrompt, IExplainProviderRequestOptions, IExplainProviderResponse } from '../explainProvider.js';
import { readExplainSetting } from '../explainSettings.js';
import { EXPLAIN_MAX_RESPONSE_BYTES } from './explainProviderLimits.js';
import { INoesisFixtureVendorState } from './nativeFixtureVendor.js';

/** Model identifiers are user or extension supplied; messages quote at most this many characters of one. */
const MAX_QUOTED_ID_LENGTH = 120;

/** A native model resolved from the current model list. */
interface IResolvedNativeModel {
	readonly identifier: string;
	readonly metadata: ILanguageModelChatMetadata;
	/** Lower-cased extension identifier. */
	readonly extensionId: string;
	readonly vendorDisplayName: string;
}

/** Consent origin of a native model: `lm:<vendor>/<extension id>`, lower-cased. */
export function languageModelOrigin(vendor: string, extensionId: string): string {
	return `lm:${vendor}/${extensionId}`.toLowerCase();
}

function quoteId(id: string): string {
	const shown = id.length > MAX_QUOTED_ID_LENGTH ? `${id.slice(0, MAX_QUOTED_ID_LENGTH)}…` : id;
	return `'${shown}'`;
}

function noProvider(message: string): ExplainProviderError {
	return new ExplainProviderError(ExplainErrorCode.NoProvider, message);
}

function cancelled(): ExplainProviderError {
	return new ExplainProviderError(ExplainErrorCode.Cancelled, 'The request was cancelled.');
}

/**
 * `languageModel`: bridge to the native language model infrastructure
 * (`ILanguageModelsService`), i.e. models contributed by extensions through
 * `languageModelChatProviders` / `vscode.lm.registerLanguageModelChatProvider`
 * and the `noesis-fixture` test vendor.
 *
 * Sends only the bounded {@link IExplainPrompt} (one system and one user text
 * message) with no tools and assembles the streamed text parts under the
 * response size limit. Provider metadata (`data`) and reasoning (`thinking`)
 * parts are dropped unread under their own bound (ADR-006, 2026-12-07); tool
 * calls and any other part are rejected as malformed output. Nothing in the
 * response is executed. Every model is remote
 * except the in-process `noesis-fixture` model: an extension-provided model's
 * destination cannot be verified, even if the extension calls itself local.
 * Native authentication never implies disclosure consent.
 */
export class LanguageModelExplainProvider implements IExplainModelProvider {

	readonly id: string = ExplainProviderIds.languageModel;
	readonly displayName = 'Language model';

	constructor(
		private readonly fixtureVendor: INoesisFixtureVendorState | undefined,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ILanguageModelsService private readonly languageModels: ILanguageModelsService,
	) { }

	isRemote(options?: IExplainProviderRequestOptions): boolean {
		try {
			return !this.isLocalFixture(this.resolveModel(options));
		} catch {
			return true;
		}
	}

	describeEndpoint(options?: IExplainProviderRequestOptions): IExplainEndpoint | undefined {
		const model = this.resolveModel(options);
		return {
			host: model.vendorDisplayName,
			origin: languageModelOrigin(model.metadata.vendor, model.extensionId),
			model: model.identifier,
			native: {
				vendor: model.metadata.vendor,
				vendorDisplayName: model.vendorDisplayName,
				extensionId: model.extensionId,
				modelName: model.metadata.name,
			},
		};
	}

	/** Makes sure the model list is resolved, so the configured or requested model can be validated against it. */
	async prepare(options: IExplainProviderRequestOptions, token: CancellationToken): Promise<void> {
		const id = this.modelId(options);
		if (this.languageModels.lookupLanguageModel(id)) {
			return;
		}
		await raceCancellationError(this.languageModels.selectLanguageModels({}), token);
	}

	async listModels(token: CancellationToken): Promise<readonly IExplainLanguageModel[]> {
		await raceCancellationError(this.languageModels.selectLanguageModels({}), token);
		const models: IExplainLanguageModel[] = [];
		for (const identifier of this.languageModels.getLanguageModelIds()) {
			const model = this.tryResolve(identifier);
			if (model) {
				models.push({
					id: model.identifier,
					vendor: model.metadata.vendor,
					vendorDisplayName: model.vendorDisplayName,
					extensionId: model.extensionId,
					modelName: model.metadata.name,
					remote: !this.isLocalFixture(model),
				});
			}
		}
		return models.sort((a, b) => a.vendor.localeCompare(b.vendor) || a.modelName.localeCompare(b.modelName) || a.id.localeCompare(b.id));
	}

	async generate(prompt: IExplainPrompt, token: CancellationToken, options?: IExplainProviderRequestOptions): Promise<IExplainProviderResponse> {
		if (token.isCancellationRequested) {
			throw cancelled();
		}
		// Synchronous up to the request: the model sent to is the one the service just checked.
		const model = this.resolveModel(options);
		const messages: IChatMessage[] = [
			{ role: ChatMessageRole.System, content: [{ type: 'text', value: prompt.system }] },
			{ role: ChatMessageRole.User, content: [{ type: 'text', value: prompt.user }] },
		];
		const cts = new CancellationTokenSource(token);
		let iterator: AsyncIterator<IChatResponsePart | IChatResponsePart[]> | undefined;
		try {
			// No tools, no tool mode, no attachments: only the two text messages.
			const response: ILanguageModelChatResponse = await raceCancellationError(this.languageModels.sendChatRequest(model.identifier, undefined, messages, {}, cts.token), cts.token);
			// Never leave a rejected result unobserved (e.g. when we stop reading early).
			const result = Promise.resolve(response?.result);
			result.catch(() => { /* observed below */ });
			if (!response?.stream) {
				throw new ExplainProviderError(ExplainErrorCode.MalformedOutput, 'The language model returned no response stream.');
			}
			iterator = response.stream[Symbol.asyncIterator]();
			const text = await readTextParts(iterator, cts.token);
			await raceCancellationError(result, cts.token);
			return { text };
		} catch (error) {
			throw this.toProviderError(error, token, model.identifier);
		} finally {
			// Stop the provider and the stream: we never consume past an error, the limit or cancellation.
			cts.cancel();
			cts.dispose();
			const stop = iterator?.return?.();
			stop?.then(undefined, () => { /* ignore */ });
		}
	}

	private toProviderError(error: unknown, token: CancellationToken, identifier: string): ExplainProviderError {
		if (token.isCancellationRequested) {
			return cancelled();
		}
		if (error instanceof ExplainProviderError) {
			return error;
		}
		if (isCancellationError(error)) {
			return cancelled();
		}
		if (!this.languageModels.lookupLanguageModel(identifier)) {
			return noProvider(`The language model ${quoteId(identifier)} is no longer available.`);
		}
		// Provider errors can quote the request; never forward their messages.
		return new ExplainProviderError(ExplainErrorCode.RequestFailed, 'The language model request failed.', undefined, error instanceof Error ? error.constructor.name : typeof error);
	}

	/** The requested (override) or configured model identifier; throws `noProvider` if there is none. */
	private modelId(options: IExplainProviderRequestOptions | undefined): string {
		if (options?.modelId !== undefined) {
			const id = typeof options.modelId === 'string' ? options.modelId.trim() : '';
			if (!id) {
				throw noProvider('The requested language model id is empty.');
			}
			return id;
		}
		const value = readExplainSetting(this.configurationService, ExplainSettings.languageModelId);
		const id = typeof value === 'string' ? value.trim() : '';
		if (!id) {
			throw noProvider('The languageModel provider needs noesis.explain.languageModel.id.');
		}
		return id;
	}

	/** Validates the model against the current native model list; throws `noProvider` for an unknown or unusable model. */
	private resolveModel(options: IExplainProviderRequestOptions | undefined): IResolvedNativeModel {
		const id = this.modelId(options);
		const metadata = this.languageModels.lookupLanguageModel(id);
		if (!metadata) {
			throw noProvider(`The language model ${quoteId(id)} is not available. Install or enable the extension that provides it, or choose another model.`);
		}
		const model = this.tryResolve(id);
		if (!model) {
			throw noProvider(`The language model ${quoteId(id)} cannot be used for explanations.`);
		}
		return model;
	}

	/** The model if it is user selectable, supports general chat and is attributable to a providing extension. */
	private tryResolve(identifier: string): IResolvedNativeModel | undefined {
		const metadata = this.languageModels.lookupLanguageModel(identifier);
		if (!metadata || metadata.isUserSelectable === false || metadata.targetChatSessionType || !metadata.vendor || !metadata.extension) {
			return undefined;
		}
		const vendor = this.languageModels.getVendors().find(v => v.vendor === metadata.vendor);
		return {
			identifier,
			metadata,
			extensionId: ExtensionIdentifier.toKey(metadata.extension),
			vendorDisplayName: vendor?.displayName || metadata.vendor,
		};
	}

	/** Only Noesis' own in-process fixture vendor, while it serves this model, is local. */
	private isLocalFixture(model: IResolvedNativeModel): boolean {
		return model.metadata.vendor === NOESIS_FIXTURE_LM_VENDOR && !!this.fixtureVendor?.isServing(model.identifier);
	}
}

/**
 * Bound on dropped (`data` and `thinking`) parts, separate from the text limit:
 * their total measured payload may not exceed {@link EXPLAIN_MAX_RESPONSE_BYTES}
 * and their number may not exceed {@link EXPLAIN_MAX_DROPPED_PARTS}. The count
 * also bounds parts whose payload cannot be measured.
 */
export const EXPLAIN_MAX_DROPPED_PARTS = 10_000;

/** How a response part is handled: text is kept, provider metadata and reasoning are dropped. */
type ClassifiedPart = { readonly kind: 'text'; readonly value: string } | { readonly kind: 'dropped'; readonly bytes: number };

/**
 * Reads the stream to the end and concatenates its text parts. `data`
 * (provider metadata such as usage or stateful markers) and `thinking` (model
 * reasoning) parts are dropped: they contribute no text and are never parsed,
 * interpreted, executed, logged or forwarded; only their size is measured.
 * Stops at the first tool call or unknown part (`MalformedOutput`), when the
 * UTF-8 size of the text exceeds {@link EXPLAIN_MAX_RESPONSE_BYTES} or the
 * dropped parts exceed their own bound (`ResponseTooLarge`), or on cancellation.
 */
async function readTextParts(iterator: AsyncIterator<IChatResponsePart | IChatResponsePart[]>, token: CancellationToken): Promise<string> {
	let text = '';
	let bytes = 0;
	let droppedBytes = 0;
	let droppedParts = 0;
	while (true) {
		if (token.isCancellationRequested) {
			throw cancelled();
		}
		const next = await raceCancellationError(iterator.next(), token);
		if (next.done) {
			return text;
		}
		const parts: readonly unknown[] = Array.isArray(next.value) ? next.value : [next.value];
		for (const part of parts) {
			const classified = classifyPart(part);
			if (classified.kind === 'dropped') {
				droppedBytes += classified.bytes;
				droppedParts++;
				if (droppedBytes > EXPLAIN_MAX_RESPONSE_BYTES || droppedParts > EXPLAIN_MAX_DROPPED_PARTS) {
					throw new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'The response exceeded the size limit for non-text parts.');
				}
				continue;
			}
			bytes += utf8ByteLength(classified.value);
			if (bytes > EXPLAIN_MAX_RESPONSE_BYTES) {
				throw new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'The response exceeded the size limit.');
			}
			text += classified.value;
		}
	}
}

/**
 * Classifies a part. Text is kept; `data` and `thinking` are dropped and only
 * measured; a tool call or any other part is rejected, never interpreted.
 */
function classifyPart(part: unknown): ClassifiedPart {
	if (typeof part === 'object' && part !== null) {
		const { type, value } = part as { type?: unknown; value?: unknown };
		if (type === 'text' && typeof value === 'string') {
			return { kind: 'text', value };
		}
		if (type === 'data') {
			const data = (part as { data?: unknown }).data;
			const length = typeof data === 'object' && data !== null ? (data as { byteLength?: unknown }).byteLength : undefined;
			return { kind: 'dropped', bytes: typeof length === 'number' && length > 0 ? length : 0 };
		}
		if (type === 'thinking') {
			const values: readonly unknown[] = Array.isArray(value) ? value : [value];
			let bytes = 0;
			for (const v of values) {
				if (typeof v === 'string') {
					bytes += utf8ByteLength(v);
				}
			}
			return { kind: 'dropped', bytes };
		}
		const kind = typeof type === 'string' && /^[a-z_-]{1,32}$/i.test(type) ? type : 'unknown';
		throw new ExplainProviderError(ExplainErrorCode.MalformedOutput, `The language model returned an unsupported part (${kind}); only text is accepted.`);
	}
	throw new ExplainProviderError(ExplainErrorCode.MalformedOutput, 'The language model returned an unsupported part (unknown); only text is accepted.');
}
