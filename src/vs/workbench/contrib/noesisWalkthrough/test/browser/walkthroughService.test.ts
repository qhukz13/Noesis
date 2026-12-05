/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../base/common/async.js';
import { VSBuffer } from '../../../../../base/common/buffer.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { Event } from '../../../../../base/common/event.js';
import { combinedDisposable, DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { hasKey } from '../../../../../base/common/types.js';
import { URI } from '../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { getCodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { IEditorOptions } from '../../../../../editor/common/config/editorOptions.js';
import { IEditorViewState, ScrollType } from '../../../../../editor/common/editorCommon.js';
import { TestCodeEditor } from '../../../../../editor/test/browser/testCodeEditor.js';
import { ITextModelService } from '../../../../../editor/common/services/resolverService.js';
import { SyncDescriptor } from '../../../../../platform/instantiation/common/descriptors.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IWorkspaceContextService, Workspace, toWorkspaceFolder } from '../../../../../platform/workspace/common/workspace.js';
import { EditorPaneDescriptor, IEditorPaneRegistry } from '../../../../browser/editor.js';
import { EditorExtensions, IEditorOpenContext, IFileEditorInput, IFileEditorInputOptions, IUntypedEditorInput, IUntypedFileEditorInput } from '../../../../common/editor.js';
import { EditorInput } from '../../../../common/editor/editorInput.js';
import { FileEditorInput } from '../../../files/browser/editors/fileEditorInput.js';
import { TextFileEditor } from '../../../files/browser/editors/textFileEditor.js';
import { EditorService } from '../../../../services/editor/browser/editorService.js';
import { GroupDirection, IEditorGroupsService } from '../../../../services/editor/common/editorGroupsService.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { ITextEditorService } from '../../../../services/textfile/common/textEditorService.js';
import { ITextFileService } from '../../../../services/textfile/common/textfiles.js';
import { TestContextService } from '../../../../test/common/workbenchTestServices.js';
import { createEditorPart, TestEditorPart, workbenchInstantiationService, workbenchTeardown } from '../../../../test/browser/workbenchTestServices.js';
import { WalkthroughService } from '../../browser/walkthroughServiceImpl.js';
import { WalkthroughSessionState } from '../../common/walkthrough.js';
import { computeWalkthroughContentHash } from '../../common/walkthroughAnchor.js';
import { WalkthroughAnchorStatus, WalkthroughPlanLimits, WalkthroughPlanIssueCode } from '../../common/walkthroughPlan.js';
import { sourcePlan, sourceStep, TestGate, WalkthroughFiles } from '../common/walkthroughTestServices.js';

const editorControls = new DisposableStore();

/**
 * The upstream test editor runs real cursor/model logic without a DOM View.
 * Restore through the same view-model operations as CodeEditorWidget/View;
 * the production restoreViewState deliberately does nothing without a View.
 */
class RestorableTestCodeEditor extends TestCodeEditor {
	override restoreViewState(state: IEditorViewState | null): void {
		const viewModel = this.getViewModel();
		if (!viewModel || !state || !hasKey(state, { cursorState: true })) {
			return;
		}
		if (state.cursorState.length > 0) {
			viewModel.restoreCursorState(state.cursorState);
		}
		viewModel.viewLayout.setScrollPosition(viewModel.reduceRestoreState(state.viewState), ScrollType.Immediate);
		viewModel.visibleLinesStabilized();
	}
}

/** Delay real editor setInput, without replacing the editor/group implementation. */
class GatedTextFileEditor extends TextFileEditor {
	protected override createEditorControl(parent: HTMLElement, options: IEditorOptions): void {
		this.editorControl = this._register(editorControls.add(this.instantiationService.createInstance(RestorableTestCodeEditor, parent, options, { contributions: [] })));
	}

	static nextOpen: { resource: URI; gate: TestGate; afterInput: boolean } | undefined;
	override async setInput(input: FileEditorInput, options: IFileEditorInputOptions | undefined, context: IEditorOpenContext, token: CancellationToken): Promise<void> {
		const pending = GatedTextFileEditor.nextOpen;
		const matches = pending && input.resource?.toString() === pending.resource.toString();
		if (pending && matches) {
			GatedTextFileEditor.nextOpen = undefined;
			if (!pending.afterInput) {
				await pending.gate.pass();
			}
		}
		await super.setInput(input, options, context, token);
		if (pending && matches && pending.afterInput) {
			await pending.gate.pass();
		}
	}
}

suite('Noesis walkthrough workbench service', () => {
	const store = new DisposableStore();
	const modelReferences = new DisposableStore();
	let fixture: WalkthroughFiles;
	let instantiation: ReturnType<typeof workbenchInstantiationService>;
	let part: TestEditorPart;
	let editors: EditorService;
	let service: WalkthroughService;
	let plan: URI;
	let first: URI;
	let second: URI;
	let original: URI;

	setup(async () => {
		fixture = store.add(new WalkthroughFiles());
		store.add(Registry.as<IEditorPaneRegistry>(EditorExtensions.EditorPane).registerEditorPane(
			EditorPaneDescriptor.create(GatedTextFileEditor, GatedTextFileEditor.ID, 'Walkthrough Test Editor'), [new SyncDescriptor(FileEditorInput)]));
		instantiation = workbenchInstantiationService({ fileService: () => fixture.files }, store);
		const folder = toWorkspaceFolder(fixture.root);
		instantiation.stub(IWorkspaceContextService, new TestContextService(new Workspace('walkthrough', [folder], false, null, () => false)));
		part = await createEditorPart(instantiation, store);
		instantiation.stub(IEditorGroupsService, part);
		editors = store.add(instantiation.createInstance(EditorService, undefined));
		instantiation.stub(IEditorService, editors);
		service = store.add(instantiation.createInstance(WalkthroughService));
		const a = await fixture.source('first.txt');
		const b = await fixture.source('second.txt', 'second');
		first = URI.joinPath(fixture.root, a.relativePath);
		second = URI.joinPath(fixture.root, b.relativePath);
		original = await fixture.write('original.txt', 'original');
		plan = await fixture.write('plan.walkthrough.json', JSON.stringify(sourcePlan([sourceStep(a, 'one', 'two'), sourceStep(b, 'two')])));
		const pane = await editors.openEditor({ resource: original });
		assert.ok(pane instanceof GatedTextFileEditor, 'the registered walkthrough test pane opens');
		assert.ok(getCodeEditor(editors.activeTextEditorControl) instanceof RestorableTestCodeEditor, 'the workbench exposes the real test code editor');
		assert.strictEqual((await service.openPlan(plan, CancellationToken.None)).ok, true);
	});

	teardown(async () => {
		GatedTextFileEditor.nextOpen = undefined;
		await service.stop();
		service.dispose();
		const models = instantiation.invokeFunction(accessor => accessor.get(ITextFileService)).files.models;
		const disposed = models.filter(model => !model.isDisposed()).map(model => Event.toPromise(model.onWillDispose));
		// Release our references while the file/model services are still alive.
		modelReferences.clear();
		await workbenchTeardown(instantiation);
		editorControls.clear();
		// Resolver reference disposal is asynchronous (and waits for dirty models
		// to be reverted). Join it before disposing services or checking leaks.
		await Promise.all(disposed);
		store.clear();
	});

	async function model(resource: URI) {
		return modelReferences.add(await instantiation.invokeFunction(accessor => accessor.get(ITextModelService)).createModelReference(resource)).object.textEditorModel;
	}

	function delayOpen(resource: URI, afterInput = false): TestGate {
		const gate = new TestGate();
		GatedTextFileEditor.nextOpen = { resource, gate, afterInput };
		return gate;
	}

	test('test editor restores saved cursor state through its view model', () => {
		const editor = getCodeEditor(editors.activeTextEditorControl)!;
		editor.setPosition({ lineNumber: 1, column: 3 });
		const selection = editor.getSelection();
		const state = editor.saveViewState();
		assert.ok(state);
		editor.setPosition({ lineNumber: 1, column: 1 });
		assert.notDeepStrictEqual(editor.getSelection(), selection);
		editor.restoreViewState(state);
		assert.deepStrictEqual(editor.getSelection(), selection);
	});

	test('pinned walkthrough tabs preserve preview; stop restores the start editor and selection', async () => {
		const input = part.activeGroup.activeEditor;
		const originalEditor = getCodeEditor(editors.activeTextEditorControl)!;
		originalEditor.setPosition({ lineNumber: 1, column: 3 });
		const selection = originalEditor.getSelection();
		assert.strictEqual(part.activeGroup.previewEditor, input);
		await service.start();
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Playing);
		assert.ok(part.activeGroup.isPinned(part.activeGroup.activeEditor!));
		await service.next();
		assert.ok(part.activeGroup.contains(input!));
		assert.strictEqual(part.activeGroup.previewEditor, input);
		await service.stop();
		assert.strictEqual(editors.activeEditor, input);
		assert.deepStrictEqual(getCodeEditor(editors.activeTextEditorControl)?.getSelection(), selection);
		assert.strictEqual(part.activeGroup.count, 3);
	});

	for (const source of ['keyboard', 'mouse']) {
		test(`selection source ${source} pauses after starting with no open editor`, async () => {
			await part.activeGroup.closeAllEditors();
			assert.strictEqual(editors.activeEditor, undefined);
			await service.start();
			assert.strictEqual(service.view?.state, WalkthroughSessionState.Playing);
			const editor = service.editor;
			assert.ok(editor);
			editor.setPosition({ lineNumber: 1, column: 2 }, source);
			assert.strictEqual(service.view?.state, WalkthroughSessionState.Paused);
		});
	}

	test('reuses a step tab in another group and restores the original group', async () => {
		const originalGroup = part.activeGroup;
		const otherGroup = part.addGroup(originalGroup, GroupDirection.RIGHT);
		await editors.openEditor({ resource: first, options: { pinned: true } }, otherGroup.id);
		part.activateGroup(originalGroup);
		await service.start();
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Playing);
		assert.strictEqual(part.activeGroup, otherGroup);
		assert.strictEqual(editors.findEditors(first).length, 1);
		await service.stop();
		assert.strictEqual(part.activeGroup, originalGroup);
		assert.strictEqual(editors.activeEditor?.resource?.toString(), original.toString());
	});

	test('successful diagnostic re-verification releases its model references', async () => {
		const real = instantiation.invokeFunction(accessor => accessor.get(ITextModelService));
		const released = new DeferredPromise<void>();
		let diagnostic = false;
		let liveReferences = 0;
		instantiation.stub(ITextModelService, {
			createModelReference: async (resource: URI) => {
				const reference = await real.createModelReference(resource);
				const isDiagnostic = diagnostic;
				liveReferences++;
				return Object.assign(combinedDisposable(reference, toDisposable(() => {
					liveReferences--;
					if (isDiagnostic) {
						released.complete();
					}
				})), { object: reference.object });
			},
		});
		service.dispose();
		service = store.add(instantiation.createInstance(WalkthroughService));
		// Count only verifier leases; editor inputs keep their normal resolver.
		instantiation.stub(ITextModelService, real);
		await service.openPlan(plan, CancellationToken.None);
		await service.start();
		assert.strictEqual(liveReferences, 1);
		const text = service.editor!.getModel()!;
		const snapshot = text.getValue();
		diagnostic = true;
		text.setValue('edited');
		// Restore before the asynchronous verification reads the model: its
		// hash matches, but the session must remain stale and retain no lease.
		text.setValue(snapshot);
		await released.p;
		assert.strictEqual(liveReferences, 0);
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Stale);
		assert.strictEqual(service.editor, undefined);
	});

	test('revealing a step never sets its selection', async () => {
		await editors.openEditor({ resource: first, options: { pinned: true } });
		const editor = getCodeEditor(editors.activeTextEditorControl)!;
		editor.setPosition({ lineNumber: 2, column: 3 });
		const selection = editor.getSelection();
		await service.start();
		assert.deepStrictEqual(service.editor?.getSelection(), selection);
	});

	for (const source of ['keyboard', 'mouse', 'api', 'model', 'restoreState']) {
		test(`selection source ${source} ${source === 'keyboard' || source === 'mouse' ? 'pauses' : 'does not pause'}`, async () => {
			await service.start();
			service.editor!.setPosition({ lineNumber: 1, column: 2 }, source);
			const user = source === 'keyboard' || source === 'mouse';
			assert.strictEqual(service.view?.state, user ? WalkthroughSessionState.Paused : WalkthroughSessionState.Playing);
			if (user) {
				await service.stop();
				assert.strictEqual(editors.activeEditor?.resource?.toString(), first.toString());
			}
		});
	}

	test('edit during open never publishes playing or an editor', async () => {
		const text = await model(first);
		const gate = delayOpen(first);
		const states: (WalkthroughSessionState | undefined)[] = [];
		store.add(service.onDidChange(() => states.push(service.view?.state)));
		const pending = service.start();
		await gate.reached.p;
		text.setValue('changed during open');
		gate.release();
		await pending;
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Stale);
		assert.strictEqual(service.editor, undefined);
		assert.ok(!states.includes(WalkthroughSessionState.Playing));
	});

	test('editing related evidence during open invalidates the entire step', async () => {
		const primary = await fixture.source('primary.txt');
		const evidence = await fixture.source('evidence.txt');
		const step = { ...sourceStep(primary), related: [evidence] };
		const resource = await fixture.write('evidence.walkthrough.json', JSON.stringify(sourcePlan([step])));
		await service.openPlan(resource, CancellationToken.None);
		const evidenceModel = await model(URI.joinPath(fixture.root, evidence.relativePath));
		const gate = delayOpen(URI.joinPath(fixture.root, primary.relativePath));
		const pending = service.start();
		await gate.reached.p;
		evidenceModel.setValue('changed');
		gate.release();
		await pending;
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Stale);
		assert.strictEqual(service.editor, undefined);
	});

	test('stop during open restores after the delayed open settles', async () => {
		const gate = delayOpen(first);
		const pending = service.start();
		await gate.reached.p;
		const stopped = service.stop();
		assert.strictEqual(service.view, undefined);
		gate.release();
		await pending;
		await stopped;
		assert.strictEqual(editors.activeEditor?.resource?.toString(), original.toString());
	});

	test('stop cancels plan loading even without an installed session', async () => {
		service.stop();
		const gate = new TestGate();
		fixture.files.readGate = { resource: plan, gate };
		const pending = service.openPlan(plan, CancellationToken.None);
		await gate.reached.p;
		service.stop();
		gate.release();
		assert.strictEqual((await pending).ok, false);
		assert.strictEqual(service.view, undefined);
	});

	test('new plan wins over a delayed earlier read; invalid plan preserves current session', async () => {
		const gate = new TestGate();
		fixture.files.readGate = { resource: plan, gate };
		const pending = service.openPlan(plan, CancellationToken.None);
		await gate.reached.p;
		const ref = await fixture.source('other.txt');
		const other = await fixture.write('other.walkthrough.json', JSON.stringify(sourcePlan([sourceStep(ref)], 'new-plan')));
		assert.strictEqual((await service.openPlan(other, CancellationToken.None)).ok, true);
		gate.release();
		assert.strictEqual((await pending).ok, false);
		assert.strictEqual(service.view?.planId, 'new-plan');
		const invalid = await fixture.write('invalid.walkthrough.json', '{}');
		assert.strictEqual((await service.openPlan(invalid, CancellationToken.None)).ok, false);
		assert.strictEqual(service.view?.planId, 'new-plan');
	});

	test('multi-byte plan file is accepted at the byte limit and rejected above it', async () => {
		const ref = await fixture.source('size.txt');
		const json = JSON.stringify({ ...sourcePlan([sourceStep(ref)]), coverageGaps: Array.from({ length: 30 }, () => 'é'.repeat(4000)) });
		const exact = json + ' '.repeat(WalkthroughPlanLimits.maxPlanFileBytes - VSBuffer.fromString(json).byteLength);
		const atLimit = await fixture.write('exact.walkthrough.json', exact);
		assert.strictEqual((await service.openPlan(atLimit, CancellationToken.None)).ok, true);
		const tooLarge = await fixture.write('large.walkthrough.json', exact + 'é');
		const result = await service.openPlan(tooLarge, CancellationToken.None);
		assert.ok(!result.ok);
		assert.strictEqual(result.issues[0].code, WalkthroughPlanIssueCode.LimitExceeded);
	});

	for (const takeover of [false, true]) {
		test(`${takeover ? 'user navigation' : 'pause'} cancels delayed next while already paused`, async () => {
			await service.start();
			const editor = service.editor;
			assert.ok(editor);
			service.pause();
			// clearInput detaches the old model before setInput starts. Hold the
			// result after attaching the new model so a real user event can fire.
			const gate = delayOpen(second, true);
			const pending = service.next();
			try {
				await gate.reached.p;
				if (takeover) {
					assert.ok(editor.getModel());
					const sources: string[] = [];
					store.add(editor.onDidChangeCursorSelection(event => sources.push(event.source)));
					editor.setPosition({ lineNumber: 1, column: 2 }, 'keyboard');
					assert.ok(sources.includes('keyboard'), 'takeover emits a real keyboard selection event');
				} else {
					service.pause();
				}
			} finally {
				gate.release();
				await pending;
			}
			assert.strictEqual(service.view?.state, WalkthroughSessionState.Paused);
			assert.strictEqual(service.view?.stepId, 'one');
		});
	}

	test('delayed input resolution is cancelled by stop before any navigation', async () => {
		const real = instantiation.invokeFunction(accessor => accessor.get(ITextEditorService));
		const gate = new TestGate();
		function resolveTextEditor(input: IUntypedEditorInput): Promise<EditorInput>;
		function resolveTextEditor(input: IUntypedFileEditorInput): Promise<IFileEditorInput>;
		async function resolveTextEditor(input: IUntypedEditorInput): Promise<EditorInput> {
			await gate.pass();
			return store.add(await real.resolveTextEditor(input));
		}
		instantiation.stub(ITextEditorService, {
			_serviceBrand: undefined,
			resolveTextEditor,
		});
		service.dispose();
		service = store.add(instantiation.createInstance(WalkthroughService));
		await service.openPlan(plan, CancellationToken.None);
		const pending = service.start();
		await gate.reached.p;
		const stopped = service.stop();
		gate.release();
		await pending;
		await stopped;
		assert.strictEqual(editors.activeEditor?.resource?.toString(), original.toString());
		assert.strictEqual(service.view, undefined);
	});

	test('delayed restoration cannot reveal or restore view state after a newer start', async () => {
		await service.start();
		const gate = delayOpen(original);
		const stopped = service.stop();
		await gate.reached.p;
		await service.openPlan(plan, CancellationToken.None);
		const restarted = service.start();
		gate.release();
		await Promise.all([stopped, restarted]);
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Playing);
		assert.strictEqual(editors.activeEditor?.resource?.toString(), first.toString());
		assert.strictEqual(service.editor?.getModel()?.uri.toString(), first.toString());
	});

	test('new start wins over a delayed open belonging to a stopped session', async () => {
		const gate = delayOpen(first);
		const oldStart = service.start();
		await gate.reached.p;
		const stopped = service.stop();
		const ref = await fixture.source('new.txt', 'new content');
		const newPlan = await fixture.write('new.walkthrough.json', JSON.stringify(sourcePlan([sourceStep(ref)], 'new')));
		await service.openPlan(newPlan, CancellationToken.None);
		const newStart = service.start();
		gate.release();
		await Promise.all([oldStart, stopped, newStart]);
		assert.strictEqual(service.view?.planId, 'new');
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Playing);
		assert.strictEqual(editors.activeEditor?.resource?.toString(), URI.joinPath(fixture.root, 'new.txt').toString());
	});

	test('restoration skips a document edited since start', async () => {
		const originalModel = await model(original);
		await service.start();
		originalModel.setValue('changed');
		await service.stop();
		assert.strictEqual(editors.activeEditor?.resource?.toString(), first.toString());
	});

	test('switching editors takes navigation ownership and suppresses restoration', async () => {
		await service.start();
		await editors.openEditor({ resource: second, options: { pinned: true } });
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Paused);
		assert.strictEqual(service.editor, undefined);
		await service.stop();
		assert.strictEqual(editors.activeEditor?.resource?.toString(), second.toString());
	});

	for (const root of ['.', 'workspace', 'missing-root']) {
		test(`service resolves workspace root ${root}`, async () => {
			const ref = await fixture.source('root.txt');
			const rooted = { ...ref, workspaceRootId: root };
			const resource = await fixture.write('root.walkthrough.json', JSON.stringify(sourcePlan([sourceStep(rooted)])));
			await service.openPlan(resource, CancellationToken.None);
			await service.start();
			assert.strictEqual(service.view?.anchor.status, root === 'missing-root' ? WalkthroughAnchorStatus.UnknownRoot : WalkthroughAnchorStatus.Ok);
		});
	}

	test('pause cancels resume while verification is pending in the paused state', async () => {
		const real = instantiation.invokeFunction(accessor => accessor.get(ITextModelService));
		const gate = new TestGate();
		let delayResolution = false;
		instantiation.stub(ITextModelService, {
			createModelReference: async (resource: URI) => {
				const reference = await real.createModelReference(resource);
				if (delayResolution) {
					await gate.pass();
				}
				return reference;
			},
		});
		service.dispose();
		service = store.add(instantiation.createInstance(WalkthroughService));
		await service.openPlan(plan, CancellationToken.None);
		await service.start();
		service.pause();
		delayResolution = true;
		const pending = service.resume();
		await gate.reached.p;
		service.pause();
		gate.release();
		await pending;
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Paused);
	});

	test('edits after publication immediately hide the verified range', async () => {
		await service.start();
		service.editor!.getModel()!.setValue('dirty');
		assert.strictEqual(service.view?.state, WalkthroughSessionState.Stale);
		assert.strictEqual(service.view?.range, undefined);
		assert.strictEqual(service.editor, undefined);
		assert.strictEqual(service.view?.anchor.status, WalkthroughAnchorStatus.HashMismatch);
	});

	suite('openPlanFromText', () => {
		const origin = URI.from({ scheme: 'noesis-explain', path: '/explanation-1' });

		async function textPlan(id = 'text-plan'): Promise<string> {
			const ref = await fixture.source(`${id}.txt`, `${id} content`);
			return JSON.stringify(sourcePlan([sourceStep(ref)], id));
		}

		test('valid text opens in preview, plays through the file path and writes nothing', async () => {
			const text = await textPlan();
			const operations: string[] = [];
			store.add(fixture.files.onDidRunOperation(e => operations.push(`${e.operation} ${e.resource.toString()}`)));
			const result = await service.openPlanFromText(text, origin, fixture.root, CancellationToken.None);
			assert.deepStrictEqual(result, { ok: true });
			assert.strictEqual(service.view?.planId, 'text-plan');
			assert.strictEqual(service.view?.state, WalkthroughSessionState.Preview);
			assert.strictEqual(editors.activeEditor?.resource?.toString(), original.toString(), 'opening does not navigate');
			await service.start();
			assert.strictEqual(service.view?.state, WalkthroughSessionState.Playing);
			assert.strictEqual(service.editor?.getModel()?.uri.toString(), URI.joinPath(fixture.root, 'text-plan.txt').toString());
			assert.deepStrictEqual(operations, []);
		});

		test('invalid text returns issues and leaves the current session untouched', async () => {
			for (const invalid of ['', 'not json', '{}', '{"schemaVersion":2}']) {
				const result = await service.openPlanFromText(invalid, origin, fixture.root, CancellationToken.None);
				assert.ok(!result.ok);
				assert.ok(result.issues.length > 0);
				assert.strictEqual(service.view?.planId, 'test');
				assert.strictEqual(service.view?.state, WalkthroughSessionState.Preview);
			}
		});

		test('invalid text installs no session when none exists', async () => {
			await service.stop();
			const result = await service.openPlanFromText('{"schemaVersion":1}', origin, fixture.root, CancellationToken.None);
			assert.ok(!result.ok);
			assert.strictEqual(service.view, undefined);
		});

		test('multi-byte text is accepted at the byte limit and rejected above it', async () => {
			const ref = await fixture.source('size.txt');
			const json = JSON.stringify({ ...sourcePlan([sourceStep(ref)], 'sized'), coverageGaps: Array.from({ length: 30 }, () => 'é'.repeat(4000)) });
			const exact = json + ' '.repeat(WalkthroughPlanLimits.maxPlanFileBytes - VSBuffer.fromString(json).byteLength);
			const tooLarge = await service.openPlanFromText(exact + 'é', origin, fixture.root, CancellationToken.None);
			assert.ok(!tooLarge.ok);
			assert.strictEqual(tooLarge.issues[0].code, WalkthroughPlanIssueCode.LimitExceeded);
			assert.strictEqual(service.view?.planId, 'test');
			assert.strictEqual((await service.openPlanFromText(exact, origin, fixture.root, CancellationToken.None)).ok, true);
			assert.strictEqual(service.view?.planId, 'sized');
		});

		test('root "." resolves against the given workspace folder', async () => {
			const otherRoot = URI.parse('walkthrough-test:/other');
			await fixture.files.createFolder(otherRoot);
			const otherFile = URI.joinPath(otherRoot, 'shared.txt');
			await fixture.files.writeFile(otherFile, VSBuffer.fromString('other content'));
			await fixture.write('shared.txt', 'workspace content');
			instantiation.stub(IWorkspaceContextService, new TestContextService(new Workspace('walkthrough', [toWorkspaceFolder(fixture.root), toWorkspaceFolder(otherRoot)], false, null, () => false)));
			service.dispose();
			service = store.add(instantiation.createInstance(WalkthroughService));
			const ref = {
				workspaceRootId: '.', relativePath: 'shared.txt',
				snapshot: { kind: 'buffer' as const, contentHash: await computeWalkthroughContentHash('other content') },
				range: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 5 },
			};
			const text = JSON.stringify(sourcePlan([sourceStep(ref)], 'shared'));

			assert.strictEqual((await service.openPlanFromText(text, origin, otherRoot, CancellationToken.None)).ok, true);
			await service.start();
			assert.strictEqual(service.view?.anchor.status, WalkthroughAnchorStatus.Ok);
			assert.strictEqual(service.editor?.getModel()?.uri.toString(), otherFile.toString());
			await service.stop();

			// The same text against the first folder cites a file with other content.
			assert.strictEqual((await service.openPlanFromText(text, origin, fixture.root, CancellationToken.None)).ok, true);
			await service.start();
			assert.strictEqual(service.view?.anchor.status, WalkthroughAnchorStatus.HashMismatch);
			await service.stop();

			// A folder that is not open (including a sub-folder of an open one) is rejected.
			for (const notOpen of [URI.parse('walkthrough-test:/missing'), URI.joinPath(otherRoot, 'sub')]) {
				const result = await service.openPlanFromText(text, origin, notOpen, CancellationToken.None);
				assert.ok(!result.ok);
				assert.strictEqual(service.view, undefined);
			}
		});

		test('stop while openPlanFromText is pending: the stale result is never installed', async () => {
			const pending = service.openPlanFromText(await textPlan(), origin, fixture.root, CancellationToken.None);
			service.stop();
			assert.strictEqual((await pending).ok, false);
			assert.strictEqual(service.view, undefined);
		});

		test('openPlan while openPlanFromText is pending wins', async () => {
			const ref = await fixture.source('file.txt');
			const filePlan = await fixture.write('file.walkthrough.json', JSON.stringify(sourcePlan([sourceStep(ref)], 'file-plan')));
			const pendingText = service.openPlanFromText(await textPlan(), origin, fixture.root, CancellationToken.None);
			const pendingFile = service.openPlan(filePlan, CancellationToken.None);
			assert.strictEqual((await pendingText).ok, false);
			assert.strictEqual((await pendingFile).ok, true);
			assert.strictEqual(service.view?.planId, 'file-plan');
		});

		test('openPlanFromText wins over a delayed earlier openPlan read', async () => {
			const text = await textPlan();
			const gate = new TestGate();
			fixture.files.readGate = { resource: plan, gate };
			const pendingFile = service.openPlan(plan, CancellationToken.None);
			await gate.reached.p;
			assert.strictEqual((await service.openPlanFromText(text, origin, fixture.root, CancellationToken.None)).ok, true);
			gate.release();
			assert.strictEqual((await pendingFile).ok, false);
			assert.strictEqual(service.view?.planId, 'text-plan');
		});

		test('stop from a listener while the previous session is replaced cancels the install', async () => {
			const text = await textPlan();
			let stopped = false;
			const listener = service.onDidChange(() => {
				if (!stopped) {
					stopped = true;
					service.stop();
				}
			});
			try {
				const result = await service.openPlanFromText(text, origin, fixture.root, CancellationToken.None);
				assert.strictEqual(result.ok, false);
				assert.ok(stopped);
				assert.strictEqual(service.view, undefined);
			} finally {
				listener.dispose();
			}
		});

		test('a cancelled token cancels openPlanFromText', async () => {
			const cts = new CancellationTokenSource();
			const pending = service.openPlanFromText(await textPlan(), origin, fixture.root, cts.token);
			cts.cancel();
			cts.dispose();
			assert.strictEqual((await pending).ok, false);
			assert.strictEqual(service.view?.planId, 'test');
		});
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
