/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type JsonObject = { [key: string]: unknown };

export const TEST_HASH = 'sha256:' + '0123456789abcdef'.repeat(4);

export function testRef(relativePath = 'src/main.ts', startLine = 0): JsonObject {
	return {
		workspaceRootId: '.',
		relativePath,
		snapshot: { kind: 'buffer', contentHash: TEST_HASH },
		range: { startLine, startColumn: 0, endLine: startLine + 1, endColumn: 4 },
	};
}

export function testStep(id: string, next: string | undefined, requires: string[] = []): JsonObject {
	const step: JsonObject = {
		id,
		title: `Step ${id}`,
		primary: testRef(`src/${id}.ts`),
		claims: [{
			text: `Claim of ${id}`,
			basis: 'source-observation',
			evidence: [testRef(`src/${id}.ts`, 2)],
			limitations: ['Only the happy path.'],
		}],
		related: [testRef('src/shared.ts')],
		requires,
	};
	if (next !== undefined) {
		step.next = next;
	}
	return step;
}

/** A valid plan with five linear steps s1 → s5. Steps are stored out of order on purpose. */
export function createValidPlan(): JsonObject {
	return {
		schemaVersion: 1,
		id: 'test-plan',
		revision: 1,
		title: 'Test plan',
		scope: [testRef('src')],
		coverageGaps: ['Error handling is not covered.'],
		entryStepId: 's1',
		steps: [
			testStep('s3', 's4', ['s1']),
			testStep('s1', 's2'),
			testStep('s2', 's3', ['s1']),
			testStep('s5', undefined, ['s2', 's4']),
			testStep('s4', 's5'),
		],
	};
}

export function asObject(value: unknown): JsonObject {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('not an object');
	}
	return value as JsonObject;
}

export function asArray(value: unknown): unknown[] {
	if (!Array.isArray(value)) {
		throw new Error('not an array');
	}
	return value;
}

/** Step by id in a plan created by {@link createValidPlan}. */
export function stepById(plan: JsonObject, id: string): JsonObject {
	const step = asArray(plan.steps).map(asObject).find(s => s.id === id);
	if (!step) {
		throw new Error(`no step ${id}`);
	}
	return step;
}
