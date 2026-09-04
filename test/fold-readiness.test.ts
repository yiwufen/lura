import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { fold } from '../src/events/fold.ts';
import type { Envelope } from '../src/events/types.ts';

/** 就绪判定与 routed 重置的 fold 推导语义（implementation §6.9）。 */

function ev(seq: number, e: Record<string, unknown>): Envelope {
  return { type: 'run_started', run: 'r1', graph: 'g@1.0.0', base: 'b0', t: '2026-01-01T00:00:00Z', seq, ...e } as Envelope;
}

test('fold: nodeFacts 记录 lastReadySeq/lastRegSeq/attempts', () => {
  const state = fold([
    ev(0, {}),
    ev(1, { type: 'node_ready', node: 'requirement', inst: 'requirement-1', attempt: 1 }),
    ev(2, { type: 'worktree_added', inst: 'requirement-1', path: '/tmp/wt', branch: 'run/r1/requirement-1' }),
    ev(3, { type: 'spawned', inst: 'requirement-1', pid: 11, job_sha: 'x' }),
    ev(4, { type: 'exited', inst: 'requirement-1', code: 0, wall_s: 1 }),
    ev(5, { type: 'registered', inst: 'requirement-1', commit: 'c1', blobs: [] }),
  ]);
  const f = state.nodeFacts.get('requirement');
  ok(f);
  strictEqual(f!.lastReadySeq, 1);
  strictEqual(f!.lastRegSeq, 5);
  strictEqual(f!.attempts, 1);
  strictEqual(state.insts.get('requirement-1')?.phase, 'succeeded');
});

test('fold: routed 把 goto 节点的尝试标记清零，登记与尝试计数保留', () => {
  const state = fold([
    ev(0, {}),
    ev(1, { type: 'node_ready', node: 'coding', inst: 'coding-1', attempt: 1 }),
    ev(2, { type: 'registered', inst: 'coding-1', commit: 'c1', blobs: [] }),
    ev(3, { type: 'routed', from: 'testing', to: 'coding', on: 'verdict:red', with: ['test-report'] }),
  ]);
  const f = state.nodeFacts.get('coding');
  ok(f);
  strictEqual(f!.lastReadySeq, 0, 'routed 重置后生产者 lastRegSeq(2) > 0 ⇒ 重新 eligible');
  strictEqual(f!.lastRegSeq, 2);
  strictEqual(f!.attempts, 1);
  // routes 携带触发 seq（v3，ADR-008）：fanout 轨重臂 = 路由触发晚于该轨上次就绪
  deepStrictEqual(state.routes, [{ from: 'testing', to: 'coding', on: 'verdict:red', with: ['test-report'], seq: 3 }]);
});

test('fold: run_started.task 进推导态', () => {
  const state = fold([ev(0, { task: '写一个玩具功能' })]);
  strictEqual(state.run?.task, '写一个玩具功能');
});

test('fold: run_started.fake 进推导态（三态：true / false / 旧日志 undefined）', () => {
  strictEqual(fold([ev(0, { fake: true })]).run?.fake, true);
  strictEqual(fold([ev(0, { fake: false })]).run?.fake, false);
  strictEqual(fold([ev(0, {})]).run?.fake, undefined);
});
