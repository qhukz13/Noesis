/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { fromNow } from '../../../../base/common/date.js';
import { isLinuxSnap } from '../../../../base/common/platform.js';
import { process } from '../../../../base/parts/sandbox/electron-browser/globals.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../base/test/common/utils.js';
import { IOSProperties } from '../../../native/common/native.js';
import product from '../../../product/common/product.js';
import { IProductService } from '../../../product/common/productService.js';
import { createNativeAboutDialogDetails } from '../../electron-browser/dialog.js';

suite('Dialog', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	const osProperties: IOSProperties = {
		type: 'Test OS',
		release: '1.0',
		arch: 'test-arch',
		platform: 'test',
		cpus: []
	};

	for (const noesisVersion of [undefined, '0.2.2']) {
		test(`About details ${noesisVersion ? 'include Noesis identity' : 'preserve upstream output'}`, () => {
			const date = '2026-01-01T00:00:00.000Z';
			const productService: IProductService = {
				_serviceBrand: undefined,
				...product,
				nameLong: 'Test Product',
				version: '1.149.0',
				noesisVersion,
				target: 'user',
				commit: 'test-commit',
				date,
				copilotVersions: { runtime: '1.0.84', sdk: '0.1.23' }
			};
			const expectedDetails = (useAgo: boolean) => [
				...(noesisVersion && useAgo ? ['AI writes code. Humans should still understand it.', ''] : []),
				...(noesisVersion ? ['Noesis: 0.2.2', 'Code - OSS: 1.149.0 (user setup)'] : ['Version: 1.149.0 (user setup)']),
				'Commit: test-commit',
				`Date: ${date}${useAgo ? ' (' + fromNow(new Date(date), true) + ')' : ''}`,
				`Electron: ${process.versions['electron']}`,
				`ElectronBuildId: ${process.versions['microsoft-build']}`,
				`Chromium: ${process.versions['chrome']}`,
				`Node.js: ${process.versions['node']}`,
				`V8: ${process.versions['v8']}`,
				'@github/copilot: 1.0.84',
				'@microsoft/copilot-sdk: 0.1.23',
				`OS: Test OS test-arch 1.0${isLinuxSnap ? ' snap' : ''}`,
				...(noesisVersion ? ['Built on Code - OSS (MIT License)'] : [])
			].join('\n');
			assert.deepStrictEqual(createNativeAboutDialogDetails(productService, osProperties), {
				title: 'Test Product',
				details: expectedDetails(true),
				detailsToCopy: expectedDetails(false)
			});
		});
	}

	function getCopilotVersionLines(runtime: string, sdk: string): { details: string[]; detailsToCopy: string[] } {
		const productService: IProductService = {
			_serviceBrand: undefined,
			...product,
			copilotVersions: { runtime, sdk }
		};
		const { details, detailsToCopy } = createNativeAboutDialogDetails(productService, osProperties);
		const selectCopilotVersionLines = (value: string) => value.split('\n').filter(line => line.startsWith('@github/copilot:') || line.startsWith('@microsoft/copilot-sdk:'));

		return {
			details: selectCopilotVersionLines(details),
			detailsToCopy: selectCopilotVersionLines(detailsToCopy)
		};
	}

	test('formats Copilot canary versions', () => {
		assert.deepStrictEqual(
			getCopilotVersionLines('1.0.84-canary.70.gdb75d0d.unsigned', '0.1.23-canary.45.gabcdef.unsigned'),
			{
				details: [
					'@github/copilot: 1.0.84.70.gdb75d0d',
					'@microsoft/copilot-sdk: 0.1.23.45.gabcdef'
				],
				detailsToCopy: [
					'@github/copilot: 1.0.84.70.gdb75d0d',
					'@microsoft/copilot-sdk: 0.1.23.45.gabcdef'
				]
			}
		);
	});

	test('formats Copilot unstable versions', () => {
		assert.deepStrictEqual(
			getCopilotVersionLines('1.0.85-unstable.r35379093703.g3514c9a', '1.0.15-unstable.35393089353.gfc44743'),
			{
				details: [
					'@github/copilot: 1.0.85.r35379093703.g3514c9a',
					'@microsoft/copilot-sdk: 1.0.15.35393089353.gfc44743'
				],
				detailsToCopy: [
					'@github/copilot: 1.0.85.r35379093703.g3514c9a',
					'@microsoft/copilot-sdk: 1.0.15.35393089353.gfc44743'
				]
			}
		);
	});

	for (const { name, runtime, sdk, expectedRuntime, expectedSdk } of [
		{
			name: 'runtime only',
			runtime: '1.0.87-unstable.r35651157977.g1aacd25',
			sdk: '1.0.15',
			expectedRuntime: '1.0.87.r35651157977.g1aacd25',
			expectedSdk: '1.0.15'
		},
		{
			name: 'SDK only',
			runtime: '1.0.87',
			sdk: '1.0.15-unstable.35663726336.gcb2a8cc',
			expectedRuntime: '1.0.87',
			expectedSdk: '1.0.15.35663726336.gcb2a8cc'
		},
		{
			name: 'bare prerelease markers',
			runtime: '1.0.87-unstable',
			sdk: '1.0.15-unstable',
			expectedRuntime: '1.0.87',
			expectedSdk: '1.0.15'
		},
		{
			name: 'hyphenated prerelease identifiers',
			runtime: '1.0.87-unstable-r35651157977.g1aacd25.unsigned',
			sdk: '1.0.15-unstable-35663726336.gcb2a8cc.unsigned',
			expectedRuntime: '1.0.87-r35651157977.g1aacd25',
			expectedSdk: '1.0.15-35663726336.gcb2a8cc'
		},
		{
			name: 'build metadata',
			runtime: '1.0.87-unstable+r35651157977.g1aacd25',
			sdk: '1.0.15-unstable+35663726336.gcb2a8cc',
			expectedRuntime: '1.0.87+r35651157977.g1aacd25',
			expectedSdk: '1.0.15+35663726336.gcb2a8cc'
		},
		{
			name: 'preserves marker-like build metadata',
			runtime: '1.0.87+build-unstable.foo',
			sdk: '1.0.15+build-canary.foo',
			expectedRuntime: '1.0.87+build-unstable.foo',
			expectedSdk: '1.0.15+build-canary.foo'
		},
		{
			name: 'removes only the leading prerelease marker',
			runtime: '1.0.87-unstable+build-unstable.foo',
			sdk: '1.0.15-canary+build-canary.foo',
			expectedRuntime: '1.0.87+build-unstable.foo',
			expectedSdk: '1.0.15+build-canary.foo'
		},
		{
			name: 'preserves marker-like text inside prerelease identifiers',
			runtime: '1.0.87-preview-unstable.foo',
			sdk: '1.0.15-preview-canary.foo',
			expectedRuntime: '1.0.87-preview-unstable.foo',
			expectedSdk: '1.0.15-preview-canary.foo'
		}
	]) {
		test(`formats Copilot unstable versions: ${name}`, () => {
			const expected = [
				`@github/copilot: ${expectedRuntime}`,
				`@microsoft/copilot-sdk: ${expectedSdk}`
			];
			assert.deepStrictEqual(getCopilotVersionLines(runtime, sdk), {
				details: expected,
				detailsToCopy: expected
			});
		});
	}

	test('preserves stable Copilot versions', () => {
		assert.deepStrictEqual(
			getCopilotVersionLines('1.0.84', '0.1.23'),
			{
				details: [
					'@github/copilot: 1.0.84',
					'@microsoft/copilot-sdk: 0.1.23'
				],
				detailsToCopy: [
					'@github/copilot: 1.0.84',
					'@microsoft/copilot-sdk: 0.1.23'
				]
			}
		);
	});
});
