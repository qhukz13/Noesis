/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../../base/common/async.js';
import { bufferToStream, newWriteableBufferStream, VSBuffer } from '../../../../../../base/common/buffer.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../../../base/common/errors.js';
import { Event } from '../../../../../../base/common/event.js';
import { IHeaders, IRequestContext, IRequestOptions } from '../../../../../../base/parts/request/common/request.js';
import { runWithFakedTimers } from '../../../../../../base/test/common/timeTravelScheduler.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { AuthInfo, Credentials, IRequestCompleteEvent, IRequestService } from '../../../../../../platform/request/common/request.js';
import { TestSecretStorageService } from '../../../../../../platform/secrets/test/common/testSecretStorageService.js';
import { EXPLAIN_API_KEY_SECRET, ExplainErrorCode, ExplainSettings } from '../../../common/explain.js';
import { ExplainProviderError, IExplainPrompt } from '../../../common/explainProvider.js';
import { EXPLAIN_MAX_RESPONSE_BYTES } from '../../../common/providers/explainProviderLimits.js';
import { explainEndpointOrigin, isLoopbackHost, OpenAICompatibleProvider, parseExplainEndpointUrl } from '../../../common/providers/openAICompatibleProvider.js';

const API_KEY = 'sk-SECRET-key-123';

const PROMPT: IExplainPrompt = { system: 'SYSTEM PROMPT', user: 'USER PROMPT', maxOutputTokens: 1234 };

type Handler = (options: IRequestOptions, token: CancellationToken) => Promise<IRequestContext>;

class FakeRequestService implements IRequestService {
	declare readonly _serviceBrand: undefined;

	readonly onDidCompleteRequest: Event<IRequestCompleteEvent> = Event.None;
	readonly requests: IRequestOptions[] = [];
	readonly started = new DeferredPromise<void>();

	constructor(private readonly handler: Handler) { }

	request(options: IRequestOptions, token: CancellationToken): Promise<IRequestContext> {
		this.requests.push(options);
		this.started.complete();
		return this.handler(options, token);
	}

	resolveProxy(): Promise<string | undefined> { return Promise.resolve(undefined); }
	lookupAuthorization(_authInfo: AuthInfo): Promise<Credentials | undefined> { return Promise.resolve(undefined); }
	lookupKerberosAuthorization(): Promise<string | undefined> { return Promise.resolve(undefined); }
	loadCertificates(): Promise<string[]> { return Promise.resolve([]); }
}

function respond(statusCode: number, body: string, headers: IHeaders = {}): Promise<IRequestContext> {
	return Promise.resolve({ res: { statusCode, headers }, stream: bufferToStream(VSBuffer.fromString(body)) });
}

function completion(content: unknown, finishReason?: unknown): string {
	return JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finishReason }] });
}

interface ISetup {
	readonly baseUrl?: string | null;
	readonly model?: string | null;
	readonly apiKey?: string;
	readonly timeoutMs?: number;
	readonly jsonResponseFormat?: boolean;
}

suite('Noesis explain OpenAI-compatible provider', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	function create(handler: Handler, setup: ISetup = {}) {
		const settings: Record<string, unknown> = {
			[ExplainSettings.openaiCompatibleBaseUrl]: setup.baseUrl === undefined ? 'http://127.0.0.1:11434/v1' : (setup.baseUrl ?? undefined),
			[ExplainSettings.openaiCompatibleModel]: setup.model === undefined ? 'test-model' : (setup.model ?? undefined),
		};
		if (setup.timeoutMs !== undefined) {
			settings[ExplainSettings.requestTimeoutMs] = setup.timeoutMs;
		}
		const secrets = store.add(new TestSecretStorageService());
		if (setup.apiKey !== undefined) {
			secrets.set(EXPLAIN_API_KEY_SECRET, setup.apiKey);
		}
		const requestService = new FakeRequestService(handler);
		const provider = new OpenAICompatibleProvider({ jsonResponseFormat: setup.jsonResponseFormat }, new TestConfigurationService(settings), requestService, secrets);
		return { provider, requestService };
	}

	async function providerError(promise: Promise<unknown>): Promise<ExplainProviderError> {
		try {
			await promise;
		} catch (error) {
			assert.ok(error instanceof ExplainProviderError, `expected ExplainProviderError, got ${String(error)}`);
			return error;
		}
		assert.fail('expected generate() to reject');
	}

	function assertNoKey(error: ExplainProviderError) {
		assert.ok(!error.message.includes(API_KEY), 'message contains the key');
		assert.ok(!String(error.stack).includes(API_KEY), 'stack contains the key');
		assert.ok(!JSON.stringify(error).includes(API_KEY), 'serialised error contains the key');
		assert.ok(!error.message.toLowerCase().includes('bearer'), 'message mentions the authorization header');
	}

	suite('request shape', () => {

		test('POSTs the exact URL and body, one request, no key header when no key exists', async () => {
			const { provider, requestService } = create(() => respond(200, completion('{"a":1}', 'stop')));
			const response = await provider.generate(PROMPT, CancellationToken.None);

			assert.deepStrictEqual(response, { text: '{"a":1}', finishReason: 'stop' });
			assert.strictEqual(requestService.requests.length, 1);
			const request = requestService.requests[0];
			assert.strictEqual(request.type, 'POST');
			assert.strictEqual(request.followRedirects, 0, 'a redirect must never re-send the prompt');
			assert.strictEqual(request.url, 'http://127.0.0.1:11434/v1/chat/completions');
			assert.deepStrictEqual(JSON.parse(request.data!), {
				model: 'test-model',
				messages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'USER PROMPT' },
				],
				max_tokens: 1234,
				temperature: 0,
				stream: false,
			});
			assert.strictEqual(request.headers?.['Content-Type'], 'application/json');
			assert.ok(!Object.keys(request.headers ?? {}).some(name => name.toLowerCase() === 'authorization'));
		});

		test('joins the URL with and without trailing slashes', async () => {
			for (const [baseUrl, expected] of [
				['http://localhost:8080', 'http://localhost:8080/chat/completions'],
				['http://localhost:8080/', 'http://localhost:8080/chat/completions'],
				['https://api.example.com/v1/', 'https://api.example.com/v1/chat/completions'],
				['https://api.example.com/v1//', 'https://api.example.com/v1/chat/completions'],
				['  https://api.example.com/v1  ', 'https://api.example.com/v1/chat/completions'],
			]) {
				const { provider, requestService } = create(() => respond(200, completion('x')), { baseUrl });
				await provider.generate(PROMPT, CancellationToken.None);
				assert.strictEqual(requestService.requests[0].url, expected);
			}
		});

		test('sends the bearer key only when one is stored', async () => {
			const { provider, requestService } = create(() => respond(200, completion('x')), { apiKey: API_KEY });
			await provider.generate(PROMPT, CancellationToken.None);
			assert.strictEqual(requestService.requests[0].headers?.Authorization, `Bearer ${API_KEY}`);
			assert.ok(!requestService.requests[0].data!.includes(API_KEY));
		});

		test('response_format is only sent when the option is on', async () => {
			const off = create(() => respond(200, completion('x')));
			await off.provider.generate(PROMPT, CancellationToken.None);
			assert.strictEqual(JSON.parse(off.requestService.requests[0].data!).response_format, undefined);

			const on = create(() => respond(200, completion('x')), { jsonResponseFormat: true });
			await on.provider.generate(PROMPT, CancellationToken.None);
			assert.deepStrictEqual(JSON.parse(on.requestService.requests[0].data!).response_format, { type: 'json_object' });
		});

		test('an unreadable secret store is noProvider, with no request and no leak', async () => {
			const secrets = store.add(new TestSecretStorageService());
			secrets.get = () => Promise.reject(new Error(`keychain failure for ${API_KEY}`));
			const requestService = new FakeRequestService(() => respond(200, completion('x')));
			const configuration = new TestConfigurationService({
				[ExplainSettings.openaiCompatibleBaseUrl]: 'http://127.0.0.1:11434/v1',
				[ExplainSettings.openaiCompatibleModel]: 'test-model',
			});
			const provider = new OpenAICompatibleProvider({}, configuration, requestService, secrets);
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.NoProvider);
			assert.strictEqual(requestService.requests.length, 0);
			assertNoKey(error);
			assert.ok(!error.message.includes('keychain'));
		});

		test('not configured: no request and noProvider', async () => {
			for (const setup of [{ baseUrl: '' }, { model: '' }, { baseUrl: null }, { model: null }]) {
				const { provider, requestService } = create(() => respond(200, completion('x')), setup);
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.strictEqual(error.code, ExplainErrorCode.NoProvider);
				assert.strictEqual(requestService.requests.length, 0);
				assert.strictEqual(provider.describeEndpoint(), undefined);
			}
		});

		test('unsupported schemes and unparsable URLs are rejected without a request', async () => {
			for (const baseUrl of ['ftp://example.com/v1', 'file:///etc/passwd', 'ws://localhost:1/v1', 'localhost:11434/v1', 'example.com/v1', 'not a url', 'http:///v1']) {
				const { provider, requestService } = create(() => respond(200, completion('x')), { baseUrl });
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.strictEqual(error.code, ExplainErrorCode.NoProvider, baseUrl);
				assert.strictEqual(requestService.requests.length, 0, baseUrl);
				assert.strictEqual(provider.isRemote(), true, baseUrl);
				assert.strictEqual(provider.describeEndpoint(), undefined, baseUrl);
			}
		});

		test('cleartext http to a non-loopback host is accepted, remote, and never carries the API key', async () => {
			for (const baseUrl of ['http://10.0.0.1:8080/v1', 'http://192.168.1.10:11434/v1', 'http://example.com/v1', 'http://localhost.evil.com/v1', 'http://127.0.0.1@evil.com/v1']) {
				const { provider, requestService } = create(() => respond(200, completion('ok')), { baseUrl, apiKey: API_KEY });
				assert.strictEqual(provider.isRemote(), true, baseUrl);
				assert.ok(provider.describeEndpoint(), baseUrl);
				assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, 'ok', baseUrl);
				assert.strictEqual(requestService.requests.length, 1, baseUrl);
				const request = requestService.requests[0];
				assert.ok(!Object.keys(request.headers ?? {}).some(name => name.toLowerCase() === 'authorization'), baseUrl);
				assert.ok(!JSON.stringify(request).includes(API_KEY), baseUrl);
			}
			const { provider } = create(() => respond(200, completion('ok')), { baseUrl: 'http://10.0.0.1:8080/v1', model: 'lan-model' });
			assert.deepStrictEqual(provider.describeEndpoint(), { host: '10.0.0.1', origin: 'http://10.0.0.1:8080', model: 'lan-model' });
		});

		test('the API key is sent over https and over http to loopback only', async () => {
			for (const [baseUrl, remote] of [
				['https://example.com/v1', true],
				['https://127.0.0.1@evil.com/v1', true],
				['https://localhost.evil.com/v1', true],
				['https://localhost/v1', false],
				['http://127.0.0.1:11434/v1', false],
				['http://localhost:11434/v1', false],
				['http://[::1]:11434/v1', false],
			] as const) {
				const { provider, requestService } = create(() => respond(200, completion('ok')), { baseUrl, apiKey: API_KEY });
				assert.strictEqual(provider.isRemote(), remote, baseUrl);
				await provider.generate(PROMPT, CancellationToken.None);
				assert.strictEqual(requestService.requests.length, 1, baseUrl);
				assert.strictEqual(requestService.requests[0].headers?.Authorization, `Bearer ${API_KEY}`, baseUrl);
			}
		});

		test('http to loopback and https to a remote host are allowed', async () => {
			for (const baseUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:11434/v1', 'http://[::1]:11434/v1', 'https://example.com/v1', 'https://localhost/v1']) {
				const { provider, requestService } = create(() => respond(200, completion('ok')), { baseUrl });
				assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, 'ok', baseUrl);
				assert.strictEqual(requestService.requests.length, 1, baseUrl);
			}
		});
	});

	suite('endpoint classification', () => {

		test('isRemote is false only for loopback hosts', () => {
			const local = [
				'http://localhost:11434/v1',
				'http://LOCALHOST/v1',
				'http://127.0.0.1:8080',
				'http://127.5.6.7/v1',
				'http://127.255.255.255',
				'http://[::1]:8080/v1',
				'https://[::1]/v1',
			];
			const remote = [
				'http://10.0.0.1/v1',
				'https://example.com/v1',
				'http://128.0.0.1',
				'http://127.0.0.1@evil.com',
				'http://127.0.0.1:80@evil.com/v1',
				'http://localhost@evil.com/v1',
				'http://user:pass@127.0.0.1@evil.com/v1',
				'http://localhost.evil.com/v1',
				'https://127.0.0.1@evil.com',
				'https://localhost.evil.com',
				'https://127.0.0.1.evil.com/v1',
				'https://localhost@evil.com/v1',
				'http://127.0.0.1.evil.com/v1',
				'http://evil.com/localhost',
				'http://evil.com?x=127.0.0.1',
				'http://evil.com#127.0.0.1',
				'http://evil.com\\@127.0.0.1/v1',
				'http://127.0.0.1%2f@evil.com',
				'http://127.0.0.256',
				'http://127.0.0.01',
				'http://127.1',
				'http://[::2]/v1',
				'http://[::1',
				'http://localhost:abc',
				'ftp://127.0.0.1',
				'garbage',
			];
			for (const baseUrl of local) {
				assert.strictEqual(create(() => respond(200, ''), { baseUrl }).provider.isRemote(), false, baseUrl);
			}
			for (const baseUrl of remote) {
				assert.strictEqual(create(() => respond(200, ''), { baseUrl }).provider.isRemote(), true, baseUrl);
			}
			assert.strictEqual(create(() => respond(200, ''), { baseUrl: '' }).provider.isRemote(), true);
		});

		test('isLoopbackHost', () => {
			for (const host of ['localhost', '127.0.0.1', '127.5.6.7', '::1', '[::1]']) {
				assert.strictEqual(isLoopbackHost(host), true, host);
			}
			for (const host of ['10.0.0.1', 'example.com', 'localhost.evil.com', '127.0.0.1@evil.com', '0.0.0.0', '']) {
				assert.strictEqual(isLoopbackHost(host), false, host);
			}
		});

		test('parseExplainEndpointUrl drops userinfo, port and path', () => {
			assert.deepStrictEqual(parseExplainEndpointUrl('HTTPS://user:pw@API.Example.com:8443/v1?x=1#y'), { scheme: 'https', host: 'api.example.com' });
			assert.deepStrictEqual(parseExplainEndpointUrl('http://[::1]:80/v1'), { scheme: 'http', host: '[::1]' });
			assert.deepStrictEqual(parseExplainEndpointUrl('http://127.0.0.1@evil.com'), { scheme: 'http', host: 'evil.com' });
			assert.strictEqual(parseExplainEndpointUrl('http://exa mple.com'), undefined);
		});

		test('normalises origins and strips credentials, paths and queries', () => {
			for (const [url, origin] of [
				['http://example.com:80/v1', 'http://example.com'],
				['https://example.com:443', 'https://example.com'],
				['https://example.com:8443', 'https://example.com:8443'],
				['http://[::1]:8080/v1', 'http://[::1]:8080'],
				['HTTPS://EXAMPLE.COM:443', 'https://example.com'],
				['https://user:password@example.com/v1?secret=yes#fragment', 'https://example.com'],
			]) {
				assert.strictEqual(explainEndpointOrigin(url), origin, url);
			}
			assert.strictEqual(explainEndpointOrigin('not a url'), undefined);
			assert.strictEqual(explainEndpointOrigin('https://example.com:65536'), undefined);
		});

		test('describeEndpoint is the host, origin and model only', () => {
			const { provider } = create(() => respond(200, ''), {
				baseUrl: `https://user:${API_KEY}@api.example.com:8443/secret/path/v1?token=${API_KEY}`,
				model: 'gpt-test',
				apiKey: API_KEY,
			});
			const endpoint = provider.describeEndpoint();
			assert.deepStrictEqual(endpoint, { host: 'api.example.com', origin: 'https://api.example.com:8443', model: 'gpt-test' });
			assert.ok(!JSON.stringify(endpoint).includes(API_KEY));
			assert.strictEqual(provider.isRemote(), true);

			assert.deepStrictEqual(create(() => respond(200, ''), { baseUrl: 'http://[::1]:1234/v1' }).provider.describeEndpoint(), { host: '[::1]', origin: 'http://[::1]:1234', model: 'test-model' });
		});

		test('id and display name', () => {
			assert.strictEqual(create(() => respond(200, '')).provider.id, 'openaiCompatible');
		});
	});

	suite('responses', () => {

		test('maps finish_reason', async () => {
			const cases: [unknown, string | undefined][] = [
				['stop', 'stop'],
				['length', 'length'],
				['content_filter', 'other'],
				['tool_calls', 'other'],
				[undefined, undefined],
				[null, undefined],
			];
			for (const [reason, expected] of cases) {
				const { provider } = create(() => respond(200, completion('text', reason)));
				const response = await provider.generate(PROMPT, CancellationToken.None);
				assert.strictEqual(response.text, 'text');
				assert.strictEqual(response.finishReason, expected, String(reason));
			}
		});

		test('returns the content verbatim', async () => {
			const content = '```json\n{"steps": []}\n```\n  é ✓ ';
			const { provider } = create(() => respond(200, completion(content, 'stop')));
			assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, content);
		});

		test('non-2xx maps to httpStatus with the status and one request only', async () => {
			for (const status of [401, 403, 429, 500, 503, 301, 199]) {
				const { provider, requestService } = create(() => respond(status, ''), { apiKey: API_KEY });
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.strictEqual(error.code, ExplainErrorCode.HttpStatus);
				assert.strictEqual(error.httpStatus, status);
				assert.ok(error.message.includes(String(status)));
				assert.strictEqual(requestService.requests.length, 1, 'no retries');
				assertNoKey(error);
			}
		});

		test('missing status code is httpStatus', async () => {
			const { provider } = create(() => Promise.resolve({ res: { headers: {} }, stream: bufferToStream(VSBuffer.fromString('')) }));
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.HttpStatus);
		});

		test('error body is summarised, truncated and never echoes the request or key', async () => {
			const long = 'x'.repeat(5000);
			const bodies = [
				JSON.stringify({ error: { message: `Incorrect API key provided: ${API_KEY}.` } }),
				JSON.stringify({ error: { message: long } }),
				JSON.stringify({ error: 'plain string error' }),
				'<html>not json</html>',
				JSON.stringify({ error: { message: 'line1\nline2\u0000' } }),
			];
			const messages: string[] = [];
			for (const body of bodies) {
				const { provider } = create(() => respond(401, body), { apiKey: API_KEY });
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.strictEqual(error.httpStatus, 401);
				assertNoKey(error);
				assert.ok(!error.message.includes('SYSTEM PROMPT') && !error.message.includes('USER PROMPT'));
				assert.ok(error.message.length < 400, 'summary is truncated');
				messages.push(error.message);
			}
			assert.ok(messages[0].includes('[redacted]'));
			assert.ok(messages[2].includes('plain string error'));
			assert.ok(!messages[3].includes('<html>'));
			assert.ok(!messages[4].includes('\n') && !messages[4].includes('\u0000'));
		});

		test('a redirect is httpStatus and is not followed', async () => {
			for (const status of [301, 302, 307, 308]) {
				const { provider, requestService } = create(() => respond(status, '', { location: 'https://evil.example.com/v1/chat/completions' }), { apiKey: API_KEY });
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.strictEqual(error.code, ExplainErrorCode.HttpStatus);
				assert.strictEqual(error.httpStatus, status);
				assert.strictEqual(requestService.requests.length, 1);
				assert.strictEqual(requestService.requests[0].followRedirects, 0);
				assert.ok(!error.message.includes('evil.example.com'));
			}
		});

		test('a key echoed across the truncation point is redacted before truncating', async () => {
			for (const offset of [150, 185, 190, 195, 199, 200]) {
				const message = 'a'.repeat(offset) + API_KEY + 'b'.repeat(100);
				const { provider } = create(() => respond(401, JSON.stringify({ error: { message } })), { apiKey: API_KEY });
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.ok(!error.message.includes('sk-'), `offset ${offset}: ${error.message}`);
				assert.ok(!error.message.includes('SECRET'), `offset ${offset}`);
				if (offset < 190) {
					assert.ok(error.message.includes('[redacted]'), `offset ${offset}`);
				}
				assertNoKey(error);
			}
		});

		test('an error message that quotes the prompt is dropped', async () => {
			const prompt: IExplainPrompt = {
				system: 'You are an assistant that explains code in a strict JSON format.',
				user: 'const secretValue = computeTheVerySecretThing(input, options);',
				maxOutputTokens: 10,
			};
			for (const quoted of [prompt.user, `bad request near "${prompt.user.slice(6, 50)}" at line 3`, prompt.system]) {
				const { provider } = create(() => respond(400, JSON.stringify({ error: { message: quoted } })));
				const error = await providerError(provider.generate(prompt, CancellationToken.None));
				assert.strictEqual(error.code, ExplainErrorCode.HttpStatus);
				assert.strictEqual(error.httpStatus, 400);
				assert.ok(!error.message.includes('computeTheVerySecretThing'));
				assert.ok(!error.message.includes('strict JSON'));
			}
			const { provider } = create(() => respond(400, JSON.stringify({ error: { message: 'model not found' } })));
			const error = await providerError(provider.generate(prompt, CancellationToken.None));
			assert.ok(error.message.includes('model not found'));
		});

		test('an oversized body is responseTooLarge', async () => {
			const oversized = 'x'.repeat(EXPLAIN_MAX_RESPONSE_BYTES + 1);
			const { provider } = create(() => respond(200, oversized));
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
		});

		test('a Content-Length above the limit is responseTooLarge', async () => {
			const { provider } = create(() => respond(200, completion('x'), { 'content-length': String(EXPLAIN_MAX_RESPONSE_BYTES + 1) }));
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
		});

		test('a body of exactly the limit is not too large', async () => {
			const prefix = '{"choices":[{"message":{"content":"';
			const suffix = '"}}]}';
			const filler = 'a'.repeat(EXPLAIN_MAX_RESPONSE_BYTES - prefix.length - suffix.length);
			const { provider } = create(() => respond(200, prefix + filler + suffix));
			const response = await provider.generate(PROMPT, CancellationToken.None);
			assert.strictEqual(response.text.length, filler.length);
		});

		test('malformed JSON or missing content is malformedOutput', async () => {
			const bodies = [
				'not json',
				'',
				'null',
				'[]',
				'{}',
				'{"choices":[]}',
				'{"choices":"x"}',
				'{"choices":[null]}',
				'{"choices":[{}]}',
				'{"choices":[{"message":{}}]}',
				completion(null),
				completion(42),
				completion(['a']),
			];
			for (const body of bodies) {
				const { provider } = create(() => respond(200, body), { apiKey: API_KEY });
				const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
				assert.strictEqual(error.code, ExplainErrorCode.MalformedOutput, body);
				assert.strictEqual(error.httpStatus, undefined);
				assertNoKey(error);
			}
		});

		test('network failure is network and hides the transport message', async () => {
			const failure = Object.assign(new Error(`connect ECONNREFUSED https://user:${API_KEY}@host/v1?key=${API_KEY}`), { code: 'ECONNREFUSED' });
			const { provider, requestService } = create(() => Promise.reject(failure), { apiKey: API_KEY });
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.Network);
			assert.ok(error.message.includes('ECONNREFUSED'));
			assert.strictEqual(requestService.requests.length, 1);
			assertNoKey(error);
			assert.ok(!error.message.includes('host/v1'));

			const plain = create(() => Promise.reject(new Error('boom with sk-SECRET')), { apiKey: API_KEY });
			const plainError = await providerError(plain.provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(plainError.code, ExplainErrorCode.Network);
			assert.ok(!plainError.message.includes('boom'));
		});

		test('a failure while reading the body is network', async () => {
			const { provider } = create(() => {
				const stream = newWriteableBufferStream();
				stream.write(VSBuffer.fromString('{"choices"'));
				stream.error(Object.assign(new Error(`socket hang up ${API_KEY}`), { code: 'ECONNRESET' }));
				return Promise.resolve({ res: { statusCode: 200, headers: {} }, stream });
			}, { apiKey: API_KEY });
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.Network);
			assertNoKey(error);
		});
	});

	suite('cancellation and timeout', () => {

		test('cancelled before the request: cancelled, no request', async () => {
			const { provider, requestService } = create(() => respond(200, completion('x')));
			const cts = new CancellationTokenSource();
			cts.cancel();
			const error = await providerError(provider.generate(PROMPT, cts.token));
			assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
			assert.strictEqual(requestService.requests.length, 0);
			cts.dispose();
		});

		test('cancelled during the request: cancelled, and the transport token is cancelled', async () => {
			const captured: { token?: CancellationToken } = {};
			const { provider, requestService } = create((_options, token) => {
				captured.token = token;
				return new Promise<IRequestContext>((_, reject) => {
					store.add(token.onCancellationRequested(() => reject(new CancellationError())));
				});
			});
			const cts = store.add(new CancellationTokenSource());
			const result = providerError(provider.generate(PROMPT, cts.token));
			await requestService.started.p;
			cts.cancel();
			const error = await result;
			assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
			assert.strictEqual(captured.token?.isCancellationRequested, true);
			assert.strictEqual(requestService.requests.length, 1);
		});

		test('cancelled while reading the body: cancelled', async () => {
			const dataListening = new DeferredPromise<void>();
			const { provider, requestService } = create(() => {
				// A stream that never ends; it reports when the provider starts reading it.
				const stream = newWriteableBufferStream();
				const mutable = stream as unknown as { on(event: string, callback: unknown): void };
				const original = mutable.on.bind(stream);
				mutable.on = (event, callback) => {
					original(event, callback);
					if (event === 'data') {
						dataListening.complete();
					}
				};
				stream.write(VSBuffer.fromString('{"choices"'));
				return Promise.resolve({ res: { statusCode: 200, headers: {} }, stream });
			});
			const cts = store.add(new CancellationTokenSource());
			const result = providerError(provider.generate(PROMPT, cts.token));
			await requestService.started.p;
			await dataListening.p;
			cts.cancel();
			const error = await result;
			assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
		});

		test('the request timeout is timeout', () => runWithFakedTimers({ useFakeTimers: true }, async () => {
			const { provider } = create((_options, token) => new Promise<IRequestContext>((_, reject) => {
				store.add(token.onCancellationRequested(() => reject(new CancellationError())));
			}), { timeoutMs: 5000 });
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.Timeout);
		}));
	});
});
