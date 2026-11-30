import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortOrders } from '../src/orders.ts';
import { sortMessages } from '../src/messages.ts';

const row = (id: string) => ({ id, createdAt: Number(id), updatedAt: Number(id) });

test('orders list keeps insertion order', () => {
  assert.deepEqual(
    sortOrders([{ ...row('1'), total: 1 }, { ...row('2'), total: 2 }]).map((o) => o.id),
    ['1', '2'],
  );
});

test('messages list keeps insertion order', () => {
  assert.deepEqual(
    sortMessages([{ ...row('1'), body: 'a' }, { ...row('2'), body: 'b' }]).map((m) => m.id),
    ['1', '2'],
  );
});
