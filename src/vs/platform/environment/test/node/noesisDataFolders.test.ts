/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { toDisposable } from '../../../../base/common/lifecycle.js';
import { joinPath } from '../../../../base/common/resources.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../base/test/common/utils.js';
import { OPTIONS, parseArgs } from '../../node/argv.js';
import { NativeEnvironmentService } from '../../node/environmentService.js';
import product from '../../../product/common/product.js';
import { IProductService } from '../../../product/common/productService.js';

suite('Noesis data folders', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	function clearEnvOverrides(): void {
		const origPortable = process.env.VSCODE_PORTABLE;
		const origExtensions = process.env.VSCODE_EXTENSIONS;
		store.add(toDisposable(() => {
			if (origPortable === undefined) {
				delete process.env.VSCODE_PORTABLE;
			} else {
				process.env.VSCODE_PORTABLE = origPortable;
			}
			if (origExtensions === undefined) {
				delete process.env.VSCODE_EXTENSIONS;
			} else {
				process.env.VSCODE_EXTENSIONS = origExtensions;
			}
		}));
		delete process.env.VSCODE_PORTABLE;
		delete process.env.VSCODE_EXTENSIONS;
	}

	test('product configuration exposes Noesis data folders and preserves compatibility-sensitive fields', () => {
		const expectedDataFolder = process.env.VSCODE_DEV ? '.noesis-dev' : '.noesis';
		const expectedNameShort = process.env.VSCODE_DEV ? 'Code - OSS Dev' : 'Code - OSS';

		assert.strictEqual(product.dataFolderName, expectedDataFolder);
		assert.strictEqual(product.sharedDataFolderName, '.noesis-shared');
		assert.strictEqual(product.nameShort, expectedNameShort);
		assert.strictEqual(product.applicationName, 'code-oss');
		assert.strictEqual(product.urlProtocol, 'code-oss');
		assert.strictEqual(product.version, '1.149.0');
		assert.ok(product.defaultChatAgent);
	});

	test('NativeEnvironmentService derives argv.json, extensions, policy and shared data paths from Noesis data folders', () => {
		clearEnvOverrides();

		const expectedDataFolder = process.env.VSCODE_DEV ? '.noesis-dev' : '.noesis';
		const service = new NativeEnvironmentService(parseArgs(['--__enable-file-policy'], OPTIONS), { _serviceBrand: undefined, ...product });

		assert.strictEqual(service.argvResource.fsPath, joinPath(service.userHome, expectedDataFolder, 'argv.json').fsPath);
		assert.strictEqual(service.extensionsPath, joinPath(service.userHome, expectedDataFolder, 'extensions').fsPath);
		assert.strictEqual(service.appSharedDataHome.fsPath, joinPath(service.userHome, '.noesis-shared').fsPath);
		assert.strictEqual(service.policyFile?.fsPath, joinPath(service.userHome, expectedDataFolder, 'policy.json').fsPath);
	});

	test('dev-resolved product configuration routes argv.json, extensions and policy under .noesis-dev and shared data under .noesis-shared', () => {
		clearEnvOverrides();

		const devDataFolderName = product.dataFolderName.endsWith('-dev') ? product.dataFolderName : `${product.dataFolderName}-dev`;
		const devProduct: IProductService = {
			_serviceBrand: undefined,
			...product,
			dataFolderName: devDataFolderName,
		};
		const service = new NativeEnvironmentService(parseArgs(['--__enable-file-policy'], OPTIONS), devProduct);

		assert.strictEqual(devDataFolderName, '.noesis-dev');
		assert.strictEqual(service.argvResource.fsPath, joinPath(service.userHome, '.noesis-dev', 'argv.json').fsPath);
		assert.strictEqual(service.extensionsPath, joinPath(service.userHome, '.noesis-dev', 'extensions').fsPath);
		assert.strictEqual(service.appSharedDataHome.fsPath, joinPath(service.userHome, '.noesis-shared').fsPath);
		assert.strictEqual(service.policyFile?.fsPath, joinPath(service.userHome, '.noesis-dev', 'policy.json').fsPath);
	});
});
