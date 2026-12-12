// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

// PERF-07: the built-in Copilot Chat extension must not activate at startup by itself.
// Startup / first-use activation is owned by src/vs/workbench/contrib/noesisPerformance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const copilot = JSON.parse(readFileSync(path.join(repoRoot, 'extensions', 'copilot', 'package.json'), 'utf8'));
const product = JSON.parse(readFileSync(path.join(repoRoot, 'product.json'), 'utf8'));

test('the Copilot extension is the default chat agent the contribution activates', () => {
	assert.equal(`${copilot.publisher}.${copilot.name}`.toLowerCase(), product.defaultChatAgent.chatExtensionId.toLowerCase());
});

test('Copilot declares no eager activation event', () => {
	for (const eager of ['*', 'onStartupFinished']) {
		assert.ok(!copilot.activationEvents.includes(eager), `${eager} must not be declared (PERF-07)`);
	}
});

test('implicit first-use activation paths are still contributed', () => {
	// onLanguageModelChatProvider:copilot (selectLanguageModels / sendChatRequest, Explain model picker)
	assert.ok(copilot.contributes.languageModelChatProviders.some(p => p.vendor === 'copilot'));
	// onChatParticipant / IChatService.activateDefaultAgent
	assert.ok(copilot.contributes.chatParticipants.some(p => p.isDefault));
	// onCommand:* for every contributed command
	assert.ok(copilot.contributes.commands.length > 0);
	for (const event of ['onUri', 'onSpeech', 'onFileSystem:ccreq', 'onFileSystem:ccsettings']) {
		assert.ok(copilot.activationEvents.includes(event), `${event} is still declared`);
	}
});
