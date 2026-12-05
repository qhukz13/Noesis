/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IExplainDisclosureSummary } from '../../common/explain.js';
import { explainConsentEntry, isSameExplainConsentEntry, parseExplainConsentEntries } from '../../common/explainConsent.js';

suite('Noesis explain consent entries', () => {
	const entry = { workspaceFolder: 'file:///work/project', origin: 'https://h', model: 'model-a' };

	test('matches only the same workspace folder, origin and model', () => {
		assert.strictEqual(isSameExplainConsentEntry(entry, { ...entry }), true);
		for (const origin of ['http://h', 'https://h:8080', 'https://other']) {
			assert.strictEqual(isSameExplainConsentEntry(entry, { ...entry, origin }), false, origin);
		}
		assert.strictEqual(isSameExplainConsentEntry(entry, { ...entry, workspaceFolder: 'file:///other' }), false);
		assert.strictEqual(isSameExplainConsentEntry(entry, { ...entry, model: 'model-b' }), false);
	});

	test('builds the key from the endpoint origin', () => {
		const summary: IExplainDisclosureSummary = {
			providerId: 'openaiCompatible', providerDisplayName: 'Provider', remote: true,
			endpoint: { host: 'h', origin: entry.origin, model: entry.model },
			workspaceFolder: URI.parse(entry.workspaceFolder),
			files: [], totalBytes: 0, totalRedactions: 0, excluded: [],
		};
		assert.deepStrictEqual(explainConsentEntry(summary), entry);
		assert.strictEqual(explainConsentEntry({ ...summary, remote: false }), undefined);
		assert.strictEqual(explainConsentEntry({ ...summary, workspaceFolder: undefined }), undefined);
		assert.strictEqual(explainConsentEntry({ ...summary, endpoint: undefined }), undefined);
	});

	test('ignores old host-only entries while retaining new entries', () => {
		const legacy = { workspaceFolder: entry.workspaceFolder, host: 'h', model: entry.model };
		assert.deepStrictEqual(parseExplainConsentEntries(JSON.stringify([legacy])), []);
		assert.deepStrictEqual(parseExplainConsentEntries(JSON.stringify([legacy, entry])), [entry]);
		assert.deepStrictEqual(parseExplainConsentEntries(JSON.stringify([{ ...entry, origin: null }])), []);
		assert.deepStrictEqual(parseExplainConsentEntries('{invalid'), []);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
