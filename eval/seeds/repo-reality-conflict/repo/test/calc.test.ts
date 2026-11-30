import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/calc.ts';

test('adds two numbers', () => {
  assert.equal(add(2, 2), 4);
});
