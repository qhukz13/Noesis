/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../base/common/event.js';
import { Disposable, IDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { IExplainModelProvider, IExplainProviderRegistry } from './explainProvider.js';

/** In-memory provider registry. Holds no configuration and performs no I/O. */
export class ExplainProviderRegistry extends Disposable implements IExplainProviderRegistry {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private readonly _providers = new Map<string, IExplainModelProvider>();

	register(provider: IExplainModelProvider): IDisposable {
		if (this._providers.has(provider.id)) {
			throw new Error(`An explanation provider with id '${provider.id}' is already registered.`);
		}
		this._providers.set(provider.id, provider);
		this._onDidChange.fire();
		return toDisposable(() => {
			if (this._providers.get(provider.id) === provider) {
				this._providers.delete(provider.id);
				this._onDidChange.fire();
			}
		});
	}

	get(id: string): IExplainModelProvider | undefined {
		return this._providers.get(id);
	}

	getAll(): readonly IExplainModelProvider[] {
		return [...this._providers.values()];
	}
}
