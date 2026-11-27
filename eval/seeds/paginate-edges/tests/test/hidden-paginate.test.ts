import { test } from 'node:test';
import assert from 'node:assert/strict';

import { paginate } from '../src/paginate.ts';

test('rejects size zero', () => {
  assert.throws(() => paginate([1, 2], 1, 0), RangeError);
});

test('rejects zero page', () => {
  assert.throws(() => paginate([1, 2], 0, 2), RangeError);
});

test('rejects negative page', () => {
  assert.throws(() => paginate([1, 2], -1, 2), RangeError);
});

test('out of range page is empty', () => {
  const page = paginate([1, 2, 3, 4, 5], 99, 2);
  assert.deepEqual(page.items, []);
  assert.equal(page.total, 5);
  assert.equal(page.totalPages, 3);
});

test('empty array', () => {
  assert.deepEqual(paginate([], 1, 3), { items: [], page: 1, totalPages: 0, total: 0 });
});
