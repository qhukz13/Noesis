/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { WalkthroughPlanIssueCode, WalkthroughPlanLimits } from '../../common/walkthroughPlan.js';
import { getForbiddenPathReason, utf8ByteLength, validateWalkthroughPlan } from '../../common/walkthroughPlanValidator.js';
import { asArray, asObject, createValidPlan, JsonObject, stepById, testRef, testStep } from './walkthroughTestUtils.js';

function validate(plan: unknown) {
	return validateWalkthroughPlan(JSON.stringify(plan));
}

function codes(plan: unknown): string[] {
	const result = validate(plan);
	return result.issues ? result.issues.map(i => i.code) : [];
}

/** Applies `mutate` to a fresh valid plan and returns the issue codes. */
function codesAfter(mutate: (plan: JsonObject) => void): string[] {
	const plan = createValidPlan();
	mutate(plan);
	return codes(plan);
}

function assertOnly(actual: string[], code: WalkthroughPlanIssueCode, label?: string): void {
	assert.ok(actual.length > 0, `${label ?? ''}: expected issue ${code}, got none`);
	assert.deepStrictEqual([...new Set(actual)], [code], label);
}

function firstPrimaryRange(plan: JsonObject): JsonObject {
	return asObject(asObject(stepById(plan, 's1').primary).range);
}

suite('Noesis walkthrough plan validator', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	suite('valid plan', () => {

		test('a valid 5-step plan is accepted and ordered by entryStepId/next', () => {
			const result = validate(createValidPlan());
			assert.strictEqual(result.issues, undefined);
			assert.ok(result.plan);
			assert.deepStrictEqual(result.orderedSteps?.map(s => s.id), ['s1', 's2', 's3', 's4', 's5']);
			assert.deepStrictEqual(result.plan.steps.map(s => s.id), ['s3', 's1', 's2', 's5', 's4']);
			assert.strictEqual(result.plan.id, 'test-plan');
			assert.strictEqual(result.plan.revision, 1);
			assert.strictEqual(result.orderedSteps?.[4].next, undefined);
			assert.deepStrictEqual(result.orderedSteps?.[0].primary.range, { startLine: 0, startColumn: 0, endLine: 1, endColumn: 4 });
		});

		test('validation is deterministic', () => {
			const text = JSON.stringify(createValidPlan());
			assert.deepStrictEqual(validateWalkthroughPlan(text), validateWalkthroughPlan(text));
		});

		test('a single step plan without next is valid', () => {
			const plan = createValidPlan();
			plan.steps = [testStep('only', undefined)];
			plan.entryStepId = 'only';
			assert.deepStrictEqual(codes(plan), []);
		});

		test('strings at the length limit and ranges ending on a following line are valid', () => {
			assert.deepStrictEqual(codesAfter(p => { p.title = 'x'.repeat(WalkthroughPlanLimits.maxStringLength); }), []);
			assert.deepStrictEqual(codesAfter(p => { Object.assign(firstPrimaryRange(p), { startLine: 0, startColumn: 9, endLine: 1, endColumn: 0 }); }), []);
		});

		test('limits at their maximum are valid', () => {
			assert.deepStrictEqual(codesAfter(p => { p.scope = Array.from({ length: WalkthroughPlanLimits.maxScopeRefs }, () => testRef()); }), []);
			assert.deepStrictEqual(codesAfter(p => { p.coverageGaps = Array.from({ length: WalkthroughPlanLimits.maxCoverageGaps }, () => 'gap'); }), []);
			assert.deepStrictEqual(codesAfter(p => { stepById(p, 's1').related = Array.from({ length: WalkthroughPlanLimits.maxRefsPerStep - 2 }, () => testRef()); }), []);
		});
	});

	suite('parse-error', () => {
		test('invalid JSON', () => {
			assertOnly(validateWalkthroughPlan('{ not json').issues!.map(i => i.code), WalkthroughPlanIssueCode.ParseError);
			assertOnly(validateWalkthroughPlan('').issues!.map(i => i.code), WalkthroughPlanIssueCode.ParseError);
			assertOnly(validateWalkthroughPlan(JSON.stringify(createValidPlan()) + ',').issues!.map(i => i.code), WalkthroughPlanIssueCode.ParseError);
		});
	});

	suite('schema', () => {

		test('root must be an object', () => {
			assertOnly(codes([]), WalkthroughPlanIssueCode.Schema);
			assertOnly(codes(null), WalkthroughPlanIssueCode.Schema);
			assertOnly(codes('plan'), WalkthroughPlanIssueCode.Schema);
		});

		test('schemaVersion missing or of the wrong type', () => {
			assertOnly(codesAfter(p => { delete p.schemaVersion; }), WalkthroughPlanIssueCode.Schema);
			assertOnly(codesAfter(p => { p.schemaVersion = '1'; }), WalkthroughPlanIssueCode.Schema);
		});

		test('wrong types', () => {
			assertOnly(codesAfter(p => { p.title = 5; }), WalkthroughPlanIssueCode.Schema, 'title');
			assertOnly(codesAfter(p => { p.id = ''; }), WalkthroughPlanIssueCode.Schema, 'empty id');
			assertOnly(codesAfter(p => { p.revision = 0; }), WalkthroughPlanIssueCode.Schema, 'revision 0');
			assertOnly(codesAfter(p => { p.revision = 1.5; }), WalkthroughPlanIssueCode.Schema, 'revision 1.5');
			assertOnly(codesAfter(p => { p.revision = '1'; }), WalkthroughPlanIssueCode.Schema, 'revision string');
			assertOnly(codesAfter(p => { p.scope = {}; }), WalkthroughPlanIssueCode.Schema, 'scope');
			assertOnly(codesAfter(p => { p.coverageGaps = [1]; }), WalkthroughPlanIssueCode.Schema, 'coverageGaps');
			assertOnly(codesAfter(p => { p.steps = 's1'; }), WalkthroughPlanIssueCode.Schema, 'steps');
			assertOnly(codesAfter(p => { p.entryStepId = null; }), WalkthroughPlanIssueCode.Schema, 'entryStepId');
			assertOnly(codesAfter(p => { asArray(p.steps)[0] = 'step'; }), WalkthroughPlanIssueCode.Schema, 'step');
			assertOnly(codesAfter(p => { stepById(p, 's1').next = 2; }), WalkthroughPlanIssueCode.Schema, 'next');
			assertOnly(codesAfter(p => { stepById(p, 's1').requires = 's0'; }), WalkthroughPlanIssueCode.Schema, 'requires');
			assertOnly(codesAfter(p => { stepById(p, 's1').primary = 'src/a.ts'; }), WalkthroughPlanIssueCode.Schema, 'primary');
			assertOnly(codesAfter(p => { asObject(asArray(stepById(p, 's1').claims)[0]).basis = 'guess'; }), WalkthroughPlanIssueCode.Schema, 'basis');
			assertOnly(codesAfter(p => { asObject(asArray(stepById(p, 's1').claims)[0]).limitations = [false]; }), WalkthroughPlanIssueCode.Schema, 'limitations');
			assertOnly(codesAfter(p => { asObject(stepById(p, 's1').primary).workspaceRootId = 3; }), WalkthroughPlanIssueCode.Schema, 'workspaceRootId');
			assertOnly(codesAfter(p => { firstPrimaryRange(p).endLine = '1'; }), WalkthroughPlanIssueCode.Schema, 'range value');
			assertOnly(codesAfter(p => { asObject(stepById(p, 's1').primary).range = [0, 0, 1, 0]; }), WalkthroughPlanIssueCode.Schema, 'range');
		});

		test('missing properties at every level', () => {
			for (const key of ['id', 'revision', 'title', 'scope', 'coverageGaps', 'entryStepId', 'steps']) {
				assertOnly(codesAfter(p => { delete p[key]; }), WalkthroughPlanIssueCode.Schema, `plan.${key}`);
			}
			for (const key of ['id', 'title', 'primary', 'claims', 'related', 'requires']) {
				assertOnly(codesAfter(p => { delete stepById(p, 's1')[key]; }), WalkthroughPlanIssueCode.Schema, `step.${key}`);
			}
			for (const key of ['text', 'basis', 'evidence', 'limitations']) {
				assertOnly(codesAfter(p => { delete asObject(asArray(stepById(p, 's1').claims)[0])[key]; }), WalkthroughPlanIssueCode.Schema, `claim.${key}`);
			}
			for (const key of ['workspaceRootId', 'relativePath', 'snapshot', 'range']) {
				assertOnly(codesAfter(p => { delete asObject(stepById(p, 's1').primary)[key]; }), WalkthroughPlanIssueCode.Schema, `ref.${key}`);
			}
			for (const key of ['kind', 'contentHash']) {
				assertOnly(codesAfter(p => { delete asObject(asObject(stepById(p, 's1').primary).snapshot)[key]; }), WalkthroughPlanIssueCode.Schema, `snapshot.${key}`);
			}
			for (const key of ['startLine', 'startColumn', 'endLine', 'endColumn']) {
				assertOnly(codesAfter(p => { delete firstPrimaryRange(p)[key]; }), WalkthroughPlanIssueCode.Schema, `range.${key}`);
			}
		});

		test('unknown properties at every level', () => {
			assertOnly(codesAfter(p => { p.extra = true; }), WalkthroughPlanIssueCode.Schema, 'plan');
			assertOnly(codesAfter(p => { stepById(p, 's1').extra = true; }), WalkthroughPlanIssueCode.Schema, 'step');
			assertOnly(codesAfter(p => { asObject(asArray(stepById(p, 's1').claims)[0]).extra = true; }), WalkthroughPlanIssueCode.Schema, 'claim');
			assertOnly(codesAfter(p => { asObject(stepById(p, 's1').primary).extra = true; }), WalkthroughPlanIssueCode.Schema, 'ref');
			assertOnly(codesAfter(p => { asObject(asObject(stepById(p, 's1').primary).snapshot).commit = 'abc'; }), WalkthroughPlanIssueCode.Schema, 'snapshot');
			assertOnly(codesAfter(p => { firstPrimaryRange(p).extra = 1; }), WalkthroughPlanIssueCode.Schema, 'range');
			assertOnly(codesAfter(p => { asObject(asArray(p.scope)[0]).symbol = {}; }), WalkthroughPlanIssueCode.Schema, 'scope ref');
			assertOnly(validateWalkthroughPlan(JSON.stringify(createValidPlan()).replace('{', '{"__proto__":{"x":1},')).issues!.map(i => i.code), WalkthroughPlanIssueCode.Schema, '__proto__');
		});

		test('diagramId and branches are rejected', () => {
			const diagram = validate((() => { const p = createValidPlan(); stepById(p, 's2').diagramId = 'd1'; return p; })());
			assert.deepStrictEqual(diagram.issues?.map(i => [i.code, i.path]), [[WalkthroughPlanIssueCode.Schema, 'steps[2].diagramId']]);
			assertOnly(codesAfter(p => { p.branches = []; }), WalkthroughPlanIssueCode.Schema, 'plan branches');
			assertOnly(codesAfter(p => { stepById(p, 's1').branches = []; }), WalkthroughPlanIssueCode.Schema, 'step branches');
		});

		test('snapshot kind other than buffer', () => {
			assertOnly(codesAfter(p => { asObject(asObject(stepById(p, 's1').primary).snapshot).kind = 'git'; }), WalkthroughPlanIssueCode.Schema, 'git');
			assertOnly(codesAfter(p => { asObject(asObject(stepById(p, 's1').primary).snapshot).kind = 'file'; }), WalkthroughPlanIssueCode.Schema, 'file');
		});

		test('bad hash format', () => {
			const hex = '0123456789abcdef'.repeat(4);
			for (const hash of ['', hex, 'sha256:' + hex.toUpperCase(), 'sha256:' + hex.substring(1), 'sha256:' + hex + '0', 'sha1:' + hex, 'sha256:' + hex.replace('a', 'g'), 7]) {
				assertOnly(codesAfter(p => { asObject(asObject(stepById(p, 's1').primary).snapshot).contentHash = hash; }), WalkthroughPlanIssueCode.Schema, String(hash));
			}
		});

		test('issues carry JSON paths', () => {
			const result = validate((() => { const p = createValidPlan(); delete asObject(asArray(stepById(p, 's1').claims)[0]).text; return p; })());
			assert.deepStrictEqual(result.issues?.map(i => i.path), ['steps[1].claims[0].text']);
		});
	});

	suite('unsupported-version', () => {
		test('schemaVersion other than 1', () => {
			for (const version of [0, 2, 1.5, -1]) {
				assert.deepStrictEqual(codesAfter(p => { p.schemaVersion = version; p.unknownFutureField = true; }), [WalkthroughPlanIssueCode.UnsupportedVersion], String(version));
			}
		});
	});

	suite('graph', () => {

		test('duplicate-id', () => {
			assertOnly(codesAfter(p => { stepById(p, 's4').id = 's2'; }), WalkthroughPlanIssueCode.DuplicateId);
		});

		test('missing-target for entryStepId, next and requires', () => {
			assertOnly(codesAfter(p => { p.entryStepId = 'nope'; }), WalkthroughPlanIssueCode.MissingTarget, 'entry');
			assertOnly(codesAfter(p => { stepById(p, 's2').next = 'nope'; }), WalkthroughPlanIssueCode.MissingTarget, 'next');
			assertOnly(codesAfter(p => { stepById(p, 's2').requires = ['nope']; }), WalkthroughPlanIssueCode.MissingTarget, 'requires');
		});

		test('cycle', () => {
			const plan = createValidPlan();
			stepById(plan, 's5').next = 's2';
			const result = validate(plan);
			assert.deepStrictEqual(result.issues?.map(i => [i.code, i.path]), [[WalkthroughPlanIssueCode.Cycle, 'steps[3].next']]);
			assertOnly(codesAfter(p => { stepById(p, 's1').next = 's1'; delete stepById(p, 's5').next; }).filter(c => c === WalkthroughPlanIssueCode.Cycle), WalkthroughPlanIssueCode.Cycle, 'self');
		});

		test('unreachable-step', () => {
			const plan = createValidPlan();
			delete stepById(plan, 's4').next;
			stepById(plan, 's5').requires = [];
			const result = validate(plan);
			assert.deepStrictEqual(result.issues?.map(i => [i.code, i.path]), [[WalkthroughPlanIssueCode.UnreachableStep, 'steps[3]']]);
		});

		test('prerequisite-order', () => {
			assertOnly(codesAfter(p => { stepById(p, 's2').requires = ['s4']; }), WalkthroughPlanIssueCode.PrerequisiteOrder, 'later');
			assertOnly(codesAfter(p => { stepById(p, 's2').requires = ['s2']; }), WalkthroughPlanIssueCode.PrerequisiteOrder, 'self');
		});
	});

	suite('invalid-range', () => {
		const cases: [string, JsonObject][] = [
			['negative line', { startLine: -1 }],
			['negative column', { endColumn: -2 }],
			['non-integer', { startColumn: 0.5 }],
			['infinite', { endLine: 1e400 }],
			['empty', { startLine: 3, startColumn: 2, endLine: 3, endColumn: 2 }],
			['reversed lines', { startLine: 4, endLine: 2 }],
			['reversed columns', { startLine: 2, startColumn: 5, endLine: 2, endColumn: 1 }],
		];
		for (const [label, patch] of cases) {
			test(label, () => {
				const plan = createValidPlan();
				Object.assign(firstPrimaryRange(plan), patch);
				// 1e400 cannot be produced by JSON.stringify; patch the text instead.
				const text = JSON.stringify(plan).replace('"endLine":null', '"endLine":1e400');
				const issues = validateWalkthroughPlan(text).issues;
				assert.deepStrictEqual(issues?.map(i => i.code), [WalkthroughPlanIssueCode.InvalidRange]);
			});
		}
	});

	suite('forbidden-path', () => {
		const forbidden: [string, string][] = [
			['absolute', '/etc/passwd'],
			['double slash', '//server/share'],
			['backslash', 'src\\main.ts'],
			['dot segment', './src/main.ts'],
			['dot only', '.'],
			['dot dot segment', 'src/../../secret'],
			['dot dot only', '..'],
			['empty segment', 'src//main.ts'],
			['trailing slash', 'src/'],
			['empty path', ''],
			['URI scheme', 'file:///etc/passwd'],
			['URI scheme without slashes', 'vscode-remote:x'],
			['https', 'https://example.com/a.ts'],
			['drive letter', 'C:/Windows/win.ini'],
			['drive letter relative', 'c:boot.ini'],
		];
		for (const [label, path] of forbidden) {
			test(label, () => {
				assert.ok(getForbiddenPathReason(path), path);
				assertOnly(codesAfter(p => { asObject(stepById(p, 's3').primary).relativePath = path; }), WalkthroughPlanIssueCode.ForbiddenPath, 'primary');
				assertOnly(codesAfter(p => { asObject(asArray(p.scope)[0]).relativePath = path; }), WalkthroughPlanIssueCode.ForbiddenPath, 'scope');
				assertOnly(codesAfter(p => { asObject(asArray(asObject(asArray(stepById(p, 's3').claims)[0]).evidence)[0]).relativePath = path; }), WalkthroughPlanIssueCode.ForbiddenPath, 'evidence');
			});
		}

		test('ordinary relative paths are allowed', () => {
			for (const path of ['a', 'src/main.ts', '.noesis/walkthroughs/x.walkthrough.json', 'a/.b/c..d/e.', 'dir with space/ü.ts']) {
				assert.strictEqual(getForbiddenPathReason(path), undefined, path);
			}
		});
	});

	suite('limit-exceeded', () => {

		test('plan byte size, counted as UTF-8', () => {
			const big = JSON.stringify(createValidPlan()) + ' '.repeat(WalkthroughPlanLimits.maxPlanFileBytes);
			assertOnly(validateWalkthroughPlan(big).issues!.map(i => i.code), WalkthroughPlanIssueCode.LimitExceeded, 'ascii');
			// Fewer UTF-16 code units than the limit, but more UTF-8 bytes.
			const multiByte = 'é'.repeat(WalkthroughPlanLimits.maxPlanFileBytes / 2 + 1);
			assert.ok(multiByte.length < WalkthroughPlanLimits.maxPlanFileBytes);
			assertOnly(validateWalkthroughPlan(multiByte).issues!.map(i => i.code), WalkthroughPlanIssueCode.LimitExceeded, 'utf-8');
			// Exactly at the limit is not a limit issue.
			const exact = JSON.stringify(createValidPlan());
			const padded = exact + ' '.repeat(WalkthroughPlanLimits.maxPlanFileBytes - exact.length);
			assert.strictEqual(validateWalkthroughPlan(padded).issues, undefined);
		});

		test('utf8ByteLength', () => {
			assert.strictEqual(utf8ByteLength(''), 0);
			assert.strictEqual(utf8ByteLength('a'), 1);
			assert.strictEqual(utf8ByteLength('é'), 2);
			assert.strictEqual(utf8ByteLength('€'), 3);
			assert.strictEqual(utf8ByteLength('😀'), 4);
			assert.strictEqual(utf8ByteLength('\uD800'), 3);
		});

		test('step count', () => {
			assertOnly(codesAfter(p => { p.steps = []; }), WalkthroughPlanIssueCode.LimitExceeded, 'min');
			assertOnly(codesAfter(p => {
				const steps = Array.from({ length: WalkthroughPlanLimits.maxSteps + 1 }, (_, i) => testStep(`t${i}`, i < WalkthroughPlanLimits.maxSteps ? `t${i + 1}` : undefined));
				p.steps = steps;
				p.entryStepId = 't0';
			}), WalkthroughPlanIssueCode.LimitExceeded, 'max');
			assert.deepStrictEqual(codesAfter(p => {
				p.steps = Array.from({ length: WalkthroughPlanLimits.maxSteps }, (_, i) => testStep(`t${i}`, i < WalkthroughPlanLimits.maxSteps - 1 ? `t${i + 1}` : undefined));
				p.entryStepId = 't0';
			}), [], 'exactly max');
		});

		test('string length', () => {
			const long = 'x'.repeat(WalkthroughPlanLimits.maxStringLength + 1);
			assertOnly(codesAfter(p => { p.title = long; }), WalkthroughPlanIssueCode.LimitExceeded, 'title');
			assertOnly(codesAfter(p => { asObject(asArray(stepById(p, 's1').claims)[0]).text = long; }), WalkthroughPlanIssueCode.LimitExceeded, 'claim text');
			assertOnly(codesAfter(p => { p.coverageGaps = [long]; }), WalkthroughPlanIssueCode.LimitExceeded, 'gap');
		});

		test('claims per step', () => {
			assertOnly(codesAfter(p => {
				const claims = asArray(stepById(p, 's1').claims);
				stepById(p, 's1').claims = Array.from({ length: WalkthroughPlanLimits.maxClaimsPerStep + 1 }, () => ({ ...asObject(claims[0]), evidence: [] }));
			}), WalkthroughPlanIssueCode.LimitExceeded);
		});

		test('refs per step (primary + related + evidence)', () => {
			// 1 primary + 1 evidence + 15 related = 17
			assertOnly(codesAfter(p => { stepById(p, 's1').related = Array.from({ length: WalkthroughPlanLimits.maxRefsPerStep - 1 }, () => testRef()); }), WalkthroughPlanIssueCode.LimitExceeded, 'related');
			// 1 primary + 1 related + 15 evidence = 17
			assertOnly(codesAfter(p => { asObject(asArray(stepById(p, 's1').claims)[0]).evidence = Array.from({ length: WalkthroughPlanLimits.maxRefsPerStep - 1 }, () => testRef()); }), WalkthroughPlanIssueCode.LimitExceeded, 'evidence');
		});

		test('scope refs', () => {
			assertOnly(codesAfter(p => { p.scope = Array.from({ length: WalkthroughPlanLimits.maxScopeRefs + 1 }, () => testRef()); }), WalkthroughPlanIssueCode.LimitExceeded);
		});

		test('coverage gaps', () => {
			assertOnly(codesAfter(p => { p.coverageGaps = Array.from({ length: WalkthroughPlanLimits.maxCoverageGaps + 1 }, () => 'gap'); }), WalkthroughPlanIssueCode.LimitExceeded);
		});
	});
});
