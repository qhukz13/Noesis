/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Anchor verification against the workspace: root resolution, symlink
 * containment, size limits, content hash of the (possibly dirty) text model
 * and range bounds. Uses only common service interfaces, so it is testable
 * with injected file and text model services.
 */

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../base/common/errors.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable, IReference } from '../../../../base/common/lifecycle.js';
import { ResourceMap } from '../../../../base/common/map.js';
import { joinPath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { EndOfLinePreference, ITextModel } from '../../../../editor/common/model.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { localize } from '../../../../nls.js';
import { FileOperationResult, IFileService, toFileOperationResult } from '../../../../platform/files/common/files.js';
import { IWalkthroughAnchorView } from './walkthrough.js';
import { computeWalkthroughContentHash, isWalkthroughRangeInBounds, normalizeWalkthroughText } from './walkthroughAnchor.js';
import { IWalkthroughSourceRef, IWalkthroughStep, WalkthroughAnchorStatus, WalkthroughPlanLimits } from './walkthroughPlan.js';
import { utf8ByteLength } from './walkthroughPlanValidator.js';

const OK: IWalkthroughAnchorView = Object.freeze({ status: WalkthroughAnchorStatus.Ok });

/** Resolves a `workspaceRootId` to the root folder URI, or `undefined` if unknown. */
type WalkthroughRootResolver = (workspaceRootId: string) => URI | undefined;

export function unknownRootAnchor(workspaceRootId: string): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.UnknownRoot, message: localize('noesisWalkthrough.unknownRoot', "'{0}' is not an open workspace folder.", workspaceRootId) };
}

function unreadableAnchor(path: string): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.Unreadable, message: localize('noesisWalkthrough.unreadable', "'{0}' could not be read.", path) };
}

function tooLargeAnchor(path: string): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.TooLarge, message: localize('noesisWalkthrough.tooLarge', "'{0}' is larger than {1} bytes.", path, WalkthroughPlanLimits.maxSourceFileBytes) };
}

export function changedAnchor(): IWalkthroughAnchorView {
	return { status: WalkthroughAnchorStatus.HashMismatch, message: localize('noesisWalkthrough.changedWhileShowing', "A cited document changed while the step was being verified or shown.") };
}

/**
 * Holds the text models cited by a verified step: keeps them alive and
 * observes them from the moment each model is acquired, so that any edit
 * during or after verification is detected.
 */
export class WalkthroughStepLease extends Disposable {

	private readonly _onDidChangeContent = this._register(new Emitter<void>());
	/** Fires on every content change of a cited model. */
	readonly onDidChangeContent: Event<void> = this._onDidChangeContent.event;

	private readonly _models = new ResourceMap<{ readonly model: ITextModel; readonly versionId: number }>();
	private _changed = false;
	private _disposed = false;

	constructor(readonly step: IWalkthroughStep) {
		super();
	}

	override dispose(): void {
		this._disposed = true;
		super.dispose();
	}

	/** Model of `resource` if already acquired by this lease. */
	getModel(resource: URI): ITextModel | undefined {
		return this._models.get(resource)?.model;
	}

	/** Takes ownership of the reference and starts observing the model. */
	add(resource: URI, reference: IReference<IResolvedTextEditorModel>): ITextModel {
		this._register(reference);
		const model = reference.object.textEditorModel;
		this._models.set(resource, { model, versionId: model.getVersionId() });
		this._register(model.onDidChangeContent(() => {
			this._changed = true;
			this._onDidChangeContent.fire();
		}));
		return model;
	}

	/** Whether no cited model changed (or was disposed) since it was acquired. */
	isUnchanged(): boolean {
		if (this._changed || this._disposed) {
			return false;
		}
		for (const { model, versionId } of this._models.values()) {
			if (model.isDisposed() || model.getVersionId() !== versionId) {
				return false;
			}
		}
		return true;
	}
}

export interface IWalkthroughStepVerification {
	readonly anchor: IWalkthroughAnchorView;
	/** Defined only when `anchor` is ok; the caller owns (disposes) it. */
	readonly lease?: WalkthroughStepLease;
}

export class WalkthroughAnchorVerifier {

	constructor(
		private readonly _fileService: IFileService,
		private readonly _textModelService: ITextModelService,
		private readonly _resolveRoot: WalkthroughRootResolver,
		private readonly _hash: (text: string) => Promise<string> = computeWalkthroughContentHash,
	) { }

	/**
	 * Verifies every reference of the step (primary, related, then evidence in
	 * claim order). The first failing status wins. Throws a
	 * {@link CancellationError} when cancelled.
	 */
	async verifyStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughStepVerification> {
		throwIfCancelled(token);
		const lease = new WalkthroughStepLease(step);
		try {
			const refs: IWalkthroughSourceRef[] = [step.primary, ...step.related];
			for (const claim of step.claims) {
				refs.push(...claim.evidence);
			}
			const hashes = new ResourceMap<string>();
			for (const ref of refs) {
				const anchor = await this._verifyRef(ref, lease, hashes, token);
				if (anchor.status !== WalkthroughAnchorStatus.Ok) {
					lease.dispose();
					return { anchor };
				}
			}
			if (!lease.isUnchanged()) {
				lease.dispose();
				return { anchor: changedAnchor() };
			}
			return { anchor: OK, lease };
		} catch (e) {
			lease.dispose();
			throw e;
		}
	}

	private async _verifyRef(ref: IWalkthroughSourceRef, lease: WalkthroughStepLease, hashes: ResourceMap<string>, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		const path = ref.relativePath;
		const root = this._resolveRoot(ref.workspaceRootId);
		if (!root) {
			return unknownRootAnchor(ref.workspaceRootId);
		}

		// Stat every segment below the root: no symbolic link may be traversed.
		let resource = root;
		let isFile = false;
		let size = 0;
		for (const segment of path.split('/')) {
			resource = joinPath(resource, segment);
			try {
				const stat = await this._fileService.stat(resource);
				if (stat.isSymbolicLink) {
					return { status: WalkthroughAnchorStatus.Symlink, message: localize('noesisWalkthrough.symlink', "'{0}' goes through a symbolic link.", path) };
				}
				isFile = stat.isFile;
				size = stat.size;
			} catch (e) {
				const result = e instanceof Error ? toFileOperationResult(e) : FileOperationResult.FILE_OTHER_ERROR;
				if (result === FileOperationResult.FILE_NOT_FOUND || result === FileOperationResult.FILE_NOT_DIRECTORY) {
					return { status: WalkthroughAnchorStatus.MissingFile, message: localize('noesisWalkthrough.missingFile', "'{0}' does not exist.", path) };
				}
				return unreadableAnchor(path);
			}
			throwIfCancelled(token);
		}
		if (!isFile) {
			return { status: WalkthroughAnchorStatus.Unreadable, message: localize('noesisWalkthrough.notAFile', "'{0}' is not a file.", path) };
		}
		if (size > WalkthroughPlanLimits.maxSourceFileBytes) {
			return tooLargeAnchor(path);
		}

		// Resolve the text model so that open (possibly dirty) buffers are what is checked.
		let model = lease.getModel(resource);
		if (!model) {
			let reference: IReference<IResolvedTextEditorModel>;
			try {
				reference = await this._textModelService.createModelReference(resource);
			} catch {
				throwIfCancelled(token);
				return unreadableAnchor(path);
			}
			// Owned (and observed) by the lease from now on, also if cancelled.
			model = lease.add(resource, reference);
			throwIfCancelled(token);
		}

		let hash = hashes.get(resource);
		if (hash === undefined) {
			// Any edit after this point is detected by the lease.
			// Text models drop the BOM and treat CR, LF and CRLF as line breaks.
			const text = normalizeWalkthroughText(model.getValue(EndOfLinePreference.LF));
			if (utf8ByteLength(text) > WalkthroughPlanLimits.maxSourceFileBytes) {
				return tooLargeAnchor(path);
			}
			hash = await this._hash(text);
			throwIfCancelled(token);
			hashes.set(resource, hash);
		}
		if (!lease.isUnchanged()) {
			return changedAnchor();
		}
		if (hash !== ref.snapshot.contentHash) {
			return { status: WalkthroughAnchorStatus.HashMismatch, message: localize('noesisWalkthrough.hashMismatch', "'{0}' changed since this walkthrough was written.", path) };
		}
		const textModel = model;
		const inBounds = isWalkthroughRangeInBounds(ref.range, {
			getLineCount: () => textModel.getLineCount(),
			getLineLength: line => textModel.getLineLength(line + 1),
		});
		if (!inBounds) {
			return { status: WalkthroughAnchorStatus.RangeOutOfBounds, message: localize('noesisWalkthrough.outOfBounds', "The cited range is outside of '{0}'.", path) };
		}
		return OK;
	}
}

function throwIfCancelled(token: CancellationToken): void {
	if (token.isCancellationRequested) {
		throw new CancellationError();
	}
}
