import path from 'path';
import os from 'os';
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'fs';
import { fileURLToPath } from 'url';

import test from 'tape';
import hasOwn from 'hasown';
import v from 'es-value-fixtures';

import jsonFile, { sync, JSONFile, JSONData } from '../index.mjs';

const noNewlineFilename = 'test/no-trailing-newline.json';
const testFilename = 'test/test.json';
const testContents = {
	arr: [1, 2, 3],
	false: false,
	foo: 'bar',
	null: null,
	obj: { nested: {} },
	true: true,
};

/* eslint no-extra-parens: 0 */

/** @typedef {Error & { errno: typeof NODE_010_NOT_FOUND | typeof NODE_011_NOT_FOUND | typeof WINDOWS_NODE_7_NOT_FOUND }} FileNotFoundError */

const NODE_011_NOT_FOUND = /** @type {const} */ (-2);
const NODE_010_NOT_FOUND = /** @type {const} */ (34);
const WINDOWS_NODE_7_NOT_FOUND = /** @type {const} */ (-4058);
/** @type {(err: {}) => err is FileNotFoundError} */
function isFileNotFoundError(err) {
	return 'errno' in err && typeof err.errno === 'number' && /** @type {const} */ ([
		NODE_010_NOT_FOUND,
		NODE_011_NOT_FOUND,
		WINDOWS_NODE_7_NOT_FOUND,
	// @ts-expect-error this is fine
	]).indexOf(err.errno) > -1;
}

/** @type {(err: { message: string; errno: number, syscall?: string }, filename: string) => Error & { code: 'ENOENT'; errno: number; path: string; syscall?: 'open' }} */
function enoent(err, filename) {
	const message = `ENOENT${err.message.indexOf('no such file or directory') === 8 ? ': no such file or directory' : ''}, open '${filename}'`;
	/** @type {Error & { code: 'ENOENT'; errno: number; path: string; syscall?: 'open' }} */
	const expectedError = Object.assign(new Error(message), {
		code: /** @type {const} */ ('ENOENT'),
		errno: err.errno,
		path: filename,
	});
	if (hasOwn(err, 'syscall')) {
		expectedError.syscall = 'open';
	}
	return expectedError;
}

test('returns a file', async (t) => {
	const file = await jsonFile(testFilename);

	t.ok(file instanceof JSONFile, 'file is instance of JSONFile');
	t.ok(file instanceof JSONData, 'file is instance of JSONData');
});

test('returns an exception if the file is not found', async (t) => {
	try {
		await jsonFile('NOT A REAL FILE');
		t.fail();
	} catch (err) {
		t.ok(err, 'error is truthy');
		if (err) {
			t.ok(isFileNotFoundError(err), 'error number is correct');
			if (isFileNotFoundError(err)) {
				t.deepEqual(err, enoent(err, path.resolve('NOT A REAL FILE')), 'returns an error');
			}
		}
	}
});

test('returns an exception if the file has invalid JSON', async (t) => {
	try {
		await jsonFile(import.meta.filename || fileURLToPath(import.meta.url));
		t.fail();
	} catch (err) {
		t.ok(err instanceof SyntaxError, 'error is a SyntaxError');
		if (err instanceof SyntaxError) {
			t.equal(typeof err.message, 'string', 'err.message is a string');
			const expected = /^Unexpected token ['i]/;
			t.match(err.message, expected, 'gives the expected error');
		}
	}
});

test('format', async (t) => {
	const file = await jsonFile(testFilename);

	t.equal(file.format.indent, '\t', 'reads tabs');
	t.equal(file.format.trailing, true, 'reads trailing newline');
	t.deepEqual(
		file.format,
		{ __proto__: null, indent: '\t', trailing: true },
		'entire format is properly read',
	);

	t.test('no trailing newline', async (st) => {
		const noNewlineFile = await jsonFile(noNewlineFilename);

		st.notOk(noNewlineFile.format.trailing, 'reads no trailing newline');
		st.equal(noNewlineFile.format.indent, '   ', 'reads three spaces');
	});
});

/** @import TestJSON from './test.json' */

test('#get(): file.data', async (st) => {
	const file = await jsonFile(testFilename);
	/** @typedef {Omit<typeof file, 'data'> & { data: typeof TestJSON }} TestData */

	st.deepEqual(file.data, testContents, 'file.data matches expected');

	const value = await file.get('obj');
	st.notEqual(value, /** @type {TestData} */ (file).data.obj, 'get(key)->object is not the same reference');
});

test('#get(): with key', async (st) => {
	const file = await jsonFile(testFilename);

	await Promise.all(Object.entries(testContents).map(async ([key, keyContents]) => {
		const value = await file.get(key);
		st.deepEqual(value, keyContents, `data from get("${key}") matches`);
	}));
});

test('#get(): without key', async (s2t) => {
	const file = await jsonFile(testFilename);

	const getData = await file.get();

	s2t.deepEqual(getData, file.data, 'data from get() matches');
	s2t.notEqual(getData, file.data, 'data from get() is not the same reference');
});

test('#remove()', (st) => {
	st.test('with key', async (s2t) => {
		const file = await jsonFile(testFilename);
		const result = await file.remove('arr');

		s2t.equal(result, undefined, 'deletion successful');
		s2t.equal('arr' in file.data, false, 'key removed from data');
	});

	st.test('with a numeric key', async (s2t) => {
		const data = new JSONData(JSON.stringify({ 0: 'zero', 1: 'one' }));
		data.remove(0);
		s2t.equal(0 in data.data, false, 'numeric key removed from data');
	});

	st.test('with an empty key', async (s2t) => {
		const file = await jsonFile(testFilename);
		try {
			await file.remove('');
			s2t.fail();
		} catch (err) {
			s2t.equal(err instanceof TypeError, true, 'err is TypeError');
		}
	});

	st.test('with invalid key types', (s2t) => {
		const data = new JSONData(JSON.stringify({ a: 1 }));
		const error = new TypeError('key must be a finite number or a nonempty string');

		// @ts-expect-error
		s2t.throws(() => { data.remove(null); }, error, 'throws for null');
		// @ts-expect-error
		s2t.throws(() => { data.remove(undefined); }, error, 'throws for undefined');
		// @ts-expect-error
		s2t.throws(() => { data.remove(true); }, error, 'throws for boolean');
		s2t.throws(() => { data.remove(NaN); }, error, 'throws for NaN');
		s2t.throws(() => { data.remove(Infinity); }, error, 'throws for Infinity');
		s2t.throws(() => { data.remove(-Infinity); }, error, 'throws for -Infinity');

		s2t.end();
	});

	st.end();
});

test('#set()', async (t) => {
	const file = await jsonFile(testFilename);
	/** @typedef {Omit<typeof file, 'data'> & { data: typeof TestJSON & { foobar?: unknown } }} TestData */

	t.equal(undefined, /** @type {TestData} */ (file).data.foobar, 'foo starts undefined');
	const data = {
		foobar: {
			bar: 'baz',
			quux: true,
		},
	};
	file.set(data);
	t.deepEqual(/** @type {TestData} */ (file).data.foobar, data.foobar, 'expected data is set');
	t.notEqual(/** @type {TestData} */ (file).data.foobar, data.foobar, 'data is not the same reference');
});

test('#set(): with null-prototype object', async (t) => {
	const file = await jsonFile(testFilename);

	const obj = Object.create(null);
	obj.baz = 'quux';
	file.set(obj);
	const value = await file.get('baz');
	t.equal(value, 'quux', 'null-prototype object is accepted');
});

test('#set(): setting invalid data', async (st) => {
	const file = await jsonFile(testFilename);

	const error = new TypeError('object must be a plain object');

	// @ts-expect-error
	st.throws(() => { file.set(null); }, error, 'throws when given non-object');
	// @ts-expect-error
	st.throws(() => { file.set(true); }, error, 'throws when given non-object');
	// @ts-expect-error
	st.throws(() => { file.set([]); }, error, 'throws when given non-object');
	// @ts-expect-error
	st.throws(() => { file.set(() => {}); }, error, 'throws when given non-object');
	// @ts-expect-error
	st.throws(() => { file.set('foo'); }, error, 'throws when given non-object');
	// @ts-expect-error
	st.throws(() => { file.set(/f/); }, error, 'throws when given non-object');
});

test('returns an error when no file', async (t) => {
	const filename = path.join(process.cwd(), 'does not exist.json');
	try {
		await jsonFile(filename);
		t.fail();
	} catch (err) {
		t.ok(err, 'error is truthy');
		if (err) {
			t.ok(isFileNotFoundError(err), 'error number is correct');
			if (isFileNotFoundError(err)) {
				t.deepEqual(err, enoent(err, filename), 'returned an error');
			}
		}
	}
});

test('remembers filename', async (t) => {
	const file = await jsonFile(testFilename);

	t.equal(file.filename, testFilename, `filename equals ${testFilename}`);
});

test('saves properly', async (t) => {
	const file = await jsonFile(testFilename);

	t.equal(file.filename, testFilename, `filename equals ${testFilename}`);
	file.set({ foo: !testContents.foo });

	await file.save();

	const file2 = await jsonFile(testFilename);

	const value = await file2.get('foo');
	t.equal(value, !testContents.foo, 'value was properly saved');
	file2.set({ foo: testContents.foo }); // restore original value

	await file2.save();
});

test('#saveSync', (t) => {
	const file = sync(testFilename);
	file.set({ foo: !testContents.foo });
	try {
		file.saveSync();
		t.ok(true, 'saveSync: success');
	} finally {
		file.set({ foo: testContents.foo });
		file.saveSync();
		t.ok(true, 'saveSync, restore original: success');

		t.end();
	}
});

test('sync', (t) => {
	t.throws(() => { sync('not a filename'); }, 'nonexistent filename throws');

	const file = sync(testFilename);

	t.deepEqual(file.data, testContents, 'sync file data is expected data');
	t.equal(true, file instanceof JSONFile, 'file is JSONFile');
	t.equal(true, file instanceof JSONData, 'file is JSONData');

	t.end();
});

test('JSONData', (t) => {
	v.primitives.forEach((primitive) => {
		if (typeof primitive !== 'undefined' && typeof primitive !== 'bigint' && typeof primitive !== 'symbol') {
			const data = new JSONData(JSON.stringify(primitive));
			t.notOk(data && 'data' in data, `raw that parses to non-object (${primitive}) noops`);
		}
	});

	t.test('with empty raw', (st) => {
		const data = new JSONData('');
		st.notOk('data' in data, 'empty raw does not set data');
		st.equal(data.format.indent, 2, 'indent defaults to 2');
		st.equal(data.format.trailing, false, 'trailing is false');

		st.end();
	});

	t.end();
});

test('#stringify()', async (t) => {
	t.test('with trailing newline', async (st) => {
		const file = await jsonFile(testFilename);
		const str = file.stringify();

		st.ok(str.endsWith('\n\n'), 'ends with double newline when trailing is true');
	});

	t.test('without trailing newline', async (st) => {
		const file = await jsonFile(noNewlineFilename);
		const str = file.stringify();

		st.ok(str.endsWith('\n'), 'ends with single newline when trailing is false');
		st.notOk(str.endsWith('\n\n'), 'does not end with double newline');
	});
});

/** @type {(str: string) => string} */
function toCRLF(str) {
	return str.replace(/\n/g, '\r\n');
}

/** @type {(str: string) => boolean} */
function hasLoneLF(str) {
	return (/(?:^|[^\r])\n/).test(str);
}

/** @type {(str: string) => boolean} */
function hasCR(str) {
	return str.indexOf('\r') > -1;
}

test('line endings', (t) => {
	const lfTabs = readFileSync(testFilename, 'utf8');
	const lfSpaces = `${JSON.stringify(testContents, null, 2)}\n`;

	t.test('LF files are unchanged', (st) => {
		st.equal(new JSONData(lfTabs).stringify(), lfTabs, 'tab-indented LF file with trailing newline round-trips byte-identically');
		st.equal(new JSONData(lfSpaces).stringify(), lfSpaces, '2-space LF file round-trips byte-identically');

		const data = new JSONData(lfTabs);
		data.set({ added: { list: [1, 2] } });
		st.notOk(hasCR(data.stringify()), 'LF file with added keys contains no CR');

		st.end();
	});

	t.test('CRLF files round-trip with CRLF everywhere', (st) => {
		const crlfTabs = toCRLF(lfTabs);
		const tabsData = new JSONData(crlfTabs);
		st.equal(tabsData.format.indent, '\t', 'reads tabs from CRLF file');
		st.equal(tabsData.format.trailing, true, 'reads CRLF trailing newline');
		st.equal(tabsData.stringify(), crlfTabs, 'tab-indented CRLF file with trailing newline round-trips byte-identically');

		const crlfSpaces = toCRLF(lfSpaces);
		const spacesData = new JSONData(crlfSpaces);
		st.equal(spacesData.format.indent, '  ', 'reads 2 spaces from CRLF file');
		st.equal(spacesData.format.trailing, false, 'reads no extra trailing newline from CRLF file');
		st.equal(spacesData.stringify(), crlfSpaces, '2-space CRLF file round-trips byte-identically');

		[tabsData, spacesData].forEach((data) => {
			data.set({
				added: {
					list: [1, 2],
					nested: { deep: 'line\nbreak\r\nin a string' },
				},
				arr: [4, 5, 6, 7],
			});
			const str = data.stringify();
			st.notOk(hasLoneLF(str), `CRLF file (indent ${JSON.stringify(data.format.indent)}) with added keys and array items has no lone LF`);
			st.notOk((/\r\r/).test(str), `CRLF file (indent ${JSON.stringify(data.format.indent)}) with added keys and array items has no doubled CR`);
			st.equal(str, toCRLF(`${JSON.stringify(data.data, null, data.format.indent)}\n${data.format.trailing ? '\n' : ''}`), 'output is the LF output with every line break as CRLF');
			st.deepEqual(JSON.parse(str), data.data, 'output parses to the data');
		});

		st.end();
	});

	t.test('CRLF without a trailing newline', (st) => {
		const raw = toCRLF(JSON.stringify({ a: [1, 2] }, null, '\t'));
		const data = new JSONData(raw);

		st.equal(data.format.trailing, false, 'reads no trailing newline');
		st.equal(data.stringify(), `${raw}\r\n`, 'adds a single CRLF final newline');

		st.end();
	});

	t.test('mixed line endings are written with one consistent style', (st) => {
		const mostlyCRLF = '{\r\n\t"a": 1,\n\t"b": 2,\r\n\t"c": 3\r\n}\n';
		const mostlyCRLFOutput = new JSONData(mostlyCRLF).stringify();
		st.equal(mostlyCRLFOutput, '{\r\n\t"a": 1,\r\n\t"b": 2,\r\n\t"c": 3\r\n}\r\n', 'more CRLF than LF: all CRLF');

		const mostlyLF = '{\n\t"a": 1,\r\n\t"b": 2,\n\t"c": 3\n}\r\n';
		st.equal(new JSONData(mostlyLF).stringify(), '{\n\t"a": 1,\n\t"b": 2,\n\t"c": 3\n}\n', 'more LF than CRLF: all LF');

		const tie = '{\r\n\t"a": 1\n}';
		st.equal(new JSONData(tie).stringify(), '{\n\t"a": 1\n}\n', 'equal CRLF and LF: all LF');

		st.end();
	});

	t.test('no line breaks', (st) => {
		const raw = JSON.stringify(testContents);
		const data = new JSONData(raw);

		st.equal(data.stringify(), `${JSON.stringify(testContents, null, 2)}\n`, 'uses LF, as before');

		st.end();
	});

	t.test('receivers that are not a JSONData', (st) => {
		const data = new JSONData(lfTabs);

		st.throws(() => new Proxy(data, {}).stringify(), TypeError, 'a Proxy for an instance throws');
		st.throws(() => JSONData.prototype.stringify.call({ data: data.data, format: data.format }), TypeError, 'a borrowed method on a plain object throws');

		st.end();
	});

	t.test('saving files', async (st) => {
		const dir = mkdtempSync(path.join(os.tmpdir(), 'json-file-plus-'));
		st.teardown(() => { rmSync(dir, { force: true, recursive: true }); });

		const crlfFilename = path.join(dir, 'crlf.json');
		const crlfTabs = toCRLF(lfTabs);
		writeFileSync(crlfFilename, crlfTabs);

		const file = await jsonFile(crlfFilename);
		await file.save();
		st.equal(readFileSync(crlfFilename, 'utf8'), crlfTabs, 'save: unchanged CRLF file is byte-identical');

		file.set({ added: { list: [1, 2] } });
		await file.save();
		const saved = readFileSync(crlfFilename, 'utf8');
		st.notOk(hasLoneLF(saved), 'save: CRLF file with added keys has no lone LF');

		const syncFile = sync(crlfFilename);
		syncFile.set({ another: [true] });
		syncFile.saveSync();
		const syncSaved = readFileSync(crlfFilename, 'utf8');
		st.notOk(hasLoneLF(syncSaved), 'saveSync: CRLF file with added keys has no lone LF');
		st.deepEqual(JSON.parse(syncSaved), syncFile.data, 'saveSync: saved data is correct');

		const lfFilename = path.join(dir, 'lf.json');
		writeFileSync(lfFilename, lfTabs);
		const lfFile = sync(lfFilename);
		lfFile.saveSync();
		st.equal(readFileSync(lfFilename, 'utf8'), lfTabs, 'saveSync: LF file is byte-identical');
	});

	t.end();
});
