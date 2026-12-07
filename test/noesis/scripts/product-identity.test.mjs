// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const product = JSON.parse(readFileSync(path.join(repoRoot, 'product.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

test('product.json defines Noesis-owned data and shared-data folders', () => {
	assert.equal(product.dataFolderName, '.noesis');
	assert.equal(product.sharedDataFolderName, '.noesis-shared');

	// Dev builds append -dev to dataFolderName (src/vs/platform/product/common/product.ts:48,
	// src/mainImpl.ts:478-481) and keep sharedDataFolderName unsuffixed.
	assert.equal(`${product.dataFolderName}-dev`, '.noesis-dev');
});

test('compatibility-sensitive product identity fields remain unchanged', () => {
	assert.equal(product.nameShort, 'Code - OSS');
	assert.equal(product.nameLong, 'Code - OSS');
	assert.equal(product.applicationName, 'code-oss');
	assert.equal(product.urlProtocol, 'code-oss');
	assert.equal(product.serverDataFolderName, '.vscode-server-oss');
	assert.equal(product.version, undefined);
	assert.equal(pkg.version, '1.149.0');
	assert.equal(typeof product.defaultChatAgent, 'object');
	assert.notEqual(product.defaultChatAgent, null);
	assert.equal(product.defaultChatAgent.extensionId, 'GitHub.copilot');
	assert.equal(product.defaultChatAgent.chatExtensionId, 'GitHub.copilot-chat');
	assert.equal(product.defaultChatAgent.providerExtensionId, 'vscode.github-authentication');
	assert.ok(product.trustedExtensionAuthAccess);
});
