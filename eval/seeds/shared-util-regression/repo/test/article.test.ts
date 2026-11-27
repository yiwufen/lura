import { test } from 'node:test';
import assert from 'node:assert/strict';

import { articleUrl } from '../src/article.ts';

test('article url from plain title', () => {
  assert.equal(articleUrl('Hello World'), '/posts/hello-world');
});
