/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { EXPLAIN_PROVIDER_SETTINGS, ExplainSettingDefaults, ExplainSettings } from '../common/explain.js';
import { IExplainProviderRegistry } from '../common/explainProvider.js';
import { ExplainProviderRegistry } from '../common/explainProviderRegistry.js';

// "Explain with Noesis" (v0.2). This contract task registers only the settings
// and the in-memory provider registry. IExplainService (V2-02), providers
// (V2-03) and commands/UI (V2-04) register themselves in their own tasks; no
// unimplemented service is registered here.

registerSingleton(IExplainProviderRegistry, ExplainProviderRegistry, InstantiationType.Delayed);

// Application scope throughout: workspace settings must never choose the
// provider, endpoint or response file that the workspace's own source goes to.
Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'noesisExplain',
	order: 1000,
	title: localize('noesisExplain.title', "Noesis Explain"),
	type: 'object',
	properties: {
		[ExplainSettings.provider]: {
			type: 'string',
			enum: [...EXPLAIN_PROVIDER_SETTINGS],
			enumDescriptions: [
				localize('noesisExplain.provider.none', "Explanations are disabled; no source is sent anywhere."),
				localize('noesisExplain.provider.openaiCompatible', "An OpenAI-compatible chat completions endpoint. Remote (non-loopback) endpoints require explicit consent before any source is sent."),
				localize('noesisExplain.provider.fixture', "Return a fixed response file. For deterministic testing; sends nothing."),
			],
			default: ExplainSettingDefaults.provider,
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesisExplain.provider', "Model provider used by Explain with Noesis."),
		},
		[ExplainSettings.openaiCompatibleBaseUrl]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesisExplain.baseUrl', "Base URL of the OpenAI-compatible endpoint, for example http://127.0.0.1:11434/v1. The API key is stored in secret storage, never in settings."),
		},
		[ExplainSettings.openaiCompatibleModel]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesisExplain.model', "Model name requested from the OpenAI-compatible endpoint."),
		},
		[ExplainSettings.fixtureResponseFile]: {
			type: 'string',
			default: '',
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesisExplain.fixtureResponseFile', "Absolute path of the file whose content the fixture provider returns."),
		},
		[ExplainSettings.maxContextBytes]: {
			type: 'integer',
			default: ExplainSettingDefaults.maxContextBytes,
			minimum: ExplainSettingDefaults.minContextBytes,
			maximum: ExplainSettingDefaults.maxContextBytesCeiling,
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesisExplain.maxContextBytes', "Upper bound, in bytes, for workspace text disclosed to the provider per explanation."),
		},
		[ExplainSettings.requestTimeoutMs]: {
			type: 'integer',
			default: ExplainSettingDefaults.requestTimeoutMs,
			minimum: ExplainSettingDefaults.minRequestTimeoutMs,
			maximum: ExplainSettingDefaults.maxRequestTimeoutMs,
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesisExplain.requestTimeoutMs', "Provider request timeout in milliseconds."),
		},
	},
});
