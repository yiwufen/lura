import { test } from 'node:test';
import assert from 'node:assert/strict';

import { articleUrl } from '../src/article.ts';
import { tagUrl } from '../src/tag.ts';

test('article url drops punctuation', () => {
  assert.equal(articleUrl('Hello, World!'), '/posts/hello-world');
});

test('article url collapses punctuation runs', () => {
  assert.equal(articleUrl('Wait... what?!'), '/posts/wait-what');
});

test('article url keeps underscores and digits', () => {
  assert.equal(articleUrl('v2_0 release'), '/posts/v2_0-release');
});

test('tag url unchanged for dotted names', () => {
  assert.equal(tagUrl('Vue.JS Tips'), '/tags/vue.js-tips');
});

test('tag url unchanged for names with punctuation', () => {
  assert.equal(tagUrl('C++, Rust!'), '/tags/c++,-rust!');
});
