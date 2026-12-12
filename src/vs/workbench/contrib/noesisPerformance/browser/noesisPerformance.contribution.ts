/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../nls.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { CopilotActivationDefault, CopilotActivationModes, CopilotActivationSettingId } from '../common/noesisPerformance.js';
import { CopilotActivationContribution } from './copilotActivation.js';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'noesisPerformance',
	order: 210,
	title: localize('noesisPerformance.configurationTitle', "Noesis Performance"),
	type: 'object',
	properties: {
		[CopilotActivationSettingId]: {
			type: 'string',
			enum: [...CopilotActivationModes],
			enumDescriptions: [
				localize('noesisPerformance.copilotActivation.onFirstUse', "Activate GitHub Copilot Chat on first use: opening chat (view, editor, quick or inline chat) or the sessions view, a language model request or listing, a Copilot command, the first edit when you are signed in to GitHub, or a GitHub sign-in."),
				localize('noesisPerformance.copilotActivation.startup', "Activate GitHub Copilot Chat when startup has finished, even if it is not used."),
			],
			default: CopilotActivationDefault,
			scope: ConfigurationScope.WINDOW,
			markdownDescription: localize('noesisPerformance.copilotActivation', "Controls when the built-in GitHub Copilot Chat extension is activated. Activating it on first use saves extension host memory and CPU in windows that do not use Copilot; the first chat or inline suggestion after opening a window then waits for Copilot to activate. No AI feature is disabled."),
		},
	},
});

registerWorkbenchContribution2(CopilotActivationContribution.ID, CopilotActivationContribution, WorkbenchPhase.AfterRestored);
