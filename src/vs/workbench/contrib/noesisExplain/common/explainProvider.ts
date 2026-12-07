/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Explanation model providers: text in, text out. Providers get no tools, no
 * file system, no workspace and no editor access; they only see the prompt the
 * trusted service built from the disclosed `IExplainContext`.
 */

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { Event } from '../../../../base/common/event.js';
import { IDisposable } from '../../../../base/common/lifecycle.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { ExplainErrorCode, IExplainLanguageModel, IExplainNativeModelInfo } from './explain.js';

export interface IExplainPrompt {
	/** Instructions, output schema and rules. Contains no workspace content. */
	readonly system: string;
	/** Question, selection and the line-numbered disclosed context. */
	readonly user: string;
	readonly maxOutputTokens: number;
}

export interface IExplainProviderResponse {
	/** Raw model output; untrusted, parsed by `parseExplainDraftPlan`. */
	readonly text: string;
	/** `length` if the output was cut off by `maxOutputTokens`. */
	readonly finishReason?: 'stop' | 'length' | 'other';
}

export interface IExplainEndpoint {
	/** Lower-cased scheme and host, optional non-default port; no userinfo, path or query. */
	readonly origin: string;
	/** Host name (no credentials, path or query), e.g. `127.0.0.1` or `api.example.com`. */
	readonly host: string;
	readonly model: string;
	/** Present for native language models: vendor, providing extension and model name for the consent dialog. */
	readonly native?: IExplainNativeModelInfo;
}

/** Per-request options the service passes to every provider call of one explanation. */
export interface IExplainProviderRequestOptions {
	/** Native model override (`IExplainRequest.modelId`); only the `languageModel` provider reads it. */
	readonly modelId?: string;
}

/** Error codes a provider may fail with. */
export type ExplainProviderErrorCode =
	| ExplainErrorCode.NoProvider
	| ExplainErrorCode.Cancelled
	| ExplainErrorCode.Network
	| ExplainErrorCode.RequestFailed
	| ExplainErrorCode.HttpStatus
	| ExplainErrorCode.Timeout
	| ExplainErrorCode.ResponseTooLarge
	| ExplainErrorCode.MalformedOutput;

/**
 * The only error type `generate` should reject with. Messages must never
 * contain secrets (API keys, authorization headers) or disclosed source.
 */
export class ExplainProviderError extends Error {
	constructor(
		readonly code: ExplainProviderErrorCode,
		message: string,
		readonly httpStatus?: number,
		/** Original error class name only, for diagnostics; never its message or stack. */
		readonly providerErrorType?: string,
	) {
		super(message);
		this.name = 'ExplainProviderError';
	}
}

export interface IExplainModelProvider {
	/** Matches a `noesis.explain.provider` value, e.g. `openaiCompatible`. */
	readonly id: string;
	readonly displayName: string;
	/**
	 * True unless the endpoint host is loopback (`localhost`, `127.0.0.0/8`,
	 * `::1`). Remote providers require explicit disclosure consent.
	 */
	isRemote(options?: IExplainProviderRequestOptions): boolean;
	/** Endpoint for the consent prompt; `undefined` if not configured or local-only (fixture). */
	describeEndpoint(options?: IExplainProviderRequestOptions): IExplainEndpoint | undefined;
	/**
	 * Sends the prompt and returns the raw text. Must honour `token`, enforce
	 * the configured timeout and a response size limit, and reject with
	 * {@link ExplainProviderError}. Has no side effects beyond the request.
	 */
	generate(prompt: IExplainPrompt, token: CancellationToken, options?: IExplainProviderRequestOptions): Promise<IExplainProviderResponse>;
	/**
	 * Optional asynchronous preparation, called once per explanation before the
	 * endpoint is first read and before anything is collected (e.g. resolving
	 * the native model list). Must not read workspace content or send anything.
	 */
	prepare?(options: IExplainProviderRequestOptions, token: CancellationToken): Promise<void>;
	/** Optional: the selectable models of a provider backed by a model catalogue (the native bridge). */
	listModels?(token: CancellationToken): Promise<readonly IExplainLanguageModel[]>;
}

export const IExplainProviderRegistry = createDecorator<IExplainProviderRegistry>('noesisExplainProviderRegistry');

export interface IExplainProviderRegistry {
	readonly _serviceBrand: undefined;
	/** Fires when a provider is registered or unregistered. */
	readonly onDidChange: Event<void>;
	/** Registers a provider; throws if the id is already registered. Dispose to unregister. */
	register(provider: IExplainModelProvider): IDisposable;
	get(id: string): IExplainModelProvider | undefined;
	getAll(): readonly IExplainModelProvider[];
}
