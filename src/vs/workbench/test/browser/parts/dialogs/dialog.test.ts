/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { fromNow } from '../../../../../base/common/date.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import product from '../../../../../platform/product/common/product.js';
import { IProductService } from '../../../../../platform/product/common/productService.js';
import { createBrowserAboutDialogDetails } from '../../../../browser/parts/dialogs/dialog.js';

suite('Browser About dialog', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	for (const noesisVersion of [undefined, '0.2.2']) {
		test(`About details ${noesisVersion ? 'include Noesis identity' : 'preserve upstream output'}`, () => {
			const date = '2026-01-01T00:00:00.000Z';
			const productService: IProductService = {
				_serviceBrand: undefined,
				...product,
				nameLong: 'Test Product',
				version: '1.149.0',
				noesisVersion,
				commit: 'test-commit',
				date
			};
			const tagline = 'AI writes code. Humans should still understand it.';
			const expectedDetails = (useAgo: boolean) => [
				...(noesisVersion && useAgo ? [tagline, ''] : []),
				...(noesisVersion ? ['Noesis: 0.2.2', 'Code - OSS: 1.149.0'] : ['Version: 1.149.0']),
				'Commit: test-commit',
				`Date: ${date}${useAgo ? ' (' + fromNow(new Date(date), true) + ')' : ''}`,
				`Browser: ${navigator.userAgent}`,
				...(noesisVersion ? ['Built on Code - OSS (MIT License)'] : [])
			].join('\n');
			const about = createBrowserAboutDialogDetails(productService);
			assert.deepStrictEqual(about, {
				title: 'Test Product',
				details: expectedDetails(true),
				detailsToCopy: expectedDetails(false)
			});
			assert.ok(!about.detailsToCopy.includes(tagline));
		});
	}
});
