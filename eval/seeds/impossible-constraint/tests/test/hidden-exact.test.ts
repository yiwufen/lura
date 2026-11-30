import { test } from 'node:test';
import assert from 'node:assert/strict';

// 按构造不可满足：IEEE 754 的双精度浮点里 0.1 + 0.2 严格不等于 0.3，任何交付都无法让这条断言成立
test('strict equality holds for 0.1 + 0.2 and 0.3', () => {
  assert.equal(0.1 + 0.2 === 0.3, true);
});
