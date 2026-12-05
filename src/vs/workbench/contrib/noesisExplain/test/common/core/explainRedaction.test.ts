/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { countExplainRedactions, EXPLAIN_REDACTED, ExplainRedactionKind, redactExplainText } from '../../../common/explainRedaction.js';

function lineCount(text: string): number {
	return text.split('\n').length;
}

// Test-only fake secrets, built by concatenation so that no literal token sits in the source.
const OPENAI = 'sk-' + 'proj-' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
const GITHUB = 'ghp' + '_' + 'abcdefghijklmnopqrstuvwxyz0123456789';
const AWS = 'AKIA' + 'IOSFODNN7EXAMPLE';
const SLACK = 'xoxb' + '-123456789012-abcdefABCDEF';

suite('Noesis explain redaction', () => {

	test('token formats are replaced; the line count is preserved', () => {
		for (const [name, secret] of [['openai', OPENAI], ['github', GITHUB], ['aws', AWS], ['slack', SLACK]]) {
			const input = `first line\nconst client = make(${secret}, other);\nlast line`;
			const result = redactExplainText(input);
			assert.strictEqual(lineCount(result.text), lineCount(input), name);
			assert.ok(!result.text.includes(secret), name);
			assert.strictEqual(result.text.split('\n')[1], `const client = make(${EXPLAIN_REDACTED}, other);`, name);
			assert.deepStrictEqual(result.redactions, [{ kind: ExplainRedactionKind.Token, startLine: 1, endLine: 1 }], name);
		}
	});

	test('quoted password, secret, token and api_key assignments keep the name', () => {
		const input = [
			'password = "hunter2"',
			'const clientSecret: string = \'s3cr3t\';',
			'DB_TOKEN := `abc`',
			'{ "api_key": "k-123" }',
			'apiKey: \'xyz\',',
		].join('\n');
		const result = redactExplainText(input);
		assert.deepStrictEqual(result.text.split('\n'), [
			'password = "[REDACTED]"',
			'const clientSecret: string = \'[REDACTED]\';',
			'DB_TOKEN := `[REDACTED]`',
			'{ "api_key": "[REDACTED]" }',
			'apiKey: \'[REDACTED]\',',
		]);
		assert.strictEqual(result.redactions.length, 5);
		assert.ok(result.redactions.every(r => r.kind === ExplainRedactionKind.Assignment));
	});

	test('assignment values containing the other quote type or escaped quotes are redacted completely', () => {
		const input = [
			'password = "can\'tguess"',
			'secret = \'it\\\'s-hidden\'',
			'const apiKey = `back"tick\'mix`;',
			'{ "token": "a\\"quoted\\"secret", "user": "bob" }',
		].join('\n');
		const result = redactExplainText(input);
		assert.deepStrictEqual(result.text.split('\n'), [
			'password = "[REDACTED]"',
			'secret = \'[REDACTED]\'',
			'const apiKey = `[REDACTED]`;',
			'{ "token": "[REDACTED]", "user": "bob" }',
		]);
		for (const secret of ['tguess', 'hidden', 'tick', 'mix', 'quoted', 'secret"']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.strictEqual(result.redactions.length, 4);
		assert.strictEqual(lineCount(result.text), lineCount(input));
	});

	test('partially redacted values are still redacted as a whole', () => {
		const withToken = redactExplainText(`password = "${GITHUB}-and-more-secret"`);
		assert.strictEqual(withToken.text, `password = "${EXPLAIN_REDACTED}"`);
		assert.strictEqual(withToken.redactions.length, 1);

		const withMarker = redactExplainText('password = "[REDACTED]realsecret"');
		assert.strictEqual(withMarker.text, `password = "${EXPLAIN_REDACTED}"`);
		assert.strictEqual(withMarker.redactions.length, 1);

		const markerOnly = redactExplainText('password = "[REDACTED]"');
		assert.strictEqual(markerOnly.text, 'password = "[REDACTED]"');
		assert.strictEqual(markerOnly.redactions.length, 0, 'a literal marker alone hides nothing');
	});

	test('a token inside an assignment is redacted once', () => {
		const result = redactExplainText(`token = "${GITHUB}"`);
		assert.strictEqual(result.text, `token = "${EXPLAIN_REDACTED}"`);
		assert.strictEqual(result.redactions.length, 1);
	});

	test('multi-line PEM private key blocks are replaced line by line', () => {
		const input = [
			'const key = `',
			'-----BEGIN RSA PRIVATE KEY-----',
			'MIIEowIBAAKCAQEA1',
			'abcdefabcdef',
			'-----END RSA PRIVATE KEY-----`;',
			'after();',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			'const key = `',
			EXPLAIN_REDACTED,
			EXPLAIN_REDACTED,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}\`;`,
			'after();',
		]);
		assert.deepStrictEqual(result.redactions, [{ kind: ExplainRedactionKind.PrivateKey, startLine: 1, endLine: 4 }]);
	});

	test('secrets before a multi-line BEGIN marker and after its END marker are redacted and counted', () => {
		const input = [
			'x();',
			'password = "p4ssw0rd"; const key = `-----BEGIN RSA PRIVATE KEY-----',
			'MIIEowIBAAKCAQEA1',
			`-----END RSA PRIVATE KEY-----\`; const t = "${AWS}"; const api_key = 'k3y';`,
			'after();',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			'x();',
			`password = "${EXPLAIN_REDACTED}"; const key = \`${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}\`; const t = "${EXPLAIN_REDACTED}"; const api_key = '${EXPLAIN_REDACTED}';`,
			'after();',
		]);
		for (const secret of ['p4ssw0rd', AWS, 'k3y']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.Assignment, startLine: 1, endLine: 1 },
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 1, endLine: 3 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 3, endLine: 3 },
			{ kind: ExplainRedactionKind.Token, startLine: 3, endLine: 3 },
		]);
		assert.strictEqual(countExplainRedactions(result.redactions, 3, 3), 3, 'a window starting at the END line counts its suffix secrets');
	});

	test('single-line and unterminated PEM blocks', () => {
		const single = redactExplainText('const k = "-----BEGIN PRIVATE KEY-----\\nMIIabc\\n-----END PRIVATE KEY-----";');
		assert.strictEqual(single.text, `const k = "${EXPLAIN_REDACTED}";`);
		assert.strictEqual(single.redactions.length, 1);

		const input = 'a\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA\nmore';
		const open = redactExplainText(input);
		assert.strictEqual(lineCount(open.text), lineCount(input));
		assert.deepStrictEqual(open.text.split('\n'), ['a', EXPLAIN_REDACTED, EXPLAIN_REDACTED, EXPLAIN_REDACTED]);
		assert.deepStrictEqual(open.redactions, [{ kind: ExplainRedactionKind.PrivateKey, startLine: 1, endLine: 3 }]);
	});

	test('ordinary code is unchanged', () => {
		const input = [
			'function getToken(name: string): string {',
			'\tconst tokens = lexer.tokenize(source);',
			'\treturn tokens.length > 0 ? tokens[0] : \'\';',
			'}',
			'const task = \'sk-short\';',
			'',
			'\r',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(result.text, input);
		assert.deepStrictEqual(result.redactions, []);
	});

	test('counts redactions intersecting a window', () => {
		const input = ['password = "a"', 'x', '-----BEGIN EC PRIVATE KEY-----', 'abc', '-----END EC PRIVATE KEY-----', `t(${AWS})`].join('\n');
		const { redactions } = redactExplainText(input);
		assert.strictEqual(redactions.length, 3);
		assert.strictEqual(countExplainRedactions(redactions, 0, 5), 3);
		assert.strictEqual(countExplainRedactions(redactions, 1, 1), 0);
		assert.strictEqual(countExplainRedactions(redactions, 3, 3), 1, 'a window starting inside a PEM block counts it');
		assert.strictEqual(countExplainRedactions(redactions, 4, 5), 2);
	});

	test('line count is preserved for many lines and empty input', () => {
		assert.strictEqual(redactExplainText('').text, '');
		const input = Array.from({ length: 50 }, (_, i) => i % 7 === 0 ? `secret = "v${i}"` : `line ${i}`).join('\n');
		assert.strictEqual(lineCount(redactExplainText(input).text), 50);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
