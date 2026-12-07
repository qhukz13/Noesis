/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../base/common/async.js';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../../base/common/errors.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IWalkthroughAnchorView, WalkthroughSessionState } from '../../common/walkthrough.js';
import { IWalkthroughStep, WalkthroughAnchorStatus } from '../../common/walkthroughPlan.js';
import { validateWalkthroughPlan } from '../../common/walkthroughPlanValidator.js';
import { IWalkthroughSessionHost, WalkthroughSession } from '../../common/walkthroughSession.js';
import { createValidPlan } from './walkthroughTestUtils.js';

const OK: IWalkthroughAnchorView = { status: WalkthroughAnchorStatus.Ok };

class TestHost implements IWalkthroughSessionHost {

	readonly calls: string[] = [];
	/** Per step id; default ok. */
	readonly verifyResults = new Map<string, IWalkthroughAnchorView>();
	readonly revealResults = new Map<string, IWalkthroughAnchorView>();
	/** If set, the next verify call waits for it (consumed). */
	holdNextVerify: DeferredPromise<void> | undefined;
	readonly tokens: CancellationToken[] = [];
	verifyError: Error | undefined;

	async verifyStep(step: IWalkthroughStep, token: CancellationToken): Promise<IWalkthroughAnchorView> {
		this.calls.push(`verify:${step.id}`);
		this.tokens.push(token);
		// The result is decided when the call is made, so a held call returns a stale-at-the-time result.
		const result = this.verifyResults.get(step.id) ?? OK;
		const error = this.verifyError;
		const hold = this.holdNextVerify;
		this.holdNextVerify = undefined;
		if (hold) {
			await hold.p;
		}
		if (error) {
			throw error;
		}
		return result;
	}

	async revealStep(step: IWalkthroughStep, _token: CancellationToken): Promise<IWalkthroughAnchorView> {
		this.calls.push(`reveal:${step.id}`);
		return this.revealResults.get(step.id) ?? OK;
	}
}

suite('Noesis walkthrough session', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	let host: TestHost;
	let session: WalkthroughSession;
	let changes: number;

	setup(() => {
		host = new TestHost();
		const result = validateWalkthroughPlan(JSON.stringify(createValidPlan()));
		assert.ok(result.plan && result.orderedSteps);
		session = store.add(new WalkthroughSession(result.plan, result.orderedSteps, host));
		changes = 0;
		store.add(session.onDidChange(() => changes++));
	});

	function assertView(state: WalkthroughSessionState, stepId: string, anchor: WalkthroughAnchorStatus = WalkthroughAnchorStatus.Ok): void {
		const view = session.view;
		assert.ok(view, 'view is defined');
		assert.strictEqual(view.state, state, 'state');
		assert.strictEqual(view.stepId, stepId, 'step');
		assert.strictEqual(view.anchor.status, anchor, 'anchor');
		const verified = state === WalkthroughSessionState.Playing || state === WalkthroughSessionState.Paused;
		assert.strictEqual(view.range !== undefined, verified, 'range is defined only when verified');
	}

	async function playTo(stepId: string): Promise<void> {
		await session.start();
		while (session.view?.stepId !== stepId) {
			await session.next();
		}
		assertView(WalkthroughSessionState.Playing, stepId);
	}

	test('preview: nothing is verified or revealed before start', () => {
		assertView(WalkthroughSessionState.Preview, 's1');
		const view = session.view!;
		assert.strictEqual(view.planId, 'test-plan');
		assert.strictEqual(view.planTitle, 'Test plan');
		assert.deepStrictEqual(view.coverageGaps, ['Error handling is not covered.']);
		assert.strictEqual(view.stepIndex, 0);
		assert.strictEqual(view.stepCount, 5);
		assert.strictEqual(view.relativePath, 'src/s1.ts');
		assert.strictEqual(view.canGoNext, false);
		assert.strictEqual(view.canGoPrevious, false);
		assert.deepStrictEqual(host.calls, []);
	});

	test('preview: next, previous, pause and resume do nothing', async () => {
		await session.next();
		await session.previous();
		assert.strictEqual(session.pause(), false);
		await session.resume();
		assertView(WalkthroughSessionState.Preview, 's1');
		assert.deepStrictEqual(host.calls, []);
		assert.strictEqual(changes, 0);
	});

	test('start verifies, then reveals, then plays the entry step', async () => {
		await session.start();
		assertView(WalkthroughSessionState.Playing, 's1');
		assert.deepStrictEqual(host.calls, ['verify:s1', 'reveal:s1']);
		assert.deepStrictEqual(session.view!.range, { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 5 });
		assert.strictEqual(session.view!.claims[0].text, 'Claim of s1');
		assert.strictEqual(session.view!.canGoNext, true);
		assert.strictEqual(session.view!.canGoPrevious, false);
		assert.strictEqual(changes, 1);

		await session.start();
		assert.deepStrictEqual(host.calls, ['verify:s1', 'reveal:s1'], 'start is only valid from preview');
	});

	test('preview -> playing -> next ... -> completed -> previous', async () => {
		await session.start();
		for (const id of ['s2', 's3', 's4', 's5']) {
			await session.next();
			assertView(WalkthroughSessionState.Playing, id);
		}
		assert.strictEqual(session.view!.stepIndex, 4);

		host.calls.length = 0;
		await session.next();
		assertView(WalkthroughSessionState.Completed, 's5');
		assert.deepStrictEqual(host.calls, [], 'completing does not navigate');
		assert.strictEqual(session.view!.canGoNext, false);
		assert.strictEqual(session.view!.canGoPrevious, true);

		await session.next();
		assertView(WalkthroughSessionState.Completed, 's5');

		await session.previous();
		assertView(WalkthroughSessionState.Playing, 's5');
		assert.deepStrictEqual(host.calls, ['verify:s5', 'reveal:s5']);

		await session.previous();
		assertView(WalkthroughSessionState.Playing, 's4');
	});

	test('previous on the first step does nothing', async () => {
		await session.start();
		const before = changes;
		await session.previous();
		assertView(WalkthroughSessionState.Playing, 's1');
		assert.strictEqual(changes, before);
	});

	test('pause and resume', async () => {
		await playTo('s2');
		host.calls.length = 0;

		assert.strictEqual(session.pause(), true);
		assertView(WalkthroughSessionState.Paused, 's2');
		assert.strictEqual(session.pause(), false, 'already paused');
		assert.deepStrictEqual(host.calls, []);

		await session.resume();
		assertView(WalkthroughSessionState.Playing, 's2');
		assert.deepStrictEqual(host.calls, ['verify:s2', 'reveal:s2'], 'resume revalidates and re-reveals');

		host.calls.length = 0;
		await session.resume();
		assert.deepStrictEqual(host.calls, [], 'resume while playing does nothing');
	});

	test('next and previous from paused move and revalidate', async () => {
		await playTo('s2');
		session.pause();
		host.calls.length = 0;
		await session.next();
		assertView(WalkthroughSessionState.Playing, 's3');
		session.pause();
		await session.previous();
		assertView(WalkthroughSessionState.Playing, 's2');
		assert.deepStrictEqual(host.calls, ['verify:s3', 'reveal:s3', 'verify:s2', 'reveal:s2']);
	});

	test('a failed anchor makes the step stale and nothing is revealed', async () => {
		host.verifyResults.set('s2', { status: WalkthroughAnchorStatus.HashMismatch, message: 'changed' });
		await session.start();
		host.calls.length = 0;
		await session.next();
		assertView(WalkthroughSessionState.Stale, 's2', WalkthroughAnchorStatus.HashMismatch);
		assert.strictEqual(session.view!.anchor.message, 'changed');
		assert.deepStrictEqual(host.calls, ['verify:s2'], 'a stale step is never revealed');
		assert.strictEqual(session.view!.canGoNext, true);
		assert.strictEqual(session.view!.canGoPrevious, true);
		assert.strictEqual(session.pause(), false, 'stale cannot be paused');
	});

	test('every anchor status other than ok is stale', async () => {
		for (const status of [WalkthroughAnchorStatus.MissingFile, WalkthroughAnchorStatus.HashMismatch, WalkthroughAnchorStatus.RangeOutOfBounds, WalkthroughAnchorStatus.Symlink, WalkthroughAnchorStatus.UnknownRoot, WalkthroughAnchorStatus.TooLarge, WalkthroughAnchorStatus.Unreadable]) {
			host.verifyResults.set('s1', { status });
			await session.resume();
			await session.start();
			assertView(WalkthroughSessionState.Stale, 's1', status);
		}
	});

	test('stale then next and previous', async () => {
		host.verifyResults.set('s3', { status: WalkthroughAnchorStatus.MissingFile });
		await playTo('s2');
		await session.next();
		assertView(WalkthroughSessionState.Stale, 's3', WalkthroughAnchorStatus.MissingFile);
		await session.next();
		assertView(WalkthroughSessionState.Playing, 's4');

		await session.previous();
		assertView(WalkthroughSessionState.Stale, 's3', WalkthroughAnchorStatus.MissingFile);
		await session.previous();
		assertView(WalkthroughSessionState.Playing, 's2');
	});

	test('stale on the last step then next completes', async () => {
		host.verifyResults.set('s5', { status: WalkthroughAnchorStatus.Symlink });
		await playTo('s4');
		await session.next();
		assertView(WalkthroughSessionState.Stale, 's5', WalkthroughAnchorStatus.Symlink);
		await session.next();
		assertView(WalkthroughSessionState.Completed, 's5');
	});

	test('resume from stale revalidates', async () => {
		host.verifyResults.set('s1', { status: WalkthroughAnchorStatus.HashMismatch });
		await session.start();
		assertView(WalkthroughSessionState.Stale, 's1', WalkthroughAnchorStatus.HashMismatch);
		host.verifyResults.delete('s1');
		await session.resume();
		assertView(WalkthroughSessionState.Playing, 's1');
	});

	test('a failed reveal is stale', async () => {
		host.revealResults.set('s1', { status: WalkthroughAnchorStatus.Unreadable, message: 'no editor' });
		await session.start();
		assertView(WalkthroughSessionState.Stale, 's1', WalkthroughAnchorStatus.Unreadable);
	});

	test('a throwing verifier is unreadable, never a guessed range', async () => {
		host.verifyError = new Error('disk on fire');
		await session.start();
		assertView(WalkthroughSessionState.Stale, 's1', WalkthroughAnchorStatus.Unreadable);
		assert.deepStrictEqual(host.calls, ['verify:s1']);
	});

	test('a cancellation error from the host is ignored', async () => {
		host.verifyError = new CancellationError();
		await session.start();
		assertView(WalkthroughSessionState.Preview, 's1');
	});

	test('an edit to a cited document while playing makes the step stale immediately', async () => {
		await playTo('s2');
		host.verifyResults.set('s2', { status: WalkthroughAnchorStatus.RangeOutOfBounds });
		const pending = session.citedContentChanged();
		assertView(WalkthroughSessionState.Stale, 's2', WalkthroughAnchorStatus.HashMismatch);
		await pending;
		assertView(WalkthroughSessionState.Stale, 's2', WalkthroughAnchorStatus.RangeOutOfBounds);
		assert.strictEqual(host.calls.filter(c => c === 'reveal:s2').length, 1, 're-verification does not reveal');
	});

	test('an edit to a cited document while paused makes the step stale', async () => {
		await playTo('s2');
		session.pause();
		host.verifyResults.set('s2', { status: WalkthroughAnchorStatus.HashMismatch });
		await session.citedContentChanged();
		assertView(WalkthroughSessionState.Stale, 's2', WalkthroughAnchorStatus.HashMismatch);
	});

	test('an edit reverted to the snapshot content stays stale until the user acts', async () => {
		await playTo('s2');
		await session.citedContentChanged();
		assertView(WalkthroughSessionState.Stale, 's2', WalkthroughAnchorStatus.HashMismatch);
		await session.resume();
		assertView(WalkthroughSessionState.Playing, 's2');
	});

	test('edits outside playing/paused are ignored', async () => {
		await session.citedContentChanged();
		assertView(WalkthroughSessionState.Preview, 's1');
		await playTo('s5');
		await session.next();
		await session.citedContentChanged();
		assertView(WalkthroughSessionState.Completed, 's5');
	});

	suite('stop', () => {

		function assertStopped(): void {
			assert.strictEqual(session.view, undefined);
			assert.strictEqual(session.state, undefined);
			assert.strictEqual(session.step, undefined);
		}

		async function assertInertAfterStop(): Promise<void> {
			const before = changes;
			host.calls.length = 0;
			await session.start();
			await session.next();
			await session.previous();
			await session.resume();
			assert.strictEqual(session.pause(), false);
			await session.citedContentChanged();
			session.stop();
			assertStopped();
			assert.strictEqual(changes, before, 'no change after stop');
			assert.deepStrictEqual(host.calls, []);
		}

		test('from preview', async () => {
			session.stop();
			assertStopped();
			assert.strictEqual(changes, 1);
			await assertInertAfterStop();
		});

		test('from playing', async () => {
			await playTo('s3');
			session.stop();
			assertStopped();
			await assertInertAfterStop();
		});

		test('from paused', async () => {
			await playTo('s3');
			session.pause();
			session.stop();
			assertStopped();
			await assertInertAfterStop();
		});

		test('from stale', async () => {
			host.verifyResults.set('s1', { status: WalkthroughAnchorStatus.MissingFile });
			await session.start();
			assertView(WalkthroughSessionState.Stale, 's1', WalkthroughAnchorStatus.MissingFile);
			session.stop();
			assertStopped();
			await assertInertAfterStop();
		});

		test('from completed', async () => {
			await playTo('s5');
			await session.next();
			assertView(WalkthroughSessionState.Completed, 's5');
			session.stop();
			assertStopped();
			await assertInertAfterStop();
		});
	});

	suite('epoch rule', () => {

		test('a late result after a newer movement is ignored', async () => {
			await session.start();
			host.verifyResults.set('s2', { status: WalkthroughAnchorStatus.HashMismatch });
			const hold = new DeferredPromise<void>();
			host.holdNextVerify = hold;
			const epochBefore = session.epoch;

			const slow = session.next();               // verify:s2 is held, result would be stale
			assert.ok(session.epoch > epochBefore);
			host.verifyResults.delete('s2');
			await session.next();                      // newer action: s2 verified ok
			assertView(WalkthroughSessionState.Playing, 's2');
			assert.strictEqual(host.tokens[1].isCancellationRequested, true, 'older action was cancelled');

			const changesBefore = changes;
			hold.complete();
			await slow;
			assertView(WalkthroughSessionState.Playing, 's2');
			assert.strictEqual(changes, changesBefore, 'the late (stale) result has no effect');
			assert.strictEqual(host.calls.filter(c => c === 'reveal:s2').length, 1);
		});

		test('a late result after pause is ignored', async () => {
			await session.start();
			const hold = new DeferredPromise<void>();
			host.holdNextVerify = hold;
			const slow = session.next();
			assert.strictEqual(session.pause(), true);
			assertView(WalkthroughSessionState.Paused, 's1');
			hold.complete();
			await slow;
			assertView(WalkthroughSessionState.Paused, 's1');
			assert.ok(!host.calls.includes('reveal:s2'), 'the late step is never revealed');
		});

		test('a late result after stop is ignored', async () => {
			await session.start();
			const hold = new DeferredPromise<void>();
			host.holdNextVerify = hold;
			const slow = session.next();
			session.stop();
			const changesBefore = changes;
			hold.complete();
			await slow;
			assert.strictEqual(session.view, undefined);
			assert.strictEqual(changes, changesBefore);
			assert.ok(!host.calls.includes('reveal:s2'));
		});

		test('a late re-verification after an edit does not override a newer movement', async () => {
			await playTo('s2');
			host.verifyResults.set('s2', { status: WalkthroughAnchorStatus.RangeOutOfBounds });
			const hold = new DeferredPromise<void>();
			host.holdNextVerify = hold;
			const slow = session.citedContentChanged();
			assertView(WalkthroughSessionState.Stale, 's2', WalkthroughAnchorStatus.HashMismatch);
			await session.next();
			assertView(WalkthroughSessionState.Playing, 's3');
			hold.complete();
			await slow;
			assertView(WalkthroughSessionState.Playing, 's3');
		});
	});
});
