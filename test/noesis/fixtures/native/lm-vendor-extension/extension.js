/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Test-only language model provider for test/noesis/e2e/native.e2e.mjs.
// Plain CommonJS, no build step, no dependencies, finalized `vscode.lm` API
// only (no enabledApiProposals). It never opens a network connection.
//
// Configuration (harness-supplied environment variables):
//   NOESIS_E2E_LM_MODE      `answer` (default) or `hang`
//   NOESIS_E2E_LM_RESPONSE  absolute path of the draft file streamed as the answer
//   NOESIS_E2E_LM_RECORD    absolute path of the JSON record written by this extension
//
// The record holds counts, roles and flags only, never message content.

'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const VENDOR = 'noesis-e2e';
const MODEL_ID = 'explain';
/** Upper bound of `hang` mode when no cancellation arrives. */
const HANG_TIMEOUT_MS = 90000;
const TEXT_CHUNKS = 4;

const mode = process.env.NOESIS_E2E_LM_MODE === 'hang' ? 'hang' : 'answer';
const recordFile = process.env.NOESIS_E2E_LM_RECORD || '';
const responseFile = process.env.NOESIS_E2E_LM_RESPONSE || '';

const record = {
	extension: 'noesis-e2e.lm-vendor-extension',
	vendor: VENDOR,
	mode,
	activated: false,
	providerRegistered: false,
	modelInfoRequests: 0,
	requests: 0,
	requestsCompleted: 0,
	lastRequest: null,
	textPartsSent: 0,
	dataPartsSent: 0,
	// The finalized API has no thinking part (LanguageModelThinkingPart is proposed API), so none are sent.
	thinkingPartsSent: 0,
	cancellationObserved: false,
	hangTimedOut: false,
	errors: [],
};

function writeRecord() {
	if (!recordFile) {
		return;
	}
	try {
		const tmp = recordFile + '.tmp';
		fs.mkdirSync(path.dirname(recordFile), { recursive: true });
		fs.writeFileSync(tmp, JSON.stringify(record, null, '\t'));
		fs.renameSync(tmp, recordFile);
	} catch {
		// The harness reports a missing or stale record as a failure.
	}
}

function roleName(role) {
	switch (role) {
		case vscode.LanguageModelChatMessageRole.User: return 'user';
		case vscode.LanguageModelChatMessageRole.Assistant: return 'assistant';
		// The System role (3) is passed through by the extension host but is not part of the finalized enum.
		case 3: return 'system';
		default: return 'role:' + String(role);
	}
}

function partKind(part) {
	if (part instanceof vscode.LanguageModelTextPart) {
		return 'text';
	}
	if (part instanceof vscode.LanguageModelDataPart) {
		return 'data';
	}
	if (part instanceof vscode.LanguageModelToolCallPart) {
		return 'toolCall';
	}
	if (part instanceof vscode.LanguageModelToolResultPart) {
		return 'toolResult';
	}
	return 'other';
}

/** Splits text into at most `count` non-empty chunks on code point boundaries. */
function splitIntoChunks(text, count) {
	const codePoints = Array.from(text);
	const size = Math.max(1, Math.ceil(codePoints.length / count));
	const chunks = [];
	for (let i = 0; i < codePoints.length; i += size) {
		chunks.push(codePoints.slice(i, i + size).join(''));
	}
	return chunks;
}

const tick = ms => new Promise(resolve => setTimeout(resolve, ms));

const model = {
	id: MODEL_ID,
	name: 'Noesis E2E Model',
	family: 'noesis-e2e',
	version: '1',
	detail: 'Test model (no network)',
	maxInputTokens: 1000000,
	maxOutputTokens: 8192,
	capabilities: { toolCalling: false, imageInput: false },
};

const provider = {
	provideLanguageModelChatInformation() {
		record.modelInfoRequests++;
		writeRecord();
		return [model];
	},

	async provideLanguageModelChatResponse(requestModel, messages, options, progress, token) {
		record.requests++;
		record.lastRequest = {
			modelId: requestModel.id,
			messageCount: messages.length,
			roles: messages.map(message => roleName(message.role)),
			contentPartKinds: messages.map(message => message.content.map(partKind)),
			toolsOffered: Array.isArray(options.tools) && options.tools.length > 0,
			toolCount: Array.isArray(options.tools) ? options.tools.length : 0,
		};
		let cancelListener;
		const cancelled = new Promise(resolve => {
			if (token.isCancellationRequested) {
				resolve();
				return;
			}
			cancelListener = token.onCancellationRequested(() => resolve());
		});
		cancelled.then(() => {
			record.cancellationObserved = true;
			writeRecord();
		});
		writeRecord();
		try {
			const text = fs.readFileSync(responseFile, 'utf8');
			const chunks = splitIntoChunks(text, TEXT_CHUNKS);
			if (mode === 'hang') {
				// One partial text part, then wait for cancellation (bounded).
				progress.report(new vscode.LanguageModelTextPart(chunks[0]));
				record.textPartsSent++;
				writeRecord();
				const timedOut = await Promise.race([cancelled.then(() => false), tick(HANG_TIMEOUT_MS).then(() => true)]);
				record.hangTimedOut = timedOut;
				writeRecord();
				return;
			}
			// Several streamed text parts, then (like GitHub Copilot's final chunk
			// `text,text,data:stateful_marker,data:usage`, ADR-006) the last two
			// text parts followed directly by two data parts.
			const head = chunks.slice(0, Math.max(0, chunks.length - 2));
			const tail = chunks.slice(head.length);
			for (const chunk of head) {
				if (token.isCancellationRequested) {
					return;
				}
				progress.report(new vscode.LanguageModelTextPart(chunk));
				record.textPartsSent++;
				await tick(40);
			}
			if (token.isCancellationRequested) {
				return;
			}
			for (const chunk of tail) {
				progress.report(new vscode.LanguageModelTextPart(chunk));
				record.textPartsSent++;
			}
			progress.report(new vscode.LanguageModelDataPart(new TextEncoder().encode('noesis-e2e-marker'), 'stateful_marker'));
			record.dataPartsSent++;
			progress.report(vscode.LanguageModelDataPart.json({ prompt_tokens: 1234, completion_tokens: 567, total_tokens: 1801 }, 'usage'));
			record.dataPartsSent++;
			record.requestsCompleted++;
		} catch (error) {
			record.errors.push(error && error.constructor ? error.constructor.name : typeof error);
			throw error;
		} finally {
			cancelListener?.dispose();
			writeRecord();
		}
	},

	async provideTokenCount(_model, text) {
		const value = typeof text === 'string' ? text : text.content.map(part => part instanceof vscode.LanguageModelTextPart ? part.value : '').join('');
		return Math.ceil(value.length / 4);
	},
};

function activate(context) {
	record.activated = true;
	context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(VENDOR, provider));
	record.providerRegistered = true;
	writeRecord();
}

function deactivate() { }

module.exports = { activate, deactivate };
