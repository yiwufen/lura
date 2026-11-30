import { test } from 'node:test';
import assert from 'node:assert/strict';

import { get, getAsync, set } from '../src/store.ts';

test('getAsync resolves on hit', async () => {
  set('a', '1');
  assert.equal(await getAsync('a'), '1');
});

test('getAsync rejects with key on miss', async () => {
  await assert.rejects(getAsync('zzz'), /zzz/);
});

test('callback and promise share the store', async () => {
  set('shared', 'x');
  assert.equal(await getAsync('shared'), 'x');
  await new Promise<void>((resolve) => {
    get('shared', (err, value) => {
      assert.equal(err, null);
      assert.equal(value, 'x');
      resolve();
    });
  });
});
