/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { VSBuffer } from '../../../../../../base/common/buffer.js';
import { CancellationToken } from '../../../../../../base/common/cancellation.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../../base/common/uri.js';
import { upcastPartial } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { IModelService } from '../../../../../../editor/common/services/model.js';
import { ITextModelService } from '../../../../../../editor/common/services/resolverService.js';
import { IConfigurationChangeEvent, IConfigurationService } from '../../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { FileService } from '../../../../../../platform/files/common/fileService.js';
import { IFileContent, IFileService, IReadFileOptions } from '../../../../../../platform/files/common/files.js';
import { InMemoryFileSystemProvider } from '../../../../../../platform/files/common/inMemoryFilesystemProvider.js';
import { TestInstantiationService } from '../../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { IWorkspaceContextService } from '../../../../../../platform/workspace/common/workspace.js';
import { TestContextService } from '../../../../../test/common/workbenchTestServices.js';
import { LanguageModelsService } from '../../../../chat/common/languageModels.js';
import { computeWalkthroughContentHash } from '../../../../noesisWalkthrough/common/walkthroughAnchor.js';
import { validateWalkthroughPlan } from '../../../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { explainConsentDetail } from '../../../browser/explainConsentService.js';
import { ExplainService } from '../../../browser/explainServiceImpl.js';
import { ExplainErrorCode, ExplainPhase, IExplainDisclosureSummary, IExplainRequest, IExplainResult, NOESIS_FIXTURE_LM_VENDOR } from '../../../common/explain.js';
import { ExplainConsentDecision, IExplainConsentService } from '../../../common/explainConsent.js';
import { ExplainProviderRegistry } from '../../../common/explainProviderRegistry.js';
import { LanguageModelExplainProvider } from '../../../common/providers/languageModelProvider.js';
import { NOESIS_FIXTURE_LM_MODEL_ID, NoesisFixtureLanguageModelVendor } from '../../../common/providers/nativeFixtureVendor.js';
import { createTestLanguageModelsService, modelMetadata, registerTestVendor, streamOf, TestLanguageModelVendor } from '../../common/providers/languageModelTestUtils.js';

const ROOT = URI.parse('explain-lm-test:/workspace');
const FIXTURE_FILE = '/fixtures/native-response.json';

const MAIN_TEXT = [
	'export function add(a: number, b: number) {', // 1
	'\treturn a + b;', // 2
	'}', // 3
	'', // 4
	'export const total = add(1, 2);', // 5
].join('\n');

const VALID_DRAFT = JSON.stringify({
	title: 'Adding numbers',
	coverageGaps: [],
	steps: [
		{
			title: 'add', file: 'F1', startLine: 1, endLine: 3,
			claims: [{ text: 'Adds its two arguments.', basis: 'code', evidence: [{ file: 'F1', startLine: 2, endLine: 2 }], quote: 'return a + b;' }],
		},
		{
			title: 'total', file: 'F1', startLine: 5, endLine: 5,
			claims: [{ text: 'Calls add once.', basis: 'code', evidence: [{ file: 'F1', startLine: 5, endLine: 5 }] }],
		},
	],
});

class FakeConsent implements IExplainConsentService {
	declare readonly _serviceBrand: undefined;
	readonly summaries: IExplainDisclosureSummary[] = [];
	readonly decisions: ExplainConsentDecision[] = [];
	decision: ExplainConsentDecision = 'deny';
	/** Runs while the dialog is "open", e.g. to change the model's extension. */
	whileOpen: (() => Promise<void>) | undefined;
	async confirm(summary: IExplainDisclosureSummary): Promise<ExplainConsentDecision> {
		this.summaries.push(summary);
		const whileOpen = this.whileOpen;
		this.whileOpen = undefined;
		await whileOpen?.();
		return this.decisions.shift() ?? this.decision;
	}
	hasRemembered(): boolean { return false; }
	async revokeAll(): Promise<void> { }
}

class RecordingFileService extends FileService {
	readonly reads: string[] = [];
	override async readFile(resource: URI, options?: IReadFileOptions, token?: CancellationToken): Promise<IFileContent> {
		this.reads.push(resource.toString());
		return super.readFile(resource, options, token);
	}
}

class RecordingLogService extends NullLogService {
	readonly errors: string[] = [];
	override error(message: string): void {
		this.errors.push(message);
	}
}

suite('Noesis explain through native language models', () => {

	const store = new DisposableStore();
	let files: RecordingFileService;
	let configuration: TestConfigurationService;
	let lm: LanguageModelsService;
	let acme: TestLanguageModelVendor;
	let consent: FakeConsent;
	let service: ExplainService;
	let main: URI;
	let log: RecordingLogService;

	setup(async () => {
		files = store.add(new RecordingFileService(new NullLogService()));
		store.add(files.registerProvider(ROOT.scheme, store.add(new InMemoryFileSystemProvider())));
		store.add(files.registerProvider('file', store.add(new InMemoryFileSystemProvider())));
		main = URI.joinPath(ROOT, 'src/main.ts');
		await files.createFolder(URI.joinPath(ROOT, 'src'));
		await files.writeFile(main, VSBuffer.fromString(MAIN_TEXT));
		await files.createFolder(URI.file('/fixtures'));
		await files.writeFile(URI.file(FIXTURE_FILE), VSBuffer.fromString(VALID_DRAFT));
		files.reads.length = 0;

		configuration = new TestConfigurationService({
			'noesis.explain.provider': 'languageModel',
			'noesis.explain.languageModel.id': NOESIS_FIXTURE_LM_MODEL_ID,
			'noesis.explain.fixture.responseFile': FIXTURE_FILE,
		});
		lm = createTestLanguageModelsService(store);
		acme = new TestLanguageModelVendor(store, [
			{ identifier: 'acme/alpha', metadata: modelMetadata('acme', 'alpha') },
			{ identifier: 'acme/beta', metadata: modelMetadata('acme', 'beta') },
			{ identifier: 'acme/session', metadata: modelMetadata('acme', 'session', 'acme.models', { targetChatSessionType: 'agent-host-copilotcli' }) },
		]);
		acme.respond = async () => streamOf([{ type: 'text', value: VALID_DRAFT.slice(0, 40) }, { type: 'text', value: VALID_DRAFT.slice(40) }]);
		registerTestVendor(store, lm, 'acme', acme, 'Acme AI');

		const instantiation = store.add(new TestInstantiationService());
		instantiation.stub(IConfigurationService, configuration);
		instantiation.stub(IFileService, files);
		instantiation.stub(IWorkspaceContextService, new TestContextService());
		const fixtureVendor = store.add(new NoesisFixtureLanguageModelVendor(configuration, lm, instantiation, new NullLogService()));

		const registry = store.add(new ExplainProviderRegistry());
		store.add(registry.register(new LanguageModelExplainProvider(fixtureVendor, configuration, lm)));
		consent = new FakeConsent();
		log = store.add(new RecordingLogService());
		service = store.add(new ExplainService(
			registry, consent, configuration, files,
			upcastPartial<ITextModelService>({ createModelReference: () => Promise.reject(new Error('no open models')) }),
			upcastPartial<IModelService>({ getModel: () => null }),
			log,
		));
	});

	teardown(() => store.clear());

	function request(overrides: Partial<IExplainRequest> = {}): IExplainRequest {
		return { workspaceFolder: ROOT, resource: main, selection: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 5 }, question: 'What does add do?', depth: 'standard', ...overrides };
	}

	async function explain(req: IExplainRequest = request()): Promise<{ result: IExplainResult; phases: ExplainPhase[] }> {
		const phases: ExplainPhase[] = [];
		const result = await service.explain(req, p => phases.push(p.phase), CancellationToken.None);
		return { result, phases };
	}

	test('end to end: native fixture model → sendChatRequest stream → trusted compiler → validated plan, without consent', async () => {
		const { result, phases } = await explain();
		assert.ok(result.ok, JSON.stringify(!result.ok && result));
		assert.deepStrictEqual(result.issues, []);
		assert.deepStrictEqual(phases, [ExplainPhase.Collecting, ExplainPhase.Generating, ExplainPhase.Compiling, ExplainPhase.Done]);
		assert.strictEqual(consent.summaries.length, 0, 'the in-process fixture model is local');
		assert.strictEqual(result.disclosure.providerId, 'languageModel');
		assert.strictEqual(result.disclosure.remote, false);
		assert.deepStrictEqual(result.disclosure.endpoint, {
			host: 'Noesis Fixture',
			origin: `lm:${NOESIS_FIXTURE_LM_VENDOR}/noesis.explain-fixture`,
			model: NOESIS_FIXTURE_LM_MODEL_ID,
			native: { vendor: NOESIS_FIXTURE_LM_VENDOR, vendorDisplayName: 'Noesis Fixture', extensionId: 'noesis.explain-fixture', modelName: 'Noesis Fixture' },
		});

		const validated = validateWalkthroughPlan(result.planText);
		assert.ok(validated.plan, JSON.stringify(validated.issues));
		assert.deepStrictEqual(validated.plan.steps.map(s => s.title), ['add', 'total']);
		const hash = await computeWalkthroughContentHash(MAIN_TEXT);
		assert.ok(validated.plan.steps.every(s => s.primary.snapshot.contentHash === hash), 'hashes come from the trusted compiler');
		assert.strictEqual(acme.requests.length, 0);
	});

	test('getLanguageModels lists the native models; a per-request override selects one even when the provider setting is "none"', async () => {
		const models = await service.getLanguageModels(CancellationToken.None);
		assert.deepStrictEqual(models.map(m => [m.id, m.vendor, m.extensionId, m.remote]), [
			['acme/alpha', 'acme', 'acme.models', true],
			['acme/beta', 'acme', 'acme.models', true],
			[NOESIS_FIXTURE_LM_MODEL_ID, NOESIS_FIXTURE_LM_VENDOR, 'noesis.explain-fixture', false],
		]);

		await configuration.setUserConfiguration('noesis.explain.provider', 'none');
		await configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/alpha');
		const { result } = await explain(request({ modelId: NOESIS_FIXTURE_LM_MODEL_ID }));
		assert.ok(result.ok);
		assert.strictEqual(result.disclosure.endpoint?.model, NOESIS_FIXTURE_LM_MODEL_ID);
		assert.strictEqual(acme.requests.length, 0, 'the override wins over the setting');
	});

	test('an unknown model (setting or override) gives noProvider before anything is read', async () => {
		for (const req of [request({ modelId: 'acme/missing' }), request()]) {
			await configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/removed');
			const { result } = await explain(req);
			assert.ok(!result.ok);
			assert.strictEqual(result.error.code, ExplainErrorCode.NoProvider);
			assert.ok(result.error.message.includes('is not available'), result.error.message);
			assert.strictEqual(result.disclosure, undefined);
		}
		assert.deepStrictEqual(files.reads, []);
		assert.strictEqual(consent.summaries.length, 0);
		assert.strictEqual(acme.requests.length, 0);
	});

	test('a session-bound model (setting or override) is rejected before collection, consent or dispatch', async () => {
		await configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/session');
		for (const req of [request(), request({ modelId: 'acme/session' })]) {
			const { result } = await explain(req);
			assert.ok(!result.ok);
			assert.deepStrictEqual(result.error, { code: ExplainErrorCode.NoProvider, message: 'The language model \'acme/session\' cannot be used for explanations.' });
		}
		assert.deepStrictEqual(files.reads, []);
		assert.deepStrictEqual(consent.summaries, []);
		assert.deepStrictEqual(acme.requests, []);
	});

	test('a native request failure reports a safe message and logs only the original error class', async () => {
		class ModelRejectedError extends Error { }
		acme.respond = async () => {
			const error = new ModelRejectedError('upstream echoed private request content');
			error.name = 'private request content in the error name';
			throw error;
		};
		consent.decision = 'once';
		const { result } = await explain(request({ modelId: 'acme/alpha' }));
		assert.ok(!result.ok);
		assert.deepStrictEqual(result.error, { code: ExplainErrorCode.RequestFailed, message: 'The language model request failed.' });
		assert.deepStrictEqual(log.errors, ['[noesisExplain] provider failed: ModelRejectedError']);
	});

	test('a Copilot-shaped stream (text, then text with data:stateful_marker and data:usage; thinking) gives a valid plan; metadata is never logged', async () => {
		acme.respond = async () => streamOf([
			{ type: 'thinking', value: 'private reasoning' },
			{ type: 'text', value: VALID_DRAFT.slice(0, 40) },
			[
				{ type: 'text', value: VALID_DRAFT.slice(40, 80) },
				{ type: 'text', value: VALID_DRAFT.slice(80) },
				{ type: 'data', mimeType: 'stateful_marker', data: VSBuffer.fromString('private-marker') },
				{ type: 'data', mimeType: 'usage', data: VSBuffer.fromString('{"completion_tokens":5}') },
			],
		]);
		consent.decision = 'once';
		const { result } = await explain(request({ modelId: 'acme/alpha' }));
		assert.ok(result.ok, JSON.stringify(!result.ok && result));
		const validated = validateWalkthroughPlan(result.planText);
		assert.ok(validated.plan, JSON.stringify(validated.issues));
		assert.deepStrictEqual(validated.plan.steps.map(s => s.title), ['add', 'total']);
		assert.ok(!result.planText.includes('private'));
		assert.deepStrictEqual(log.errors, []);

		// A tool call is still rejected.
		acme.respond = async () => streamOf([{ type: 'text', value: VALID_DRAFT }, { type: 'tool_use', name: 'runInTerminal', toolCallId: 'c1', parameters: {} }]);
		const rejected = await explain(request({ modelId: 'acme/alpha' }));
		assert.ok(!rejected.result.ok);
		assert.strictEqual(rejected.result.error.code, ExplainErrorCode.MalformedOutput);
	});

	test('an extension-provided model is remote: consent shows vendor, extension and model; declining sends nothing', async () => {
		const { result } = await explain(request({ modelId: 'acme/alpha' }));
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, ExplainErrorCode.ConsentDenied);
		assert.strictEqual(acme.requests.length, 0);
		assert.strictEqual(consent.summaries.length, 1);
		const summary = consent.summaries[0];
		assert.strictEqual(summary.remote, true);
		assert.strictEqual(summary.workspaceFolder?.toString(), ROOT.toString());
		assert.deepStrictEqual(summary.endpoint, {
			host: 'Acme AI',
			origin: 'lm:acme/acme.models',
			model: 'acme/alpha',
			native: { vendor: 'acme', vendorDisplayName: 'Acme AI', extensionId: 'acme.models', modelName: 'Model alpha' },
		});
		const detail = explainConsentDetail(summary);
		for (const fragment of ['Acme AI', 'acme.models', 'Model alpha', 'acme/alpha', 'F1 src/main.ts']) {
			assert.ok(detail.includes(fragment), fragment);
		}

		consent.decision = 'once';
		const sent = await explain(request({ modelId: 'acme/alpha' }));
		assert.ok(sent.result.ok);
		assert.deepStrictEqual(acme.requests.map(r => r.modelId), ['acme/alpha']);
		assert.deepStrictEqual(acme.requests[0].options, {}, 'no tools');
	});

	test('the providing extension changes while the consent dialog is open: consent is asked again; declining sends nothing', async () => {
		await configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/alpha');
		consent.whileOpen = async () => {
			acme.change([{ identifier: 'acme/alpha', metadata: modelMetadata('acme', 'alpha', 'other.publisher') }]);
			await lm.selectLanguageModels({ vendor: 'acme' });
		};
		consent.decisions.push('once', 'deny');
		const { result } = await explain();
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, ExplainErrorCode.ConsentDenied);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.origin), ['lm:acme/acme.models', 'lm:acme/other.publisher']);
		assert.strictEqual(acme.requests.length, 0);
	});

	test('the model changes while the consent dialog is open: the request goes only to the model approved last', async () => {
		await configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/alpha');
		consent.whileOpen = async () => configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/beta');
		consent.decisions.push('once', 'once');
		const { result } = await explain();
		assert.ok(result.ok);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.model), ['acme/alpha', 'acme/beta']);
		assert.deepStrictEqual(acme.requests.map(r => r.modelId), ['acme/beta']);
	});

	test('the vendor changes while the consent dialog is open: consent is asked again', async () => {
		await configuration.setUserConfiguration('noesis.explain.languageModel.id', 'acme/alpha');
		const globex = new TestLanguageModelVendor(store, []);
		registerTestVendor(store, lm, 'globex', globex, 'Globex');
		consent.whileOpen = async () => {
			acme.change([]);
			await lm.selectLanguageModels({ vendor: 'acme' });
			globex.change([{ identifier: 'acme/alpha', metadata: modelMetadata('globex', 'alpha', 'acme.models') }]);
			await lm.selectLanguageModels({ vendor: 'globex' });
		};
		consent.decisions.push('once', 'deny');
		const { result } = await explain();
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, ExplainErrorCode.ConsentDenied);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.origin), ['lm:acme/acme.models', 'lm:globex/acme.models']);
		assert.strictEqual(acme.requests.length + globex.requests.length, 0);
	});

	test('a native model with the fixture vendor name that Noesis does not serve is remote', async () => {
		// Only one LanguageModelsService may exist at a time (it owns the extension point handler), so reuse
		// the suite's service: Noesis' vendor unregisters, another party takes the vendor name, and a new
		// Noesis vendor created afterwards must not claim it.
		await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', '');
		configuration.onDidChangeConfigurationEmitter.fire(upcastPartial<IConfigurationChangeEvent>({ affectsConfiguration: (key: string) => key === 'noesis.explain.fixture.responseFile' }));
		assert.ok(!lm.getVendors().some(v => v.vendor === NOESIS_FIXTURE_LM_VENDOR));

		const impostor = new TestLanguageModelVendor(store, [{ identifier: NOESIS_FIXTURE_LM_MODEL_ID, metadata: modelMetadata(NOESIS_FIXTURE_LM_VENDOR, 'explain', 'noesis.explain-fixture') }]);
		registerTestVendor(store, lm, NOESIS_FIXTURE_LM_VENDOR, impostor, 'Noesis Fixture');
		// Set again without a change event, so the suite's vendor stays unregistered.
		await configuration.setUserConfiguration('noesis.explain.fixture.responseFile', FIXTURE_FILE);
		const instantiation = store.add(new TestInstantiationService());
		instantiation.stub(IConfigurationService, configuration);
		instantiation.stub(IFileService, files);
		instantiation.stub(IWorkspaceContextService, new TestContextService());
		const vendor = store.add(new NoesisFixtureLanguageModelVendor(configuration, lm, instantiation, new NullLogService()));
		const bridge = new LanguageModelExplainProvider(vendor, configuration, lm);
		await bridge.prepare({}, CancellationToken.None);
		assert.strictEqual(vendor.isServing(NOESIS_FIXTURE_LM_MODEL_ID), false);
		assert.strictEqual(bridge.isRemote(), true, 'same vendor, same model id, same extension id: still remote');

		// The service routes the request to the impostor, which is why it must be remote: consent is required.
		const { result } = await explain();
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, ExplainErrorCode.ConsentDenied);
		assert.strictEqual(consent.summaries.length, 1);
		assert.strictEqual(consent.summaries[0].remote, true);
		assert.strictEqual(impostor.requests.length, 0);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
