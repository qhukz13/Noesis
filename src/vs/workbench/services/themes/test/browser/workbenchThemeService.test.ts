/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { mainWindow } from '../../../../../base/browser/window.js';
import { timeout } from '../../../../../base/common/async.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { isWeb } from '../../../../../base/common/platform.js';
import { URI } from '../../../../../base/common/uri.js';
import { mock } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IConfigurationOverrides, IConfigurationValue } from '../../../../../platform/configuration/common/configuration.js';
import { Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IExtensionResourceLoaderService } from '../../../../../platform/extensionResourceLoader/common/extensionResourceLoader.js';
import { ExtensionIdentifier, IExtensionDescription, TargetPlatform } from '../../../../../platform/extensions/common/extensions.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { NullLogService } from '../../../../../platform/log/common/log.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { InMemoryStorageService } from '../../../../../platform/storage/common/storage.js';
import { NullTelemetryService } from '../../../../../platform/telemetry/common/telemetryUtils.js';
import { ISizeService } from '../../../../../platform/theme/common/sizeService.js';
import { ILanguageService } from '../../../../../editor/common/languages/language.js';
import { IBrowserWorkbenchEnvironmentService } from '../../../environment/browser/environmentService.js';
import { ExtensionMessageCollector, ExtensionsRegistry } from '../../../extensions/common/extensionsRegistry.js';
import { IExtensionService } from '../../../extensions/common/extensions.js';
import { IHostService } from '../../../host/browser/host.js';
import { IWorkbenchLayoutService } from '../../../layout/browser/layoutService.js';
import { IUserDataInitializationService } from '../../../userData/browser/userDataInit.js';
import { WorkbenchThemeService } from '../../browser/workbenchThemeService.js';
import { IHostColorSchemeService } from '../../common/hostColorSchemeService.js';
import { IThemeExtensionPoint, ThemeSettings } from '../../common/workbenchThemeService.js';

/** Settings with registry defaults and recorded writes, so tests can check that nothing is persisted. */
class ThemeTestConfigurationService extends TestConfigurationService {
	readonly writes: { key: string; value: unknown }[] = [];

	private static defaultValue(key: string): unknown {
		return Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).getConfigurationProperties()[key]?.default;
	}

	override getValue<T>(arg1?: string | IConfigurationOverrides, arg2?: IConfigurationOverrides): T | undefined {
		const value = super.getValue<T>(arg1, arg2);
		return typeof arg1 === 'string' && value === undefined ? ThemeTestConfigurationService.defaultValue(arg1) as T : value;
	}

	override inspect<T>(key: string): IConfigurationValue<T> {
		const userValue = super.getValue<T>(key);
		const defaultValue = ThemeTestConfigurationService.defaultValue(key) as T | undefined;
		return { value: userValue ?? defaultValue, defaultValue, default: { value: defaultValue }, userValue, userLocalValue: userValue };
	}

	/** The value stored in user settings, without defaults. */
	userValue(key: string): unknown {
		return super.getValue(key);
	}

	override async updateValue(key: string, value: unknown): Promise<void> {
		this.writes.push({ key, value });
		await this.setUserConfiguration(key, value);
	}
}

class TestHostColorSchemeService implements IHostColorSchemeService {
	declare readonly _serviceBrand: undefined;
	readonly onDidChangeColorSchemeEmitter = new Emitter<void>();
	readonly onDidChangeColorScheme = this.onDidChangeColorSchemeEmitter.event;
	dark = false;
	highContrast = false;
}

interface ITestTheme {
	readonly extension: string;
	readonly id: string;
	readonly uiTheme: 'vs' | 'vs-dark';
}

const NOESIS_DARK: ITestTheme = { extension: 'theme-noesis', id: 'Noesis Dark', uiTheme: 'vs-dark' };
const DARK_2026: ITestTheme = { extension: 'theme-defaults', id: 'Dark 2026', uiTheme: 'vs-dark' };
const LIGHT_2026: ITestTheme = { extension: 'theme-defaults-light', id: 'Light 2026', uiTheme: 'vs' };
const CUSTOM_DARK: ITestTheme = { extension: 'custom-theme', id: 'Custom Dark', uiTheme: 'vs-dark' };

function colorThemesExtensionPoint() {
	return ExtensionsRegistry.getExtensionPoints().find(point => point.name === 'themes')!;
}

/** Simulates installed (enabled) theme extensions. Calling it again with fewer themes disables the rest. */
function setInstalledThemes(themes: ITestTheme[]): void {
	colorThemesExtensionPoint().acceptUsers(themes.map(theme => {
		const description: IExtensionDescription = {
			identifier: new ExtensionIdentifier(`vscode.${theme.extension}`),
			name: theme.extension,
			publisher: 'vscode',
			version: '1.0.0',
			engines: { vscode: '*' },
			targetPlatform: TargetPlatform.UNDEFINED,
			isBuiltin: true,
			isUserBuiltin: false,
			isUnderDevelopment: false,
			preRelease: false,
			extensionLocation: URI.file(`/extensions/${theme.extension}`),
		};
		const value: IThemeExtensionPoint[] = [{ id: theme.id, label: theme.id, uiTheme: theme.uiTheme, path: './theme.json', _watch: false }];
		return { description, value, collector: new ExtensionMessageCollector(message => assert.fail(message.message), description, 'themes') };
	}));
}

suite('WorkbenchThemeService: Noesis default dark theme', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();
	let headElements: Set<Element>;

	setup(() => {
		headElements = new Set(mainWindow.document.head.children);
	});

	teardown(() => {
		// runs after the suite store disposed the service
		colorThemesExtensionPoint().acceptUsers([]);
		for (const element of [...mainWindow.document.head.children]) {
			if (!headElements.has(element)) {
				element.remove();
			}
		}
	});

	async function createService(themes: ITestTheme[], userSettings: Record<string, unknown>, host = new TestHostColorSchemeService()) {
		setInstalledThemes(themes);
		const configurationService = new ThemeTestConfigurationService(userSettings);
		store.add(configurationService.onDidChangeConfigurationEmitter);
		store.add(host.onDidChangeColorSchemeEmitter);
		const resources = new class extends mock<IExtensionResourceLoaderService>() {
			override async readExtensionResource(uri: URI): Promise<string> {
				const type = uri.path.includes('light') ? 'light' : 'dark';
				return JSON.stringify({ type, colors: { 'editor.background': type === 'light' ? '#FFFFFF' : '#111215' } });
			}
		}();
		const service = store.add(new WorkbenchThemeService(
			new class extends mock<IExtensionService>() { override whenInstalledExtensionsRegistered() { return Promise.resolve(true); } }(),
			store.add(new InMemoryStorageService()),
			configurationService,
			NullTelemetryService,
			new class extends mock<IBrowserWorkbenchEnvironmentService>() { override readonly isExtensionDevelopment = false; override readonly isSessionsWindow = false; }(),
			new class extends mock<IFileService>() { }(),
			resources,
			new class extends mock<IWorkbenchLayoutService>() { override readonly mainContainer = mainWindow.document.createElement('div'); }(),
			new NullLogService(),
			host,
			new class extends mock<IUserDataInitializationService>() { override async whenInitializationFinished() { } }(),
			new class extends mock<ILanguageService>() { override readonly onDidChange = Event.None; }(),
			new class extends mock<INotificationService>() { }(),
			new class extends mock<IHostService>() { override async hadLastFocus() { return false; } }(),
			new class extends mock<ISizeService>() { override readonly onDidChangeSizes = Event.None; override getSize() { return undefined; } }(),
		));
		return { service, configurationService, host };
	}

	/** Waits until the active color theme has the given settings id (or gives up), then lets pending work settle. */
	async function activeTheme(service: WorkbenchThemeService, settingsId: string): Promise<string> {
		for (let i = 0; i < 200 && service.getColorTheme().settingsId !== settingsId; i++) {
			await timeout(5);
		}
		await timeout(10);
		return service.getColorTheme().settingsId;
	}

	test('no setting: Noesis Dark is the active dark theme', async () => {
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: false });
		const expected = isWeb ? 'Light 2026' : 'Noesis Dark';
		assert.deepStrictEqual({ active: await activeTheme(service, expected), writes: configurationService.writes }, { active: expected, writes: [] });
	});

	test('no setting with a dark OS scheme: preferred dark default is Noesis Dark', async () => {
		const host = new TestHostColorSchemeService();
		host.dark = true;
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: true }, host);
		assert.deepStrictEqual({ active: await activeTheme(service, 'Noesis Dark'), writes: configurationService.writes }, { active: 'Noesis Dark', writes: [] });
	});

	test('explicit setting: Dark 2026 stays active and stored', async () => {
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: false, [ThemeSettings.COLOR_THEME]: 'Dark 2026' });
		assert.deepStrictEqual(
			{ active: await activeTheme(service, 'Dark 2026'), stored: configurationService.userValue(ThemeSettings.COLOR_THEME), writes: configurationService.writes },
			{ active: 'Dark 2026', stored: 'Dark 2026', writes: [] }
		);
	});

	test('explicit legacy setting: resolved for display, the stored value is not rewritten after initialization', async () => {
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026], {
			[ThemeSettings.DETECT_COLOR_SCHEME]: false,
			[ThemeSettings.COLOR_THEME]: 'VS Code Dark',
			[ThemeSettings.PREFERRED_DARK_THEME]: 'Experimental Dark',
		});
		assert.deepStrictEqual(
			{
				active: await activeTheme(service, 'Dark 2026'),
				stored: configurationService.userValue(ThemeSettings.COLOR_THEME),
				storedPreferredDark: configurationService.userValue(ThemeSettings.PREFERRED_DARK_THEME),
				writes: configurationService.writes,
			},
			{ active: 'Dark 2026', stored: 'VS Code Dark', storedPreferredDark: 'Experimental Dark', writes: [] }
		);
	});

	test('fallback at startup: Dark 2026 when Noesis Dark is unavailable, without writing settings', async () => {
		const host = new TestHostColorSchemeService();
		host.dark = true;
		const { service, configurationService } = await createService([DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: true }, host);
		assert.deepStrictEqual({ active: await activeTheme(service, 'Dark 2026'), writes: configurationService.writes }, { active: 'Dark 2026', writes: [] });
	});

	test('fallback when Noesis Dark is disabled while active, and back when it is enabled again', async () => {
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: false, [ThemeSettings.COLOR_THEME]: 'Noesis Dark' });
		const before = await activeTheme(service, 'Noesis Dark');
		setInstalledThemes([DARK_2026, LIGHT_2026]);
		const disabled = await activeTheme(service, 'Dark 2026');
		setInstalledThemes([NOESIS_DARK, DARK_2026, LIGHT_2026]);
		const enabled = await activeTheme(service, 'Noesis Dark');
		assert.deepStrictEqual(
			{ before, disabled, enabled, stored: configurationService.userValue(ThemeSettings.COLOR_THEME), writes: configurationService.writes },
			{ before: 'Noesis Dark', disabled: 'Dark 2026', enabled: 'Noesis Dark', stored: 'Noesis Dark', writes: [] }
		);
	});

	test('an explicitly chosen theme that disappears is not overwritten and is restored when available again', async () => {
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026, CUSTOM_DARK], { [ThemeSettings.DETECT_COLOR_SCHEME]: false, [ThemeSettings.COLOR_THEME]: 'Custom Dark' });
		const before = await activeTheme(service, 'Custom Dark');
		setInstalledThemes([NOESIS_DARK, DARK_2026, LIGHT_2026]);
		const removed = await activeTheme(service, 'Noesis Dark');
		const storedWhileRemoved = configurationService.userValue(ThemeSettings.COLOR_THEME);
		setInstalledThemes([NOESIS_DARK, DARK_2026, LIGHT_2026, CUSTOM_DARK]);
		const restored = await activeTheme(service, 'Custom Dark');
		assert.deepStrictEqual(
			{ before, removed, storedWhileRemoved, restored, writes: configurationService.writes },
			{ before: 'Custom Dark', removed: 'Noesis Dark', storedWhileRemoved: 'Custom Dark', restored: 'Custom Dark', writes: [] }
		);
	});

	test('an explicit preferred dark theme that disappears is not overwritten', async () => {
		const host = new TestHostColorSchemeService();
		host.dark = true;
		const { service, configurationService } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026, CUSTOM_DARK], { [ThemeSettings.DETECT_COLOR_SCHEME]: true, [ThemeSettings.PREFERRED_DARK_THEME]: 'Custom Dark' }, host);
		const before = await activeTheme(service, 'Custom Dark');
		setInstalledThemes([NOESIS_DARK, DARK_2026, LIGHT_2026]);
		const removed = await activeTheme(service, 'Noesis Dark');
		assert.deepStrictEqual(
			{ before, removed, stored: configurationService.userValue(ThemeSettings.PREFERRED_DARK_THEME), writes: configurationService.writes },
			{ before: 'Custom Dark', removed: 'Noesis Dark', stored: 'Custom Dark', writes: [] }
		);
	});

	test('OS switches to dark while Noesis Dark is unavailable: Light 2026 is replaced by Dark 2026', async () => {
		const { service, configurationService, host } = await createService([DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: true });
		const light = await activeTheme(service, 'Light 2026');
		host.dark = true;
		host.onDidChangeColorSchemeEmitter.fire();
		const dark = await activeTheme(service, 'Dark 2026');
		host.dark = false;
		host.onDidChangeColorSchemeEmitter.fire();
		const lightAgain = await activeTheme(service, 'Light 2026');
		assert.deepStrictEqual({ light, dark, lightAgain, writes: configurationService.writes }, { light: 'Light 2026', dark: 'Dark 2026', lightAgain: 'Light 2026', writes: [] });
	});

	test('OS switches to dark with Noesis Dark available: Noesis Dark becomes active', async () => {
		const { service, configurationService, host } = await createService([NOESIS_DARK, DARK_2026, LIGHT_2026], { [ThemeSettings.DETECT_COLOR_SCHEME]: true });
		const light = await activeTheme(service, 'Light 2026');
		host.dark = true;
		host.onDidChangeColorSchemeEmitter.fire();
		const dark = await activeTheme(service, 'Noesis Dark');
		assert.deepStrictEqual({ light, dark, writes: configurationService.writes }, { light: 'Light 2026', dark: 'Noesis Dark', writes: [] });
	});
});
