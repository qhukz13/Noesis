/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IExplainConsentService } from '../common/explainConsent.js';
import { IExplainProviderRegistry } from '../common/explainProvider.js';
import { ExplainProviderRegistry } from '../common/explainProviderRegistry.js';
import '../common/providers/explainProviders.contribution.js';
import { IExplainService } from '../common/explainService.js';
import { ExplainConsentService } from './explainConsentService.js';
import { ExplainService } from './explainServiceImpl.js';
import './ui/explainUi.contribution.js';

// "Explain with Noesis" (v0.2). The provider registry (V2-01), the
// explanation service and the remote disclosure consent service (V2-02) are
// registered here. The providers (V2-03) and the commands/UI (V2-04) are
// wired in through the two contribution imports above.
//
// Settings UI registration is deferred: the keys, defaults and bounds are in
// `ExplainSettings`/`ExplainSettingDefaults` (common/explain.ts). The schema
// must be registered with localized descriptions, which needs a
// `vs/workbench/contrib/noesisExplain` entry in build/lib/i18n.resources.json.
// Every setting must be registered with `ConfigurationScope.APPLICATION`.

registerSingleton(IExplainProviderRegistry, ExplainProviderRegistry, InstantiationType.Delayed);
registerSingleton(IExplainConsentService, ExplainConsentService, InstantiationType.Delayed);
registerSingleton(IExplainService, ExplainService, InstantiationType.Delayed);
