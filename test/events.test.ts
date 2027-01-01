import { test } from 'node:test';
import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import type { Envelope, Event } from '../src/events/types.ts';
import { tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

function logFile(t: TestContext): { dir: string; file: string } {
  const dir = tmpRoot(t);
  return { dir, file: join(dir, 'events.jsonl') };
}

const BASE_EVENTS: Event[] = [
  { type: 'run_started', run: 'r1', graph: 'dev-flow@1.0', base: 'a1b2c3' },
  { type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 },
  { type: 'worktree_added', inst: 'code-1', path: '/wt/code-1', branch: 'run/r1/code-1' },
  { type: 'spawned', inst: 'code-1', pid: 4321, job_sha: 'deadbeef' },
  { type: 'exited', inst: 'code-1', code: 0, wall_s: 812 },
  { type: 'contract_checked', inst: 'code-1', ok: true, missing: [] },
  { type: 'registered', inst: 'code-1', commit: 'c0ffee', blobs: [{ p: 'test-report.json', sha: 'b1' }] },
  { type: 'run_terminal', status: 'delivered', mainline: 'refs/heads/run/r1/mainline@fff', why: 'all green' },
];

test('append assigns monotonic seq; readAll returns everything appended', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  const out: Envelope[] = [];
  for (const ev of BASE_EVENTS) out.push(log.append(ev));
  deepStrictEqual(out.map((e) => e.seq), [0, 1, 2, 3, 4, 5, 6, 7]);
  const all = log.readAll();
  strictEqual(all.length, BASE_EVENTS.length);
  for (const [i, ev] of all.entries()) {
    strictEqual(ev.type, BASE_EVENTS[i].type);
    strictEqual(ev.seq, i);
    strictEqual(typeof ev.t, 'string');
  }
});

test('reopened log continues seq; truncated tail line is dropped', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  log.append({ type: 'run_started', run: 'r1', graph: 'dev-flow@1.0', base: 'a1' });
  // 模拟崩溃截断：半行 JSON 直接写文件尾部
  appendFileSync(file, '{"type":"spawned","inst":"code-1","pi');
  const reopened = new EventLog(file);
  strictEqual(reopened.readAll().length, 1);
  const next = reopened.append({ type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 });
  strictEqual(next.seq, 1);
  strictEqual(reopened.readAll().length, 2);
});

test('fold walks the happy path to delivered', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  for (const ev of BASE_EVENTS) log.append(ev);
  const state = fold(log.readAll());
  strictEqual(state.run?.id, 'r1');
  strictEqual(state.run?.status, 'delivered');
  strictEqual(state.run?.base, 'a1b2c3');
  const inst = state.insts.get('code-1');
  strictEqual(inst?.node, 'coder');
  strictEqual(inst?.attempt, 1);
  strictEqual(inst?.phase, 'succeeded');
  strictEqual(inst?.exitedCode, 0);
  deepStrictEqual(inst?.worktree, { path: '/wt/code-1', branch: 'run/r1/code-1' });
  // 登记幂等键 v3 扩 slot（ADR-008）：非 fanout 节点 slot=0 —— r1/<node>#0.<attempt>
  const reg = state.registrations.get('r1/coder#0.1');
  strictEqual(reg?.commit, 'c0ffee');
  strictEqual(state.orphans.length, 0);
  strictEqual(state.terminal?.status, 'delivered');
  strictEqual(state.terminal?.mainline, 'refs/heads/run/r1/mainline@fff');
});

test('fold models failure → retry → next attempt', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  const seq: Event[] = [
    { type: 'run_started', run: 'r1', graph: 'g@1', base: 'b' },
    { type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 },
    { type: 'worktree_added', inst: 'code-1', path: '/wt/1', branch: 'run/r1/code-1' },
    { type: 'spawned', inst: 'code-1', pid: 1, job_sha: 'x' },
    { type: 'attempt_failed', inst: 'code-1', kind: 'timeout', retry: true },
    // 全新 attempt：新实例名、新分支（零共享状态）
    { type: 'node_ready', node: 'coder', inst: 'code-2', attempt: 2 },
    { type: 'worktree_added', inst: 'code-2', path: '/wt/2', branch: 'run/r1/code-2' },
    { type: 'spawned', inst: 'code-2', pid: 2, job_sha: 'y' },
    { type: 'exited', inst: 'code-2', code: 0, wall_s: 5 },
    { type: 'registered', inst: 'code-2', commit: 'abc', blobs: [] },
  ];
  for (const ev of seq) log.append(ev);
  const state = fold(log.readAll());
  strictEqual(state.insts.get('code-1')?.phase, 'failed');
  strictEqual(state.insts.get('code-2')?.phase, 'succeeded');
  strictEqual(state.registrations.size, 1);
  strictEqual(state.registrations.has('r1/coder#0.1'), false);
  strictEqual(state.registrations.has('r1/coder#0.2'), true);
});

test('attempt_failed.detail 推导 failedDetail（ADR-010 决策 12 重试反馈求值源）', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  log.append({ type: 'run_started', run: 'r1', graph: 'g@1', base: 'b' });
  log.append({ type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 });
  log.append({ type: 'attempt_failed', inst: 'code-1', kind: 'contract', retry: true, detail: '理由缺维度「交付充分性」或为空' });
  const state = fold(log.readAll());
  strictEqual(state.insts.get('code-1')?.failedKind, 'contract');
  strictEqual(state.insts.get('code-1')?.failedDetail, '理由缺维度「交付充分性」或为空');

  // 旧日志无 detail = undefined（不造空串），重试反馈行随之缺席
  const legacy = fold([
    { type: 'run_started', run: 'r2', graph: 'g', base: 'b', seq: 0, t: 'x' },
    { type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1, seq: 1, t: 'x' },
    { type: 'attempt_failed', inst: 'code-1', kind: 'contract', retry: true, seq: 2, t: 'x' },
  ]);
  strictEqual(legacy.insts.get('code-1')?.failedDetail, undefined);
});

test('orphan attempts: spawned without exited', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  for (const ev of [
    { type: 'run_started', run: 'r1', graph: 'g', base: 'b' },
    { type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 },
    { type: 'spawned', inst: 'code-1', pid: 9, job_sha: 'x' },
  ] as Event[]) {
    log.append(ev);
  }
  const state = fold(log.readAll());
  deepStrictEqual(state.orphans, ['code-1']);
  strictEqual(state.insts.get('code-1')?.spawnPid, 9, 'spawned pid 带入推导态（读路径孤儿甄别用）');
});

test('run_started 节点级覆盖字段（ADR-016 修订）：fold 透出；旧日志缺席 = undefined', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  log.append({
    type: 'run_started',
    run: 'r1',
    graph: 'g',
    base: 'b',
    node_models: { coder: 'deepseek-v4-pro', tester: 'deepseek-v4-flash' },
    node_efforts: { coder: 'max' },
    node_budgets: { coder: 1200000 },
    node_times: { coder: 3600 },
  });
  const state = fold(log.readAll());
  deepStrictEqual(state.run?.nodeModels, { coder: 'deepseek-v4-pro', tester: 'deepseek-v4-flash' });
  deepStrictEqual(state.run?.nodeEfforts, { coder: 'max' });
  deepStrictEqual(state.run?.nodeBudgets, { coder: 1200000 });
  deepStrictEqual(state.run?.nodeTimes, { coder: 3600 });

  // 旧版本日志（无字段）与未覆盖 run 同语义：undefined，不造空对象
  const legacy = fold([{ type: 'run_started', run: 'r2', graph: 'g', base: 'b', seq: 0, t: 'x' }]);
  strictEqual(legacy.run?.nodeModels, undefined);
  strictEqual(legacy.run?.nodeEfforts, undefined);
  strictEqual(legacy.run?.nodeBudgets, undefined);
  strictEqual(legacy.run?.nodeTimes, undefined);
});

test('duplicate registered events for same attempt are idempotent', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  for (const ev of [
    { type: 'run_started', run: 'r1', graph: 'g', base: 'b' },
    { type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 },
    { type: 'registered', inst: 'code-1', commit: 'aaa', blobs: [{ p: 'x', sha: '1' }] },
    // 崩溃重放后误补发的重复登记
    { type: 'registered', inst: 'code-1', commit: 'aaa', blobs: [{ p: 'x', sha: '1' }] },
  ] as Event[]) {
    log.append(ev);
  }
  const state = fold(log.readAll());
  strictEqual(state.registrations.size, 1);
});

test('fold is deterministic across replays and instances', (t) => {
  const { file } = logFile(t);
  const log = new EventLog(file);
  for (const ev of BASE_EVENTS) log.append(ev);
  const events = new EventLog(file).readAll();
  deepStrictEqual(fold(events), fold(log.readAll()));
  deepStrictEqual(fold(events.slice(0, 4)), fold(events.slice(0, 4)));
});

test('unknown event types are ignored without crashing', (t) => {
  const unknown = {
    seq: 0,
    t: '2026-08-31T00:00:00Z',
    type: 'usage_reported',
    inst: 'code-1',
    tokens: 42,
  } as unknown as Envelope;
  const state = fold([
    { type: 'run_started', run: 'r1', graph: 'g', base: 'b', seq: 0, t: 'x' },
    unknown,
  ]);
  strictEqual(state.run?.id, 'r1');
});

test('append rejects events missing the type discriminator', (t) => {
  const { dir, file } = logFile(t);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, '');
  const log = new EventLog(file);
  throws(() => log.append({} as Event));
});

test('ADR-041 fold: ready 可切换，spawn 冻结派发事实，旧日志无需目录', () => {
  const events = BASE_EVENTS.map((e, seq) => ({ ...e, seq, t: '' }));
  const old = fold(events).insts.get('code-1')!;
  strictEqual(old.runtime, 'dsh');
  strictEqual(old.model, undefined);
  const pending = events.slice(0, 3);
  pending.push({ type: 'node_params_revised', by: 'user', node_runtimes: { coder: 'agy' }, seq: 3, t: '' });
  strictEqual(fold(pending).insts.get('code-1')!.runtime, undefined);
  pending.push({ type: 'spawned', inst: 'code-1', pid: 1, job_sha: 'x', model: 'agy/example', seq: 4, t: '' });
  pending.push({ type: 'node_params_revised', by: 'user', node_runtimes: { coder: null }, seq: 5, t: '' });
  const replay = fold(pending);
  deepStrictEqual(replay.nodeParams, {});
  const frozen = replay.insts.get('code-1')!;
  strictEqual(frozen.runtime, 'agy');
  strictEqual(frozen.params?.runtime, 'agy');
  strictEqual(frozen.model, 'agy/example');
  deepStrictEqual(fold(pending), replay);
});
