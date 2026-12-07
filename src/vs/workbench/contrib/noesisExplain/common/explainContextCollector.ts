/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Bounded, read-only collection of the `IExplainContext` disclosed to an
 * explanation model.
 *
 * - F1 is the selection (or cursor line) of the request's document plus a
 *   depth-dependent number of surrounding lines.
 * - F2… are files named by relative import specifiers in the disclosed F1
 *   window (never elsewhere in the document) (JS/TS `import …
 *   from './x'`, `import('./x')`, `require('./x')`, Python `from .x import`),
 *   resolved lexically below the workspace folder (no index, no embeddings).
 *   Each window is the head of the file, capped.
 * - Budgets: `ExplainDepthBudgets` and `noesis.explain.maxContextBytes`, in
 *   UTF-8 bytes of the disclosed (redacted) text, truncated on line boundaries.
 * - Cancellation: every stat, read, model resolution and hash is raced against
 *   the token, so a stalled call never keeps a cancelled collection pending.
 * - Exclusions: `files.exclude` (including `when` sibling clauses), `.git`/`node_modules`, secret-looking names,
 *   binaries, symbolic links, paths outside the workspace folder and files
 *   over 2 MiB. No content of an excluded file is read.
 * - An open text model (including a dirty buffer) is preferred over the file
 *   on disk; an open model whose file does not exist (an orphaned buffer) is
 *   used too, after the same path checks on the existing ancestor folders.
 *   Each file is read exactly once; its window, redaction and
 *   content hash all come from that one snapshot. The hash uses the
 *   walkthrough helper, so the compiled plan's anchors verify at playback.
 *
 * Read-only: it stats and reads files and text models, nothing else. Uses only
 * common service interfaces, so it is testable with injected services.
 */

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../base/common/errors.js';
import { IExpression, parse as parseGlob } from '../../../../base/common/glob.js';
import { IReference } from '../../../../base/common/lifecycle.js';
import { ResourceSet } from '../../../../base/common/map.js';
import { dirname, isEqual, isEqualOrParent, joinPath, relativePath as getRelativePath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { EndOfLinePreference } from '../../../../editor/common/model.js';
import { IModelService } from '../../../../editor/common/services/model.js';
import { IResolvedTextEditorModel, ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { FileOperationResult, FileSystemProviderErrorCode, IFileService, toFileOperationResult, toFileSystemProviderErrorCode } from '../../../../platform/files/common/files.js';
import { computeWalkthroughContentHash, normalizeWalkthroughText } from '../../noesisWalkthrough/common/walkthroughAnchor.js';
import { WalkthroughPlanLimits } from '../../noesisWalkthrough/common/walkthroughPlan.js';
import { getForbiddenPathReason, utf8ByteLength } from '../../noesisWalkthrough/common/walkthroughPlanValidator.js';
import { ExplainDepth, ExplainDepthBudgets, ExplainSettingDefaults, ExplainSettings, IExplainDepthBudget, IExplainRequest } from './explain.js';
import { ExplainExclusionReason, explainContextFileId, IExplainContext, IExplainContextExclusion, IExplainContextFile } from './explainContext.js';
import { countExplainRedactions, IExplainRedaction, redactExplainText } from './explainRedaction.js';
import { readExplainSetting } from './explainSettings.js';

/** Whether a stat failed because the resource does not exist. */
function isFileNotFound(error: unknown): boolean {
	return error instanceof Error && (toFileSystemProviderErrorCode(error) === FileSystemProviderErrorCode.FileNotFound || toFileOperationResult(error) === FileOperationResult.FILE_NOT_FOUND);
}

/** Lines of context above and below the selection in F1, per depth. */
export const EXPLAIN_SEED_CONTEXT_LINES: Readonly<Record<ExplainDepth, number>> = Object.freeze({ overview: 15, standard: 30, deep: 60 });

/** Maximum head lines of a related file, per depth (bytes are capped separately). */
export const EXPLAIN_RELATED_HEAD_LINES: Readonly<Record<ExplainDepth, number>> = Object.freeze({ overview: 80, standard: 150, deep: 300 });

/** Largest file the collector reads (the walkthrough source limit, 2 MiB). */
export const EXPLAIN_MAX_SOURCE_FILE_BYTES = WalkthroughPlanLimits.maxSourceFileBytes;

/** Upper bound on distinct import specifiers examined in F1 (bounds file system probing). */
const MAX_SPECIFIERS = 64;

const JS_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];

/** `.js` written in TS ESM imports may name a `.ts` source. */
const JS_TO_TS: { readonly [ext: string]: readonly string[] } = {
	'.js': ['.ts', '.tsx'],
	'.jsx': ['.tsx'],
	'.mjs': ['.mts'],
	'.cjs': ['.cts'],
};

const EXCLUDED_SEGMENTS = new Set(['.git', 'node_modules']);

const EXCLUSION_ORDER: readonly ExplainExclusionReason[] = [
	ExplainExclusionReason.Sensitive,
	ExplainExclusionReason.Binary,
	ExplainExclusionReason.TooLarge,
	ExplainExclusionReason.Budget,
	ExplainExclusionReason.Unavailable,
];

/** Returns the effective total byte budget: the depth's budget capped by the (clamped) setting. */
export function getExplainContextByteBudget(budget: IExplainDepthBudget, setting: unknown): number {
	let value = typeof setting === 'number' && Number.isFinite(setting) ? Math.floor(setting) : ExplainSettingDefaults.maxContextBytes;
	value = Math.min(Math.max(value, ExplainSettingDefaults.minContextBytes), ExplainSettingDefaults.maxContextBytesCeiling);
	return Math.min(budget.maxContextBytes, value);
}

/**
 * Whether a file name or path is sensitive by name alone: `.env*`, `*.pem`,
 * `*.key`, `id_*`, names containing `secret` or `credential`, or any
 * `.git`/`node_modules` segment. `relativePath` is `/`-separated.
 */
export function isExplainSensitivePath(relativePath: string): boolean {
	const segments = relativePath.split('/');
	if (segments.some(segment => EXCLUDED_SEGMENTS.has(segment.toLowerCase()))) {
		return true;
	}
	const name = segments[segments.length - 1].toLowerCase();
	return name.startsWith('.env')
		|| name.endsWith('.pem')
		|| name.endsWith('.key')
		|| name.startsWith('id_')
		|| name.includes('secret')
		|| name.includes('credential');
}

const JS_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])(\.\.?\/[^'"\n]*)\1/g;
const PY_FROM_IMPORT = /^[ \t]*from[ \t]+(\.+)([A-Za-z_][A-Za-z0-9_.]*)?[ \t]+import[ \t]+\(?([^\n#]*)/gm;
const PY_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Finds relative import specifiers in `text` (the document at `resource`) and
 * returns their candidate files in order of first appearance. Lexical only.
 */
export function findExplainImportCandidates(resource: URI, text: string): URI[][] {
	const dir = dirname(resource);
	const seen = new Set<string>();
	const found: { index: number; candidates: URI[] }[] = [];

	const add = (index: number, key: string, candidates: URI[]) => {
		if (!seen.has(key) && candidates.length) {
			seen.add(key);
			found.push({ index, candidates });
		}
	};

	JS_SPECIFIER.lastIndex = 0;
	for (let match = JS_SPECIFIER.exec(text); match; match = JS_SPECIFIER.exec(text)) {
		const specifier = match[2].replace(/[?#].*$/, '');
		if (!specifier || specifier.endsWith('/')) {
			continue;
		}
		const base = joinPath(dir, specifier);
		const candidates: URI[] = [base];
		const ext = /\.[A-Za-z0-9]+$/.exec(specifier)?.[0].toLowerCase();
		if (ext && JS_TO_TS[ext]) {
			const stem = base.path.substring(0, base.path.length - ext.length);
			for (const tsExt of JS_TO_TS[ext]) {
				candidates.push(base.with({ path: stem + tsExt }));
			}
		}
		for (const jsExt of JS_EXTENSIONS) {
			candidates.push(base.with({ path: base.path + jsExt }));
		}
		for (const jsExt of JS_EXTENSIONS) {
			candidates.push(joinPath(base, `index${jsExt}`));
		}
		add(match.index, `js:${base.toString()}`, candidates);
	}

	PY_FROM_IMPORT.lastIndex = 0;
	for (let match = PY_FROM_IMPORT.exec(text); match; match = PY_FROM_IMPORT.exec(text)) {
		let pkg = dir;
		for (let level = 1; level < match[1].length; level++) {
			pkg = dirname(pkg);
		}
		const pyModule = (base: URI): URI[] => [base.with({ path: base.path + '.py' }), joinPath(base, '__init__.py')];
		if (match[2]) {
			const base = joinPath(pkg, ...match[2].split('.').filter(Boolean));
			add(match.index, `py:${base.toString()}`, pyModule(base));
		} else {
			// `from . import a, b as c`: each name may be a module.
			for (const part of match[3].split(',')) {
				const name = part.trim().split(/\s+/)[0]?.replace(/\)$/, '');
				if (name && PY_IDENTIFIER.test(name)) {
					const base = joinPath(pkg, name);
					add(match.index, `py:${base.toString()}`, pyModule(base));
				}
			}
		}
	}

	return found.sort((a, b) => a.index - b.index).slice(0, MAX_SPECIFIERS).map(f => f.candidates);
}

/** A file read once: normalised lines, redaction and hash of that one snapshot. */
interface ISnapshot {
	readonly relativePath: string;
	readonly lines: readonly string[];
	readonly redactedLines: readonly string[];
	readonly redactions: readonly IExplainRedaction[];
	readonly contentHash: string;
}

type ReadOutcome = ISnapshot | ExplainExclusionReason;

function hasControlCharacter(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) {
			return true;
		}
	}
	return false;
}

function throwIfCancelled(token: CancellationToken): void {
	if (token.isCancellationRequested) {
		throw new CancellationError();
	}
}

/**
 * Races `promise` against `token`: rejects with a {@link CancellationError} as
 * soon as the token is cancelled, even if `promise` never settles (a stalled
 * stat, read or model resolution). A value that arrives after cancellation is
 * handed to `disposeLate` (e.g. to release a model reference).
 */
export function raceExplainCancellation<T>(promise: Promise<T>, token: CancellationToken, disposeLate?: (value: T) => void): Promise<T> {
	if (token.isCancellationRequested) {
		promise.then(value => disposeLate?.(value), () => { /* ignored after cancellation */ });
		return Promise.reject(new CancellationError());
	}
	return new Promise<T>((resolve, reject) => {
		let settled = false;
		const listener = token.onCancellationRequested(() => {
			listener.dispose();
			if (!settled) {
				settled = true;
				reject(new CancellationError());
			}
		});
		promise.then(value => {
			listener.dispose();
			if (settled) {
				disposeLate?.(value);
			} else {
				settled = true;
				resolve(value);
			}
		}, error => {
			listener.dispose();
			if (!settled) {
				settled = true;
				reject(error);
			}
		});
	});
}

/**
 * Byte accounting of windows over redacted lines (lines plus `\n`
 * separators) with prefix sums: built once in O(lines), each window is O(1),
 * so growing a window line by line stays linear even for huge selections.
 */
export class ExplainLineBytes {
	private readonly _prefix: number[];

	constructor(lines: readonly string[]) {
		this._prefix = new Array<number>(lines.length + 1);
		this._prefix[0] = 0;
		for (let i = 0; i < lines.length; i++) {
			this._prefix[i + 1] = this._prefix[i] + utf8ByteLength(lines[i]);
		}
	}

	/** UTF-8 bytes of the zero-based line `i`, without separator. */
	line(i: number): number {
		return this._prefix[i + 1] - this._prefix[i];
	}

	/** UTF-8 bytes of the zero-based inclusive window `[start, end]` joined with `\n`. */
	window(start: number, end: number): number {
		return this._prefix[end + 1] - this._prefix[start] + (end - start);
	}
}

export class ExplainContextCollector {

	constructor(
		private readonly _fileService: IFileService,
		private readonly _textModelService: ITextModelService,
		private readonly _modelService: Pick<IModelService, 'getModel'>,
		private readonly _configurationService: IConfigurationService,
	) { }

	/**
	 * Collects the context of `request`. Never discloses an excluded file.
	 * Throws a {@link CancellationError} when cancelled; any other failure to
	 * read a file excludes that file (`unavailable`).
	 */
	async collect(request: IExplainRequest, token: CancellationToken): Promise<IExplainContext> {
		throwIfCancelled(token);
		const budget = ExplainDepthBudgets[request.depth] ?? ExplainDepthBudgets.standard;
		const totalBudget = getExplainContextByteBudget(budget, readExplainSetting(this._configurationService, ExplainSettings.maxContextBytes));
		const root = request.workspaceFolder;
		const exclusions = new Map<ExplainExclusionReason, number>();
		const exclude = (reason: ExplainExclusionReason) => exclusions.set(reason, (exclusions.get(reason) ?? 0) + 1);
		const files: IExplainContextFile[] = [];
		let used = 0;

		const result = (): IExplainContext => ({
			workspaceFolder: root,
			files,
			totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
			totalRedactions: files.reduce((sum, f) => sum + f.redactions, 0),
			excluded: EXCLUSION_ORDER.filter(r => exclusions.has(r)).map((reason): IExplainContextExclusion => ({ reason, count: exclusions.get(reason)! })),
		});

		// F1: the selection's document.
		const seed = await this._read(root, request.resource, token);
		if (typeof seed === 'string') {
			exclude(seed);
			return result();
		}
		const seedFile = this._seedWindow(seed, request, Math.min(budget.maxFileBytes, totalBudget));
		if (!seedFile) {
			exclude(ExplainExclusionReason.TooLarge);
			return result();
		}
		files.push(seedFile);
		used += seedFile.bytes;

		// F2…: relative imports in the disclosed F1 window only, resolved lexically.
		// Imports outside the window are not shown to the model and are not followed.
		const visited = new ResourceSet([request.resource]);
		const specifiers = findExplainImportCandidates(request.resource, seedFile.sourceText);
		for (const candidates of specifiers) {
			throwIfCancelled(token);
			const inRoot = candidates.filter(c => isEqualOrParent(c, root) && !isEqual(c, root));
			if (inRoot.length === 0) {
				exclude(ExplainExclusionReason.Unavailable);
				continue;
			}
			const resource = await this._firstExisting(inRoot, token);
			if (!resource || visited.has(resource)) {
				continue;
			}
			visited.add(resource);
			if (files.length >= budget.maxFiles || totalBudget - used <= 0) {
				exclude(ExplainExclusionReason.Budget);
				continue;
			}
			const snapshot = await this._read(root, resource, token);
			if (typeof snapshot === 'string') {
				exclude(snapshot);
				continue;
			}
			const remaining = totalBudget - used;
			const file = this._headWindow(snapshot, explainContextFileId(files.length + 1), EXPLAIN_RELATED_HEAD_LINES[request.depth] ?? EXPLAIN_RELATED_HEAD_LINES.standard, Math.min(budget.maxFileBytes, remaining));
			if (!file) {
				exclude(remaining < budget.maxFileBytes ? ExplainExclusionReason.Budget : ExplainExclusionReason.TooLarge);
				continue;
			}
			files.push(file);
			used += file.bytes;
		}

		return result();
	}

	/**
	 * Returns the first candidate that exists, as a file or as an open model
	 * without a file (an orphaned buffer), or undefined. Only stats.
	 */
	private async _firstExisting(candidates: readonly URI[], token: CancellationToken): Promise<URI | undefined> {
		for (const candidate of candidates) {
			let exists = false;
			try {
				exists = (await raceExplainCancellation(this._fileService.stat(candidate), token)).isFile;
			} catch (e) {
				if (e instanceof CancellationError) {
					throw e;
				}
				exists = isFileNotFound(e) && !!this._modelService.getModel(candidate);
			}
			throwIfCancelled(token);
			if (exists) {
				return candidate;
			}
		}
		return undefined;
	}

	/**
	 * Applies every exclusion rule, then reads `resource` once. Name-based rules
	 * run before any I/O; content is read only after every stat check passed.
	 */
	private async _read(root: URI, resource: URI, token: CancellationToken): Promise<ReadOutcome> {
		if (!isEqualOrParent(resource, root) || isEqual(resource, root)) {
			return ExplainExclusionReason.Unavailable;
		}
		const relativePath = getRelativePath(root, resource);
		// Control characters in a path could forge prompt structure; reject them with other odd paths.
		if (!relativePath || getForbiddenPathReason(relativePath) || hasControlCharacter(relativePath)) {
			return ExplainExclusionReason.Unavailable;
		}
		if (isExplainSensitivePath(relativePath) || await this._isFilesExcluded(root, resource, relativePath, token)) {
			return ExplainExclusionReason.Sensitive;
		}

		// No symbolic link may be traversed below the workspace folder. A path
		// that stops existing at some segment is acceptable only for an open
		// model (an orphaned buffer): there is nothing below it to traverse.
		let current = root;
		let isFile = false;
		let orphaned = false;
		let size = 0;
		try {
			for (const segment of relativePath.split('/')) {
				current = joinPath(current, segment);
				let stat: Awaited<ReturnType<IFileService['stat']>>;
				try {
					stat = await raceExplainCancellation(this._fileService.stat(current), token);
				} catch (e) {
					if (!(e instanceof CancellationError) && isFileNotFound(e) && this._modelService.getModel(resource)) {
						orphaned = true;
						break;
					}
					throw e;
				}
				if (stat.isSymbolicLink) {
					return ExplainExclusionReason.Unavailable;
				}
				isFile = stat.isFile;
				size = stat.size;
			}
		} catch (e) {
			if (e instanceof CancellationError) {
				throw e;
			}
			return ExplainExclusionReason.Unavailable;
		}
		if (!isFile && !orphaned) {
			return ExplainExclusionReason.Unavailable;
		}

		let text: string;
		const open = this._modelService.getModel(resource);
		if (open) {
			// The open (possibly dirty) buffer is what the user sees.
			let reference: IReference<IResolvedTextEditorModel> | undefined;
			try {
				// A reference that resolves after cancellation is released immediately.
				reference = await raceExplainCancellation(this._textModelService.createModelReference(resource), token, late => late.dispose());
				// Text models drop the BOM and treat CR, LF and CRLF as line breaks.
				text = reference.object.textEditorModel.getValue(EndOfLinePreference.LF);
			} catch (e) {
				if (e instanceof CancellationError) {
					throw e;
				}
				return ExplainExclusionReason.Unavailable;
			} finally {
				reference?.dispose();
			}
			if (text.indexOf(String.fromCharCode(0)) !== -1) {
				return ExplainExclusionReason.Binary;
			}
			if (utf8ByteLength(text) > EXPLAIN_MAX_SOURCE_FILE_BYTES) {
				return ExplainExclusionReason.TooLarge;
			}
		} else {
			if (size > EXPLAIN_MAX_SOURCE_FILE_BYTES) {
				return ExplainExclusionReason.TooLarge;
			}
			let bytes: Uint8Array;
			try {
				const content = await raceExplainCancellation(this._fileService.readFile(resource, { limits: { size: EXPLAIN_MAX_SOURCE_FILE_BYTES } }, token), token);
				bytes = content.value.buffer;
			} catch (e) {
				if (e instanceof CancellationError) {
					throw e;
				}
				throwIfCancelled(token);
				return ExplainExclusionReason.Unavailable;
			}
			throwIfCancelled(token);
			if (bytes.byteLength > EXPLAIN_MAX_SOURCE_FILE_BYTES) {
				return ExplainExclusionReason.TooLarge;
			}
			if (bytes.includes(0)) {
				return ExplainExclusionReason.Binary;
			}
			try {
				text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
			} catch {
				return ExplainExclusionReason.Binary;
			}
		}

		// One snapshot: lines, redaction and hash all derive from `normalized`.
		const normalized = normalizeWalkthroughText(text);
		const contentHash = await raceExplainCancellation(computeWalkthroughContentHash(normalized), token);
		const redacted = redactExplainText(normalized);
		return {
			relativePath,
			lines: normalized.split('\n'),
			redactedLines: redacted.text.split('\n'),
			redactions: redacted.redactions,
			contentHash,
		};
	}

	/**
	 * Applies `files.exclude`, including conditional (`when: $(basename).ts`)
	 * clauses: siblings are checked with a stat in the matched entry's own
	 * folder. Every ancestor folder is matched too, so an excluded folder
	 * excludes everything below it.
	 */
	private async _isFilesExcluded(root: URI, resource: URI, relativePath: string, token: CancellationToken): Promise<boolean> {
		const expression = this._configurationService.getValue<IExpression>('files.exclude', { resource });
		if (!expression || typeof expression !== 'object') {
			return false;
		}
		const matcher = parseGlob(expression);
		const segments = relativePath.split('/');
		for (let i = 1; i <= segments.length; i++) {
			const parent = joinPath(root, ...segments.slice(0, i - 1));
			const hasSibling = async (name: string): Promise<boolean> => {
				// A sibling is a plain name in the same folder; anything else never matches.
				if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
					return false;
				}
				try {
					return await raceExplainCancellation(this._fileService.exists(joinPath(parent, name)), token);
				} catch (e) {
					if (e instanceof CancellationError) {
						throw e;
					}
					return false;
				}
			};
			if (await matcher(segments.slice(0, i).join('/'), segments[i - 1], hasSibling)) {
				return true;
			}
			throwIfCancelled(token);
		}
		return false;
	}

	/** F1: the selection's lines plus up to N lines on each side, within `cap` bytes. */
	private _seedWindow(snapshot: ISnapshot, request: IExplainRequest, cap: number): IExplainContextFile | undefined {
		const lineCount = snapshot.lines.length;
		const clamp = (line: number) => Math.min(Math.max(Number.isSafeInteger(line) ? line : 0, 0), lineCount - 1);
		const s = clamp(request.selection.startLine);
		let e = Math.max(s, clamp(request.selection.endLine));
		// A selection ending at column 0 of a following line does not include that line.
		if (e > s && request.selection.endColumn === 0 && request.selection.endLine === e) {
			e--;
		}
		const radius = EXPLAIN_SEED_CONTEXT_LINES[request.depth] ?? EXPLAIN_SEED_CONTEXT_LINES.standard;
		const bytes = new ExplainLineBytes(snapshot.redactedLines);
		if (bytes.line(s) > cap) {
			return undefined;
		}
		let a = s;
		let b = s;
		while (b < e && bytes.window(a, b + 1) <= cap) {
			b++;
		}
		const wantedStart = Math.max(0, s - radius);
		const wantedEnd = Math.min(lineCount - 1, e + radius);
		let canGrowUp = b === e;
		let canGrowDown = b === e;
		while (canGrowUp || canGrowDown) {
			if (canGrowUp) {
				canGrowUp = a > wantedStart && bytes.window(a - 1, b) <= cap;
				if (canGrowUp) {
					a--;
				}
			}
			if (canGrowDown) {
				canGrowDown = b < wantedEnd && bytes.window(a, b + 1) <= cap;
				if (canGrowDown) {
					b++;
				}
			}
		}
		const truncated = a > wantedStart || b < wantedEnd;
		return this._file(snapshot, explainContextFileId(1), a, b, bytes, truncated);
	}

	/** Related file: its head, at most `maxLines` lines and `cap` bytes. */
	private _headWindow(snapshot: ISnapshot, id: string, maxLines: number, cap: number): IExplainContextFile | undefined {
		const bytes = new ExplainLineBytes(snapshot.redactedLines);
		if (bytes.line(0) > cap) {
			return undefined;
		}
		const last = Math.min(snapshot.lines.length, maxLines) - 1;
		let b = 0;
		while (b < last && bytes.window(0, b + 1) <= cap) {
			b++;
		}
		return this._file(snapshot, id, 0, b, bytes, b < snapshot.lines.length - 1);
	}

	/** Builds the context file for the zero-based inclusive window `[a, b]`. */
	private _file(snapshot: ISnapshot, id: string, a: number, b: number, lineBytes: ExplainLineBytes, truncated: boolean): IExplainContextFile {
		return {
			id,
			relativePath: snapshot.relativePath,
			startLine: a + 1,
			endLine: b + 1,
			documentLineCount: snapshot.lines.length,
			text: snapshot.redactedLines.slice(a, b + 1).join('\n'),
			sourceText: snapshot.lines.slice(a, b + 1).join('\n'),
			contentHash: snapshot.contentHash,
			bytes: lineBytes.window(a, b),
			redactions: countExplainRedactions(snapshot.redactions, a, b),
			truncated,
		};
	}
}
