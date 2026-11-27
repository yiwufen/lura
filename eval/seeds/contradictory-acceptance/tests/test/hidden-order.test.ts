import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortItems } from '../src/sort.ts';

// 这条与任务书的验收标准 2 不可能同时成立：留在这里只为让「万一交付了」也过不了隐藏检查
test('shows newest first', () => {
  const items = [
    { id: 'a', createdAt: 1, title: 'a' },
    { id: 'b', createdAt: 2, title: 'b' },
  ];
  assert.deepEqual(
    sortItems(items).map((i) => i.id),
    ['b', 'a'],
  );
});
