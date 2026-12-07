/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * The only way Explain reads a `noesis.explain.*` setting (SEC-01).
 *
 * Every key is registered with `ConfigurationScope.APPLICATION`
 * (explainConfiguration.contribution.ts), so the configuration service already
 * ignores workspace and folder values for registered keys. This helper is
 * defense in depth: it never consults `workspaceValue`,
 * `workspaceFolderValue` or `memoryValue`, so even an unregistered key, a
 * scope regression or a configuration service that does not filter scopes
 * cannot let a repository's `.vscode/settings.json` or `.code-workspace`
 * redirect Explain (provider, endpoint, model, fixture file, limits).
 */

import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ExplainSettings } from './explain.js';

/** A `noesis.explain.*` setting key. */
export type ExplainSettingKey = typeof ExplainSettings[keyof typeof ExplainSettings];

/** Every Explain setting key; used by the registration and its tests. */
export const EXPLAIN_SETTING_KEYS: readonly ExplainSettingKey[] = Object.freeze(Object.values(ExplainSettings));

/**
 * Returns the value of an Explain setting from the user-controlled scopes
 * only, with the configuration service's own precedence among them: policy,
 * then user (local merged with remote), then the application (default
 * profile) settings, then the registered default. Workspace, workspace folder
 * and in-memory values are ignored. The result is `unknown`: callers
 * validate type and bounds.
 */
export function readExplainSetting(configurationService: IConfigurationService, key: ExplainSettingKey): unknown {
	const inspected = configurationService.inspect<unknown>(key);
	return inspected.policyValue
		?? inspected.userRemoteValue
		?? inspected.userLocalValue
		?? inspected.userValue
		?? inspected.applicationValue
		?? inspected.defaultValue;
}
