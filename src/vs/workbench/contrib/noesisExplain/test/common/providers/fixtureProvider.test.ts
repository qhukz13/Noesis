/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { VSBuffer } from '../../../../../../base/common/buffer.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../../base/common/cancellation.js';
import { Schemas } from '../../../../../../base/common/network.js';
import { URI } from '../../../../../../base/common/uri.js';
import { upcastPartial } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { FileService } from '../../../../../../platform/files/common/fileService.js';
import { createInMemoryFileService } from '../../../../../../platform/files/test/common/inMemoryFileService.js';
import { IWorkspace, IWorkspaceContextService, toWorkspaceFolder } from '../../../../../../platform/workspace/common/workspace.js';
import { ExplainErrorCode, ExplainSettings } from '../../../common/explain.js';
import { ExplainProviderError, IExplainPrompt } from '../../../common/explainProvider.js';
import { FixtureExplainProvider } from '../../../common/providers/fixtureProvider.js';
import { EXPLAIN_MAX_RESPONSE_BYTES } from '../../../common/providers/openAICompatibleProvider.js';

const PROMPT: IExplainPrompt = { system: 'SYSTEM', user: 'USER', maxOutputTokens: 100 };

suite('Noesis explain fixture provider', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	const workspaceFolder = URI.file('/workspace');

	function workspaceContext(folder: URI | undefined): IWorkspaceContextService {
		const workspace = upcastPartial<IWorkspace>({ id: 'test', folders: folder ? [toWorkspaceFolder(folder)] : [] });
		return upcastPartial<IWorkspaceContextService>({ getWorkspace: () => workspace });
	}

	function create(responseFile: unknown, folder: URI | undefined = workspaceFolder): { provider: FixtureExplainProvider; fileService: FileService } {
		const fileService = createInMemoryFileService(store, Schemas.file);
		const configuration = new TestConfigurationService(responseFile === undefined ? {} : { [ExplainSettings.fixtureResponseFile]: responseFile });
		return { provider: new FixtureExplainProvider(configuration, fileService, workspaceContext(folder)), fileService };
	}

	async function write(fileService: FileService, path: string, content: string | VSBuffer): Promise<void> {
		await fileService.writeFile(URI.file(path), typeof content === 'string' ? VSBuffer.fromString(content) : content);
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

	test('is local, has no endpoint and a stable id', () => {
		const { provider } = create(undefined);
		assert.strictEqual(provider.id, 'fixture');
		assert.strictEqual(provider.isRemote(), false);
		assert.strictEqual(provider.describeEndpoint(), undefined);
	});

	test('reads an absolute path and returns the content verbatim', async () => {
		const content = '```json\n{"steps":[]}\n```\n é ✓\r\n  ';
		const { provider, fileService } = create('/fixtures/response.json');
		await write(fileService, '/fixtures/response.json', content);
		assert.deepStrictEqual(await provider.generate(PROMPT, CancellationToken.None), { text: content });
	});

	test('resolves a relative path against the first workspace folder', async () => {
		const { provider, fileService } = create('out/response.json');
		await write(fileService, '/workspace/out/response.json', 'relative content');
		await write(fileService, '/elsewhere/out/response.json', 'wrong content');
		assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, 'relative content');
	});

	test('uses only the first workspace folder', async () => {
		const fileService = createInMemoryFileService(store, Schemas.file);
		const workspace = upcastPartial<IWorkspace>({ id: 'test', folders: [toWorkspaceFolder(URI.file('/first')), toWorkspaceFolder(URI.file('/second'))] });
		const context = upcastPartial<IWorkspaceContextService>({ getWorkspace: () => workspace });
		const provider = new FixtureExplainProvider(new TestConfigurationService({ [ExplainSettings.fixtureResponseFile]: 'r.json' }), fileService, context);
		await write(fileService, '/second/r.json', 'second');
		await write(fileService, '/first/r.json', 'first');
		assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, 'first');
	});

	test('re-reads the file on every call and ignores the prompt', async () => {
		const { provider, fileService } = create('/f.json');
		await write(fileService, '/f.json', 'one');
		assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text, 'one');
		await write(fileService, '/f.json', 'two');
		assert.strictEqual((await provider.generate({ system: 'other', user: 'other', maxOutputTokens: 1 }, CancellationToken.None)).text, 'two');
	});

	test('no setting is noProvider', async () => {
		for (const value of [undefined, '', '   ', 42]) {
			const { provider } = create(value);
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.NoProvider, String(value));
		}
	});

	test('a missing file is noProvider', async () => {
		for (const path of ['/missing/response.json', 'missing.json']) {
			const { provider } = create(path);
			const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
			assert.strictEqual(error.code, ExplainErrorCode.NoProvider, path);
		}
	});

	test('a directory is noProvider', async () => {
		const { provider, fileService } = create('/dir');
		await fileService.createFolder(URI.file('/dir'));
		const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.NoProvider);
	});

	test('a relative path without a workspace folder is noProvider', async () => {
		const { provider, fileService } = create('response.json', undefined);
		await write(fileService, '/response.json', 'x');
		const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.NoProvider);
	});

	test('enforces the 1 MiB limit', async () => {
		const { provider, fileService } = create('/big.json');

		await write(fileService, '/big.json', 'x'.repeat(EXPLAIN_MAX_RESPONSE_BYTES));
		assert.strictEqual((await provider.generate(PROMPT, CancellationToken.None)).text.length, EXPLAIN_MAX_RESPONSE_BYTES);

		await write(fileService, '/big.json', 'x'.repeat(EXPLAIN_MAX_RESPONSE_BYTES + 1));
		const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
	});

	test('the limit is in bytes, not characters', async () => {
		const { provider, fileService } = create('/multibyte.json');
		// 3 bytes per character: fewer than 1 MiB characters but more than 1 MiB.
		await write(fileService, '/multibyte.json', '✓'.repeat(Math.ceil(EXPLAIN_MAX_RESPONSE_BYTES / 3) + 1));
		const error = await providerError(provider.generate(PROMPT, CancellationToken.None));
		assert.strictEqual(error.code, ExplainErrorCode.ResponseTooLarge);
	});

	test('cancelled before the read is cancelled', async () => {
		const { provider, fileService } = create('/f.json');
		await write(fileService, '/f.json', 'x');
		const cts = new CancellationTokenSource();
		cts.cancel();
		const error = await providerError(provider.generate(PROMPT, cts.token));
		assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
		cts.dispose();
	});

	test('cancelled during the read is cancelled', async () => {
		const { provider, fileService } = create('/f.json');
		await write(fileService, '/f.json', 'x');
		const cts = store.add(new CancellationTokenSource());
		const result = providerError(provider.generate(PROMPT, cts.token));
		cts.cancel();
		const error = await result;
		assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
	});

	test('cancellation wins over a missing file', async () => {
		const { provider } = create('/missing.json');
		const cts = store.add(new CancellationTokenSource());
		cts.cancel();
		const error = await providerError(provider.generate(PROMPT, cts.token));
		assert.strictEqual(error.code, ExplainErrorCode.Cancelled);
	});
});
