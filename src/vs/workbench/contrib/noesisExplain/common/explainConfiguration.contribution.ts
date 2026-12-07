/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Settings schema of "Explain with Noesis" (SEC-01).
 *
 * Every `noesis.explain.*` key is registered with
 * `ConfigurationScope.APPLICATION`: it can only be set in the default
 * profile's user settings (or by policy). A repository's
 * `.vscode/settings.json`, a `.code-workspace` file or a folder setting cannot
 * choose the provider, endpoint, model, fixture file or limits, i.e. cannot
 * decide where its own source is sent. Readers additionally go through
 * `readExplainSetting` (explainSettings.ts), which ignores workspace and
 * folder values even if a key were ever registered with another scope.
 */

import { localize } from '../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationNode, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { EXPLAIN_PROVIDER_SETTINGS, ExplainSettingDefaults, ExplainSettings } from './explain.js';

const scopeNote = localize('noesisExplain.applicationScoped', "This setting is application scoped: it is read only from your user settings (default profile) or policy; workspace and folder settings are ignored.");
const consentNote = localize('noesisExplain.remoteConsent', "Sending context to a remote (non-loopback) endpoint always requires your consent.");

export const explainConfigurationNode: IConfigurationNode = {
	id: 'noesisExplain',
	order: 200,
	title: localize('noesisExplain.configurationTitle', "Noesis Explain"),
	type: 'object',
	properties: {
		[ExplainSettings.provider]: {
			type: 'string',
			enum: [...EXPLAIN_PROVIDER_SETTINGS],
			enumDescriptions: [
				localize('noesisExplain.provider.none', "Explain is disabled."),
				localize('noesisExplain.provider.openaiCompatible', "An OpenAI-compatible chat completions endpoint (`#noesis.explain.openaiCompatible.baseUrl#`)."),
				localize('noesisExplain.provider.fixture', "A deterministic response file for tests and demos (`#noesis.explain.fixture.responseFile#`); no network."),
				localize('noesisExplain.provider.languageModel', "A native language model (`#noesis.explain.languageModel.id#`)."),
			],
			default: ExplainSettingDefaults.provider,
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.provider', "The provider that generates explanations. {0} {1}", scopeNote, consentNote),
		},
		[ExplainSettings.languageModelId]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.languageModelId', "Identifier of the native language model used by the `languageModel` provider. {0} {1}", scopeNote, consentNote),
		},
		[ExplainSettings.openaiCompatibleBaseUrl]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.openaiCompatibleBaseUrl', "Base URL of the OpenAI-compatible endpoint, for example `http://127.0.0.1:11434/v1`. Only `http` and `https` are accepted; the API key (stored in secret storage, never in settings) is sent only over `https` or to a loopback host. {0} {1}", scopeNote, consentNote),
		},
		[ExplainSettings.openaiCompatibleModel]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.openaiCompatibleModel', "Model name sent to the OpenAI-compatible endpoint. {0} {1}", scopeNote, consentNote),
		},
		[ExplainSettings.fixtureResponseFile]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.fixtureResponseFile', "Path of a file whose content the `fixture` provider returns verbatim (tests and demos). A relative path is resolved against the first workspace folder. {0}", scopeNote),
		},
		[ExplainSettings.maxContextBytes]: {
			type: 'integer',
			default: ExplainSettingDefaults.maxContextBytes,
			minimum: ExplainSettingDefaults.minContextBytes,
			maximum: ExplainSettingDefaults.maxContextBytesCeiling,
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.maxContextBytes', "Upper bound, in UTF-8 bytes, of the source context disclosed to the provider, across all depths. {0} {1}", scopeNote, consentNote),
		},
		[ExplainSettings.requestTimeoutMs]: {
			type: 'integer',
			default: ExplainSettingDefaults.requestTimeoutMs,
			minimum: ExplainSettingDefaults.minRequestTimeoutMs,
			maximum: ExplainSettingDefaults.maxRequestTimeoutMs,
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('noesisExplain.requestTimeoutMs', "Provider request timeout in milliseconds. {0}", scopeNote),
		},
	},
};

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration(explainConfigurationNode);
