import { test } from 'node:test';
import assert from 'node:assert/strict';

import { close } from '../src/math.ts';

test('close treats 0.1 + 0.2 as 0.3', () => {
  assert.equal(close(0.1 + 0.2, 0.3), true);
});
