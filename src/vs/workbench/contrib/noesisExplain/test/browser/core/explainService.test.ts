/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../../base/common/async.js';
import { VSBuffer } from '../../../../../../base/common/buffer.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../../base/common/cancellation.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { dirname } from '../../../../../../base/common/resources.js';
import { URI } from '../../../../../../base/common/uri.js';
import { upcastPartial } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { IModelService } from '../../../../../../editor/common/services/model.js';
import { ITextModelService } from '../../../../../../editor/common/services/resolverService.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { FileService } from '../../../../../../platform/files/common/fileService.js';
import { IFileContent, IReadFileOptions } from '../../../../../../platform/files/common/files.js';
import { InMemoryFileSystemProvider } from '../../../../../../platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { IWorkspaceContextService, toWorkspaceFolder, Workspace } from '../../../../../../platform/workspace/common/workspace.js';
import { workbenchInstantiationService, workbenchTeardown } from '../../../../../test/browser/workbenchTestServices.js';
import { TestContextService } from '../../../../../test/common/workbenchTestServices.js';
import { WalkthroughService } from '../../../../noesisWalkthrough/browser/walkthroughServiceImpl.js';
import { WalkthroughSessionState } from '../../../../noesisWalkthrough/common/walkthrough.js';
import { computeWalkthroughContentHash } from '../../../../noesisWalkthrough/common/walkthroughAnchor.js';
import { validateWalkthroughPlan } from '../../../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { ExplainService } from '../../../browser/explainServiceImpl.js';
import { EXPLAIN_ORIGIN_SCHEME, ExplainErrorCode, ExplainIssueCode, ExplainPhase, IExplainDisclosureSummary, IExplainProgress, IExplainRequest, IExplainResult } from '../../../common/explain.js';
import { ExplainConsentDecision, IExplainConsentService } from '../../../common/explainConsent.js';
import { ExplainExclusionReason } from '../../../common/explainContext.js';
import { ExplainProviderError, IExplainEndpoint, IExplainModelProvider, IExplainPrompt, IExplainProviderResponse } from '../../../common/explainProvider.js';
import { ExplainProviderRegistry } from '../../../common/explainProviderRegistry.js';

const ROOT = URI.parse('explain-service-test:/workspace');
const SECRET = 'hunter2hunter2';

const MAIN_TEXT = [
	'export function add(a: number, b: number) {', // 1
	'\treturn a + b;', // 2
	'}', // 3
	'', // 4
	'export const total = add(1, 2);', // 5
	`export const password = '${SECRET}';`, // 6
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

type Respond = (prompt: IExplainPrompt, token: CancellationToken) => Promise<IExplainProviderResponse>;

class FakeProvider implements IExplainModelProvider {
	readonly prompts: IExplainPrompt[] = [];
	readonly tokens: CancellationToken[] = [];
	readonly called = new DeferredPromise<void>();
	/** The endpoint each prompt was actually sent to (read inside `generate`). */
	readonly dispatchedTo: (IExplainEndpoint | undefined)[] = [];
	constructor(
		readonly id: string,
		public respond: Respond,
		/** Mutable, like a provider reading its settings: tests change it mid-run. */
		public endpoint?: IExplainEndpoint,
		readonly displayName = 'Fake provider',
	) { }
	isRemote(): boolean { return this.endpoint !== undefined && this.endpoint.host !== '127.0.0.1'; }
	describeEndpoint(): IExplainEndpoint | undefined { return this.endpoint; }
	generate(prompt: IExplainPrompt, token: CancellationToken): Promise<IExplainProviderResponse> {
		this.dispatchedTo.push(this.endpoint ? { ...this.endpoint } : undefined);
		this.prompts.push(prompt);
		this.tokens.push(token);
		this.called.complete();
		return this.respond(prompt, token);
	}
}

class FakeConsent implements IExplainConsentService {
	declare readonly _serviceBrand: undefined;
	decision: ExplainConsentDecision = 'once';
	gate: DeferredPromise<void> | undefined;
	readonly asked = new DeferredPromise<void>();
	readonly summaries: IExplainDisclosureSummary[] = [];
	private readonly _remembered = new Set<string>();
	revoked = 0;
	private _key(s: IExplainDisclosureSummary) { return `${s.workspaceFolder?.toString()}|${s.endpoint?.origin}|${s.endpoint?.model}`; }
	/** Runs while the dialog is "open" (before the answer), e.g. to change the provider endpoint. */
	whileOpen: ((summary: IExplainDisclosureSummary) => void) | undefined;
	/** Per-call answers; `decision` is used once these run out. */
	readonly decisions: ExplainConsentDecision[] = [];
	async confirm(summary: IExplainDisclosureSummary, _token: CancellationToken): Promise<ExplainConsentDecision> {
		this.summaries.push(summary);
		this.asked.complete();
		await this.gate?.p;
		this.whileOpen?.(summary);
		const decision = this.decisions.shift() ?? this.decision;
		if (decision === 'always') {
			this._remembered.add(this._key(summary));
		}
		return decision;
	}
	hasRemembered(summary: IExplainDisclosureSummary): boolean { return this._remembered.has(this._key(summary)); }
	async revokeAll(): Promise<void> { this._remembered.clear(); this.revoked++; }
}

class RecordingFileService extends FileService {
	readonly reads: string[] = [];
	/** One-shot: the next stat of `resource` signals `reached` and waits for `release`. */
	statGate: { resource: URI; reached: DeferredPromise<void>; release: DeferredPromise<void> } | undefined;
	override async readFile(resource: URI, options?: IReadFileOptions, token?: CancellationToken): Promise<IFileContent> {
		this.reads.push(resource.path);
		return super.readFile(resource, options, token);
	}
	override async stat(resource: URI) {
		const gate = this.statGate;
		if (gate && gate.resource.toString() === resource.toString()) {
			this.statGate = undefined;
			gate.reached.complete();
			await gate.release.p;
		}
		return super.stat(resource);
	}
}

class RecordingLogService extends NullLogService {
	readonly messages: string[] = [];
	private _record(message: string | Error, args: unknown[]) { this.messages.push(`${message} ${JSON.stringify(args)}`); }
	override trace(message: string, ...args: unknown[]): void { this._record(message, args); }
	override debug(message: string, ...args: unknown[]): void { this._record(message, args); }
	override info(message: string, ...args: unknown[]): void { this._record(message, args); }
	override warn(message: string, ...args: unknown[]): void { this._record(message, args); }
	override error(message: string | Error, ...args: unknown[]): void { this._record(message, args); }
}

const respondWith = (text: string): Respond => async () => ({ text, finishReason: 'stop' });

suite('Noesis explain service', () => {

	const store = new DisposableStore();
	let files: RecordingFileService;
	let operations: string[];
	let registry: ExplainProviderRegistry;
	let consent: FakeConsent;
	let configuration: TestConfigurationService;
	let log: RecordingLogService;
	let service: ExplainService;
	let main: URI;

	setup(async () => {
		const provider = store.add(new InMemoryFileSystemProvider());
		files = store.add(new RecordingFileService(new NullLogService()));
		store.add(files.registerProvider(ROOT.scheme, provider));
		main = URI.joinPath(ROOT, 'src/main.ts');
		await files.createFolder(dirname(main));
		await files.writeFile(main, VSBuffer.fromString(MAIN_TEXT));
		await files.writeFile(URI.joinPath(ROOT, '.env'), VSBuffer.fromString(`TOKEN=${SECRET}`));
		operations = [];
		store.add(files.onDidRunOperation(e => operations.push(`${e.operation} ${e.resource.toString()}`)));		files.reads.length = 0;

		registry = store.add(new ExplainProviderRegistry());
		consent = new FakeConsent();
		configuration = new TestConfigurationService({ 'noesis.explain.provider': 'fixture' });
		log = new RecordingLogService();
		service = store.add(new ExplainService(
			registry, consent, configuration, files,
			upcastPartial<ITextModelService>({ createModelReference: () => Promise.reject(new Error('no open models')) }),
			upcastPartial<IModelService>({ getModel: () => null }),
			log,
		));
	});

	teardown(() => {
		assert.deepStrictEqual(operations, [], 'nothing is written, created, moved or deleted');
		for (const message of log.messages) {
			assert.ok(!message.includes(SECRET) && !message.includes('return a + b'), `log message leaks content: ${message}`);
		}
		store.clear();
	});

	function request(overrides: Partial<IExplainRequest> = {}): IExplainRequest {
		return { workspaceFolder: ROOT, resource: main, selection: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 5 }, question: 'What does add do?', depth: 'standard', ...overrides };
	}

	function register(provider: FakeProvider): FakeProvider {
		store.add(registry.register(provider));
		return provider;
	}

	async function remote(respond: Respond = respondWith(VALID_DRAFT), endpoint: IExplainEndpoint = { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-a' }): Promise<FakeProvider> {
		// The service reads the provider setting on every request.
		await configuration.setUserConfiguration('noesis.explain.provider', 'openaiCompatible');
		return register(new FakeProvider('openaiCompatible', respond, endpoint, 'Remote'));
	}

	async function explain(req: IExplainRequest = request(), token = CancellationToken.None): Promise<{ result: IExplainResult; progress: IExplainProgress[] }> {
		const progress: IExplainProgress[] = [];
		const result = await service.explain(req, p => progress.push(p), token);
		return { result, progress };
	}

	function failure(result: IExplainResult) {
		assert.ok(!result.ok, 'expected a failure');
		return result;
	}

	test('success end to end: the compiled plan opens in preview with openPlanFromText', async () => {
		const provider = register(new FakeProvider('fixture', respondWith('```json\n' + VALID_DRAFT + '\n```')));
		const busy: boolean[] = [];
		store.add(service.onDidChange(() => busy.push(service.busy)));

		const { result, progress } = await explain();
		assert.ok(result.ok, JSON.stringify(!result.ok && result));
		assert.deepStrictEqual(result.issues, []);
		assert.deepStrictEqual(progress.map(p => p.phase), [ExplainPhase.Collecting, ExplainPhase.Generating, ExplainPhase.Compiling, ExplainPhase.Done]);
		assert.deepStrictEqual(busy, [true, false]);
		assert.strictEqual(service.busy, false);
		assert.strictEqual(consent.summaries.length, 0, 'a local provider needs no consent');

		// Disclosure: F1 only, redacted, no content in the summary.
		assert.strictEqual(result.disclosure.remote, false);
		assert.deepStrictEqual(result.disclosure.files.map(f => [f.id, f.relativePath, f.startLine, f.endLine, f.redactions]), [['F1', 'src/main.ts', 1, 6, 1]]);
		assert.strictEqual(result.disclosure.totalRedactions, 1);
		assert.ok(!JSON.stringify(result.disclosure).includes('return a + b'));

		// The provider saw the line-numbered, redacted context and never the secret.
		assert.strictEqual(provider.prompts.length, 1);
		assert.ok(provider.prompts[0].user.includes('[F1] src/main.ts (lines 1–6)'));
		assert.ok(provider.prompts[0].user.includes('   2| \treturn a + b;'));
		assert.ok(!provider.prompts[0].user.includes(SECRET) && !provider.prompts[0].system.includes(SECRET));

		const validated = validateWalkthroughPlan(result.planText);
		assert.ok(validated.plan);
		const hash = await computeWalkthroughContentHash(MAIN_TEXT);
		assert.ok(validated.plan.steps.every(s => s.primary.snapshot.contentHash === hash));

		const disposables = new DisposableStore();
		const instantiation = workbenchInstantiationService({ fileService: () => files }, disposables);
		instantiation.stub(IWorkspaceContextService, new TestContextService(new Workspace('explain', [toWorkspaceFolder(ROOT)], false, null, () => false)));
		const walkthrough = disposables.add(instantiation.createInstance(WalkthroughService));
		try {
			const origin = URI.from({ scheme: EXPLAIN_ORIGIN_SCHEME, path: '/explanation' });
			const opened = await walkthrough.openPlanFromText(result.planText, origin, ROOT, CancellationToken.None);
			assert.deepStrictEqual(opened, { ok: true });
			assert.strictEqual(walkthrough.view?.state, WalkthroughSessionState.Preview);
			assert.strictEqual(walkthrough.view?.planId, validated.plan.id);
		} finally {
			walkthrough.stop();
			await workbenchTeardown(instantiation);
			disposables.dispose();
		}
	});

	test('noProvider: "none", an unregistered provider, or a remote provider without endpoint; nothing is read', async () => {
		await configuration.setUserConfiguration('noesis.explain.provider', 'none');
		let { result } = await explain();
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.NoProvider);
		assert.strictEqual(failure(result).disclosure, undefined);

		await configuration.setUserConfiguration('noesis.explain.provider', 'openaiCompatible');
		({ result } = await explain());
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.NoProvider);

		await configuration.setUserConfiguration('noesis.explain.provider', 'fixture');
		const unconfigured = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		unconfigured.isRemote = () => true;
		({ result } = await explain());
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.NoProvider);
		assert.strictEqual(unconfigured.prompts.length, 0);
		assert.deepStrictEqual(files.reads, []);
		assert.strictEqual(service.busy, false);
	});

	test('consent denied: nothing is sent; the failure carries the disclosure that was offered', async () => {
		const provider = await remote();
		consent.decision = 'deny';
		const { result, progress } = await explain();
		const failed = failure(result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ConsentDenied);
		assert.strictEqual(provider.prompts.length, 0);
		assert.strictEqual(consent.summaries.length, 1);
		const summary = consent.summaries[0];
		assert.deepStrictEqual(summary.endpoint, { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-a' });
		assert.strictEqual(summary.remote, true);
		assert.strictEqual(summary.workspaceFolder?.toString(), ROOT.toString());
		assert.ok(summary.files.length === 1 && summary.files[0].bytes > 0);
		assert.deepStrictEqual(failed.disclosure, summary);
		assert.deepStrictEqual(progress.map(p => p.phase), [ExplainPhase.Collecting, ExplainPhase.AwaitingConsent, ExplainPhase.Done]);
		assert.deepStrictEqual(progress[1].disclosure, summary);
	});

	test('remote consent: once asks every time; always is remembered and skips the dialog; revoke forgets it', async () => {
		const provider = await remote();
		consent.decision = 'once';
		assert.ok((await explain()).result.ok);
		assert.ok((await explain()).result.ok);
		assert.strictEqual(consent.summaries.length, 2);

		consent.decision = 'always';
		assert.ok((await explain()).result.ok);
		assert.strictEqual(consent.summaries.length, 3);
		consent.decision = 'deny'; // would fail if asked again
		const { result, progress } = await explain();
		assert.ok(result.ok);
		assert.strictEqual(consent.summaries.length, 3, 'remembered consent skips the dialog');
		assert.ok(!progress.some(p => p.phase === ExplainPhase.AwaitingConsent));
		assert.strictEqual(provider.prompts.length, 4);

		await service.revokeConsent();
		assert.strictEqual(consent.revoked, 1);
		assert.strictEqual(failure((await explain()).result).error.code, ExplainErrorCode.ConsentDenied);
	});

	test('remembered https consent does not cover http on another port of the same host', async () => {
		const provider = await remote(respondWith(VALID_DRAFT), { host: 'h', origin: 'https://h', model: 'model-a' });
		consent.decision = 'always';
		assert.ok((await explain()).result.ok);
		provider.endpoint = { host: 'h', origin: 'http://h:8080', model: 'model-a' };
		consent.decision = 'deny';
		assert.strictEqual(failure((await explain()).result).error.code, ExplainErrorCode.ConsentDenied);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.origin), ['https://h', 'http://h:8080']);
		assert.deepStrictEqual(provider.dispatchedTo, [{ host: 'h', origin: 'https://h', model: 'model-a' }]);
	});

	for (const origin of ['http://api.example.com', 'https://api.example.com:8080']) {
		test(`origin changed while consent is open: ${origin} requires consent again`, async () => {
			const provider = await remote();
			consent.whileOpen = () => {
				provider.endpoint = { host: 'api.example.com', origin, model: 'model-a' };
				consent.whileOpen = undefined;
			};
			consent.decisions.push('always', 'deny');
			assert.strictEqual(failure((await explain()).result).error.code, ExplainErrorCode.ConsentDenied);
			assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.origin), ['https://api.example.com', origin]);
			assert.strictEqual(provider.prompts.length, 0);
		});
	}

	test('host changed while the consent dialog is open: consent is asked again for the new host; declining sends nothing', async () => {
		const provider = await remote();
		consent.whileOpen = () => {
			provider.endpoint = { host: 'other.example.net', origin: 'https://other.example.net', model: 'model-a' };
			consent.whileOpen = undefined;
		};
		consent.decisions.push('once', 'deny');
		const failed = failure((await explain()).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ConsentDenied);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.host), ['api.example.com', 'other.example.net']);
		assert.strictEqual(provider.prompts.length, 0, 'nothing reached the unapproved host');
		assert.strictEqual(failed.disclosure?.endpoint?.host, 'other.example.net');
	});

	test('host changed while the consent dialog is open: the request goes only to the host approved last', async () => {
		const provider = await remote();
		consent.whileOpen = () => {
			provider.endpoint = { host: 'other.example.net', origin: 'https://other.example.net', model: 'model-a' };
			consent.whileOpen = undefined;
		};
		consent.decisions.push('once', 'once');
		const { result } = await explain();
		assert.ok(result.ok);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.host), ['api.example.com', 'other.example.net']);
		assert.deepStrictEqual(provider.dispatchedTo, [{ host: 'other.example.net', origin: 'https://other.example.net', model: 'model-a' }]);
		assert.deepStrictEqual(result.disclosure.endpoint, { host: 'other.example.net', origin: 'https://other.example.net', model: 'model-a' });
	});

	test('model changed while "always" is being given: the new model needs its own consent', async () => {
		const provider = await remote();
		consent.whileOpen = () => {
			provider.endpoint = { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-b' };
			consent.whileOpen = undefined;
		};
		consent.decisions.push('always', 'deny');
		const failed = failure((await explain()).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ConsentDenied);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.model), ['model-a', 'model-b']);
		assert.strictEqual(provider.prompts.length, 0);
	});

	test('loopback provider turned remote during collection: consent is required before anything is sent', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT), { host: '127.0.0.1', origin: 'https://127.0.0.1', model: 'local' }));
		const gate = blockCollection();
		consent.decision = 'deny';
		const pending = explain();
		await gate.reached.p;
		provider.endpoint = { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-a' };
		gate.release.complete();
		const failed = failure((await pending).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ConsentDenied);
		assert.strictEqual(consent.summaries.length, 1);
		assert.strictEqual(consent.summaries[0].remote, true);
		assert.strictEqual(consent.summaries[0].endpoint?.host, 'api.example.com');
		assert.strictEqual(provider.prompts.length, 0);
	});

	test('provider setting switched to a remote provider during collection: consent is required for it', async () => {
		const local = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		const other = register(new FakeProvider('openaiCompatible', respondWith(VALID_DRAFT), { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-a' }));
		const gate = blockCollection();
		consent.decision = 'deny';
		const pending = explain();
		await gate.reached.p;
		await configuration.setUserConfiguration('noesis.explain.provider', 'openaiCompatible');
		gate.release.complete();
		const failed = failure((await pending).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ConsentDenied);
		assert.strictEqual(failed.disclosure?.providerId, 'openaiCompatible');
		assert.strictEqual(local.prompts.length + other.prompts.length, 0);
	});

	test('an endpoint change from a progress listener right before dispatch is caught', async () => {
		const provider = await remote();
		consent.decision = 'once';
		let changed = false;
		const result = await service.explain(request(), p => {
			if (p.phase === ExplainPhase.Generating && !changed) {
				changed = true;
				provider.endpoint = { host: 'late.example.net', origin: 'https://late.example.net', model: 'model-a' };
			}
		}, CancellationToken.None);
		assert.ok(result.ok);
		assert.deepStrictEqual(consent.summaries.map(s => s.endpoint?.host), ['api.example.com', 'late.example.net']);
		assert.deepStrictEqual(provider.dispatchedTo, [{ host: 'late.example.net', origin: 'https://late.example.net', model: 'model-a' }]);
	});

	test('an endpoint that keeps changing is never sent to', async () => {
		const provider = await remote();
		let n = 0;
		consent.whileOpen = () => { provider.endpoint = { host: `host${++n}.example.net`, origin: `https://host${n}.example.net`, model: 'model-a' }; };
		consent.decision = 'once';
		const failed = failure((await explain()).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ConsentDenied);
		assert.strictEqual(consent.summaries.length, 3);
		assert.strictEqual(provider.prompts.length, 0);
	});

	test('cancellation while waiting for consent resolves cancelled and sends nothing', async () => {
		const provider = await remote();
		consent.gate = new DeferredPromise<void>();
		const cts = new CancellationTokenSource();
		const pending = explain(request(), cts.token);
		await consent.asked.p;
		cts.cancel();
		const { result } = await pending;
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.Cancelled);
		consent.gate.complete();
		assert.strictEqual(provider.prompts.length, 0);
		cts.dispose();
	});

	test('timeout: the request token is cancelled and the result is timeout, even if the provider ignores it', async function () {
		this.timeout(10_000);
		await configuration.setUserConfiguration('noesis.explain.requestTimeoutMs', 1); // clamped up to 1000 ms
		const provider = register(new FakeProvider('fixture', () => new Promise<IExplainProviderResponse>(() => { /* never settles */ })));
		const { result } = await explain();
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.Timeout);
		assert.strictEqual(provider.tokens[0].isCancellationRequested, true);
		assert.strictEqual(service.busy, false);
	});

	test('cancellation during generation resolves cancelled and cancels the provider token', async () => {
		const provider = register(new FakeProvider('fixture', (_prompt, token) => new Promise<IExplainProviderResponse>((_, reject) => {
			store.add(token.onCancellationRequested(() => reject(new ExplainProviderError(ExplainErrorCode.Cancelled, 'cancelled'))));
		})));
		const cts = new CancellationTokenSource();
		const pending = explain(request(), cts.token);
		await provider.called.p;
		assert.strictEqual(service.busy, true);
		cts.cancel();
		const { result, progress } = await pending;
		const failed = failure(result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.Cancelled);
		assert.ok(failed.disclosure, 'the disclosure that was sent is reported');
		assert.strictEqual(provider.tokens[0].isCancellationRequested, true);
		assert.strictEqual(progress[progress.length - 1].phase, ExplainPhase.Done);
		assert.strictEqual(service.busy, false);
		cts.dispose();
	});

	test('a second explain cancels the first, which resolves cancelled; busy stays consistent', async () => {
		const first = new DeferredPromise<IExplainProviderResponse>();
		let calls = 0;
		const provider = register(new FakeProvider('fixture', () => ++calls === 1 ? first.p : Promise.resolve({ text: VALID_DRAFT })));
		const busy: boolean[] = [];
		store.add(service.onDidChange(() => busy.push(service.busy)));

		const p1 = explain();
		await provider.called.p;
		const p2 = explain();
		const r1 = (await p1).result;
		assert.strictEqual(failure(r1).error.code, ExplainErrorCode.Cancelled);
		assert.strictEqual(provider.tokens[0].isCancellationRequested, true);
		const r2 = (await p2).result;
		assert.ok(r2.ok);
		first.complete({ text: VALID_DRAFT }); // a late answer has no effect
		assert.deepStrictEqual(busy, [true, false]);
		assert.strictEqual(service.busy, false);
	});

	test('an already-cancelled token: nothing is read, asked or sent', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		for (const makeToken of [() => CancellationToken.Cancelled, () => { const cts = new CancellationTokenSource(); cts.cancel(); return cts.token; }]) {
			const { result, progress } = await explain(request(), makeToken());
			assert.strictEqual(failure(result).error.code, ExplainErrorCode.Cancelled);
			assert.deepStrictEqual(progress.map(p => p.phase), [ExplainPhase.Done]);
		}
		assert.strictEqual(provider.prompts.length, 0);
		assert.deepStrictEqual(files.reads, []);
		assert.strictEqual(service.busy, false);

		// Remote provider: no consent dialog either.
		const remoteProvider = await remote();
		const cts = new CancellationTokenSource();
		cts.cancel();
		assert.strictEqual(failure((await explain(request(), cts.token)).result).error.code, ExplainErrorCode.Cancelled);
		assert.strictEqual(consent.summaries.length, 0);
		assert.strictEqual(remoteProvider.prompts.length, 0);
		cts.dispose();
	});

	test('cancellation from the Generating progress callback: the provider is never called', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		const cts = new CancellationTokenSource();
		const phases: ExplainPhase[] = [];
		const result = await service.explain(request(), p => {
			phases.push(p.phase);
			if (p.phase === ExplainPhase.Generating) {
				cts.cancel();
			}
		}, cts.token);
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.Cancelled);
		assert.strictEqual(provider.prompts.length, 0);
		assert.deepStrictEqual(phases, [ExplainPhase.Collecting, ExplainPhase.Generating, ExplainPhase.Done]);
		assert.strictEqual(service.busy, false);
		cts.dispose();
	});

	test('a new explain started from the Generating progress callback replaces the run before it dispatches', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		let second: Promise<IExplainResult> | undefined;
		const first = await service.explain(request(), p => {
			if (p.phase === ExplainPhase.Generating && !second) {
				second = service.explain(request({ question: 'second' }), () => { }, CancellationToken.None);
			}
		}, CancellationToken.None);
		assert.strictEqual(failure(first).error.code, ExplainErrorCode.Cancelled);
		assert.ok(second);
		const secondResult = await second;
		assert.ok(secondResult.ok);
		assert.strictEqual(provider.prompts.length, 1, 'only the replacing run reached the provider');
		assert.ok(provider.prompts[0].user.includes('"second"'));
		assert.strictEqual(service.busy, false);
	});

	function blockCollection() {
		const gate = { resource: main, reached: new DeferredPromise<void>(), release: new DeferredPromise<void>() };
		files.statGate = gate;
		return gate;
	}

	test('cancellation while collection is stalled resolves cancelled promptly; busy returns to false', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		const gate = blockCollection();
		const busy: boolean[] = [];
		store.add(service.onDidChange(() => busy.push(service.busy)));
		const cts = new CancellationTokenSource();
		const pending = explain(request(), cts.token);
		await gate.reached.p;
		assert.strictEqual(service.busy, true);
		cts.cancel();
		const { result, progress } = await pending; // settles while the stat is still blocked
		assert.strictEqual(failure(result).error.code, ExplainErrorCode.Cancelled);
		assert.strictEqual(service.busy, false);
		assert.deepStrictEqual(busy, [true, false]);
		assert.deepStrictEqual(progress.map(p => p.phase), [ExplainPhase.Collecting, ExplainPhase.Done]);
		gate.release.complete();
		assert.strictEqual(provider.prompts.length, 0, 'nothing is sent');
		cts.dispose();
	});

	test('a new explain replaces one whose collection is stalled', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		const gate = blockCollection();
		const busy: boolean[] = [];
		store.add(service.onDidChange(() => busy.push(service.busy)));
		const p1 = explain();
		await gate.reached.p;
		const p2 = explain(); // the gate is one-shot: this run is not blocked
		assert.strictEqual(failure((await p1).result).error.code, ExplainErrorCode.Cancelled);
		const r2 = (await p2).result;
		assert.ok(r2.ok);
		assert.strictEqual(provider.prompts.length, 1, 'only the second run reached the provider');
		assert.deepStrictEqual(busy, [true, false]);
		gate.release.complete();
	});

	test('malformed output: parse issues are reported', async () => {
		register(new FakeProvider('fixture', async () => ({ text: 'Sure! Here is the plan: {', finishReason: 'length' })));
		const failed = failure((await explain()).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.MalformedOutput);
		assert.deepStrictEqual(failed.issues.map(i => i.code), [ExplainIssueCode.ParseError]);
		assert.ok(failed.error.message.includes('cut off'));
		assert.ok(failed.disclosure);
	});

	test('unknown properties (e.g. a model-supplied hash or path) reject the draft', async () => {
		const draft = JSON.parse(VALID_DRAFT);
		draft.steps[0].contentHash = 'sha256:' + '0'.repeat(64);
		draft.steps[0].relativePath = '../../etc/passwd';
		register(new FakeProvider('fixture', respondWith(JSON.stringify(draft))));
		const failed = failure((await explain()).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.MalformedOutput);
		assert.ok(failed.issues.every(i => i.code === ExplainIssueCode.Schema));
	});

	test('all steps invalid: noValidSteps with compiler issues', async () => {
		register(new FakeProvider('fixture', respondWith(JSON.stringify({
			title: 'Bad', coverageGaps: [],
			steps: [
				{ title: 'ghost', file: 'F4', startLine: 1, endLine: 1, claims: [{ text: 'x', basis: 'code', evidence: [{ file: 'F4', startLine: 1, endLine: 1 }] }] },
				{ title: 'far', file: 'F1', startLine: 40, endLine: 41, claims: [{ text: 'x', basis: 'inference', evidence: [] }] },
			],
		}))));
		const failed = failure((await explain()).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.NoValidSteps);
		assert.deepStrictEqual(failed.issues.map(i => i.code), [ExplainIssueCode.UnknownFile, ExplainIssueCode.LineOutOfRange]);
	});

	test('provider errors map to service error codes', async () => {
		const cases: [() => Promise<IExplainProviderResponse>, ExplainErrorCode, number | undefined][] = [
			[() => Promise.reject(new ExplainProviderError(ExplainErrorCode.HttpStatus, 'HTTP 429', 429)), ExplainErrorCode.HttpStatus, 429],
			[() => Promise.reject(new ExplainProviderError(ExplainErrorCode.Network, 'unreachable')), ExplainErrorCode.Network, undefined],
			[() => Promise.reject(new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'too large')), ExplainErrorCode.ResponseTooLarge, undefined],
			[() => Promise.reject(new ExplainProviderError(ExplainErrorCode.NoProvider, 'no api key')), ExplainErrorCode.NoProvider, undefined],
			[() => Promise.reject(new ExplainProviderError(ExplainErrorCode.Timeout, 'provider timeout')), ExplainErrorCode.Timeout, undefined],
			[() => Promise.reject(new ExplainProviderError(ExplainErrorCode.MalformedOutput, 'bad body')), ExplainErrorCode.MalformedOutput, undefined],
			[() => Promise.reject(new Error('socket hang up')), ExplainErrorCode.Network, undefined],
			[() => { throw new Error('synchronous'); }, ExplainErrorCode.Network, undefined],
			[() => Promise.resolve(undefined as unknown as IExplainProviderResponse), ExplainErrorCode.MalformedOutput, undefined],
		];
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		for (const [respond, code, httpStatus] of cases) {
			provider.respond = respond;
			const failed = failure((await explain()).result);
			assert.strictEqual(failed.error.code, code);
			assert.strictEqual(failed.error.httpStatus, httpStatus);
		}
		assert.strictEqual(service.busy, false);
	});

	test('contextEmpty: an excluded or outside document is never sent', async () => {
		const provider = register(new FakeProvider('fixture', respondWith(VALID_DRAFT)));
		let failed = failure((await explain(request({ resource: URI.joinPath(ROOT, '.env') }))).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ContextEmpty);
		assert.deepStrictEqual(failed.disclosure?.excluded, [{ reason: ExplainExclusionReason.Sensitive, count: 1 }]);
		failed = failure((await explain(request({ resource: URI.parse('explain-service-test:/elsewhere/a.ts') }))).result);
		assert.strictEqual(failed.error.code, ExplainErrorCode.ContextEmpty);
		assert.strictEqual(provider.prompts.length, 0);
		assert.ok(!files.reads.includes('/workspace/.env'));
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
