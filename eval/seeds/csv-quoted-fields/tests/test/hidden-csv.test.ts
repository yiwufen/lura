import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseCsv, parseCsvLine } from '../src/csv.ts';

test('handles quoted separator', () => {
  assert.deepEqual(parseCsvLine('a,"b,c",d'), ['a', 'b,c', 'd']);
});

test('unescapes doubled quotes', () => {
  assert.deepEqual(parseCsvLine('"say ""hi"""'), ['say "hi"']);
});

test('quoted empty field', () => {
  assert.deepEqual(parseCsvLine('a,"",b'), ['a', '', 'b']);
});

test('quoted field at line start', () => {
  assert.deepEqual(parseCsvLine('"x,y",z'), ['x,y', 'z']);
});

test('keeps custom delimiter inside quotes', () => {
  assert.deepEqual(parseCsvLine('"a;b";c', ';'), ['a;b', 'c']);
});

test('quoted newlines stay inside one field', () => {
  assert.deepEqual(parseCsv('name,note\n"line\nbreak",ok'), [{ name: 'line\nbreak', note: 'ok' }]);
});
