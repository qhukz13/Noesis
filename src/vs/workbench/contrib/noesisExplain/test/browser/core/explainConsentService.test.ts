/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../../base/common/cancellation.js';
import { DisposableStore } from '../../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../../base/common/uri.js';
import { mock } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { IDialogService, IPrompt, IPromptButton, IPromptCancelButton } from '../../../../../../platform/dialogs/common/dialogs.js';
import { StorageScope, StorageTarget } from '../../../../../../platform/storage/common/storage.js';
import { TestStorageService } from '../../../../../test/common/workbenchTestServices.js';
import { ExplainConsentService, explainConsentDetail } from '../../../browser/explainConsentService.js';
import { EXPLAIN_CONSENT_STORAGE_KEY, IExplainDisclosureSummary } from '../../../common/explain.js';
import { ExplainExclusionReason } from '../../../common/explainContext.js';

type Answer = 'once' | 'always' | 'cancel';

class FakeDialog extends mock<IDialogService>() {
	readonly prompts: IPrompt<unknown>[] = [];
	answer: Answer = 'once';
	gate: DeferredPromise<void> | undefined;
	override prompt = (async (prompt: IPrompt<unknown>) => {
		this.prompts.push(prompt);
		await this.gate?.p;
		const buttons = (prompt.buttons ?? []) as IPromptButton<unknown>[];
		if (this.answer === 'cancel') {
			return { result: await (prompt.cancelButton as IPromptCancelButton<unknown>).run({ checkboxChecked: false }) };
		}
		const button = buttons[this.answer === 'once' ? 0 : 1];
		return { result: await button.run({ checkboxChecked: false }) };
	}) as unknown as IDialogService['prompt'];
}

const FOLDER = URI.parse('file:///work/project');

function summary(overrides: Partial<IExplainDisclosureSummary> = {}): IExplainDisclosureSummary {
	return {
		providerId: 'openaiCompatible',
		providerDisplayName: 'OpenAI-compatible',
		remote: true,
		endpoint: { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-a' },
		workspaceFolder: FOLDER,
		files: [
			{ id: 'F1', relativePath: 'src/main.ts', startLine: 10, endLine: 40, bytes: 1234, redactions: 1 },
			{ id: 'F2', relativePath: 'src/util.ts', startLine: 1, endLine: 80, bytes: 2000, redactions: 0 },
		],
		totalBytes: 3234,
		totalRedactions: 1,
		excluded: [{ reason: ExplainExclusionReason.Sensitive, count: 1 }],
		...overrides,
	};
}

suite('Noesis explain consent service', () => {

	const store = new DisposableStore();
	let dialog: FakeDialog;
	let storage: TestStorageService;
	let consent: ExplainConsentService;

	setup(() => {
		dialog = new FakeDialog();
		storage = store.add(new TestStorageService());
		consent = new ExplainConsentService(dialog, storage);
	});

	teardown(() => store.clear());

	test('the dialog names the host, the model, each file with lines and bytes, totals and the best-effort note', async () => {
		assert.strictEqual(await consent.confirm(summary(), CancellationToken.None), 'once');
		assert.strictEqual(dialog.prompts.length, 1);
		const prompt = dialog.prompts[0];
		assert.strictEqual(prompt.message, 'Send code to api.example.com?');
		assert.strictEqual(prompt.custom, undefined, 'a plain native dialog');
		const detail = prompt.detail ?? '';
		assert.strictEqual(detail, explainConsentDetail(summary()));
		assert.ok(detail.includes('Endpoint: https://api.example.com'));
		for (const fragment of ['model-a', 'F1 src/main.ts, lines 10–40, 1234 bytes', 'F2 src/util.ts, lines 1–80, 2000 bytes', 'Total: 3234 bytes, 1 redactions', 'best effort']) {
			assert.ok(detail.includes(fragment), fragment);
		}
		assert.deepStrictEqual((prompt.buttons ?? []).map(b => b.label.replace(/&&/g, '')), ['Send once', 'Always for this workspace']);
		assert.strictEqual((prompt.cancelButton as IPromptCancelButton<unknown>).label, 'Cancel');
	});

	test('once is not remembered; cancel denies', async () => {
		assert.strictEqual(await consent.confirm(summary(), CancellationToken.None), 'once');
		assert.strictEqual(consent.hasRemembered(summary()), false);
		dialog.answer = 'cancel';
		assert.strictEqual(await consent.confirm(summary(), CancellationToken.None), 'deny');
		assert.strictEqual(consent.hasRemembered(summary()), false);
		assert.strictEqual(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.PROFILE), undefined);
	});

	test('always is remembered per workspace folder, origin and model, in profile storage; revokeAll forgets it', async () => {
		dialog.answer = 'always';
		assert.strictEqual(await consent.confirm(summary(), CancellationToken.None), 'always');
		assert.strictEqual(consent.hasRemembered(summary()), true);
		assert.strictEqual(consent.hasRemembered(summary({ endpoint: { host: 'API.EXAMPLE.COM', origin: 'https://api.example.com', model: 'model-a' } })), true, 'host names are case-insensitive');
		assert.strictEqual(consent.hasRemembered(summary({ endpoint: { host: 'other.example.com', origin: 'https://other.example.com', model: 'model-a' } })), false);
		assert.strictEqual(consent.hasRemembered(summary({ endpoint: { host: 'api.example.com', origin: 'https://api.example.com', model: 'model-b' } })), false);
		assert.strictEqual(consent.hasRemembered(summary({ workspaceFolder: URI.parse('file:///work/other') })), false);
		assert.strictEqual(consent.hasRemembered(summary({ remote: false })), false);
		assert.ok(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.PROFILE));
		assert.strictEqual(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.WORKSPACE), undefined);

		// Remembering twice keeps one entry.
		await consent.confirm(summary(), CancellationToken.None);
		assert.strictEqual(JSON.parse(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.PROFILE)!).length, 1);

		await consent.revokeAll();
		assert.strictEqual(consent.hasRemembered(summary()), false);
		assert.strictEqual(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.PROFILE), undefined);
	});

	test('without a workspace folder consent cannot be remembered and "always" is not offered', async () => {
		const noFolder = summary({ workspaceFolder: undefined });
		await consent.confirm(noFolder, CancellationToken.None);
		assert.strictEqual(dialog.prompts[0].buttons?.length, 1);
		assert.strictEqual(consent.hasRemembered(noFolder), false);
	});

	test('cancellation denies, before or while the dialog is open', async () => {
		const cts = new CancellationTokenSource();
		cts.cancel();
		assert.strictEqual(await consent.confirm(summary(), cts.token), 'deny');
		assert.strictEqual(dialog.prompts.length, 0);
		cts.dispose();

		dialog.answer = 'always';
		dialog.gate = new DeferredPromise<void>();
		const open = new CancellationTokenSource();
		const pending = consent.confirm(summary(), open.token);
		open.cancel();
		assert.strictEqual(await pending, 'deny');
		dialog.gate.complete();
		await new Promise<void>(resolve => queueMicrotask(resolve));
		assert.strictEqual(consent.hasRemembered(summary()), false, 'a late answer after cancellation is not remembered');
		open.dispose();
	});

	test('remembered consent requires the same scheme and port', async () => {
		dialog.answer = 'always';
		await consent.confirm(summary(), CancellationToken.None);
		for (const origin of ['http://api.example.com', 'https://api.example.com:8080']) {
			assert.strictEqual(consent.hasRemembered(summary({ endpoint: { host: 'api.example.com', origin, model: 'model-a' } })), false, origin);
		}
	});

	test('old host-only consent is ignored and the next save rewrites the list', async () => {
		storage.store(EXPLAIN_CONSENT_STORAGE_KEY, JSON.stringify([{ workspaceFolder: FOLDER.toString(), host: 'api.example.com', model: 'model-a' }]), StorageScope.PROFILE, StorageTarget.MACHINE);
		assert.strictEqual(consent.hasRemembered(summary()), false);
		dialog.answer = 'always';
		assert.strictEqual(await consent.confirm(summary(), CancellationToken.None), 'always');
		assert.strictEqual(dialog.prompts.length, 1);
		assert.deepStrictEqual(JSON.parse(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.PROFILE)!), [
			{ workspaceFolder: FOLDER.toString(), origin: 'https://api.example.com', model: 'model-a' },
		]);
		assert.strictEqual(consent.hasRemembered(summary()), true);
		await consent.revokeAll();
		assert.strictEqual(storage.get(EXPLAIN_CONSENT_STORAGE_KEY, StorageScope.PROFILE), undefined);
	});

	test('malformed stored consent is ignored', () => {
		storage.store(EXPLAIN_CONSENT_STORAGE_KEY, '{not json', StorageScope.PROFILE, StorageTarget.MACHINE);
		assert.strictEqual(consent.hasRemembered(summary()), false);
		storage.store(EXPLAIN_CONSENT_STORAGE_KEY, JSON.stringify([{ workspaceFolder: 1 }, 'x']), StorageScope.PROFILE, StorageTarget.MACHINE);
		assert.strictEqual(consent.hasRemembered(summary()), false);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
