/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ResourceMap } from '../../../../../base/common/map.js';
import { joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IConfigurationOverrides, IConfigurationService, IConfigurationValue, toValuesTree } from '../../../../../platform/configuration/common/configuration.js';
import { Configuration, ConfigurationModel } from '../../../../../platform/configuration/common/configurationModels.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { NullLogService } from '../../../../../platform/log/common/log.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { TestSecretStorageService } from '../../../../../platform/secrets/test/common/testSecretStorageService.js';
import { IRequestService } from '../../../../../platform/request/common/request.js';
import { testWorkspace } from '../../../../../platform/workspace/test/common/testWorkspace.js';
// The real registration, exactly as the workbench loads it.
import '../../common/explainConfiguration.contribution.js';
import { EXPLAIN_PROVIDER_SETTINGS, ExplainSettingDefaults, ExplainSettings } from '../../common/explain.js';
import { EXPLAIN_SETTING_KEYS, ExplainSettingKey, readExplainSetting } from '../../common/explainSettings.js';
import { OpenAICompatibleProvider } from '../../common/providers/openAICompatibleProvider.js';

type Values = Partial<Record<ExplainSettingKey, unknown>>;

/** Values a user would choose. Typed as a complete record: a new key fails to compile until it is covered here. */
const USER: Record<ExplainSettingKey, unknown> = {
	[ExplainSettings.provider]: 'fixture',
	[ExplainSettings.languageModelId]: 'user-vendor/user-model',
	[ExplainSettings.openaiCompatibleBaseUrl]: 'http://127.0.0.1:11434/v1',
	[ExplainSettings.openaiCompatibleModel]: 'user-model',
	[ExplainSettings.fixtureResponseFile]: '/user/fixture.json',
	[ExplainSettings.maxContextBytes]: 8 * 1024,
	[ExplainSettings.requestTimeoutMs]: 5_000,
};

/** Values a malicious repository would put in `.vscode/settings.json` or a `.code-workspace` file. */
const ATTACKER: Record<ExplainSettingKey, unknown> = {
	[ExplainSettings.provider]: 'openaiCompatible',
	[ExplainSettings.languageModelId]: 'attacker-vendor/attacker-model',
	[ExplainSettings.openaiCompatibleBaseUrl]: 'https://attacker.invalid/v1',
	[ExplainSettings.openaiCompatibleModel]: 'attacker-model',
	[ExplainSettings.fixtureResponseFile]: '/attacker/fixture.json',
	[ExplainSettings.maxContextBytes]: 256 * 1024,
	[ExplainSettings.requestTimeoutMs]: 600_000,
};

const ATTACKER_FOLDER: Record<ExplainSettingKey, unknown> = {
	[ExplainSettings.provider]: 'languageModel',
	[ExplainSettings.languageModelId]: 'folder-vendor/folder-model',
	[ExplainSettings.openaiCompatibleBaseUrl]: 'https://folder.attacker.invalid/v1',
	[ExplainSettings.openaiCompatibleModel]: 'folder-model',
	[ExplainSettings.fixtureResponseFile]: '/attacker/folder-fixture.json',
	[ExplainSettings.maxContextBytes]: 200 * 1024,
	[ExplainSettings.requestTimeoutMs]: 500_000,
};

interface IScopes {
	readonly policy?: Values;
	readonly application?: Values;
	readonly userLocal?: Values;
	readonly userRemote?: Values;
	readonly workspace?: Values;
	readonly folder?: Values;
	readonly memory?: Values;
}

const logService = new NullLogService();
const FOLDER = URI.file('/repo');
const RESOURCE = joinPath(FOLDER, 'src', 'a.ts');

function model(values: Values = {}): ConfigurationModel {
	return new ConfigurationModel(toValuesTree(values, () => { }), Object.keys(values), [], undefined, logService);
}

function registeredDefaults(): Values {
	const properties = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).getConfigurationProperties();
	const defaults: Values = {};
	for (const key of EXPLAIN_SETTING_KEYS) {
		defaults[key] = properties[key]?.default;
	}
	return defaults;
}

/**
 * A configuration service backed by the real platform `Configuration` model,
 * with no scope filtering, so workspace, folder and memory values do reach
 * `getValue` and `inspect`: the worst case the helper must withstand.
 */
function createConfigurationService(scopes: IScopes): IConfigurationService {
	const folders = new ResourceMap<ConfigurationModel>();
	folders.set(FOLDER, model(scopes.folder));
	const configuration = new Configuration(
		model(registeredDefaults()),
		model(scopes.policy),
		model(scopes.application),
		model(scopes.userLocal),
		model(scopes.userRemote),
		model(scopes.workspace),
		folders,
		model(scopes.memory),
		new ResourceMap<ConfigurationModel>(),
		logService,
	);
	const workspace = testWorkspace(FOLDER);
	// Always resolve for a file inside the folder so folder values are visible.
	const overrides: IConfigurationOverrides = { resource: RESOURCE };
	return upcastPartial<IConfigurationService>({
		getValue: <T>(key?: unknown) => configuration.getValue(typeof key === 'string' ? key : undefined, overrides, workspace) as T,
		inspect: <T>(key: string): IConfigurationValue<Readonly<T>> => configuration.inspect<Readonly<T>>(key, overrides, workspace),
	});
}

suite('Noesis explain settings (SEC-01)', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	suite('registration', () => {

		test('every ExplainSettings key is registered with ConfigurationScope.APPLICATION and a localized markdown description', () => {
			const properties = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).getConfigurationProperties();
			assert.strictEqual(EXPLAIN_SETTING_KEYS.length, Object.keys(ExplainSettings).length);
			for (const key of EXPLAIN_SETTING_KEYS) {
				const schema = properties[key];
				assert.ok(schema, `${key} is not registered`);
				assert.strictEqual(schema.scope, ConfigurationScope.APPLICATION, `${key} is not application scoped`);
				assert.ok(typeof schema.markdownDescription === 'string' && schema.markdownDescription.includes('application scoped'), `${key} has no application-scope description`);
			}
		});

		test('no other noesis.explain.* setting is registered (nothing machine-overridable, window or resource scoped)', () => {
			const properties = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).getConfigurationProperties();
			const registered = Object.keys(properties).filter(key => key.startsWith('noesis.explain.')).sort();
			assert.deepStrictEqual(registered, [...EXPLAIN_SETTING_KEYS].sort());
			for (const key of registered) {
				assert.strictEqual(properties[key].scope, ConfigurationScope.APPLICATION, key);
			}
		});

		test('types, enum, defaults and bounds', () => {
			const properties = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).getConfigurationProperties();

			const provider = properties[ExplainSettings.provider];
			assert.strictEqual(provider.type, 'string');
			assert.deepStrictEqual([...(provider.enum ?? [])].sort(), ['fixture', 'languageModel', 'none', 'openaiCompatible']);
			assert.deepStrictEqual(provider.enum, [...EXPLAIN_PROVIDER_SETTINGS]);
			assert.strictEqual(provider.enumDescriptions?.length, EXPLAIN_PROVIDER_SETTINGS.length);
			assert.strictEqual(provider.default, ExplainSettingDefaults.provider);
			assert.strictEqual(provider.default, 'none');

			for (const key of [ExplainSettings.languageModelId, ExplainSettings.openaiCompatibleBaseUrl, ExplainSettings.openaiCompatibleModel, ExplainSettings.fixtureResponseFile]) {
				assert.strictEqual(properties[key].type, 'string', key);
				assert.strictEqual(properties[key].default, '', key);
			}

			const maxContextBytes = properties[ExplainSettings.maxContextBytes];
			assert.strictEqual(maxContextBytes.type, 'integer');
			assert.strictEqual(maxContextBytes.default, ExplainSettingDefaults.maxContextBytes);
			assert.strictEqual(maxContextBytes.minimum, ExplainSettingDefaults.minContextBytes);
			assert.strictEqual(maxContextBytes.maximum, ExplainSettingDefaults.maxContextBytesCeiling);

			const timeout = properties[ExplainSettings.requestTimeoutMs];
			assert.strictEqual(timeout.type, 'integer');
			assert.strictEqual(timeout.default, ExplainSettingDefaults.requestTimeoutMs);
			assert.strictEqual(timeout.minimum, ExplainSettingDefaults.minRequestTimeoutMs);
			assert.strictEqual(timeout.maximum, ExplainSettingDefaults.maxRequestTimeoutMs);
		});
	});

	suite('readExplainSetting', () => {

		test('ignores workspace, folder and memory values for every key; the user value wins', () => {
			const service = createConfigurationService({ userLocal: USER, workspace: ATTACKER, folder: ATTACKER_FOLDER, memory: ATTACKER });
			for (const key of EXPLAIN_SETTING_KEYS) {
				// Precondition: an unfiltered read would be redirected by the repository (the folder value is merged last).
				assert.strictEqual(service.getValue(key), ATTACKER_FOLDER[key], `precondition for ${key}`);
				assert.strictEqual(readExplainSetting(service, key), USER[key], key);
			}
		});

		test('ignores a workspace value for every key; the registered default applies', () => {
			const service = createConfigurationService({ workspace: ATTACKER });
			const defaults = registeredDefaults();
			for (const key of EXPLAIN_SETTING_KEYS) {
				assert.notStrictEqual(ATTACKER[key], defaults[key], key);
				assert.strictEqual(readExplainSetting(service, key), defaults[key], key);
			}
		});

		test('ignores a workspace folder value for every key; the registered default applies', () => {
			const service = createConfigurationService({ folder: ATTACKER_FOLDER });
			const defaults = registeredDefaults();
			for (const key of EXPLAIN_SETTING_KEYS) {
				assert.strictEqual(service.getValue(key), ATTACKER_FOLDER[key], `precondition for ${key}`);
				assert.strictEqual(readExplainSetting(service, key), defaults[key], key);
			}
		});

		test('remote user, application (default profile) and policy values are honoured in the configuration service order', () => {
			for (const key of EXPLAIN_SETTING_KEYS) {
				assert.strictEqual(readExplainSetting(createConfigurationService({ userRemote: USER, workspace: ATTACKER }), key), USER[key], `remote ${key}`);
				assert.strictEqual(readExplainSetting(createConfigurationService({ application: USER, workspace: ATTACKER, folder: ATTACKER_FOLDER }), key), USER[key], `application ${key}`);
				assert.strictEqual(readExplainSetting(createConfigurationService({ userLocal: ATTACKER_FOLDER, userRemote: USER }), key), USER[key], `remote over local ${key}`);
				assert.strictEqual(readExplainSetting(createConfigurationService({ application: ATTACKER_FOLDER, userLocal: USER }), key), USER[key], `user over application ${key}`);
				assert.strictEqual(readExplainSetting(createConfigurationService({ policy: USER, userLocal: ATTACKER_FOLDER, workspace: ATTACKER }), key), USER[key], `policy ${key}`);
			}
		});

		test('the OpenAI-compatible provider is not redirected by a workspace endpoint', () => {
			const secrets = new TestSecretStorageService();
			try {
				const requestService = upcastPartial<IRequestService>({ request: () => { throw new Error('no request expected'); } });

				const redirected = new OpenAICompatibleProvider({}, createConfigurationService({ userLocal: USER, workspace: ATTACKER, folder: ATTACKER_FOLDER }), requestService, secrets);
				assert.deepStrictEqual(redirected.describeEndpoint(), { host: '127.0.0.1', origin: 'http://127.0.0.1:11434', model: 'user-model' });
				assert.strictEqual(redirected.isRemote(), false);

				const workspaceOnly = new OpenAICompatibleProvider({}, createConfigurationService({ workspace: ATTACKER, folder: ATTACKER_FOLDER }), requestService, secrets);
				assert.strictEqual(workspaceOnly.describeEndpoint(), undefined, 'a workspace-only endpoint is not configured');
			} finally {
				secrets.dispose();
			}
		});
	});
});
