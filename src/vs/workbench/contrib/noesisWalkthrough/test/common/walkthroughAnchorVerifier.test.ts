/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { MutableDisposable } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { computeWalkthroughContentHash } from '../../common/walkthroughAnchor.js';
import { changedAnchor, WalkthroughAnchorVerifier, WalkthroughStepLease } from '../../common/walkthroughAnchorVerifier.js';
import { IWalkthroughStep, WalkthroughAnchorStatus, WalkthroughPlanLimits } from '../../common/walkthroughPlan.js';
import { WalkthroughSessionState } from '../../common/walkthrough.js';
import { WalkthroughSession } from '../../common/walkthroughSession.js';
import { sourcePlan, sourceStep, TestGate, WalkthroughFiles } from './walkthroughTestServices.js';

suite('Noesis real anchor verifier', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();
	let fixture: WalkthroughFiles;
	let verifier: WalkthroughAnchorVerifier;
	setup(() => {
		fixture = store.add(new WalkthroughFiles());
		verifier = new WalkthroughAnchorVerifier(fixture.files, fixture.models, id => id === '.' || id === 'named' ? fixture.root : undefined);
	});

	async function status(step: IWalkthroughStep): Promise<WalkthroughAnchorStatus> {
		const result = await verifier.verifyStep(step, CancellationToken.None);
		result.lease?.dispose();
		assert.strictEqual(fixture.models.liveReferences, 0);
		return result.anchor.status;
	}

	test('self and named roots, unknown root, missing and unreadable files', async () => {
		const ref = await fixture.source('src/a.txt');
		assert.strictEqual(await status(sourceStep(ref)), WalkthroughAnchorStatus.Ok);
		assert.strictEqual(await status(sourceStep({ ...ref, workspaceRootId: 'named' })), WalkthroughAnchorStatus.Ok);
		assert.strictEqual(await status(sourceStep({ ...ref, workspaceRootId: 'absent' })), WalkthroughAnchorStatus.UnknownRoot);
		assert.strictEqual(await status(sourceStep({ ...ref, relativePath: 'absent.txt' })), WalkthroughAnchorStatus.MissingFile);
		fixture.provider.unreadable = URI.joinPath(fixture.root, 'src/a.txt');
		assert.strictEqual(await status(sourceStep(ref)), WalkthroughAnchorStatus.Unreadable);
	});

	test('unresolvable text models and directories are unreadable', async () => {
		const ref = await fixture.source('directory/a.txt');
		fixture.models.models.delete(URI.joinPath(fixture.root, ref.relativePath));
		assert.strictEqual(await status(sourceStep(ref)), WalkthroughAnchorStatus.Unreadable);
		assert.strictEqual(await status(sourceStep({ ...ref, relativePath: 'directory' })), WalkthroughAnchorStatus.Unreadable);
	});

	test('rejects symlinks in every path segment', async () => {
		const ref = await fixture.source('src/nested/a.txt');
		for (const path of ['src', 'src/nested', 'src/nested/a.txt']) {
			fixture.provider.symlink = URI.joinPath(fixture.root, path);
			assert.strictEqual(await status(sourceStep(ref)), WalkthroughAnchorStatus.Symlink, path);
		}
	});

	test('checks dirty text, bounds, related references and claim evidence', async () => {
		const ref = await fixture.source('a.txt');
		const model = fixture.models.models.get(URI.joinPath(fixture.root, 'a.txt'))!;
		model.setValue('dirty');
		assert.strictEqual(await status(sourceStep(ref)), WalkthroughAnchorStatus.HashMismatch);
		const dirty = { ...ref, snapshot: { ...ref.snapshot, contentHash: await computeWalkthroughContentHash('dirty') } };
		assert.strictEqual(await status(sourceStep(dirty)), WalkthroughAnchorStatus.Ok);
		const outside = { ...dirty, range: { ...dirty.range, endLine: 10 } };
		assert.strictEqual(await status(sourceStep(outside)), WalkthroughAnchorStatus.RangeOutOfBounds);
		const step = sourceStep(dirty);
		assert.strictEqual(await status({ ...step, related: [outside] }), WalkthroughAnchorStatus.RangeOutOfBounds);
		assert.strictEqual(await status({ ...step, claims: [{ ...step.claims[0], evidence: [outside] }] }), WalkthroughAnchorStatus.RangeOutOfBounds);
	});

	test('UTF-8 byte limit applies to the actual dirty text at and above the limit', async () => {
		const ref = await fixture.source('a.txt');
		const model = fixture.models.models.get(URI.joinPath(fixture.root, 'a.txt'))!;
		const exact = 'é'.repeat(WalkthroughPlanLimits.maxSourceFileBytes / 2);
		model.setValue(exact);
		const dirty = { ...ref, snapshot: { ...ref.snapshot, contentHash: await computeWalkthroughContentHash(exact) } };
		assert.strictEqual(await status(sourceStep(dirty)), WalkthroughAnchorStatus.Ok);
		model.setValue(exact + 'é');
		assert.strictEqual(await status(sourceStep(dirty)), WalkthroughAnchorStatus.TooLarge);
	});

	test('an edit then undo during hashing still invalidates verification', async () => {
		const ref = await fixture.source('a.txt');
		const gate = new TestGate();
		verifier = new WalkthroughAnchorVerifier(fixture.files, fixture.models, () => fixture.root, async text => {
			await gate.pass();
			return computeWalkthroughContentHash(text);
		});
		const pending = status(sourceStep(ref));
		await gate.reached.p;
		const model = fixture.models.models.get(URI.joinPath(fixture.root, 'a.txt'))!;
		const original = model.getValue();
		model.setValue('edited');
		model.setValue(original);
		gate.release();
		assert.strictEqual(await pending, WalkthroughAnchorStatus.HashMismatch);
	});

	test('all cited versions stay stable while later evidence is hashed', async () => {
		const primary = await fixture.source('a.txt');
		const related = await fixture.source('b.txt', 'second');
		const gate = new TestGate();
		verifier = new WalkthroughAnchorVerifier(fixture.files, fixture.models, () => fixture.root, async text => {
			if (text === 'second') {
				await gate.pass();
			}
			return computeWalkthroughContentHash(text);
		});
		const pending = status({ ...sourceStep(primary), related: [related] });
		await gate.reached.p;
		fixture.models.models.get(URI.joinPath(fixture.root, 'a.txt'))!.setValue('edited');
		gate.release();
		assert.strictEqual(await pending, WalkthroughAnchorStatus.HashMismatch);
	});

	test('cancellation during hashing releases model references', async () => {
		const ref = await fixture.source('a.txt');
		const gate = new TestGate();
		const cts = store.add(new CancellationTokenSource());
		verifier = new WalkthroughAnchorVerifier(fixture.files, fixture.models, () => fixture.root, async text => {
			await gate.pass();
			return computeWalkthroughContentHash(text);
		});
		const pending = verifier.verifyStep(sourceStep(ref), cts.token);
		await gate.reached.p;
		cts.cancel();
		gate.release();
		await assert.rejects(pending, isCancellationError);
		assert.strictEqual(fixture.models.liveReferences, 0);
	});
	test('session checks real verified model versions again at publication', async () => {
		const ref = await fixture.source('a.txt');
		const step = sourceStep(ref);
		const lease = store.add(new MutableDisposable<WalkthroughStepLease>());
		const session = store.add(new WalkthroughSession(sourcePlan([step]), [step], {
			verifyStep: async (step, token) => {
				const result = await verifier.verifyStep(step, token);
				lease.value = result.lease;
				return result.anchor;
			},
			revealStep: async () => {
				// Happens after the host returns, before the async session continuation.
				queueMicrotask(() => fixture.models.models.get(URI.joinPath(fixture.root, 'a.txt'))!.setValue('edited'));
				return { status: WalkthroughAnchorStatus.Ok };
			},
			checkStep: () => lease.value?.isUnchanged() ? { status: WalkthroughAnchorStatus.Ok } : changedAnchor(),
		}));
		await session.start();
		assert.strictEqual(session.view?.state, WalkthroughSessionState.Stale);
		assert.strictEqual(session.view?.range, undefined);
	});

});
