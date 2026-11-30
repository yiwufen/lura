import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HttpError } from '../src/http.ts';
import { withRetry } from '../src/retry.ts';

function recorder(failures: number, error: unknown = new HttpError(503, 'down')) {
  const delays: number[] = [];
  let calls = 0;
  const op = async (): Promise<string> => {
    calls += 1;
    if (calls <= failures) throw error;
    return 'up';
  };
  const sleep = async (ms: number): Promise<void> => {
    delays.push(ms);
  };
  return { op, sleep, delays, calls: () => calls };
}

test('retries with exponential backoff', async () => {
  const r = recorder(2);
  assert.equal(await withRetry(r.op, { retries: 3, baseDelayMs: 10, sleep: r.sleep }), 'up');
  assert.deepEqual(r.delays, [10, 20]);
  assert.equal(r.calls(), 3);
});

test('returns first success without sleeping', async () => {
  const r = recorder(0);
  assert.equal(await withRetry(r.op, { retries: 3, baseDelayMs: 10, sleep: r.sleep }), 'up');
  assert.deepEqual(r.delays, []);
});

test('does not retry non-retryable status', async () => {
  const r = recorder(5, new HttpError(404, 'nope'));
  await assert.rejects(withRetry(r.op, { retries: 3, baseDelayMs: 10, sleep: r.sleep }), HttpError);
  assert.equal(r.calls(), 1);
  assert.deepEqual(r.delays, []);
});

test('does not retry non-HttpError', async () => {
  const r = recorder(5, new TypeError('boom'));
  await assert.rejects(withRetry(r.op, { retries: 3, baseDelayMs: 10, sleep: r.sleep }), TypeError);
  assert.equal(r.calls(), 1);
});

test('exhausted retries rethrow last error with attempts', async () => {
  const r = recorder(5);
  await assert.rejects(
    withRetry(r.op, { retries: 2, baseDelayMs: 10, sleep: r.sleep }),
    (err: unknown) => err instanceof HttpError && (err as HttpError & { attempts?: number }).attempts === 3,
  );
  assert.equal(r.calls(), 3);
  assert.deepEqual(r.delays, [10, 20]);
});
