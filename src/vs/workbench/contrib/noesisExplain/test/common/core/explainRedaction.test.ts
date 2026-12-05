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

	test('several single-line PEM blocks on one line are all redacted', () => {
		const input = [
			'export const keys = [',
			'\t"-----BEGIN PRIVATE KEY-----\\nKEYONEbody\\n-----END PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----\\nKEYTWObody\\n-----END RSA PRIVATE KEY-----", password = "p4ss"',
			'];',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			'export const keys = [',
			`\t"${EXPLAIN_REDACTED}", "${EXPLAIN_REDACTED}", password = "${EXPLAIN_REDACTED}"`,
			'];',
		]);
		for (const secret of ['KEYONEbody', 'KEYTWObody', 'p4ss']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 1, endLine: 1 },
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 1, endLine: 1 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 1, endLine: 1 },
		]);
	});

	test('a multi-line PEM block starting on the END line of another is redacted', () => {
		const input = [
			'const a = `-----BEGIN PRIVATE KEY-----',
			'BODYONE',
			'-----END PRIVATE KEY-----`, b = `-----BEGIN EC PRIVATE KEY-----',
			'BODYTWO',
			'-----END EC PRIVATE KEY-----`; "-----BEGIN PRIVATE KEY-----\\nBODYTHREE\\n-----END PRIVATE KEY-----"',
			'after();',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			`const a = \`${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}\`, b = \`${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}\`; "${EXPLAIN_REDACTED}"`,
			'after();',
		]);
		for (const secret of ['BODYONE', 'BODYTWO', 'BODYTHREE']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 0, endLine: 2 },
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 2, endLine: 4 },
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 4, endLine: 4 },
		]);
		assert.strictEqual(countExplainRedactions(result.redactions, 2, 2), 2, 'the shared line counts both blocks');
	});

	test('a quoted secret assignment enclosing a single-line PEM block is redacted as a whole; the assignment and the key are each counted once', () => {
		const input = [
			'x();',
			'secret = "prefix-----BEGIN PRIVATE KEY-----BODY-----END PRIVATE KEY-----suffix"; after();',
			`const cfg = { api_key: 'pre\\n-----BEGIN RSA PRIVATE KEY-----\\nKEYBODY\\n-----END RSA PRIVATE KEY-----\\npost', id: ${AWS} };`,
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			'x();',
			`secret = "${EXPLAIN_REDACTED}"; after();`,
			`const cfg = { api_key: '${EXPLAIN_REDACTED}', id: ${EXPLAIN_REDACTED} };`,
		]);
		for (const secret of ['prefix', 'BODY', 'suffix', 'pre\\n', 'KEYBODY', 'post', AWS]) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 1, endLine: 1 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 1, endLine: 1 },
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 2, endLine: 2 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 2, endLine: 2 },
			{ kind: ExplainRedactionKind.Token, startLine: 2, endLine: 2 },
		]);
		// No state leaks between calls through the global patterns.
		assert.deepStrictEqual(redactExplainText(input), result);
	});

	test('a quoted secret assignment enclosing a multi-line PEM block hides the prefix and the suffix', () => {
		const input = [
			'const secret = "prefix-----BEGIN PRIVATE KEY-----',
			'BODY',
			'-----END PRIVATE KEY-----suffix"; const token = "t0k3n";',
			'after();',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			`const secret = "${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}"; const token = "${EXPLAIN_REDACTED}";`,
			'after();',
		]);
		for (const secret of ['prefix', 'BODY', 'suffix', 't0k3n']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.Assignment, startLine: 0, endLine: 2 },
			{ kind: ExplainRedactionKind.PrivateKey, startLine: 0, endLine: 2 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 2, endLine: 2 },
		]);
	});

	test('a template literal holding a key hides every line up to its closing delimiter, including text after END', () => {
		for (const opening of [['const pem = `-----BEGIN PRIVATE KEY-----'], ['const pem = `', '-----BEGIN PRIVATE KEY-----']]) {
			const input = [
				...opening,
				'BODY',
				'-----END PRIVATE KEY-----',
				'sensitive-suffix`; visible();',
				'after();',
			].join('\n');
			const result = redactExplainText(input);
			const first = opening.length - 1; // The line with the BEGIN marker.
			assert.strictEqual(lineCount(result.text), lineCount(input));
			assert.deepStrictEqual(result.text.split('\n'), [
				...(opening.length === 2 ? ['const pem = `'] : []),
				opening.length === 2 ? EXPLAIN_REDACTED : `const pem = \`${EXPLAIN_REDACTED}`,
				EXPLAIN_REDACTED,
				EXPLAIN_REDACTED,
				`${EXPLAIN_REDACTED}\`; visible();`,
				'after();',
			]);
			for (const secret of ['BODY', 'sensitive-suffix']) {
				assert.ok(!result.text.includes(secret), secret);
			}
			assert.deepStrictEqual(result.redactions, [{ kind: ExplainRedactionKind.PrivateKey, startLine: first, endLine: first + 3 }]);
		}
	});

	test('a multi-line secret string without a key is hidden until its closing delimiter', () => {
		const input = [
			'const apiToken = `line-one-secret',
			'line-two-secret',
			'',
			'line-three-secret`; const visible = 1; password = "p";',
			'after();',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			`const apiToken = \`${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}\`; const visible = 1; password = "${EXPLAIN_REDACTED}";`,
			'after();',
		]);
		assert.ok(!result.text.includes('-secret'));
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.Assignment, startLine: 0, endLine: 3 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 3, endLine: 3 },
		]);
	});

	test('an escaped closing quote does not end an open secret string; unclosed at the end, everything stays hidden', () => {
		const input = [
			'password = "first\\',
			'still\\"secret',
			'end-secret"; ok();',
			'token = \'abc',
			'more \\\' text',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			`password = "${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
			`${EXPLAIN_REDACTED}"; ok();`,
			`token = '${EXPLAIN_REDACTED}`,
			EXPLAIN_REDACTED,
		]);
		for (const secret of ['first', 'still', 'end-secret', 'abc', 'text']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.Assignment, startLine: 0, endLine: 2 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 3, endLine: 4 },
		]);
	});

	test('triple-quoted secret values are redacted on one line', () => {
		const input = [
			'password = """hunter2"""',
			'secret = \'\'\'it\'s "quoted"\'\'\'; visible = 1',
			'token = """"""',
		].join('\n');
		const result = redactExplainText(input);
		assert.deepStrictEqual(result.text.split('\n'), [
			`password = """${EXPLAIN_REDACTED}"""`,
			`secret = '''${EXPLAIN_REDACTED}'''; visible = 1`,
			'token = """"""',
		]);
		for (const secret of ['hunter2', 'it\'s', 'quoted']) {
			assert.ok(!result.text.includes(secret), secret);
		}
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.Assignment, startLine: 0, endLine: 0 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 1, endLine: 1 },
		]);
	});

	test('a multi-line triple-quoted secret is hidden until the matching triple delimiter', () => {
		const input = [
			'api_key = \'\'\'',
			'line-one-secret',
			'line-two \' still "secret"',
			'\'\'\'',
			'token = """first-secret',
			'last-secret""" + visible',
			'after()',
		].join('\n');
		const result = redactExplainText(input);
		assert.strictEqual(lineCount(result.text), lineCount(input));
		assert.deepStrictEqual(result.text.split('\n'), [
			'api_key = \'\'\'',
			EXPLAIN_REDACTED,
			EXPLAIN_REDACTED,
			'\'\'\'',
			`token = """${EXPLAIN_REDACTED}`,
			`${EXPLAIN_REDACTED}""" + visible`,
			'after()',
		]);
		assert.ok(!result.text.includes('secret'));
		assert.deepStrictEqual(result.redactions, [
			{ kind: ExplainRedactionKind.Assignment, startLine: 0, endLine: 3 },
			{ kind: ExplainRedactionKind.Assignment, startLine: 4, endLine: 5 },
		]);
	});

	test('many PEM blocks on one line are scanned in linear time', () => {
		const block = '"-----BEGIN PRIVATE KEY-----\\nSECRETBODY\\n-----END PRIVATE KEY-----",';
		const input = block.repeat(20_000);
		const result = redactExplainText(input);
		assert.strictEqual(result.text, `"${EXPLAIN_REDACTED}",`.repeat(20_000));
		assert.strictEqual(result.redactions.length, 20_000);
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

	test('adversarial long lines are scanned in linear time and still redacted correctly', () => {
		// Each of these made the former backtracking assignment pattern quadratic or worse
		// (about 1e10 steps for the first); the scanner handles them in one pass.
		const dotted = 'a.'.repeat(100_000);
		assert.strictEqual(redactExplainText(dotted).text, dotted);

		const names = 'token'.repeat(100_000);
		assert.strictEqual(redactExplainText(names).text, names);

		// Quotes pair up left to right: 50,000 openers form 25,000 complete values.
		const openers = 'token = "'.repeat(50_000);
		const paired = redactExplainText(openers);
		assert.strictEqual(paired.redactions.length, 25_000);
		assert.strictEqual(paired.text, `token = "${EXPLAIN_REDACTED}"`.repeat(25_000));

		// One opener followed by a long run with no closing quote: an open secret
		// string, hidden to the end of the line (fail closed).
		const unterminated = 'token = "' + 'x token = '.repeat(50_000);
		const unterminatedResult = redactExplainText(unterminated);
		assert.strictEqual(unterminatedResult.text, `token = "${EXPLAIN_REDACTED}`);
		assert.strictEqual(unterminatedResult.redactions.length, 1);

		const annotations = 'token: ' + 'token '.repeat(50_000);
		assert.strictEqual(redactExplainText(annotations).text, annotations);

		const backslashes = 'secret = "' + '\\'.repeat(200_001) + '"';
		// An odd run of backslashes escapes the final quote: an open secret string.
		assert.strictEqual(redactExplainText(backslashes).text, `secret = "${EXPLAIN_REDACTED}`);

		// A real secret after a long adversarial prefix is still found.
		const tail = `${dotted} password = "s3cr3t-value"`;
		const result = redactExplainText(tail);
		assert.strictEqual(result.text, `${dotted} password = "${EXPLAIN_REDACTED}"`);
		assert.strictEqual(result.redactions.length, 1);
	});

	test('many assignments on one line are all redacted', () => {
		const input = Array.from({ length: 1000 }, (_, i) => `token${i} = "v${i}";`).join(' ');
		const result = redactExplainText(input);
		assert.strictEqual(result.redactions.length, 1000);
		assert.ok(!/"v\d+"/.test(result.text));
	});

	test('line count is preserved for many lines and empty input', () => {
		assert.strictEqual(redactExplainText('').text, '');
		const input = Array.from({ length: 50 }, (_, i) => i % 7 === 0 ? `secret = "v${i}"` : `line ${i}`).join('\n');
		assert.strictEqual(lineCount(redactExplainText(input).text), 50);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
