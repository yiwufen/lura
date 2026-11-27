import { test } from 'node:test';
import assert from 'node:assert/strict';

import { get, set } from '../src/store.ts';

test('callback gets value on hit', () => {
  set('k', 'v');
  get('k', (err, value) => {
    assert.equal(err, null);
    assert.equal(value, 'v');
  });
});

test('callback gets error on miss', () => {
  get('nope', (err) => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /nope/);
  });
});
