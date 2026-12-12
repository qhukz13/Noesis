/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { COLOR_THEME_DARK_INITIAL_COLORS, COLOR_THEME_LIGHT_INITIAL_COLORS, migrateThemeSettingsId, ThemeSettingDefaults, ThemeSettings } from '../../common/workbenchThemeService.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { ThemeConfiguration } from '../../common/themeConfiguration.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IHostColorSchemeService } from '../../common/hostColorSchemeService.js';
import { Event } from '../../../../../base/common/event.js';
import { isWeb } from '../../../../../base/common/platform.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { ColorScheme } from '../../../../../platform/theme/common/theme.js';
import { findDefaultColorTheme, getDefaultThemeInitialColors, isDefaultDarkColorThemeSettingsId, NOESIS_DARK_INITIAL_COLORS } from '../../common/noesisDefaultTheme.js';

class TestHostColorSchemeService implements IHostColorSchemeService {
	declare readonly _serviceBrand: undefined;
	readonly onDidChangeColorScheme = Event.None;
	dark = false;
	highContrast = false;
}

suite('WorkbenchThemeService', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	suite('migrateThemeSettingsId', () => {

		test('migrates Default-prefixed theme IDs', () => {
			assert.deepStrictEqual(
				['Default Dark Modern', 'Default Light Modern', 'Default Dark+', 'Default Light+'].map(migrateThemeSettingsId),
				['Dark Modern', 'Light Modern', 'Dark+', 'Light+']
			);
		});

		test('migrates Experimental theme IDs to VS Code themes', () => {
			assert.deepStrictEqual(
				['Experimental Dark', 'Experimental Light', 'VS Code Dark', 'VS Code Light'].map(migrateThemeSettingsId),
				[ThemeSettingDefaults.COLOR_THEME_DARK_FALLBACK, ThemeSettingDefaults.COLOR_THEME_LIGHT, ThemeSettingDefaults.COLOR_THEME_DARK_FALLBACK, ThemeSettingDefaults.COLOR_THEME_LIGHT]
			);
		});

		test('Noesis: legacy dark IDs keep their upstream target and are never rewritten to Noesis Dark', () => {
			assert.deepStrictEqual(
				['Experimental Dark', 'VS Code Dark'].map(migrateThemeSettingsId),
				['Dark 2026', 'Dark 2026']
			);
		});

		test('returns unknown IDs unchanged', () => {
			assert.deepStrictEqual(
				['Dark Modern', 'Dark 2026', 'Noesis Dark', 'Some Custom Theme', ''].map(migrateThemeSettingsId),
				['Dark Modern', 'Dark 2026', 'Noesis Dark', 'Some Custom Theme', '']
			);
		});
	});

	suite('Noesis default dark theme', () => {

		test('defaults: Noesis Dark is the default dark theme, Dark 2026 the fallback', () => {
			assert.deepStrictEqual(
				[ThemeSettingDefaults.COLOR_THEME_DARK, ThemeSettingDefaults.COLOR_THEME_DARK_FALLBACK, ThemeSettingDefaults.COLOR_THEME_LIGHT, ThemeSettingDefaults.COLOR_THEME_HC_DARK, ThemeSettingDefaults.COLOR_THEME_HC_LIGHT],
				['Noesis Dark', 'Dark 2026', 'Light 2026', 'Default High Contrast', 'Default High Contrast Light']
			);
		});

		test('no setting: registered setting defaults resolve to Noesis Dark', () => {
			const properties = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).getConfigurationProperties();
			assert.deepStrictEqual(
				{
					colorTheme: properties[ThemeSettings.COLOR_THEME]?.default,
					preferredDark: properties[ThemeSettings.PREFERRED_DARK_THEME]?.default,
					preferredLight: properties[ThemeSettings.PREFERRED_LIGHT_THEME]?.default,
					preferredHCDark: properties[ThemeSettings.PREFERRED_HC_DARK_THEME]?.default,
					preferredHCLight: properties[ThemeSettings.PREFERRED_HC_LIGHT_THEME]?.default,
				},
				{
					colorTheme: isWeb ? 'Light 2026' : 'Noesis Dark',
					preferredDark: 'Noesis Dark',
					preferredLight: 'Light 2026',
					preferredHCDark: 'Default High Contrast',
					preferredHCLight: 'Default High Contrast Light',
				}
			);
		});

		test('explicit setting: an explicit user theme is returned unchanged', async () => {
			const configurationService = new TestConfigurationService({
				[ThemeSettings.DETECT_COLOR_SCHEME]: false,
				[ThemeSettings.DETECT_HC]: false,
			});
			const themeConfiguration = new ThemeConfiguration(configurationService, new TestHostColorSchemeService());

			const results: string[] = [];
			for (const explicit of ['Dark 2026', 'Dark Modern', 'Solarized Dark', 'Light 2026']) {
				await configurationService.setUserConfiguration(ThemeSettings.COLOR_THEME, explicit);
				results.push(themeConfiguration.colorTheme);
			}
			assert.deepStrictEqual(results, ['Dark 2026', 'Dark Modern', 'Solarized Dark', 'Light 2026']);
		});

		test('explicit setting: an explicit preferred dark theme is returned unchanged', async () => {
			const configurationService = new TestConfigurationService({
				[ThemeSettings.DETECT_COLOR_SCHEME]: true,
				[ThemeSettings.DETECT_HC]: false,
				[ThemeSettings.PREFERRED_DARK_THEME]: 'Dark 2026',
			});
			const hostColorSchemeService = new TestHostColorSchemeService();
			hostColorSchemeService.dark = true;
			const themeConfiguration = new ThemeConfiguration(configurationService, hostColorSchemeService);
			assert.strictEqual(themeConfiguration.colorTheme, 'Dark 2026');
		});

		suite('fallback', () => {
			const lookup = (available: string[]) => (settingsId: string) => available.includes(settingsId) ? { settingsId } : undefined;

			test('uses Noesis Dark when it is available', () => {
				assert.deepStrictEqual(
					[ColorScheme.DARK, ColorScheme.HIGH_CONTRAST_DARK, ColorScheme.HIGH_CONTRAST_LIGHT].map(type => findDefaultColorTheme(lookup(['Noesis Dark', 'Dark 2026', 'Light 2026']), type)?.settingsId),
					['Noesis Dark', 'Noesis Dark', 'Noesis Dark']
				);
			});

			test('falls back to Dark 2026 when Noesis Dark is missing', () => {
				assert.strictEqual(findDefaultColorTheme(lookup(['Dark 2026', 'Light 2026']), ColorScheme.DARK)?.settingsId, 'Dark 2026');
			});

			test('light keeps the upstream light default', () => {
				assert.strictEqual(findDefaultColorTheme(lookup(['Noesis Dark', 'Dark 2026', 'Light 2026']), ColorScheme.LIGHT)?.settingsId, 'Light 2026');
			});

			test('returns undefined when no default is installed', () => {
				assert.strictEqual(findDefaultColorTheme(lookup([]), ColorScheme.DARK), undefined);
			});

			test('both the default and the fallback count as the default dark theme', () => {
				assert.deepStrictEqual(
					['Noesis Dark', 'Dark 2026', 'Dark Modern', 'Light 2026', undefined].map(isDefaultDarkColorThemeSettingsId),
					[true, true, false, false, false]
				);
			});
		});

		test('initial colors before the theme loads match the configured default', () => {
			assert.deepStrictEqual(
				['Noesis Dark', 'Dark 2026', 'Light 2026', 'Dark Modern', undefined].map(getDefaultThemeInitialColors),
				[NOESIS_DARK_INITIAL_COLORS, COLOR_THEME_DARK_INITIAL_COLORS, COLOR_THEME_LIGHT_INITIAL_COLORS, undefined, undefined]
			);
		});
	});

	test('restores only for preferred color scheme changes', async () => {
		const configurationService = new TestConfigurationService({
			[ThemeSettings.DETECT_COLOR_SCHEME]: false,
			[ThemeSettings.DETECT_HC]: true,
		});
		const hostColorSchemeService = new TestHostColorSchemeService();
		const themeConfiguration = new ThemeConfiguration(configurationService, hostColorSchemeService);

		const results: boolean[] = [];
		hostColorSchemeService.dark = true;
		results.push(themeConfiguration.isPreferredColorSchemeChange({ dark: false, highContrast: false }));
		hostColorSchemeService.highContrast = true;
		results.push(themeConfiguration.isPreferredColorSchemeChange({ dark: true, highContrast: false }));
		hostColorSchemeService.dark = false;
		results.push(themeConfiguration.isPreferredColorSchemeChange({ dark: true, highContrast: true }));
		hostColorSchemeService.highContrast = false;
		results.push(themeConfiguration.isPreferredColorSchemeChange({ dark: false, highContrast: true }));

		await configurationService.setUserConfiguration(ThemeSettings.DETECT_COLOR_SCHEME, true);
		hostColorSchemeService.dark = true;
		results.push(themeConfiguration.isPreferredColorSchemeChange({ dark: false, highContrast: false }));

		assert.deepStrictEqual(results, [false, true, true, true, true]);
	});
});
