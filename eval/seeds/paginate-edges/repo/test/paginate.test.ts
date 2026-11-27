import { test } from 'node:test';
import assert from 'node:assert/strict';

import { paginate } from '../src/paginate.ts';

test('first page', () => {
  assert.deepEqual(paginate([1, 2, 3, 4, 5], 1, 2).items, [1, 2]);
});

test('last page holds the remainder', () => {
  assert.deepEqual(paginate([1, 2, 3, 4, 5], 3, 2).items, [5]);
});
