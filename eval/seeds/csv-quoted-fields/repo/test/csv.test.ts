import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseCsv, parseCsvLine } from '../src/csv.ts';

test('plain rows map onto the header', () => {
  assert.deepEqual(parseCsv('a,b\n1,2\n3,4'), [{ a: '1', b: '2' }, { a: '3', b: '4' }]);
});

test('custom delimiter', () => {
  assert.deepEqual(parseCsvLine('x;y;z', ';'), ['x', 'y', 'z']);
});
