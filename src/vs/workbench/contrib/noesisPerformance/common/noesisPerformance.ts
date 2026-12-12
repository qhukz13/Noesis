/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Noesis performance settings (PERF-07).
 *
 * `noesis.performance.copilotActivation` decides when the built-in Copilot Chat
 * extension (`product.defaultChatAgent.chatExtensionId`) is activated. Its
 * `onStartupFinished` activation event was removed from
 * `extensions/copilot/package.json`; `CopilotActivationContribution` restores
 * startup activation for `startup` and activates on the first real use for
 * `onFirstUse`. See docs/noesis/research/PERFORMANCE_SETTINGS.md.
 */

export const CopilotActivationSettingId = 'noesis.performance.copilotActivation';

export const enum CopilotActivationMode {
	/** Activate on the first chat, sessions, language model, command, inline suggestion or sign-in use. */
	OnFirstUse = 'onFirstUse',
	/** Activate when startup finished, as before PERF-07. */
	Startup = 'startup',
}

export const CopilotActivationModes: readonly CopilotActivationMode[] = [CopilotActivationMode.OnFirstUse, CopilotActivationMode.Startup];

export const CopilotActivationDefault = CopilotActivationMode.OnFirstUse;

/** What caused the contribution to request activation; recorded as the activation reason. */
export const enum CopilotActivationTrigger {
	Startup = 'startup',
	SettingChanged = 'settingChanged',
	ChatWidget = 'chatWidget',
	ChatView = 'chatView',
	SessionsView = 'sessionsView',
	Edit = 'edit',
	SignIn = 'signIn',
}

export function readCopilotActivationMode(value: unknown): CopilotActivationMode {
	return value === CopilotActivationMode.Startup ? CopilotActivationMode.Startup : CopilotActivationMode.OnFirstUse;
}
