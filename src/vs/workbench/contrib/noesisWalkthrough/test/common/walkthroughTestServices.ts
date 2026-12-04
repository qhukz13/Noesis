/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { DeferredPromise } from '../../../../../base/common/async.js';
import { VSBuffer } from '../../../../../base/common/buffer.js';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Disposable, IReference, toDisposable } from '../../../../../base/common/lifecycle.js';
import { ResourceMap } from '../../../../../base/common/map.js';
import { dirname } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { mock, upcastPartial } from '../../../../../base/test/common/mock.js';
import { ITextModel } from '../../../../../editor/common/model.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { createTextModel } from '../../../../../editor/test/common/testTextModel.js';
import { FileService } from '../../../../../platform/files/common/fileService.js';
import { IFileContent, IReadFileOptions, IStat, FileType, createFileSystemProviderError, FileSystemProviderErrorCode } from '../../../../../platform/files/common/files.js';
import { InMemoryFileSystemProvider } from '../../../../../platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '../../../../../platform/log/common/log.js';
import { computeWalkthroughContentHash } from '../../common/walkthroughAnchor.js';
import { IWalkthroughPlan, IWalkthroughSourceRef, IWalkthroughStep } from '../../common/walkthroughPlan.js';

/** Deterministic one-shot scheduling gate; no timers or polling. */
export class TestGate {
	readonly reached = new DeferredPromise<void>();
	private readonly releasePromise = new DeferredPromise<void>();
	async pass(): Promise<void> {
		this.reached.complete();
		await this.releasePromise.p;
	}
	release(): void { this.releasePromise.complete(); }
}

export class GatedFileService extends FileService {
	readGate: { resource: URI; gate: TestGate } | undefined;
	override async readFile(resource: URI, options?: IReadFileOptions, token?: CancellationToken): Promise<IFileContent> {
		if (this.readGate?.resource.toString() === resource.toString()) {
			const gate = this.readGate.gate;
			this.readGate = undefined;
			await gate.pass();
		}
		return super.readFile(resource, options, token);
	}
}

/** The memory provider has no symlink creation API; override only its stat flag. */
export class WalkthroughTestProvider extends InMemoryFileSystemProvider {
	symlink: URI | undefined;
	unreadable: URI | undefined;
	override async stat(resource: URI): Promise<IStat> {
		if (resource.toString() === this.unreadable?.toString()) {
			throw createFileSystemProviderError('denied', FileSystemProviderErrorCode.NoPermissions);
		}
		const stat = await super.stat(resource);
		return resource.toString() === this.symlink?.toString() ? { ...stat, type: stat.type | FileType.SymbolicLink } : stat;
	}
}

/** Only model-reference ownership is faked; hashing, models, files and verification are real. */
export class WalkthroughTestModels extends mock<ITextModelService>() {
	readonly models = new ResourceMap<ITextModel>();
	liveReferences = 0;
	override async createModelReference(resource: URI): Promise<IReference<IResolvedTextEditorModel>> {
		const model = this.models.get(resource);
		if (!model) {
			throw new Error('Unresolvable model');
		}
		this.liveReferences++;
		return Object.assign(toDisposable(() => this.liveReferences--), {
			object: upcastPartial<IResolvedTextEditorModel>({ textEditorModel: model }),
		});
	}
}

export class WalkthroughFiles extends Disposable {
	readonly root = URI.parse('walkthrough-test:/workspace');
	readonly provider = this._register(new WalkthroughTestProvider());
	readonly files = this._register(new GatedFileService(new NullLogService()));
	readonly models = new WalkthroughTestModels();
	constructor() {
		super();
		this._register(this.files.registerProvider(this.root.scheme, this.provider));
	}
	async write(path: string, text: string): Promise<URI> {
		const resource = URI.joinPath(this.root, path);
		await this.files.createFolder(dirname(resource));
		await this.files.writeFile(resource, VSBuffer.fromString(text));
		return resource;
	}
	async source(path: string, text = 'hello\nworld'): Promise<IWalkthroughSourceRef> {
		const resource = await this.write(path, text);
		const model = this._register(createTextModel(text, null, {}, resource));
		this.models.models.set(resource, model);
		return {
			workspaceRootId: '.', relativePath: path,
			snapshot: { kind: 'buffer', contentHash: await computeWalkthroughContentHash(text) },
			range: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 },
		};
	}
}

export function sourceStep(primary: IWalkthroughSourceRef, id = 'one', next?: string): IWalkthroughStep {
	return { id, title: id, primary, related: [], claims: [{ text: 'Source', basis: 'source-observation', evidence: [primary], limitations: [] }], requires: [], ...(next ? { next } : {}) };
}

export function sourcePlan(steps: readonly IWalkthroughStep[], id = 'test'): IWalkthroughPlan {
	return { schemaVersion: 1, id, revision: 1, title: id, scope: [steps[0].primary], coverageGaps: [], entryStepId: steps[0].id, steps };
}
