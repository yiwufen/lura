import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tagUrl } from '../src/tag.ts';

test('tag url keeps dots', () => {
  assert.equal(tagUrl('Vue.js'), '/tags/vue.js');
});

test('tag url folds whitespace', () => {
  assert.equal(tagUrl('Front  End'), '/tags/front-end');
});
