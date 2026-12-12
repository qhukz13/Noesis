/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Noesis: setting that chooses between starting the local Agent Host process
// when the window opens (upstream prewarm) and starting it on first use of
// chat or agent sessions. See docs/noesis/research/PERFORMANCE_SETTINGS.md.

import { localize } from '../../../../nls.js';
import { ConfigurationScope, Extensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { Registry } from '../../../../platform/registry/common/platform.js';

export const NoesisAgentHostPrewarmSettingId = 'noesis.performance.agentHostPrewarm';

/** Whether the setting asks for the Agent Host to start with the window (upstream behaviour). */
export function isNoesisAgentHostPrewarmEnabled(configurationService: IConfigurationService): boolean {
	return configurationService.getValue<boolean>(NoesisAgentHostPrewarmSettingId) === true;
}

/**
 * Whether this window starts the Agent Host when it opens. The Agents window
 * exists to show agent sessions, so opening it is first use and it keeps the
 * upstream prewarm; editor windows follow the setting.
 */
export function shouldPrewarmNoesisAgentHost(configurationService: IConfigurationService, isSessionsWindow: boolean): boolean {
	return isSessionsWindow || isNoesisAgentHostPrewarmEnabled(configurationService);
}

Registry.as<IConfigurationRegistry>(Extensions.Configuration).registerConfiguration({
	id: 'noesisPerformance',
	order: 1000,
	title: localize('noesisPerformanceConfigurationTitle', "Noesis Performance"),
	type: 'object',
	properties: {
		[NoesisAgentHostPrewarmSettingId]: {
			type: 'boolean',
			default: false,
			scope: ConfigurationScope.APPLICATION,
			description: localize('noesis.performance.agentHostPrewarm', "Start the Agent Host process when the window opens. When off, it starts the first time chat or agent sessions are used. Uses about 200 MB more memory when on."),
		},
	},
});
