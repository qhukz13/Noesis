/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { NoesisSessionsViewId } from '../../../chat/electron-browser/noesisAgentHostOnDemand.contribution.js';
import { SessionsViewId } from '../../browser/views/sessionsView.js';

// Noesis: chat may not import the sessions view, so the Agent Host on-demand
// trigger repeats its id; keep the copy in step.
suite('Noesis Agent Host on-demand views', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('the sessions view id matches the sessions view', () => {
		assert.strictEqual(NoesisSessionsViewId, SessionsViewId);
	});
});
