/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import * as fs from 'fs';
import { FileAccess } from '../../../../../base/common/network.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { NOESIS_DARK_INITIAL_COLORS } from '../../common/noesisDefaultTheme.js';
import { ThemeSettingDefaults } from '../../common/workbenchThemeService.js';

suite('Noesis default dark theme (built-in extension)', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	async function readJson<T>(relativePath: string): Promise<T> {
		return JSON.parse(await fs.promises.readFile(FileAccess.asFileUri(`vs/../../extensions/theme-noesis/${relativePath}`).fsPath, 'utf8')) as T;
	}

	test('the default dark settings id is the id contributed by theme-noesis', async () => {
		const manifest = await readJson<{ contributes: { themes: { id: string; uiTheme: string }[] } }>('package.json');
		// ColorThemeData.fromExtensionTheme uses `theme.id || label` as the settings id
		assert.deepStrictEqual(
			manifest.contributes.themes.map(t => ({ id: t.id, uiTheme: t.uiTheme })),
			[{ id: ThemeSettingDefaults.COLOR_THEME_DARK, uiTheme: 'vs-dark' }]
		);
	});

	test('pre-load colors are copied verbatim from the theme', async () => {
		const theme = await readJson<{ colors: { [id: string]: string } }>('themes/noesis-dark-color-theme.json');
		const expected: { [id: string]: string } = {};
		for (const id of Object.keys(NOESIS_DARK_INITIAL_COLORS)) {
			expected[id] = theme.colors[id];
		}
		assert.deepStrictEqual(NOESIS_DARK_INITIAL_COLORS, expected);
		assert.strictEqual(NOESIS_DARK_INITIAL_COLORS['editor.background'], '#111215');
	});
});
