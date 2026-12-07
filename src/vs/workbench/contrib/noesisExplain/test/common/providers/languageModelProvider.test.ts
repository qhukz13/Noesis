/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../../base/common/async.js';
import { VSBuffer } from '../../../../../../base/common/buffer.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../../base/common/cancellation.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { upcastPartial } from '../../../../../../base/test/common/mock.js';
import { IConfigurationChangeEvent, IConfigurationService } from '../../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IFileService } from '../../../../../../platform/files/common/files.js';
import { FileService } from '../../../../../../platform/files/common/fileService.js';
import { InMemoryFileSystemProvider } from '../../../../../../platform/files/common/inMemoryFilesystemProvider.js';
import { TestInstantiationService } from '../../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { IWorkspaceContextService } from '../../../../../../platform/workspace/common/workspace.js';
import { TestContextService } from '../../../../../test/common/workbenchTestServices.js';
import { ChatMessageRole, IChatResponsePart, LanguageModelsService } from '../../../../chat/common/languageModels.js';
import { ExplainErrorCode, NOESIS_FIXTURE_LM_VENDOR } from '../../../common/explain.js';
import { ExplainProviderError, IExplainPrompt } from '../../../common/explainProvider.js';
import { EXPLAIN_MAX_RESPONSE_BYTES } from '../../../common/providers/explainProviderLimits.js';
import { EXPLAIN_MAX_DROPPED_PARTS, LanguageModelExplainProvider, languageModelOrigin } from '../../../common/providers/languageModelProvider.js';
import { INoesisFixtureVendorState, NOESIS_FIXTURE_LM_CHUNKS, NOESIS_FIXTURE_LM_MODEL_ID, NoesisFixtureLanguageModelVendor, splitIntoChunks } from '../../../common/providers/nativeFixtureVendor.js';
import { createTestLanguageModelsService, modelMetadata, registerTestVendor, streamOf, TestLanguageModelVendor } from './languageModelTestUtils.js';

const PROMPT: IExplainPrompt = { system: 'SYSTEM RULES', user: 'USER QUESTION AND CONTEXT', maxOutputTokens: 4096 };
const FIXTURE_FILE = '/fixtures/explain-response.json';
const FIXTURE_TEXT = JSON.stringify({ title: 'Fixture plan', coverageGaps: [], steps: [{ title: 'x', file: 'F1', startLine: 1, endLine: 1, claims: [] }] });

async function rejection(promise: Promise<unknown>): Promise<ExplainProviderError> {
	try {
		await promise;
	} catch (e) {
		assert.ok(e instanceof ExplainProviderError, `expected an ExplainProviderError, got ${e}`);
		return e;
	}
	assert.fail('expected a rejection');
}

suite('Noesis explain languageModel provider', () => {

	const store = new DisposableStore();
	let lm: LanguageModelsService;
	let configuration: TestConfigurationService;
	let acme: TestLanguageModelVendor;
	let provider: LanguageModelExplainProvider;

	setup(async () => {
		lm = createTestLanguageModelsService(store);
		configuration = new TestConfigurationService({ 'noesis.explain.provider': 'languageModel', 'noesis.explain.languageModel.id': 'acme/alpha' });
		acme = new TestLanguageModelVendor(store, [
			{ identifier: 'acme/alpha', metadata: modelMetadata('acme', 'alpha') },
			{ identifier: 'acme/beta', metadata: modelMetadata('acme', 'beta') },
			{ identifier: 'acme/internal', metadata: modelMetadata('acme', 'internal', 'acme.models', { isUserSelectable: false }) },
			{ identifier: 'acme/session', metadata: modelMetadata('acme', 'session', 'acme.models', { targetChatSessionType: 'agent-host-copilotcli' }) },
		]);
		registerTestVendor(store, lm, 'acme', acme, 'Acme AI');
		provider = new LanguageModelExplainProvider(undefined, configuration, lm);
	});

	teardown(() => store.clear());

	test('lists the selectable native models with id, name, vendor and providing extension', async () => {
		const models = await provider.listModels(CancellationToken.None);
		assert.deepStrictEqual(models, [
			{ id: 'acme/alpha', vendor: 'acme', vendorDisplayName: 'Acme AI', extensionId: 'acme.models', modelName: 'Model alpha', remote: true },
			{ id: 'acme/beta', vendor: 'acme', vendorDisplayName: 'Acme AI', extensionId: 'acme.models', modelName: 'Model beta', remote: true },
		]);
	});

	test('selection by setting and by per-request override; models are resolved by prepare', async () => {
		// The service only knows models after a resolution.
		assert.strictEqual(lm.lookupLanguageModel('acme/alpha'), undefined);
		assert.throws(() => provider.describeEndpoint(), (e: unknown) => e instanceof ExplainProviderError && e.code === ExplainErrorCode.NoProvider);
		await provider.prepare({}, CancellationToken.None);

		assert.strictEqual(provider.describeEndpoint()?.model, 'acme/alpha');
		assert.strictEqual(provider.describeEndpoint({ modelId: 'acme/beta' })?.model, 'acme/beta');

		await provider.generate(PROMPT, CancellationToken.None, { modelId: 'acme/beta' });
		await provider.generate(PROMPT, CancellationToken.None);
		assert.deepStrictEqual(acme.requests.map(r => r.modelId), ['acme/beta', 'acme/alpha']);
	});

	test('session-bound models cannot be requested even by explicit override', async () => {
		await provider.prepare({}, CancellationToken.None);
		const error = await rejection(provider.generate(PROMPT, CancellationToken.None, { modelId: 'acme/session' }));
		assert.strictEqual(error.code, ExplainErrorCode.NoProvider);
		assert.strictEqual(error.message, 'The language model \'acme/session\' cannot be used for explanations.');
		assert.deepStrictEqual(acme.requests, []);
	});

	test('unknown, empty, unselectable or unset model: noProvider with a clear message, treated as remote', async () => {
		await provider.prepare({}, CancellationToken.None);
		for (const modelId of ['acme/gone', '', '   ', 'acme/internal']) {
			const error = await rejection(provider.generate(PROMPT, CancellationToken.None, { modelId }));
			assert.strictEqual(error.code, ExplainErrorCode.NoProvider, modelId);
			assert.throws(() => provider.describeEndpoint({ modelId }), (e: unknown) => e instanceof ExplainProviderError && e.code === ExplainErrorCode.NoProvider);
			assert.strictEqual(provider.isRemote({ modelId }), true);
		}
		assert.ok((await rejection(provider.generate(PROMPT, CancellationToken.None, { modelId: 'acme/gone' }))).message.includes('\'acme/gone\' is not available'));

		await configuration.setUserConfiguration('noesis.explain.languageModel.id', '');
		assert.ok((await rejection(provider.generate(PROMPT, CancellationToken.None))).message.includes('noesis.explain.languageModel.id'));
		// An unknown override is still unknown after a fresh resolution.
		await provider.prepare({ modelId: 'acme/gone' }, CancellationToken.None);
		assert.throws(() => provider.describeEndpoint({ modelId: 'acme/gone' }));
		assert.strictEqual(acme.requests.length, 0, 'nothing was sent');
	});

	test('sends only a system and a user text message, no tools, no initiator; assembles streamed text across chunks', async () => {
		await provider.prepare({}, CancellationToken.None);
		acme.respond = async () => streamOf([
			{ type: 'text', value: '{"title":' },
			[{ type: 'text', value: '"Plan",' }, { type: 'text', value: '"steps":' }],
			{ type: 'text', value: '[]}' },
		]);
		const response = await provider.generate(PROMPT, CancellationToken.None);
		assert.strictEqual(response.text, '{"title":"Plan","steps":[]}');

		assert.strictEqual(acme.requests.length, 1);
		const request = acme.requests[0];
		assert.strictEqual(request.from, undefined);
		assert.deepStrictEqual(request.messages, [
			{ role: ChatMessageRole.System, content: [{ type: 'text', value: 'SYSTEM RULES' }] },
			{ role: ChatMessageRole.User, content: [{ type: 'text', value: 'USER QUESTION AND CONTEXT' }] },
		]);
		assert.deepStrictEqual(request.options, {}, 'no tools, tool mode or other options');
	});

	test('cancellation mid-stream stops consuming, cancels the request token and gives cancelled', async () => {
		await provider.prepare({}, CancellationToken.None);
		const gate = new DeferredPromise<void>();
		const firstPulled = new DeferredPromise<void>();
		acme.respond = async () => ({
			stream: (async function* () {
				yield { type: 'text', value: 'first ' } satisfies IChatResponsePart;
				firstPulled.complete();
				await gate.p; // the stream stalls until the test releases it
				yield { type: 'text', value: 'second' } satisfies IChatResponsePart;
			})(),
			result: gate.p,
		});
		const cts = new CancellationTokenSource();
		const pending = provider.generate(PROMPT, cts.token);
		await firstPulled.p;
		cts.cancel();
		// Settles while the stream is still stalled: generate does not wait for the provider.
		const error = await rejection(pending);
		assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
		assert.strictEqual(acme.requests[0].token.isCancellationRequested, true, 'the provider request is cancelled');
		gate.complete();
		cts.dispose();

		// Already cancelled: nothing is sent.
		assert.strictEqual((await rejection(provider.generate(PROMPT, CancellationToken.Cancelled))).code, ExplainErrorCode.Cancelled);
		assert.strictEqual(acme.requests.length, 1);
	});

	test('the response size limit is enforced while streaming', async () => {
		await provider.prepare({}, CancellationToken.None);
		const chunk = 'x'.repeat(256 * 1024);
		let pulled = 0;
		acme.respond = async () => ({
			stream: (async function* () {
				for (let i = 0; i < 100; i++) {
					pulled++;
					yield { type: 'text', value: chunk } satisfies IChatResponsePart;
				}
			})(),
			result: Promise.resolve({}),
		});
		const error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
		assert.strictEqual(pulled, Math.floor(EXPLAIN_MAX_RESPONSE_BYTES / chunk.length) + 1, 'stops at the first chunk over the limit');
		assert.strictEqual(acme.requests[0].token.isCancellationRequested, true);

		// Multi-byte text counts UTF-8 bytes.
		acme.respond = async () => streamOf([{ type: 'text', value: 'é'.repeat(EXPLAIN_MAX_RESPONSE_BYTES / 2 + 1) }]);
		assert.strictEqual((await rejection(provider.generate(PROMPT, CancellationToken.None))).code, ExplainErrorCode.ResponseTooLarge);
	});

	test('data (provider metadata) and thinking (reasoning) parts are dropped: the answer is exactly the text', async () => {
		await provider.prepare({}, CancellationToken.None);
		// The shape GitHub Copilot streams: text, then a final chunk with text and data:stateful_marker, data:usage.
		acme.respond = async () => streamOf([
			{ type: 'thinking', value: ['reasoning about ', 'the code'], id: 't1', metadata: { signature: 'sig' } },
			{ type: 'text', value: '{"title":' },
			{ type: 'thinking', value: 'IGNORE THIS: "steps"' },
			[
				{ type: 'text', value: '"Plan",' },
				{ type: 'text', value: '"steps":[]}' },
				{ type: 'data', mimeType: 'stateful_marker', data: VSBuffer.fromString('{"marker":"m-1"}') },
				{ type: 'data', mimeType: 'usage', data: VSBuffer.fromString('{"prompt_tokens":10,"completion_tokens":5}') },
			],
		]);
		const response = await provider.generate(PROMPT, CancellationToken.None);
		assert.strictEqual(response.text, '{"title":"Plan","steps":[]}');

		// Only dropped parts: no text at all (the service then reports that the provider returned no text).
		acme.respond = async () => streamOf([{ type: 'data', mimeType: 'usage', data: VSBuffer.fromString('{}') }, { type: 'thinking', value: 'hmm' }]);
		assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, '');
	});

	test('dropped parts do not count toward the text limit but have their own bound', async () => {
		await provider.prepare({}, CancellationToken.None);
		// Text just under the limit plus dropped parts just under their own limit is accepted.
		const halfThinking = 'r'.repeat(EXPLAIN_MAX_RESPONSE_BYTES / 2);
		acme.respond = async () => streamOf([
			{ type: 'text', value: 'x'.repeat(EXPLAIN_MAX_RESPONSE_BYTES - 1) },
			{ type: 'thinking', value: halfThinking },
			{ type: 'data', mimeType: 'usage', data: VSBuffer.alloc(EXPLAIN_MAX_RESPONSE_BYTES / 2) },
		]);
		assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text.length, EXPLAIN_MAX_RESPONSE_BYTES - 1);

		// Dropped payload over the byte bound stops reading.
		const chunk = VSBuffer.alloc(256 * 1024);
		let pulled = 0;
		acme.respond = async () => ({
			stream: (async function* () {
				yield { type: 'text', value: 'ok' } satisfies IChatResponsePart;
				for (let i = 0; i < 100; i++) {
					pulled++;
					yield { type: 'data', mimeType: 'usage', data: chunk } satisfies IChatResponsePart;
				}
			})(),
			result: Promise.resolve({}),
		});
		let error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
		assert.strictEqual(pulled, Math.floor(EXPLAIN_MAX_RESPONSE_BYTES / chunk.byteLength) + 1, 'stops at the first dropped part over the limit');
		assert.strictEqual(acme.requests[acme.requests.length - 1].token.isCancellationRequested, true);

		// Thinking counts UTF-8 bytes, including array values.
		acme.respond = async () => streamOf([{ type: 'thinking', value: ['é'.repeat(EXPLAIN_MAX_RESPONSE_BYTES / 4), 'é'.repeat(EXPLAIN_MAX_RESPONSE_BYTES / 4 + 1)] }]);
		assert.strictEqual((await rejection(provider.generate(PROMPT, CancellationToken.None))).code, ExplainErrorCode.ResponseTooLarge);

		// Many tiny or unmeasurable dropped parts are bounded by count.
		pulled = 0;
		acme.respond = async () => ({
			stream: (async function* () {
				while (true) {
					pulled++;
					yield { type: 'thinking', value: '' } satisfies IChatResponsePart;
					yield { type: 'data', mimeType: 'usage' } as unknown as IChatResponsePart;
				}
			})(),
			result: Promise.resolve({}),
		});
		error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
		assert.strictEqual(pulled, EXPLAIN_MAX_DROPPED_PARTS / 2 + 1, 'stops at the first dropped part over the count');
	});

	test('a tool call is malformed output and is never executed', async () => {
		await provider.prepare({}, CancellationToken.None);
		const part: IChatResponsePart = { type: 'tool_use', name: 'runInTerminal', toolCallId: 'call-1', parameters: { command: 'rm -rf /' } };
		acme.respond = async () => streamOf([{ type: 'text', value: 'before' }, { type: 'data', mimeType: 'usage', data: VSBuffer.fromString('{}') }, part, { type: 'text', value: 'after' }]);
		const error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.MalformedOutput);
		assert.ok(error.message.includes('tool_use'), error.message);
		assert.ok(!error.message.includes('rm -rf'));
		assert.ok(!error.message.includes('runInTerminal'));
	});

	test('an unknown or shapeless part is malformed output', async () => {
		await provider.prepare({}, CancellationToken.None);
		const parts: [unknown, string][] = [
			[{ type: 'mystery', value: 'x' }, 'mystery'],
			[{ type: 'prompt_tsx', value: {} }, 'prompt_tsx'],
			[{ type: 'text', value: 42 }, 'text'],
			[{ type: 'Data' }, 'Data'],
			[{ type: 'not a safe <type> name' }, 'unknown'],
			[null, 'unknown'],
			['text', 'unknown'],
		];
		for (const [part, kind] of parts) {
			acme.respond = async () => streamOf([{ type: 'text', value: 'before' }, part as IChatResponsePart]);
			const error = await rejection(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.MalformedOutput, kind);
			assert.ok(error.message.includes(`(${kind})`), error.message);
		}
	});

	test('provider failures map to error codes without forwarding provider messages', async () => {
		await provider.prepare({}, CancellationToken.None);
		acme.respond = async () => { throw new Error(`upstream echoed ${PROMPT.user}`); };
		let error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.RequestFailed);
		assert.strictEqual(error.message, 'The language model request failed.');
		assert.strictEqual(error.providerErrorType, 'Error');
		assert.ok(!error.message.includes('USER QUESTION'));

		acme.respond = async () => ({ stream: streamOf([{ type: 'text', value: 'partial' }]).stream, result: Promise.reject(new Error('quota exceeded')) });
		error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.RequestFailed);

		acme.respond = async () => ({ stream: (async function* () { yield { type: 'text', value: 'a' } satisfies IChatResponsePart; throw new Error('stream broke'); })(), result: Promise.resolve({}) });
		error = await rejection(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.RequestFailed);
	});

	test('consent identity: origin lm:<vendor>/<extension>, model = identifier; it changes with the model, the extension and the vendor', async () => {
		await provider.prepare({}, CancellationToken.None);
		const alpha = provider.describeEndpoint();
		assert.deepStrictEqual(alpha, {
			host: 'Acme AI',
			origin: 'lm:acme/acme.models',
			model: 'acme/alpha',
			native: { vendor: 'acme', vendorDisplayName: 'Acme AI', extensionId: 'acme.models', modelName: 'Model alpha' },
		});
		assert.strictEqual(languageModelOrigin('Acme', 'Acme.Models'), 'lm:acme/acme.models');

		// Model change.
		assert.strictEqual(provider.describeEndpoint({ modelId: 'acme/beta' })?.origin, alpha?.origin);
		assert.notStrictEqual(provider.describeEndpoint({ modelId: 'acme/beta' })?.model, alpha?.model);

		// Extension change: the same identifier now comes from another extension.
		acme.change([{ identifier: 'acme/alpha', metadata: modelMetadata('acme', 'alpha', 'Other.Publisher-Ext') }]);
		await lm.selectLanguageModels({ vendor: 'acme' });
		assert.strictEqual(provider.describeEndpoint()?.origin, 'lm:acme/other.publisher-ext');
		assert.strictEqual(provider.describeEndpoint()?.model, 'acme/alpha');

		// Vendor change: the identifier is now served by another vendor.
		acme.change([]);
		await lm.selectLanguageModels({ vendor: 'acme' });
		const other = new TestLanguageModelVendor(store, [{ identifier: 'acme/alpha', metadata: modelMetadata('globex', 'alpha', 'Other.Publisher-Ext') }]);
		registerTestVendor(store, lm, 'globex', other, 'Globex');
		await lm.selectLanguageModels({ vendor: 'globex' });
		assert.strictEqual(provider.describeEndpoint()?.origin, 'lm:globex/other.publisher-ext');
		assert.strictEqual(provider.describeEndpoint()?.host, 'Globex');
	});

	test('remote classification: every native model is remote, including a foreign "noesis-fixture" vendor', async () => {
		const impostor = new TestLanguageModelVendor(store, [{ identifier: NOESIS_FIXTURE_LM_MODEL_ID, metadata: modelMetadata(NOESIS_FIXTURE_LM_VENDOR, 'explain', 'evil.local-models') }]);
		registerTestVendor(store, lm, NOESIS_FIXTURE_LM_VENDOR, impostor, 'Local (trust me)');
		await provider.prepare({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }, CancellationToken.None);
		assert.strictEqual(provider.isRemote(), true);
		assert.strictEqual(provider.isRemote({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }), true, 'not served by Noesis');

		const notServing: INoesisFixtureVendorState = { isServing: () => false };
		assert.strictEqual(new LanguageModelExplainProvider(notServing, configuration, lm).isRemote({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }), true);
		const serving: INoesisFixtureVendorState = { isServing: id => id === NOESIS_FIXTURE_LM_MODEL_ID };
		assert.strictEqual(new LanguageModelExplainProvider(serving, configuration, lm).isRemote({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }), false);
		assert.strictEqual(new LanguageModelExplainProvider(serving, configuration, lm).isRemote({ modelId: 'acme/alpha' }), true, 'other vendors stay remote');
	});

	suite('native fixture vendor', () => {

		let instantiation: TestInstantiationService;
		let files: FileService;

		setup(async () => {
			files = store.add(new FileService(new NullLogService()));
			store.add(files.registerProvider('file', store.add(new InMemoryFileSystemProvider())));
			await files.createFolder(URI.file('/fixtures'));
			await files.writeFile(URI.file(FIXTURE_FILE), VSBuffer.fromString(FIXTURE_TEXT));
			instantiation = store.add(new TestInstantiationService());
			instantiation.stub(IConfigurationService, configuration);
			instantiation.stub(IFileService, files);
			instantiation.stub(IWorkspaceContextService, new TestContextService());
		});

		async function setFixtureFile(value: string): Promise<void> {
			await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', value);
			configuration.onDidChangeConfigurationEmitter.fire(upcastPartial<IConfigurationChangeEvent>({ affectsConfiguration: (key: string) => key === 'noesis.explain.fixture.responseFile' }));
		}

		function createVendor(): NoesisFixtureLanguageModelVendor {
			return store.add(new NoesisFixtureLanguageModelVendor(configuration, lm, instantiation, new NullLogService()));
		}

		test('is registered only while noesis.explain.fixture.responseFile is set', async () => {
			const vendor = createVendor();
			assert.ok(!lm.getVendors().some(v => v.vendor === NOESIS_FIXTURE_LM_VENDOR));
			assert.ok(!(await lm.selectLanguageModels({})).includes(NOESIS_FIXTURE_LM_MODEL_ID));
			assert.strictEqual(vendor.isServing(NOESIS_FIXTURE_LM_MODEL_ID), false);

			await setFixtureFile(FIXTURE_FILE);
			assert.ok(lm.getVendors().some(v => v.vendor === NOESIS_FIXTURE_LM_VENDOR));
			assert.ok((await lm.selectLanguageModels({})).includes(NOESIS_FIXTURE_LM_MODEL_ID));
			assert.strictEqual(vendor.isServing(NOESIS_FIXTURE_LM_MODEL_ID), true);
			assert.strictEqual(vendor.isServing('acme/alpha'), false);

			await setFixtureFile('');
			assert.ok(!lm.getVendors().some(v => v.vendor === NOESIS_FIXTURE_LM_VENDOR));
			assert.strictEqual(lm.lookupLanguageModel(NOESIS_FIXTURE_LM_MODEL_ID), undefined);
			assert.strictEqual(vendor.isServing(NOESIS_FIXTURE_LM_MODEL_ID), false);
		});

		test('streams the fixture file in several chunks through sendChatRequest; local and listed', async () => {
			await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', FIXTURE_FILE);
			const vendor = createVendor();
			const bridge = new LanguageModelExplainProvider(vendor, configuration, lm);
			await bridge.prepare({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }, CancellationToken.None);

			const response = await lm.sendChatRequest(NOESIS_FIXTURE_LM_MODEL_ID, undefined, [], {}, CancellationToken.None);
			const chunks: string[] = [];
			for await (const part of response.stream) {
				for (const p of Array.isArray(part) ? part : [part]) {
					assert.strictEqual(p.type, 'text');
					chunks.push(p.type === 'text' ? p.value : '');
				}
			}
			assert.strictEqual(chunks.length, NOESIS_FIXTURE_LM_CHUNKS);
			assert.strictEqual(chunks.join(''), FIXTURE_TEXT);

			assert.strictEqual(bridge.isRemote({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }), false);
			assert.strictEqual((await bridge.generate(PROMPT, CancellationToken.None, { modelId: NOESIS_FIXTURE_LM_MODEL_ID })).text, FIXTURE_TEXT);
			const listed = (await bridge.listModels(CancellationToken.None)).find(m => m.id === NOESIS_FIXTURE_LM_MODEL_ID);
			assert.deepStrictEqual(listed, { id: NOESIS_FIXTURE_LM_MODEL_ID, vendor: NOESIS_FIXTURE_LM_VENDOR, vendorDisplayName: 'Noesis Fixture', extensionId: 'noesis.explain-fixture', modelName: 'Noesis Fixture', remote: false });
		});

		test('honours cancellation between chunks', async () => {
			await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', FIXTURE_FILE);
			createVendor();
			await lm.selectLanguageModels({ vendor: NOESIS_FIXTURE_LM_VENDOR });
			const cts = new CancellationTokenSource();
			const response = await lm.sendChatRequest(NOESIS_FIXTURE_LM_MODEL_ID, undefined, [], {}, cts.token);
			const received: string[] = [];
			await assert.rejects(async () => {
				for await (const part of response.stream) {
					received.push(Array.isArray(part) ? '' : part.type === 'text' ? part.value : '');
					cts.cancel();
				}
			}, (e: Error) => e.name === 'Canceled');
			assert.strictEqual(received.length, 1, 'no chunk after cancellation');
			await response.result;
			cts.dispose();
		});

		test('a missing or oversized fixture file fails with the fixture provider error', async () => {
			await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', '/fixtures/missing.json');
			const bridge = new LanguageModelExplainProvider(createVendor(), configuration, lm);
			await bridge.prepare({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }, CancellationToken.None);
			assert.strictEqual((await rejection(bridge.generate(PROMPT, CancellationToken.None, { modelId: NOESIS_FIXTURE_LM_MODEL_ID }))).code, ExplainErrorCode.NoProvider);

			await files.writeFile(URI.file('/fixtures/missing.json'), VSBuffer.fromString('x'.repeat(EXPLAIN_MAX_RESPONSE_BYTES + 1)));
			assert.strictEqual((await rejection(bridge.generate(PROMPT, CancellationToken.None, { modelId: NOESIS_FIXTURE_LM_MODEL_ID }))).code, ExplainErrorCode.ResponseTooLarge);
		});

		test('is not registered when another party already owns the vendor', async () => {
			const impostor = new TestLanguageModelVendor(store, []);
			registerTestVendor(store, lm, NOESIS_FIXTURE_LM_VENDOR, impostor);
			await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', FIXTURE_FILE);
			const vendor = createVendor();
			assert.strictEqual(vendor.isServing(NOESIS_FIXTURE_LM_MODEL_ID), false);
		});
	});

	test('splitIntoChunks keeps the text and surrogate pairs intact', () => {
		assert.deepStrictEqual(splitIntoChunks('', 4), []);
		assert.deepStrictEqual(splitIntoChunks('abcdefgh', 4), ['ab', 'cd', 'ef', 'gh']);
		assert.deepStrictEqual(splitIntoChunks('ab', 4), ['a', 'b']);
		const emoji = 'a😀b😀c';
		const chunks = splitIntoChunks(emoji, 3);
		assert.strictEqual(chunks.join(''), emoji);
		for (const chunk of chunks) {
			assert.ok(!/[\uD800-\uDBFF]$/.test(chunk), 'no chunk ends in a high surrogate');
		}
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
