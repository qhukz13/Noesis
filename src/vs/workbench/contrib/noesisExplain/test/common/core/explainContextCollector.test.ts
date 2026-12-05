/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DeferredPromise } from '../../../../../../base/common/async.js';
import { VSBuffer } from '../../../../../../base/common/buffer.js';
import { CancellationToken, CancellationTokenSource } from '../../../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../../../base/common/errors.js';
import { DisposableStore, IReference, toDisposable } from '../../../../../../base/common/lifecycle.js';
import { ResourceMap, ResourceSet } from '../../../../../../base/common/map.js';
import { dirname } from '../../../../../../base/common/resources.js';
import { URI } from '../../../../../../base/common/uri.js';
import { mock, upcastPartial } from '../../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { ITextModel } from '../../../../../../editor/common/model.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../../../editor/common/services/resolverService.js';
import { createTextModel } from '../../../../../../editor/test/common/testTextModel.js';
import { TestConfigurationService } from '../../../../../../platform/configuration/test/common/testConfigurationService.js';
import { FileService } from '../../../../../../platform/files/common/fileService.js';
import { FileType, IFileContent, IReadFileOptions, IStat } from '../../../../../../platform/files/common/files.js';
import { InMemoryFileSystemProvider } from '../../../../../../platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { computeWalkthroughContentHash } from '../../../../noesisWalkthrough/common/walkthroughAnchor.js';
import { utf8ByteLength } from '../../../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { ExplainDepth, ExplainDepthBudgets, IExplainRequest } from '../../../common/explain.js';
import { ExplainExclusionReason, IExplainContext } from '../../../common/explainContext.js';
import { ExplainContextCollector, ExplainLineBytes, findExplainImportCandidates, isExplainSensitivePath } from '../../../common/explainContextCollector.js';

const ROOT = URI.parse('explain-test:/workspace');

/** The memory provider has no symlink API; flag chosen resources as symbolic links in `stat`. */
class SymlinkTestProvider extends InMemoryFileSystemProvider {
	readonly symlinks = new ResourceSet();
	override async stat(resource: URI): Promise<IStat> {
		const stat = await super.stat(resource);
		return this.symlinks.has(resource) ? { ...stat, type: stat.type | FileType.SymbolicLink } : stat;
	}
}

/** A one-shot gate: `reached` completes when the gated call starts; it continues on `release`. */
class Gate {
	readonly reached = new DeferredPromise<void>();
	private readonly _released = new DeferredPromise<void>();
	async pass(): Promise<void> {
		this.reached.complete();
		await this._released.p;
	}
	release(): void { this._released.complete(); }
}

/** Records every content read and every stat; a stat of one resource can be held at a gate. */
class RecordingFileService extends FileService {
	readonly reads: string[] = [];
	readonly stats: string[] = [];
	statGate: { resource: URI; gate: Gate } | undefined;
	override async readFile(resource: URI, options?: IReadFileOptions, token?: CancellationToken): Promise<IFileContent> {
		this.reads.push(resource.path);
		return super.readFile(resource, options, token);
	}
	override async stat(resource: URI) {
		this.stats.push(resource.path);
		const pending = this.statGate;
		if (pending && pending.resource.toString() === resource.toString()) {
			this.statGate = undefined;
			await pending.gate.pass();
		}
		return super.stat(resource);
	}
}

/** Open text models (possibly dirty); only model ownership is faked. Resolution can be held at a gate. */
class TestModels extends mock<ITextModelService>() {
	readonly models = new ResourceMap<ITextModel>();
	liveReferences = 0;
	gate: Gate | undefined;
	readonly modelService = { getModel: (resource: URI) => this.models.get(resource) ?? null };
	override async createModelReference(resource: URI): Promise<IReference<IResolvedTextEditorModel>> {
		const model = this.models.get(resource);
		if (!model) {
			throw new Error('Unresolvable model');
		}
		const gate = this.gate;
		this.gate = undefined;
		await gate?.pass();
		this.liveReferences++;
		return Object.assign(toDisposable(() => this.liveReferences--), {
			object: upcastPartial<IResolvedTextEditorModel>({ textEditorModel: model }),
		});
	}
}

function lines(count: number, make: (i: number) => string): string {
	return Array.from({ length: count }, (_, i) => make(i + 1)).join('\n');
}

suite('Noesis explain context collector', () => {

	const store = new DisposableStore();
	let provider: SymlinkTestProvider;
	let files: RecordingFileService;
	let models: TestModels;
	let configuration: TestConfigurationService;

	setup(() => {
		provider = store.add(new SymlinkTestProvider());
		files = store.add(new RecordingFileService(new NullLogService()));
		store.add(files.registerProvider(ROOT.scheme, provider));
		models = new TestModels();
		configuration = new TestConfigurationService({ 'files.exclude': { '**/generated': true } });
	});

	teardown(() => {
		assert.strictEqual(models.liveReferences, 0, 'every model reference is released');
		store.clear();
	});

	async function write(path: string, content: string | VSBuffer): Promise<URI> {
		const resource = URI.joinPath(ROOT, path);
		await files.createFolder(dirname(resource));
		await files.writeFile(resource, typeof content === 'string' ? VSBuffer.fromString(content) : content);
		return resource;
	}

	function open(resource: URI, text: string): void {
		models.models.set(resource, store.add(createTextModel(text, null, {}, resource)));
	}

	function collect(resource: URI, depth: ExplainDepth = 'standard', line = 0, token = CancellationToken.None): Promise<IExplainContext> {
		const request: IExplainRequest = { workspaceFolder: ROOT, resource, selection: { startLine: line, startColumn: 0, endLine: line, endColumn: 0 }, question: '', depth };
		return new ExplainContextCollector(files, models, models.modelService, configuration).collect(request, token);
	}

	function excluded(context: IExplainContext): { [reason: string]: number } {
		return Object.fromEntries(context.excluded.map(e => [e.reason, e.count]));
	}

	test('F1: the selection plus depth context lines from one snapshot, hashed with the walkthrough helper', async () => {
		const doc = lines(200, i => `line ${i};`);
		const resource = await write('src/main.ts', doc);
		const context = await collect(resource, 'standard', 99);
		assert.strictEqual(context.files.length, 1);
		const f1 = context.files[0];
		assert.strictEqual(f1.id, 'F1');
		assert.strictEqual(f1.relativePath, 'src/main.ts');
		// Line 100 (1-based) with 30 lines on each side.
		assert.strictEqual(f1.startLine, 70);
		assert.strictEqual(f1.endLine, 130);
		assert.strictEqual(f1.documentLineCount, 200);
		assert.strictEqual(f1.sourceText, doc.split('\n').slice(69, 130).join('\n'));
		assert.strictEqual(f1.text, f1.sourceText);
		assert.strictEqual(f1.bytes, utf8ByteLength(f1.text));
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
		assert.strictEqual(f1.truncated, false);
		assert.strictEqual(context.totalBytes, f1.bytes);
		assert.deepStrictEqual(context.excluded, []);
	});

	test('a selection ending at column 0 of the next line does not include that line', async () => {
		const resource = await write('a.ts', lines(100, i => `l${i}`));
		const collector = new ExplainContextCollector(files, models, models.modelService, configuration);
		// Zero-based lines 50 to 60 (column 0): lines 51-60 (1-based) are selected; overview adds 15 lines on each side.
		const atColumn0 = await collector.collect({ workspaceFolder: ROOT, resource, selection: { startLine: 50, startColumn: 0, endLine: 60, endColumn: 0 }, question: '', depth: 'overview' }, CancellationToken.None);
		assert.deepStrictEqual([atColumn0.files[0].startLine, atColumn0.files[0].endLine], [36, 75]);
		const intoLine = await collector.collect({ workspaceFolder: ROOT, resource, selection: { startLine: 50, startColumn: 0, endLine: 60, endColumn: 1 }, question: '', depth: 'overview' }, CancellationToken.None);
		assert.deepStrictEqual([intoLine.files[0].startLine, intoLine.files[0].endLine], [36, 76]);
	});

	test('an open (dirty) buffer is preferred over the file on disk, for F1 and for related files', async () => {
		const main = await write('src/main.ts', 'import { x } from \'./dep\';\nconsole.log(x);');
		const dep = await write('src/dep.ts', 'export const x = 1; // on disk');
		const dirtyMain = 'import { x } from \'./dep\';\nconsole.log(x + 1); // edited\r\n';
		open(main, dirtyMain);
		open(dep, 'export const x = 2; // dirty');
		files.reads.length = 0;
		const context = await collect(main);
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['src/main.ts', 'src/dep.ts']);
		assert.strictEqual(context.files[0].sourceText, 'import { x } from \'./dep\';\nconsole.log(x + 1); // edited\n');
		assert.strictEqual(context.files[0].contentHash, await computeWalkthroughContentHash(dirtyMain));
		assert.strictEqual(context.files[1].text, 'export const x = 2; // dirty');
		assert.strictEqual(context.files[1].contentHash, await computeWalkthroughContentHash('export const x = 2; // dirty'));
		assert.deepStrictEqual(files.reads, [], 'open documents are not read from disk');
	});

	test('an orphaned dirty seed (open model, no file on disk) is collected from the model; path checks still apply', async () => {
		const unsaved = URI.joinPath(ROOT, 'src/new/unsaved.ts');
		const text = 'export const unsaved = 1;\nconst password = "s3cr3t";';
		open(unsaved, text);
		const context = await collect(unsaved);
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['src/new/unsaved.ts']);
		assert.strictEqual(context.files[0].sourceText, text);
		assert.strictEqual(context.files[0].text, 'export const unsaved = 1;\nconst password = "[REDACTED]";');
		assert.strictEqual(context.files[0].contentHash, await computeWalkthroughContentHash(text));
		assert.deepStrictEqual(files.reads, []);

		// Below a symbolic link folder: unavailable even though the file itself does not exist.
		await files.createFolder(URI.joinPath(ROOT, 'linked'));
		provider.symlinks.add(URI.joinPath(ROOT, 'linked'));
		const behindLink = URI.joinPath(ROOT, 'linked/ghost.ts');
		open(behindLink, 'ghost');
		assert.deepStrictEqual(excluded(await collect(behindLink)), { [ExplainExclusionReason.Unavailable]: 1 });

		// Outside the workspace folder, a sensitive name, or no model at all: as before.
		const outside = URI.parse('explain-test:/elsewhere/orphan.ts');
		open(outside, 'outside');
		assert.deepStrictEqual(excluded(await collect(outside)), { [ExplainExclusionReason.Unavailable]: 1 });
		const env = URI.joinPath(ROOT, 'unsaved/.env');
		open(env, 'TOKEN=1');
		assert.deepStrictEqual(excluded(await collect(env)), { [ExplainExclusionReason.Sensitive]: 1 });
		assert.deepStrictEqual(excluded(await collect(URI.joinPath(ROOT, 'src/new/missing.ts'))), { [ExplainExclusionReason.Unavailable]: 1 });
	});

	test('an orphaned dirty related buffer is resolved and collected from the model', async () => {
		const main = await write('src/main.ts', 'import { ghost } from \'./ghost\';\nconsole.log(ghost);');
		const ghost = URI.joinPath(ROOT, 'src/ghost.ts');
		open(ghost, 'export const ghost = 1; // unsaved');
		files.reads.length = 0;
		const context = await collect(main);
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['src/main.ts', 'src/ghost.ts']);
		assert.strictEqual(context.files[1].text, 'export const ghost = 1; // unsaved');
		assert.strictEqual(context.files[1].contentHash, await computeWalkthroughContentHash('export const ghost = 1; // unsaved'));
		assert.deepStrictEqual(files.reads, ['/workspace/src/main.ts'], 'the orphaned buffer is not read from disk');
	});

	test('relative JS/TS imports resolve lexically below the workspace folder', async () => {
		const main = await write('src/app/main.ts', [
			'import { a } from \'./a\';',
			'import b from \'../lib/b.js\';',
			'const c = require(\'./c\');',
			'export * from \'./dir\';',
			'const lazy = import(\'./lazy.mjs\');',
			'import \'./missing\';',
			'import x from \'external\';',
			'import y from \'../../../../outside\';',
			'import { a as again } from \'./a\';',
		].join('\n'));
		await write('src/app/a.ts', 'export const a = 1;');
		await write('src/lib/b.ts', 'export default 2;');
		await write('src/app/c.js', 'module.exports = 3;');
		await write('src/app/dir/index.ts', 'export const d = 4;');
		await write('src/app/lazy.mts', 'export const l = 5;');
		await write('outside.ts', 'not reachable through ../../../../');
		const context = await collect(main, 'deep');
		assert.deepStrictEqual(context.files.map(f => [f.id, f.relativePath]), [
			['F1', 'src/app/main.ts'],
			['F2', 'src/app/a.ts'],
			['F3', 'src/lib/b.ts'],
			['F4', 'src/app/c.js'],
			['F5', 'src/app/dir/index.ts'],
			['F6', 'src/app/lazy.mts'],
		]);
		assert.deepStrictEqual(excluded(context), { [ExplainExclusionReason.Unavailable]: 1 });
		for (const file of context.files.slice(1)) {
			assert.strictEqual(file.startLine, 1);
			assert.strictEqual(file.truncated, false);
		}
	});

	test('relative Python imports resolve to modules and packages', async () => {
		const mod = await write('pkg/mod.py', [
			'from .util import helper',
			'from ..shared.core import thing',
			'from . import sibling, other as alias',
			'import os',
		].join('\n'));
		await write('pkg/util.py', 'def helper(): pass');
		await write('shared/core/__init__.py', 'thing = 1');
		await write('pkg/sibling.py', 'x = 1');
		const context = await collect(mod);
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['pkg/mod.py', 'pkg/util.py', 'shared/core/__init__.py', 'pkg/sibling.py']);
	});

	test('import candidate order prefers the exact file, then TS sources of .js specifiers, then extensions, then index files', () => {
		const candidates = findExplainImportCandidates(URI.joinPath(ROOT, 'src/main.ts'), 'import a from \'./x.js\';');
		assert.deepStrictEqual(candidates[0].slice(0, 4).map(u => u.path), ['/workspace/src/x.js', '/workspace/src/x.ts', '/workspace/src/x.tsx', '/workspace/src/x.js.ts']);
		assert.ok(candidates[0].some(u => u.path === '/workspace/src/x.js/index.ts'));
	});

	test('exclusions: sensitive names, files.exclude, node_modules, binaries, symlinks, size; excluded content is never read', async () => {
		const main = await write('main.ts', [
			'import \'./.env.local\';',
			'import \'./server.pem\';',
			'import \'./keys/id_rsa\';',
			'import \'./secretStore\';',
			'import \'./awsCredentials.json\';',
			'import \'./node_modules/pkg/index.js\';',
			'import \'./generated/gen\';',
			'import \'./blob.js\';',
			'import \'./link\';',
			'import \'./linkdir/inner\';',
			'import \'./big\';',
			'import \'./ok\';',
		].join('\n'));
		await write('.env.local', 'TOKEN=1');
		await write('server.pem', 'pem');
		await write('keys/id_rsa', 'key');
		await write('secretStore.ts', 'export {}');
		await write('awsCredentials.json', '{}');
		await write('node_modules/pkg/index.js', 'module.exports = 1;');
		await write('generated/gen.ts', 'export {}');
		await write('blob.js', VSBuffer.wrap(new Uint8Array([0x61, 0x00, 0x62])));
		provider.symlinks.add(await write('link.ts', 'export {}'));
		await write('linkdir/inner.ts', 'export {}');
		provider.symlinks.add(URI.joinPath(ROOT, 'linkdir'));
		await write('big.ts', 'a'.repeat(2 * 1024 * 1024 + 1));
		await write('ok.ts', 'export const ok = true;');

		files.reads.length = 0;
		const context = await collect(main, 'deep');
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['main.ts', 'ok.ts']);
		assert.deepStrictEqual(excluded(context), {
			[ExplainExclusionReason.Sensitive]: 7,
			[ExplainExclusionReason.Binary]: 1,
			[ExplainExclusionReason.TooLarge]: 1,
			[ExplainExclusionReason.Unavailable]: 2,
		});
		assert.deepStrictEqual(context.excluded.map(e => e.reason), [ExplainExclusionReason.Sensitive, ExplainExclusionReason.Binary, ExplainExclusionReason.TooLarge, ExplainExclusionReason.Unavailable]);
		// Only the disclosed files and the binary probe were read; no sensitive, symlinked or oversized content.
		assert.deepStrictEqual(files.reads, ['/workspace/main.ts', '/workspace/blob.js', '/workspace/ok.ts']);
	});

	test('sensitive name rules', () => {
		for (const path of ['.env', '.env.production', 'a/.ENV', 'cert.pem', 'tls/server.key', 'id_ed25519', 'my_secret.ts', 'Credentials.ts', '.git/config', 'a/node_modules/b.js']) {
			assert.ok(isExplainSensitivePath(path), path);
		}
		for (const path of ['src/environment.ts', 'keyboard.ts', 'src/identity.ts', 'docs/env.md']) {
			assert.ok(!isExplainSensitivePath(path), path);
		}
	});

	test('the selected file itself: excluded, binary, outside the folder or a symlink gives an empty context', async () => {
		const env = await write('.env', 'SECRET=1');
		assert.deepStrictEqual((await collect(env)).files, []);
		assert.deepStrictEqual(excluded(await collect(env)), { [ExplainExclusionReason.Sensitive]: 1 });

		const outside = URI.parse('explain-test:/elsewhere/x.ts');
		await files.createFolder(dirname(outside));
		await files.writeFile(outside, VSBuffer.fromString('x'));
		assert.deepStrictEqual(excluded(await collect(outside)), { [ExplainExclusionReason.Unavailable]: 1 });

		const traversal = URI.joinPath(ROOT, '../elsewhere/x.ts');
		assert.deepStrictEqual(excluded(await collect(traversal)), { [ExplainExclusionReason.Unavailable]: 1 });

		const link = await write('linked.ts', 'x');
		provider.symlinks.add(link);
		assert.deepStrictEqual(excluded(await collect(link)), { [ExplainExclusionReason.Unavailable]: 1 });

		const binary = await write('data.ts', VSBuffer.wrap(new Uint8Array([0x00, 0x01])));
		assert.deepStrictEqual(excluded(await collect(binary)), { [ExplainExclusionReason.Binary]: 1 });

		const invalidUtf8 = await write('latin1.ts', VSBuffer.wrap(new Uint8Array([0x63, 0xe9, 0x74])));
		assert.deepStrictEqual(excluded(await collect(invalidUtf8)), { [ExplainExclusionReason.Binary]: 1 });
	});

	test('budgets: noesis.explain.maxContextBytes caps the depth budget; F1 is truncated on line boundaries around the selection', async () => {
		configuration = new TestConfigurationService({ 'noesis.explain.maxContextBytes': 4096 });
		// 400 lines of 99 bytes; the selected line (0-based 200) is a 14-byte import.
		// A window of n lines is 100 * (n - 1) + 14 bytes: 41 lines are 4014 bytes, 42 are 4114.
		const docLines = Array.from({ length: 400 }, () => 'x'.repeat(99));
		docLines[200] = 'import \'./r1\';';
		const doc = docLines.join('\n');
		const main = await write('main.ts', doc);
		await write('r1.ts', lines(10, () => 'y'.repeat(99)));
		const context = await collect(main, 'deep', 200);
		const f1 = context.files[0];
		assert.strictEqual(f1.bytes, 4014);
		assert.ok(f1.bytes <= 4096);
		assert.strictEqual(f1.endLine - f1.startLine + 1, 41);
		assert.deepStrictEqual([f1.startLine, f1.endLine], [181, 221]);
		assert.ok(f1.sourceText.includes('import \'./r1\';'), 'the selected line is disclosed');
		assert.strictEqual(f1.truncated, true);
		assert.strictEqual(f1.sourceText, docLines.slice(180, 221).join('\n'), 'whole lines only');
		// The import is inside the window, but the remaining 82 bytes cannot hold one line of r1.
		assert.deepStrictEqual(context.files.length, 1);
		assert.deepStrictEqual(excluded(context), { [ExplainExclusionReason.Budget]: 1 });
	});

	test('large selections of empty or short lines: window bytes stay within budget (linear window construction)', async () => {
		// Deep: the F1 cap is min(32 KiB, 64 KiB default setting) = 32768 bytes.
		const cap = ExplainDepthBudgets.deep.maxFileBytes;
		assert.strictEqual(cap, 32768);
		const collector = new ExplainContextCollector(files, models, models.modelService, configuration);

		// 40,000 empty lines: n lines are n - 1 bytes, so 32,769 lines fit exactly.
		const empty = await write('empty.ts', '\n'.repeat(39_999));
		const emptyContext = await collector.collect({ workspaceFolder: ROOT, resource: empty, selection: { startLine: 0, startColumn: 0, endLine: 39_999, endColumn: 0 }, question: '', depth: 'deep' }, CancellationToken.None);
		const e1 = emptyContext.files[0];
		assert.deepStrictEqual([e1.startLine, e1.endLine, e1.bytes, e1.truncated], [1, 32_769, 32_768, true]);
		assert.strictEqual(e1.documentLineCount, 40_000);
		assert.strictEqual(e1.text.split('\n').length, 32_769);

		// 20,000 lines of 'ab': n lines are 3n - 1 bytes, so 10,923 lines are exactly 32,768 bytes.
		const short = await write('short.ts', lines(20_000, () => 'ab'));
		const shortContext = await collector.collect({ workspaceFolder: ROOT, resource: short, selection: { startLine: 100, startColumn: 0, endLine: 19_999, endColumn: 2 }, question: '', depth: 'deep' }, CancellationToken.None);
		const s1 = shortContext.files[0];
		assert.deepStrictEqual([s1.startLine, s1.endLine, s1.bytes, s1.truncated], [101, 11_023, 32_768, true]);
		assert.strictEqual(s1.bytes, utf8ByteLength(s1.text));
	});

	test('an adversarial ~1.4 MB line is redacted in linear time; the window budget then excludes it', async () => {
		// The whole document is redacted before windowing, so this line is scanned in full.
		const adversarial = 'a.'.repeat(400_000) + 'token: ' + 'token '.repeat(100_000) + 'password = "tail-secret"';
		const doc = ['const password = "s3cr3t";', adversarial, 'const after = 1;'].join('\n');
		const main = await write('main.ts', doc);
		const context = await collect(main, 'deep', 0);
		const f1 = context.files[0];
		// Line 2 alone exceeds the 32 KiB cap, so growth stops before it.
		assert.deepStrictEqual([f1.startLine, f1.endLine, f1.truncated], [1, 1, true]);
		assert.strictEqual(f1.text, 'const password = "[REDACTED]";');
		assert.strictEqual(f1.sourceText, 'const password = "s3cr3t";');
		assert.strictEqual(f1.redactions, 1);
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
	});

	test('prefix-sum window byte accounting equals the UTF-8 size of the joined window', () => {
		const sample = ['', 'a', 'é', '😀x', '', '中文', '\t  '];
		const bytes = new ExplainLineBytes(sample);
		for (let a = 0; a < sample.length; a++) {
			assert.strictEqual(bytes.line(a), utf8ByteLength(sample[a]));
			for (let b = a; b < sample.length; b++) {
				assert.strictEqual(bytes.window(a, b), utf8ByteLength(sample.slice(a, b + 1).join('\n')), `${a}-${b}`);
			}
		}
	});

	test('imports outside the disclosed F1 window are not followed', async () => {
		// Line 1 imports ./far; the selection is at line 201 with a 30-line radius (lines 171-231).
		const docLines = Array.from({ length: 300 }, (_, i) => `const v${i} = ${i};`);
		docLines[0] = 'import { far } from \'./far\';';
		docLines[200] = 'import { near } from \'./near\';';
		const main = await write('main.ts', docLines.join('\n'));
		await write('far.ts', 'export const far = 1;');
		await write('near.ts', 'export const near = 1;');
		files.reads.length = 0;
		files.stats.length = 0;
		const context = await collect(main, 'standard', 200);
		assert.deepStrictEqual([context.files[0].startLine, context.files[0].endLine], [171, 231]);
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['main.ts', 'near.ts']);
		assert.deepStrictEqual(context.excluded, []);
		assert.ok(!files.reads.some(p => p.includes('far')), 'far.ts is never read');
		assert.ok(!files.stats.some(p => p.includes('far')), 'far.ts is never even probed');
	});

	test('the setting is clamped to its documented bounds and never exceeds the depth budget', async () => {
		configuration = new TestConfigurationService({ 'noesis.explain.maxContextBytes': 1 });
		const main = await write('main.ts', lines(1000, () => 'z'.repeat(99)));
		const tiny = await collect(main, 'deep', 500);
		assert.ok(tiny.totalBytes <= 4 * 1024 && tiny.totalBytes > 3000, 'clamped up to the 4 KiB minimum');

		configuration = new TestConfigurationService({ 'noesis.explain.maxContextBytes': 10_000_000 });
		const huge = await collect(main, 'overview', 500);
		assert.ok(huge.totalBytes <= ExplainDepthBudgets.overview.maxFileBytes);
	});

	test('related files: head window capped by lines, truncated; file count budget', async () => {
		const main = await write('main.ts', ['import \'./r1\';', 'import \'./r2\';', 'import \'./r3\';', 'import \'./r4\';', 'import \'./r5\';'].join('\n'));
		await write('r1.ts', lines(1000, i => `const v${i} = ${i};`));
		for (const name of ['r2', 'r3', 'r4', 'r5']) {
			await write(`${name}.ts`, `export const ${name} = 1;`);
		}
		const context = await collect(main, 'overview');
		// Overview: at most 4 files, 80 head lines.
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['main.ts', 'r1.ts', 'r2.ts', 'r3.ts']);
		const r1 = context.files[1];
		assert.deepStrictEqual([r1.startLine, r1.endLine, r1.truncated], [1, 80, true]);
		assert.strictEqual(r1.sourceText, lines(80, i => `const v${i} = ${i};`));
		assert.strictEqual(context.files[2].truncated, false);
		assert.deepStrictEqual(excluded(context), { [ExplainExclusionReason.Budget]: 2 });
		assert.strictEqual(context.totalBytes, context.files.reduce((n, f) => n + utf8ByteLength(f.text), 0));
	});

	test('redaction: the disclosed text is redacted line by line; the source text and hash are not', async () => {
		const doc = 'const a = 1;\nconst apiToken = \'abc123\';\nconst b = 2;';
		const main = await write('main.ts', doc);
		const context = await collect(main);
		const f1 = context.files[0];
		assert.strictEqual(f1.text, 'const a = 1;\nconst apiToken = \'[REDACTED]\';\nconst b = 2;');
		assert.strictEqual(f1.sourceText, doc);
		assert.strictEqual(f1.redactions, 1);
		assert.strictEqual(context.totalRedactions, 1);
		assert.strictEqual(f1.bytes, utf8ByteLength(f1.text));
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
	});

	test('conditional files.exclude rules (when: $(basename).ts) apply to F1 and to related files', async () => {
		configuration = new TestConfigurationService({ 'files.exclude': { '**/*.js': { when: '$(basename).ts' } } });
		await write('lib/compiled.ts', 'export const compiled = 1;');
		const compiledJs = await write('lib/compiled.js', 'exports.compiled = 1;');
		const plainJs = await write('lib/plain.js', 'exports.plain = 1;');

		// F1: excluded only when the sibling exists.
		const seedExcluded = await collect(compiledJs);
		assert.deepStrictEqual(seedExcluded.files, []);
		assert.deepStrictEqual(excluded(seedExcluded), { [ExplainExclusionReason.Sensitive]: 1 });
		assert.deepStrictEqual((await collect(plainJs)).files.map(f => f.relativePath), ['lib/plain.js']);

		// Related files: the same rule.
		const main = await write('main.ts', ['import \'./lib/compiled.js\';', 'import \'./lib/plain.js\';'].join('\n'));
		files.reads.length = 0;
		const context = await collect(main);
		assert.deepStrictEqual(context.files.map(f => f.relativePath), ['main.ts', 'lib/plain.js']);
		assert.deepStrictEqual(excluded(context), { [ExplainExclusionReason.Sensitive]: 1 });
		assert.ok(!files.reads.includes('/workspace/lib/compiled.js'), 'excluded content is never read');
	});

	test('mixed-quote and partially redacted secrets: disclosed text has none, the source text is intact', async () => {
		const doc = [
			'const password = "can\'tguess";',
			`const token = "${'ghp' + '_' + 'abcdefghijklmnopqrstuvwxyz0123456789'}-tail-secret";`,
			'const secret = \'[REDACTED]leftover\';',
		].join('\n');
		const main = await write('main.ts', doc);
		const f1 = (await collect(main)).files[0];
		assert.strictEqual(f1.sourceText, doc);
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
		for (const secret of ['tguess', 'abcdefghijklmnopqrstuvwxyz', 'tail-secret', 'leftover']) {
			assert.ok(!f1.text.includes(secret), secret);
		}
		assert.strictEqual(f1.text.split('\n').length, 3);
		assert.strictEqual(f1.redactions, 3);
	});

	test('two escaped PEM keys on one line: neither body is disclosed and both are counted', async () => {
		const doc = [
			'export const keys = [',
			'\t"-----BEGIN PRIVATE KEY-----\\nKEYONEbody\\n-----END PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----\\nKEYTWObody\\n-----END RSA PRIVATE KEY-----",',
			'];',
		].join('\n');
		const config = await write('config.ts', doc);
		const context = await collect(config, 'standard', 1);
		const f1 = context.files[0];
		assert.strictEqual(f1.sourceText, doc);
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
		for (const secret of ['KEYONEbody', 'KEYTWObody']) {
			assert.ok(!f1.text.includes(secret), secret);
		}
		assert.strictEqual(f1.text.split('\n')[1], '\t"[REDACTED]", "[REDACTED]",');
		assert.strictEqual(f1.text.split('\n').length, 3);
		assert.strictEqual(f1.redactions, 2);
		assert.strictEqual(context.totalRedactions, 2);
	});

	test('a multi-line PEM block starting on the END line of another: neither body is disclosed and both are counted', async () => {
		const doc = [
			'const a = `-----BEGIN PRIVATE KEY-----',
			'BODYONE',
			'-----END PRIVATE KEY-----`, b = `-----BEGIN EC PRIVATE KEY-----',
			'BODYTWO',
			'-----END EC PRIVATE KEY-----`;',
			'after();',
		].join('\n');
		const main = await write('main.ts', doc);
		const context = await collect(main, 'standard', 2);
		const f1 = context.files[0];
		assert.strictEqual(f1.sourceText, doc);
		for (const secret of ['BODYONE', 'BODYTWO']) {
			assert.ok(!f1.text.includes(secret), secret);
		}
		assert.deepStrictEqual(f1.text.split('\n'), [
			'const a = `[REDACTED]',
			'[REDACTED]',
			'[REDACTED]`, b = `[REDACTED]',
			'[REDACTED]',
			'[REDACTED]`;',
			'after();',
		]);
		assert.strictEqual(f1.redactions, 2);
		assert.strictEqual(context.totalRedactions, 2);
	});

	test('a quoted secret assignment enclosing a PEM block: neither prefix, suffix nor body is disclosed', async () => {
		const doc = [
			'secret = "prefix-----BEGIN PRIVATE KEY-----BODYONE-----END PRIVATE KEY-----suffix";',
			'const password = "pre-----BEGIN EC PRIVATE KEY-----',
			'BODYTWO',
			'-----END EC PRIVATE KEY-----post";',
			'after();',
		].join('\n');
		const main = await write('main.ts', doc);
		const context = await collect(main, 'standard', 2);
		const f1 = context.files[0];
		assert.strictEqual(f1.sourceText, doc);
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
		for (const secret of ['prefix', 'BODYONE', 'suffix', 'pre-', 'BODYTWO', 'post']) {
			assert.ok(!f1.text.includes(secret), secret);
		}
		assert.deepStrictEqual(f1.text.split('\n'), [
			'secret = "[REDACTED]";',
			'const password = "[REDACTED]',
			'[REDACTED]',
			'[REDACTED]";',
			'after();',
		]);
		// Each assignment and each key once.
		assert.strictEqual(f1.redactions, 4);
		assert.strictEqual(context.totalRedactions, 4);
	});

	test('open secret strings: text after END, multi-line secrets and escaped delimiters are not disclosed', async () => {
		const doc = [
			'const pem = `', // 0
			'-----BEGIN PRIVATE KEY-----',
			'BODY',
			'-----END PRIVATE KEY-----',
			'sensitive-suffix`;', // 4
			'const apiToken = `line-one-secret',
			'line-two-secret`; const visible = 1;', // 6
			'password = "first\\',
			'still\\"secret',
			'end-secret"; ok();', // 9
			'after();',
		].join('\n');
		const main = await write('main.ts', doc);
		const context = await collect(main, 'standard', 5);
		const f1 = context.files[0];
		assert.strictEqual(f1.sourceText, doc);
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
		for (const secret of ['BODY', 'sensitive-suffix', 'line-one', 'line-two', 'first', 'still', 'end-secret']) {
			assert.ok(!f1.text.includes(secret), secret);
		}
		assert.deepStrictEqual(f1.text.split('\n'), [
			'const pem = `',
			'[REDACTED]',
			'[REDACTED]',
			'[REDACTED]',
			'[REDACTED]`;',
			'const apiToken = `[REDACTED]',
			'[REDACTED]`; const visible = 1;',
			'password = "[REDACTED]',
			'[REDACTED]',
			'[REDACTED]"; ok();',
			'after();',
		]);
		assert.strictEqual(f1.redactions, 3);
		assert.strictEqual(context.totalRedactions, 3);
	});

	test('triple-quoted secrets, single-line and multi-line, are not disclosed', async () => {
		const doc = [
			'password = """hunter2"""',
			'api_key = \'\'\'',
			'line-one-secret',
			'line-two \' still',
			'\'\'\'',
			'after()',
		].join('\n');
		const main = await write('settings.py', doc);
		const context = await collect(main, 'standard', 0);
		const f1 = context.files[0];
		assert.strictEqual(f1.sourceText, doc);
		assert.strictEqual(f1.contentHash, await computeWalkthroughContentHash(doc));
		for (const secret of ['hunter2', 'line-one-secret', 'still']) {
			assert.ok(!f1.text.includes(secret), secret);
		}
		assert.deepStrictEqual(f1.text.split('\n'), [
			'password = """[REDACTED]"""',
			'api_key = \'\'\'',
			'[REDACTED]',
			'[REDACTED]',
			'\'\'\'',
			'after()',
		]);
		assert.strictEqual(f1.redactions, 2);
	});

	test('cancellation while a stat is stalled rejects promptly', async () => {
		const main = await write('src/main.ts', 'x');
		const gate = new Gate();
		files.statGate = { resource: main, gate };
		const cts = new CancellationTokenSource();
		const pending = collect(main, 'standard', 0, cts.token);
		await gate.reached.p;
		cts.cancel();
		await assert.rejects(pending, (e: unknown) => e instanceof CancellationError);
		gate.release();
		cts.dispose();
	});

	test('cancellation while a model reference is being resolved rejects promptly and releases the late reference', async () => {
		const main = await write('main.ts', 'on disk');
		open(main, 'open buffer');
		const gate = new Gate();
		models.gate = gate;
		const cts = new CancellationTokenSource();
		const pending = collect(main, 'standard', 0, cts.token);
		await gate.reached.p;
		cts.cancel();
		await assert.rejects(pending, (e: unknown) => e instanceof CancellationError);
		gate.release();
		await new Promise<void>(resolve => setTimeout(resolve, 0));
		assert.strictEqual(models.liveReferences, 0, 'the reference that arrived after cancellation was disposed');
		cts.dispose();
	});

	test('cancellation rejects with a cancellation error', async () => {
		const main = await write('main.ts', 'x');
		const cts = new CancellationTokenSource();
		cts.cancel();
		await assert.rejects(collect(main, 'standard', 0, cts.token), (e: unknown) => e instanceof CancellationError);
		cts.dispose();
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
