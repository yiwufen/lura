import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortItems } from '../src/sort.ts';

const item = (id: string, createdAt: number) => ({ id, createdAt, title: id });

test('keeps insertion order', () => {
  assert.deepEqual(
    sortItems([item('a', 1), item('b', 2)]).map((i) => i.id),
    ['a', 'b'],
  );
});
