/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IExplainProviderRegistry } from '../common/explainProvider.js';
import { ExplainProviderRegistry } from '../common/explainProviderRegistry.js';
import './ui/explainUi.contribution.js';

// "Explain with Noesis" (v0.2). This contract task registers only the
// in-memory provider registry. IExplainService (V2-02), providers (V2-03) and
// commands/UI (V2-04) register themselves in their own tasks; no unimplemented
// service is registered here.
//
// Settings UI registration is deferred: the keys, defaults and bounds are in
// `ExplainSettings`/`ExplainSettingDefaults` (common/explain.ts). The schema
// must be registered with localized descriptions, which needs a
// `vs/workbench/contrib/noesisExplain` entry in build/lib/i18n.resources.json.
// Every setting must be registered with `ConfigurationScope.APPLICATION`.

registerSingleton(IExplainProviderRegistry, ExplainProviderRegistry, InstantiationType.Delayed);
