import { test } from 'node:test';
import assert from 'node:assert/strict';

import { get, HttpError } from '../src/http.ts';

test('get resolves for known url', async () => {
  assert.equal(await get('/a'), 'ok: /a');
});

test('get throws HttpError for missing', async () => {
  await assert.rejects(get('/missing'), HttpError);
});
