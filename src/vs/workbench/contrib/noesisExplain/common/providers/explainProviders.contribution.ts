/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable } from '../../../../../base/common/lifecycle.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../../common/contributions.js';
import { IExplainProviderRegistry } from '../explainProvider.js';
import { FixtureExplainProvider } from './fixtureProvider.js';
import { OpenAICompatibleProvider } from './openAICompatibleProvider.js';

/** Registers the `openaiCompatible` and `fixture` explain providers. The `browser` contribution file only has to import this module. */
export class ExplainProvidersContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'noesis.explain.providers';

	constructor(
		@IInstantiationService instantiationService: IInstantiationService,
		@IExplainProviderRegistry registry: IExplainProviderRegistry,
	) {
		super();
		this._register(registry.register(instantiationService.createInstance(OpenAICompatibleProvider, {})));
		this._register(registry.register(instantiationService.createInstance(FixtureExplainProvider)));
	}
}

// The providers are cheap and a command may run right after startup, so they exist before the workbench is restored.
registerWorkbenchContribution2(ExplainProvidersContribution.ID, ExplainProvidersContribution, WorkbenchPhase.BlockRestore);
