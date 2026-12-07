/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { isAbsolute } from '../../../../../base/common/path.js';
import { joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { FileOperationError, FileOperationResult, IFileService } from '../../../../../platform/files/common/files.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { ExplainErrorCode, ExplainProviderIds, ExplainSettings } from '../explain.js';
import { ExplainProviderError, IExplainEndpoint, IExplainModelProvider, IExplainPrompt, IExplainProviderResponse } from '../explainProvider.js';
import { readExplainSetting } from '../explainSettings.js';
import { EXPLAIN_MAX_RESPONSE_BYTES } from './explainProviderLimits.js';

/**
 * Deterministic provider for e2e runs and demos: returns the content of the
 * file named by `noesis.explain.fixture.responseFile` verbatim. It makes no
 * network calls and ignores the prompt.
 */
export class FixtureExplainProvider implements IExplainModelProvider {

	readonly id: string = ExplainProviderIds.fixture;
	readonly displayName = 'Fixture';

	constructor(
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IFileService private readonly fileService: IFileService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
	) { }

	isRemote(): boolean {
		return false;
	}

	describeEndpoint(): IExplainEndpoint | undefined {
		return undefined;
	}

	async generate(_prompt: IExplainPrompt, token: CancellationToken): Promise<IExplainProviderResponse> {
		return { text: await this.readResponse(token) };
	}

	/**
	 * Reads the fixture response file (size-limited, cancellable). Also used by
	 * the native `noesis-fixture` language model vendor. Rejects with
	 * {@link ExplainProviderError}.
	 */
	async readResponse(token: CancellationToken): Promise<string> {
		throwIfCancelled(token);

		const resource = this.resolveResponseFile();
		let text: string;
		try {
			const content = await this.fileService.readFile(resource, { limits: { size: EXPLAIN_MAX_RESPONSE_BYTES } }, token);
			if (content.value.byteLength > EXPLAIN_MAX_RESPONSE_BYTES) {
				throw new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'The fixture response file exceeds the size limit.');
			}
			text = content.value.toString();
		} catch (error) {
			if (token.isCancellationRequested || isCancellationError(error)) {
				throw cancelled();
			}
			if (error instanceof ExplainProviderError) {
				throw error;
			}
			if (error instanceof FileOperationError && error.fileOperationResult === FileOperationResult.FILE_TOO_LARGE) {
				throw new ExplainProviderError(ExplainErrorCode.ResponseTooLarge, 'The fixture response file exceeds the size limit.');
			}
			const missing = error instanceof FileOperationError && error.fileOperationResult === FileOperationResult.FILE_NOT_FOUND;
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, missing ? 'The fixture response file does not exist.' : 'The fixture response file could not be read.');
		}
		throwIfCancelled(token);
		return text;
	}

	private resolveResponseFile(): URI {
		const value = readExplainSetting(this.configurationService, ExplainSettings.fixtureResponseFile);
		const path = typeof value === 'string' ? value.trim() : '';
		if (!path) {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'The fixture provider needs noesis.explain.fixture.responseFile.');
		}
		if (isAbsolute(path)) {
			return URI.file(path);
		}
		const folder = this.workspaceContextService.getWorkspace().folders[0];
		if (!folder) {
			throw new ExplainProviderError(ExplainErrorCode.NoProvider, 'A relative fixture response file needs an open workspace folder.');
		}
		return joinPath(folder.uri, path);
	}
}

function cancelled(): ExplainProviderError {
	return new ExplainProviderError(ExplainErrorCode.Cancelled, 'The request was cancelled.');
}

function throwIfCancelled(token: CancellationToken): void {
	if (token.isCancellationRequested) {
		throw cancelled();
	}
}
