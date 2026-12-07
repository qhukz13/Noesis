// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.
import { createHash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Read only a regular, bounded file below root, without traversing symlinks. */
async function source(root, relativePath) {
	if (!relativePath || /[\\:\x00-\x1f]/u.test(relativePath) || relativePath.split('/').some(part => !part || part === '.' || part === '..')) {
		throw new Error('Forbidden relative path');
	}
	let current = root;
	for (const part of relativePath.split('/')) {
		current = path.join(current, part);
		if ((await lstat(current)).isSymbolicLink()) {
			throw new Error('Symlink source refused');
		}
	}
	const stat = await lstat(current);
	if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
		throw new Error('Source must be a regular file of at most 2 MiB');
	}
	const text = (await readFile(current, 'utf8')).replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
	return { text, contentHash: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}` };
}

/** Collect only the references defined by format v1. */
function refs(plan) {
	return [...plan.scope, ...plan.steps.flatMap(step => [step.primary, ...step.related, ...step.claims.flatMap(claim => claim.evidence)])];
}

try {
	const args = process.argv.slice(2);
	if (args[0] === '--refresh' && args.length === 2) {
		const file = path.resolve(args[1]);
		if (path.basename(path.dirname(file)) !== 'walkthroughs' || path.basename(path.dirname(path.dirname(file))) !== '.noesis') {
			throw new Error('Plan must be in <workspace>/.noesis/walkthroughs/');
		}
		if ((await lstat(file)).isSymbolicLink()) {
			throw new Error('Symlink plan refused');
		}
		const plan = JSON.parse(await readFile(file, 'utf8'));
		if (plan.schemaVersion !== 1) {
			throw new Error('Only format v1 can be refreshed');
		}
		const root = path.resolve(path.dirname(file), '../..');
		for (const ref of refs(plan)) {
			if (ref.workspaceRootId !== '.' || ref.snapshot.kind !== 'buffer') {
				throw new Error('Unsupported source reference');
			}
			ref.snapshot.contentHash = (await source(root, ref.relativePath)).contentHash;
		}
		// Write only after every source has been read successfully. Ranges stay unchanged.
		await writeFile(file, `${JSON.stringify(plan, null, 2)}\n`);
		console.log(`Refreshed ${file}`);
	} else if (args.length === 1 || args.length === 3) {
		const file = path.resolve(args[0]);
		// Run in the workspace root to obtain a workspace-relative SourceRef.
		const relativePath = path.relative(process.cwd(), file).split(path.sep).join('/');
		const { text, contentHash } = await source(process.cwd(), relativePath);
		const lines = text.split('\n');
		const start = args.length === 3 ? Number(args[1]) : 1;
		const end = args.length === 3 ? Number(args[2]) : lines.length;
		if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > lines.length || (start === end && lines[end - 1].length === 0)) {
			throw new Error('Expected a non-empty, in-bounds 1-based inclusive line span');
		}
		console.log(JSON.stringify({ contentHash, sourceRef: {
			workspaceRootId: '.', relativePath, snapshot: { kind: 'buffer', contentHash },
			range: { startLine: start - 1, startColumn: 0, endLine: end - 1, endColumn: lines[end - 1].length }
		} }, null, 2));
	} else {
		throw new Error('Usage: node anchor.mjs <file> [first-line last-line] | --refresh <plan>');
	}
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
