/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IExplainModelProvider } from '../../common/explainProvider.js';
import { ExplainProviderRegistry } from '../../common/explainProviderRegistry.js';

function provider(id: string): IExplainModelProvider {
	return {
		id,
		displayName: id,
		isRemote: () => false,
		describeEndpoint: () => undefined,
		generate: async () => ({ text: '{}' }),
	};
}

suite('Noesis explain provider registry', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	test('register, get, duplicate id and unregister', () => {
		const disposables = store.add(new DisposableStore());
		const registry = disposables.add(new ExplainProviderRegistry());
		let changes = 0;
		disposables.add(registry.onDidChange(() => changes++));
		const fixture = provider('fixture');
		const registration = registry.register(fixture);
		assert.strictEqual(registry.get('fixture'), fixture);
		assert.deepStrictEqual(registry.getAll(), [fixture]);
		assert.throws(() => registry.register(provider('fixture')));
		assert.strictEqual(registry.get('fixture'), fixture);
		registration.dispose();
		assert.strictEqual(registry.get('fixture'), undefined);
		assert.deepStrictEqual(registry.getAll(), []);
		registration.dispose();
		assert.strictEqual(changes, 2);
	});
});
