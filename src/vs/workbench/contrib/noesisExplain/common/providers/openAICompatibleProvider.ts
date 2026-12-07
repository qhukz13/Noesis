/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { disposableTimeout } from '../../../../../base/common/async.js';
import { VSBuffer, VSBufferReadableStream } from '../../../../../base/common/buffer.js';
import { CancellationError, isCancellationError } from '../../../../../base/common/errors.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';
import { IHeaders, IRequestOptions } from '../../../../../base/parts/request/common/request.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IRequestService } from '../../../../../platform/request/common/request.js';
import { ISecretStorageService } from '../../../../../platform/secrets/common/secrets.js';
import { EXPLAIN_API_KEY_SECRET, ExplainErrorCode, ExplainProviderIds, ExplainSettingDefaults, ExplainSettings } from '../explain.js';
import { ExplainProviderError, IExplainEndpoint, IExplainModelProvider, IExplainPrompt, IExplainProviderResponse } from '../explainProvider.js';
import { ExplainSettingKey, readExplainSetting } from '../explainSettings.js';
import { EXPLAIN_MAX_RESPONSE_BYTES } from './explainProviderLimits.js';

/** At most this many bytes of an error response body are read to summarise it. */
const MAX_ERROR_BODY_BYTES = 64 * 1024;

/** At most this many characters of a provider's error message are kept. */
const MAX_ERROR_SUMMARY_LENGTH = 200;

/** A provider error message that quotes this many consecutive characters of the prompt is dropped. */
const PROMPT_ECHO_WINDOW = 24;

export interface IOpenAICompatibleProviderOptions {
	/** Send `response_format: { type: 'json_object' }` (default: off). */
	readonly jsonResponseFormat?: boolean;
}

export interface IExplainEndpointUrl {
	/** Lower-cased URL scheme. */
	readonly scheme: string;
	/** Lower-cased host: a registered name, an IPv4 address or a bracketed IPv6 address. Never userinfo or port. */
	readonly host: string;
}

function hasForbiddenCharacter(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		// Whitespace, control characters and backslashes make URL parsers disagree about the host.
		if (code <= 0x20 || code === 0x7f || code === 0x5c) {
			return true;
		}
	}
	return false;
}

/**
 * Extracts scheme and host of an endpoint URL. Returns `undefined` for
 * anything unparsable or ambiguous (so callers treat it as remote).
 */
export function parseExplainEndpointUrl(value: string): IExplainEndpointUrl | undefined {
	if (hasForbiddenCharacter(value)) {
		return undefined;
	}
	let uri: URI;
	try {
		uri = URI.parse(value, true);
	} catch {
		return undefined;
	}
	// The raw authority must equal the parsed one: this rejects percent-encoded tricks.
	const raw = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(value);
	if (!raw || raw[1] !== uri.authority) {
		return undefined;
	}
	// Like WHATWG URL parsers, the host follows the last '@': `http://127.0.0.1@evil.com` is evil.com.
	const authority = uri.authority;
	const hostAndPort = authority.slice(authority.lastIndexOf('@') + 1);
	let host: string;
	let port: string;
	if (hostAndPort.startsWith('[')) {
		const end = hostAndPort.indexOf(']');
		if (end < 0) {
			return undefined;
		}
		host = hostAndPort.slice(0, end + 1);
		port = hostAndPort.slice(end + 1);
		if (!/^\[[0-9A-Fa-f:.]+\]$/.test(host)) {
			return undefined;
		}
	} else {
		const colon = hostAndPort.lastIndexOf(':');
		host = colon < 0 ? hostAndPort : hostAndPort.slice(0, colon);
		port = colon < 0 ? '' : hostAndPort.slice(colon);
		if (!/^[A-Za-z0-9._-]+$/.test(host)) {
			return undefined;
		}
	}
	if (port !== '' && !/^:[0-9]{1,5}$/.test(port)) {
		return undefined;
	}
	return { scheme: uri.scheme.toLowerCase(), host: host.toLowerCase() };
}

/** True for `localhost`, `127.0.0.0/8` and `::1` (also as `[::1]`). Anything else, including look-alikes, is not loopback. */
export function isLoopbackHost(host: string): boolean {
	const value = host.toLowerCase();
	if (value === 'localhost' || value === '::1' || value === '[::1]') {
		return true;
	}
	const octets = /^127\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$/.exec(value);
	return !!octets && octets.slice(1).every(octet => Number(octet) <= 255);
}

/** Normalised endpoint origin, without credentials, path, query or fragment. */
export function explainEndpointOrigin(value: string): string | undefined {
	const parsed = parseExplainEndpointUrl(value);
	if (!parsed || (parsed.scheme !== 'http' && parsed.scheme !== 'https')) {
		return undefined;
	}
	const authority = URI.parse(value, true).authority;
	const hostAndPort = authority.slice(authority.lastIndexOf('@') + 1);
	const portText = hostAndPort.slice(parsed.host.length);
	const port = portText ? Number(portText.slice(1)) : undefined;
	if (port !== undefined && port > 65535) {
		return undefined;
	}
	const defaultPort = parsed.scheme === 'http' ? 80 : 443;
	return `${parsed.scheme}://${parsed.host}${port === undefined || port === defaultPort ? '' : `:${port}`}`;
}

interface IResolvedEndpoint {
	readonly origin: string;
	readonly baseUrl: string;
	readonly model: string;
	readonly host: string;
	/** True for https. */
	readonly secure: boolean;
	readonly loopback: boolean;
}

export class OpenAICompatibleProvider implements IExplainModelProvider {

	readonly id: string = ExplainProviderIds.openaiCompatible;
	readonly displayName = 'OpenAI-compatible';

	constructor(
		private readonly options: IOpenAICompatibleProviderOptions,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IRequestService private readonly requestService: IRequestService,
		@ISecretStorageService private readonly secretStorageService: ISecretStorageService,
	) { }

	isRemote(): boolean {
		try {
			const endpoint = this.resolveEndpoint();
			return endpoint ? !endpoint.loopback : true;
		} catch {
			return true;
		}
	}

	describeEndpoint(): IExplainEndpoint | undefined {
		try {
			const endpoint = this.resolveEndpoint();
			return endpoint ? { host: endpoint.host, origin: endpoint.origin, model: endpoint.model } : undefined;
		} catch {
			return undefined;
		}
	}

	async generate(prompt: IExplainPrompt, token: CancellationToken): Promise<IExplainProviderResponse> {
		if (token.isCancellationRequested) {
			throw new ExplainProviderError(ExplainErrorCode.Cancelled, 'The request was cancelled.');
		}

		const endpoint = this.resolveEndpoint();
		if (!endpoint) {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'The OpenAI-compatible provider needs a base URL and a model.');
		}

		let apiKey: string | undefined;
		try {
			apiKey = (await this.secretStorageService.get(EXPLAIN_API_KEY_SECRET)) || undefined;
		} catch {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'The API key could not be read from secret storage.');
		}
		if (token.isCancellationRequested) {
			throw new ExplainProviderError(ExplainErrorCode.Cancelled, 'The request was cancelled.');
		}

		const body: Record<string, unknown> = {
			model: endpoint.model,
			messages: [
				{ role: 'system', content: prompt.system },
				{ role: 'user', content: prompt.user },
			],
			max_tokens: prompt.maxOutputTokens,
			temperature: 0,
			stream: false,
		};
		if (this.options.jsonResponseFormat) {
			body.response_format = { type: 'json_object' };
		}

		const headers: IHeaders = {
			'Content-Type': 'application/json',
			'Accept': 'application/json',
		};
		// Cleartext http to a non-loopback host (e.g. a LAN server) is allowed, but the API key is never sent over it.
		if (apiKey && (endpoint.secure || endpoint.loopback)) {
			headers.Authorization = `Bearer ${apiKey}`;
		}
		const requestOptions: IRequestOptions = {
			type: 'POST',
			url: `${endpoint.baseUrl}/chat/completions`,
			headers,
			data: JSON.stringify(body),
			disableCache: true,
			// A redirect would re-send the prompt (possibly to another host, bypassing consent) as a second request.
			// followRedirects: 0 makes a 3xx surface as httpStatus. A browser fetch implementation may report such a
			// redirect as status 0 (opaque redirect), which is also httpStatus.
			followRedirects: 0,
			// The URL may carry credentials: let the request service log the host only.
			logUrl: false,
			callSite: 'noesisExplain.openaiCompatible',
		};

		const store = new DisposableStore();
		const cts = store.add(new CancellationTokenSource(token));
		let timedOut = false;
		store.add(disposableTimeout(() => {
			timedOut = true;
			cts.cancel();
		}, this.getTimeoutMs()));

		try {
			const context = await this.requestService.request(requestOptions, cts.token);
			const status = context.res.statusCode;
			if (typeof status !== 'number' || status < 200 || status > 299) {
				throw new ExplainProviderError(
					ExplainErrorCode.HttpStatus,
					await this.describeHttpFailure(status, context.stream, cts.token, prompt, apiKey),
					status,
				);
			}
			if (exceedsLimit(context.res.headers['content-length'], EXPLAIN_MAX_RESPONSE_BYTES)) {
				context.stream.destroy();
				throw new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'The response exceeded the size limit.');
			}
			const text = await readBody(context.stream, EXPLAIN_MAX_RESPONSE_BYTES, cts.token);
			return parseCompletion(text);
		} catch (error) {
			throw toProviderError(error, token, timedOut);
		} finally {
			store.dispose();
		}
	}

	private resolveEndpoint(): IResolvedEndpoint | undefined {
		const baseUrl = this.readString(ExplainSettings.openaiCompatibleBaseUrl);
		const model = this.readString(ExplainSettings.openaiCompatibleModel);
		if (!baseUrl || !model) {
			return undefined;
		}
		const parsed = parseExplainEndpointUrl(baseUrl);
		if (!parsed) {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'The OpenAI-compatible base URL is not a valid http(s) URL.');
		}
		if (parsed.scheme !== 'http' && parsed.scheme !== 'https') {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'The OpenAI-compatible base URL must use http or https.');
		}
		const origin = explainEndpointOrigin(baseUrl);
		if (!origin) {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'The OpenAI-compatible base URL is not a valid http(s) URL.');
		}
		return { baseUrl: baseUrl.replace(/\/+$/, ''), model, host: parsed.host, origin, secure: parsed.scheme === 'https', loopback: isLoopbackHost(parsed.host) };
	}

	private readString(key: ExplainSettingKey): string {
		const value = readExplainSetting(this.configurationService, key);
		return typeof value === 'string' ? value.trim() : '';
	}

	private getTimeoutMs(): number {
		const value = readExplainSetting(this.configurationService, ExplainSettings.requestTimeoutMs);
		if (typeof value !== 'number' || !Number.isFinite(value)) {
			return ExplainSettingDefaults.requestTimeoutMs;
		}
		return Math.min(Math.max(value, ExplainSettingDefaults.minRequestTimeoutMs), ExplainSettingDefaults.maxRequestTimeoutMs);
	}

	/** A short message for a non-success status. Never contains the request or the API key. */
	private async describeHttpFailure(status: number | undefined, stream: VSBufferReadableStream, token: CancellationToken, prompt: IExplainPrompt, apiKey: string | undefined): Promise<string> {
		const prefix = `The provider answered with HTTP status ${status}`;
		let summary: string | undefined;
		try {
			summary = summariseErrorBody(await readBody(stream, MAX_ERROR_BODY_BYTES, token), prompt, apiKey);
		} catch (error) {
			if (token.isCancellationRequested || isCancellationError(error)) {
				throw error;
			}
		}
		if (!summary) {
			return `${prefix}.`;
		}
		return `${prefix}: ${summary}`;
	}
}

function exceedsLimit(contentLength: string | string[] | undefined, limit: number): boolean {
	const value = Array.isArray(contentLength) ? contentLength[0] : contentLength;
	return value !== undefined && Number(value) > limit;
}

/**
 * `error.message` of a JSON error body if there is one, else nothing. Stripped
 * of control characters, the API key redacted (before truncating, so a key cannot
 * be cut in half), dropped if it quotes the prompt, and truncated.
 */
function summariseErrorBody(text: string, prompt: IExplainPrompt, apiKey: string | undefined): string | undefined {
	let message: unknown;
	try {
		const parsed: unknown = JSON.parse(text);
		const error = isRecord(parsed) ? parsed.error : undefined;
		message = isRecord(error) ? error.message : error;
	} catch {
		return undefined;
	}
	if (typeof message !== 'string') {
		return undefined;
	}
	let cleaned = '';
	for (const char of message) {
		const code = char.codePointAt(0)!;
		cleaned += code < 0x20 || code === 0x7f ? ' ' : char;
	}
	cleaned = cleaned.trim();
	if (apiKey) {
		cleaned = cleaned.split(apiKey).join('[redacted]');
	}
	if (!cleaned || quotesPrompt(cleaned, prompt)) {
		return undefined;
	}
	return cleaned.length > MAX_ERROR_SUMMARY_LENGTH ? `${cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH)}…` : cleaned;
}

/** True if `message` contains {@link PROMPT_ECHO_WINDOW} or more consecutive characters of the system or user prompt. */
function quotesPrompt(message: string, prompt: IExplainPrompt): boolean {
	// Only the part that could be kept is checked; a window step of a third of the window finds any quote of at least 1.33 windows.
	const head = message.slice(0, MAX_ERROR_SUMMARY_LENGTH * 5);
	for (const source of [prompt.system, prompt.user]) {
		for (let start = 0; start + PROMPT_ECHO_WINDOW <= source.length; start += PROMPT_ECHO_WINDOW / 3) {
			const window = source.slice(start, start + PROMPT_ECHO_WINDOW);
			if (window.trim() && head.includes(window)) {
				return true;
			}
		}
	}
	return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCompletion(text: string): IExplainProviderResponse {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new ExplainProviderError(ExplainErrorCode.MalformedOutput, 'The provider response is not valid JSON.');
	}
	const choices = isRecord(parsed) ? parsed.choices : undefined;
	const choice: unknown = Array.isArray(choices) ? choices[0] : undefined;
	const message = isRecord(choice) ? choice.message : undefined;
	const content = isRecord(message) ? message.content : undefined;
	if (typeof content !== 'string') {
		throw new ExplainProviderError(ExplainErrorCode.MalformedOutput, 'The provider response has no choices[0].message.content text.');
	}
	const reason = isRecord(choice) ? choice.finish_reason : undefined;
	let finishReason: IExplainProviderResponse['finishReason'];
	if (reason === 'stop') {
		finishReason = 'stop';
	} else if (reason === 'length') {
		finishReason = 'length';
	} else if (reason !== undefined && reason !== null) {
		finishReason = 'other';
	}
	return { text: content, finishReason };
}

/** Reads a body as UTF-8 text, destroying the stream and failing as soon as it exceeds `limit` bytes. */
function readBody(stream: VSBufferReadableStream, limit: number, token: CancellationToken): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const chunks: VSBuffer[] = [];
		let size = 0;
		let settled = false;

		const cancellation = new DisposableStore();
		const finish = (action: () => void) => {
			if (!settled) {
				settled = true;
				cancellation.dispose();
				action();
			}
		};
		const cancel = () => finish(() => {
			stream.destroy();
			reject(new CancellationError());
		});

		if (token.isCancellationRequested) {
			cancel();
			return;
		}
		cancellation.add(token.onCancellationRequested(cancel));

		stream.on('error', error => finish(() => reject(error)));
		stream.on('end', () => finish(() => resolve(VSBuffer.concat(chunks, size).toString())));
		// Adding the data listener last starts the flow.
		stream.on('data', chunk => {
			if (settled) {
				return;
			}
			size += chunk.byteLength;
			if (size > limit) {
				finish(() => {
					stream.destroy();
					reject(new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'The response exceeded the size limit.'));
				});
				return;
			}
			chunks.push(chunk);
		});
	});
}

/** Maps anything thrown while requesting to an {@link ExplainProviderError} whose message never carries the request, URL or key. */
function toProviderError(error: unknown, token: CancellationToken, timedOut: boolean): ExplainProviderError {
	if (token.isCancellationRequested) {
		return new ExplainProviderError(ExplainErrorCode.Cancelled, 'The request was cancelled.');
	}
	if (error instanceof ExplainProviderError) {
		return error;
	}
	if (timedOut) {
		return new ExplainProviderError(ExplainErrorCode.Timeout, 'The provider did not answer in time.');
	}
	if (isCancellationError(error)) {
		return new ExplainProviderError(ExplainErrorCode.Cancelled, 'The request was cancelled.');
	}
	// Error messages of the transport can echo the URL, so only a short error code is reported.
	const code = error && typeof error === 'object' ? (error as { readonly code?: unknown }).code : undefined;
	const suffix = typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? ` (${code})` : '';
	return new ExplainProviderError(ExplainErrorCode.Network, `The provider could not be reached${suffix}.`);
}
