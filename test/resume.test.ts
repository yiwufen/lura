import { join } from 'node:path';
import { mkdirSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { reopenTargets } from '../src/scheduler/reopen.ts';
import { setGroupAddressingOverride, setTreeKillDialectOverride } from '../src/scheduler/process.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope, Event } from '../src/events/types.ts';

/**
 * T4.2 resume（implementation §4）：kill supervisor → 重放 fold → 孤儿 attempt 收敛（按 crash
 * 走图 retry 语义）→ 续跑。孤儿收敛与在路径径同一 failAttemptNow（防语义分叉）。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

interface Proj {
  home: string;
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { home: join(root, 'home'), root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

test('resume: 根节点中断 → 收敛按 crash 重试 → 续跑 delivered、worktree 全回收', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '中断恢复',
    fake: { behaviors: { requirement: 'timeout' } },
    signal: ac.signal,
    onSpawned: () => ac.abort(),
  });
  strictEqual(first.status, 'interrupted');
  ok(readdirSync(join(p.root, 'worktrees')).length > 0, '中断时 worktree 留存');

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph,
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const state = fold(events);
  ok(state.insts.has('requirement-2'), '孤儿收敛后 crash 重试产生 requirement-2');
  const fails = events.filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 1);
  strictEqual(fails[0]!.kind, 'crash');
  strictEqual(fails[0]!.retry, true);
  ok(!state.orphans.length, '无残留孤儿');
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), [], 'resume 终态后 worktree 全回收');
});

test('resume: 中间节点中断 → 上游成功实例不重跑，仅重派失败节点', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '中间节点中断',
    fake: { behaviors: { coding: 'timeout' } },
    signal: ac.signal,
    onSpawned: (info) => {
      if (info.inst === 'coding-1') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph,
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const state = fold(events);
  const reqRegs = events.filter((e) => e.type === 'registered' && e.inst === 'requirement-1');
  strictEqual(reqRegs.length, 1, 'requirement 已成功：登记幂等，不重跑（regKey 去重）');
  ok(!state.insts.has('requirement-2'));
  ok(state.insts.has('coding-2'), 'coding 孤儿收敛后重试 coding-2');
  // 续跑的 job 重组用 run_started.task（resume 未传 task）
  ok(state.run?.task === '中间节点中断');
});

test('resume: 无 retry 图的孤儿 → 收敛即 failRun（诚实地板），run 落终态 failed', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(
    'graph: orph@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
    registry,
  );

  // 手写 kill -9 现场事件日志：run_started → node_ready → worktree_added → spawned（无 exited）
  const runId = 'rmanual1';
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const log = new EventLog(join(p.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '手写孤儿' });
  log.append({ type: 'node_ready', node: 'requirement', inst: 'requirement-1', attempt: 1 });
  log.append({
    type: 'worktree_added', inst: 'requirement-1',
    path: join(p.root, 'worktrees', `${runId}-requirement-1`),
    branch: `run/${runId}/requirement-1`,
  });
  // pid 不存在：ensureGroupDead 探测 ESRCH 立即返回（真实 kill -9 场景子进程多半已死）
  log.append({ type: 'spawned', inst: 'requirement-1', pid: 4_000_000, job_sha: 'x' });

  const result = await resumeRun({ root: p.root, repoDir: p.repoDir, runId, graph, fake: { behaviors: {} } });
  strictEqual(result.status, 'failed');
  ok(result.why.includes('crash'), result.why);

  const events = log.readAll();
  const state = fold(events);
  strictEqual(state.terminal?.status, 'failed', '收敛落终态，事件日志自洽');
  ok(events.some((e) => e.type === 'exited' && e.inst === 'requirement-1' && e.code === -1));
  ok(events.some((e) => e.type === 'attempt_failed' && e.inst === 'requirement-1' && !e.retry));
});

test('resume: 孤儿收敛遇组杀能力缺席 → 落 enforcement_gap + why 注记，收敛记账照旧（§6.14 刀 A）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(
    'graph: orph@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
    registry,
  );

  const runId = 'rmanual2';
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const log = new EventLog(join(p.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '手写孤儿（能力缺席）' });
  log.append({ type: 'node_ready', node: 'requirement', inst: 'requirement-1', attempt: 1 });
  log.append({
    type: 'worktree_added', inst: 'requirement-1',
    path: join(p.root, 'worktrees', `${runId}-requirement-1`),
    branch: `run/${runId}/requirement-1`,
  });
  log.append({ type: 'spawned', inst: 'requirement-1', pid: 4_000_000, job_sha: 'x' });

  // 「执法原语缺席」跨方言模拟（ADR-020）：win32 断 taskkill 缝、POSIX 断组寻址缝
  if (process.platform === 'win32') {
    setTreeKillDialectOverride({ taskkillAvailable: false });
    t.after(() => setTreeKillDialectOverride(undefined));
  } else {
    setGroupAddressingOverride(false);
    t.after(() => setGroupAddressingOverride(undefined));
  }
  const result = await resumeRun({ root: p.root, repoDir: p.repoDir, runId, graph, fake: { behaviors: {} } });
  strictEqual(result.status, 'failed', '记账照旧收敛——能力缺席不悬置 run');
  ok(result.why.includes('组杀不可用'), result.why);

  const events = log.readAll();
  ok(
    events.some((e) => e.type === 'enforcement_gap' && e.inst === 'requirement-1' && e.op === 'orphan-convergence'),
    '审计缺口落日志',
  );
  ok(events.some((e) => e.type === 'attempt_failed' && e.inst === 'requirement-1' && !e.retry), '收敛语义与能力在场同形');
});

test('resume: run_started 记 fake 身份，resume 幂等不重发（T18.5）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '身份跟随',
    fake: { behaviors: { coding: 'timeout' } },
    signal: ac.signal,
    onSpawned: (info) => {
      if (info.inst === 'coding-1') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');
  const started = new EventLog(join(p.root, 'events', `${first.runId}.jsonl`)).readAll()
    .find((e): e is Extract<Envelope, { type: 'run_started' }> => e.type === 'run_started');
  strictEqual(started?.fake, true, 'run_started 首跑落盘 fake 身份');

  // 缺省跟随是 CLI 策略层（cli.resolveRunFake，CLI 级回归见 gate.test）；引擎层如实执行传入身份，
  // 程序级 resumeRun 不传 fake = 真执行器路径（装有 dsh 的机器会真跑）——测试必须显式传 fake
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  strictEqual(events.filter((e) => e.type === 'run_started').length, 1, 'resume 不重发 run_started（身份只记一次）');
  strictEqual(fold(events).run?.fake, true);
});

test('resume: 节点级覆盖（ADR-016）不重传——事件优先，run_started 回放即 run 的既定事实', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '覆盖回放',
    fake: { behaviors: { coding: 'timeout' } },
    nodeModels: { coding: 'deepseek-official/deepseek-v4-pro' },
    nodeEfforts: { coding: 'off' },
    nodeBudgets: { coding: 123456 },
    nodeTimes: { coding: 7200 },
    signal: ac.signal,
    onSpawned: (info) => {
      if (info.inst === 'coding-1') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');

  // resume 不传覆盖（CLI 无旗标可传）：loop 从 prior run_started 回放（prior?.nodeModels ?? opts）
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  strictEqual(events.filter((e) => e.type === 'run_started').length, 1, 'run_started 幂等不重发');
  const state = fold(events);
  deepStrictEqual(state.run?.nodeModels, { coding: 'deepseek-official/deepseek-v4-pro' }, '覆盖事实经 resume 存续');
  deepStrictEqual(state.run?.nodeEfforts, { coding: 'off' });
  deepStrictEqual(state.run?.nodeBudgets, { coding: 123456 });
  deepStrictEqual(state.run?.nodeTimes, { coding: 7200 });
});

test('resume: 已终态 run 幂等返回既有结果，不产生新事件', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '已完成',
    fake: { behaviors: {} },
  });
  strictEqual(first.status, 'delivered');

  const log = new EventLog(join(p.root, 'events', `${first.runId}.jsonl`));
  const lenBefore = log.readAll().length;
  const again = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(again.status, 'delivered');
  strictEqual(again.why, first.why);
  strictEqual(log.readAll().length, lenBefore, '已终态不追加任何事件');

  // ADR-034：delivered 不是 failed，--retry 也没有可续的失败节点——保持幂等、零事件
  const againRetry = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} }, retry: true,
  });
  strictEqual(againRetry.status, 'delivered');
  strictEqual(log.readAll().length, lenBefore, 'delivered 对 --retry 同样幂等、零事件');
});

test('resume --retry（ADR-034）: failed run 追加一次尝试 → delivered；上游已完成节点不重跑', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  // coding 的 contract 失败在图 retry max=2 下三次尝试后耗尽 → run failed
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '失败续命',
    fake: { behaviors: { coding: 'contract-missing' } },
  });
  strictEqual(first.status, 'failed', first.why);

  const log = new EventLog(join(p.root, 'events', `${first.runId}.jsonl`));
  const before = log.readAll();
  strictEqual(
    before.filter((e) => e.type === 'attempt_failed' && e.inst.startsWith('coding-')).length,
    3,
    'coding 三次尝试全失败（首次 + max=2 重试）',
  );

  // 不带 --retry：终态幂等，不追加事件（向后兼容）
  const noop = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(noop.status, 'failed');
  strictEqual(log.readAll().length, before.length, '不带 --retry 不追加事件');

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} }, retry: true,
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = log.readAll();
  const state = fold(events);
  const reopened = events.filter((e): e is Extract<Envelope, { type: 'run_reopened' }> => e.type === 'run_reopened');
  strictEqual(reopened.length, 1, '一次续命一条 run_reopened');
  strictEqual(reopened[0]?.node, 'coding');
  strictEqual(reopened[0]?.attempt, 4, '在失败的第 3 次之后追加第 4 次尝试');
  strictEqual(state.insts.get('coding-4')?.phase, 'succeeded');
  strictEqual(state.terminal?.status, 'delivered');
  strictEqual(
    events.filter((e) => e.type === 'registered' && e.inst === 'requirement-1').length,
    1,
    '上游 requirement 只登记一次，续命不重跑已完成节点',
  );
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), [], '续命终态后 worktree 全回收');
});

test('resume --retry（ADR-034）: 无失败实例的回环预算耗尽 → 续命最后一次 routed 的 goto 节点', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(
    'graph: route-fallback@1.0.0\nnodes:\n  coding: { preset: generalist@1.x, produces: [patch] }\nedges: []\n',
    registry,
  );
  const runId = 'rroutefail1';
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const log = new EventLog(join(p.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '回环预算耗尽' });
  log.append({ type: 'node_ready', node: 'coding', inst: 'coding-1', attempt: 1 });
  log.append({
    type: 'worktree_added', inst: 'coding-1',
    path: join(p.root, 'worktrees', `${runId}-coding-1`), branch: `run/${runId}/coding-1`,
  });
  log.append({ type: 'spawned', inst: 'coding-1', pid: 4_000_000, job_sha: 'x' });
  log.append({ type: 'exited', inst: 'coding-1', code: 0, wall_s: 1 });
  log.append({ type: 'contract_checked', inst: 'coding-1', ok: true, missing: [] });
  log.append({ type: 'registered', inst: 'coding-1', commit: 'c0ffee', blobs: [] });
  log.append({ type: 'routed', from: 'testing', to: 'coding', on: 'verdict:red', with: ['test-report'] });
  log.append({ type: 'run_terminal', status: 'failed', why: '反馈环预算耗尽' });

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId, graph, fake: { behaviors: {} }, retry: true,
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = log.readAll();
  const reopened = events.filter((e): e is Extract<Envelope, { type: 'run_reopened' }> => e.type === 'run_reopened');
  strictEqual(reopened.length, 1);
  strictEqual(reopened[0]?.node, 'coding');
  strictEqual(reopened[0]?.attempt, 2, 'goto 节点已有一轮，续命追加第 2 轮');
});

test('resume --retry（ADR-034）: 无失败节点尝试的 failed run（规划拒绝）拒绝续命、零事件', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(
    'graph: plan-reject@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
    registry,
  );
  const runId = 'rplanrej1';
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const log = new EventLog(join(p.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '规划拒绝' });
  log.append({ type: 'run_terminal', status: 'failed', why: '规划拒绝执行：验收条件自相矛盾。任务未进入执行' });
  const lenBefore = log.readAll().length;

  await rejects(
    resumeRun({ root: p.root, repoDir: p.repoDir, runId, graph, fake: { behaviors: {} }, retry: true }),
    /没有可续的失败节点尝试/,
  );
  strictEqual(log.readAll().length, lenBefore, '拒绝续命不追加事件');
});

/** ADR-034 目标选择纯函数（写侧 resume 与读侧 reconcile/report 共用的咽喉） */
let rs = 0;
const rev = (e: Event): Envelope => ({ ...e, seq: ++rs, t: '2026-12-22T00:00:00Z' }) as Envelope;
const STARTED: Event = { type: 'run_started', run: 'r1', graph: 'g@1', base: 'b', task: '目标选择' };

function failedTrack(node: string, inst: string, attempt: number, slot?: number): Event[] {
  return [
    { type: 'node_ready', node, inst, attempt, ...(slot !== undefined ? { slot } : {}) },
    { type: 'attempt_failed', inst, kind: 'contract', retry: false, detail: 'x' },
  ];
}

test('reopenTargets（ADR-034）: 每条失败轨各追加一次；最新实例已成功的轨不重臂', () => {
  const state = fold(
    [
      STARTED,
      { type: 'node_ready', node: 'req', inst: 'req-1', attempt: 1 },
      { type: 'registered', inst: 'req-1', commit: 'c', blobs: [] },
      ...failedTrack('coding', 'coding-1', 1),
      ...failedTrack('coding', 'coding-2', 2),
      { type: 'node_ready', node: 'coding', inst: 'coding-3', attempt: 3 },
      { type: 'registered', inst: 'coding-3', commit: 'c', blobs: [] },
      ...failedTrack('deploy', 'deploy-1', 1),
      { type: 'run_terminal', status: 'failed', why: 'deploy 耗尽' },
    ].map(rev),
  );
  deepStrictEqual(reopenTargets(state), [{ node: 'deploy', attempt: 2, inst: 'deploy-2' }], 'coding 最新已成功，只续 deploy');
});

test('reopenTargets（ADR-034）: fanout 多轨同失败 → 全部重臂（只重臂一轨会让另一轨无终局）', () => {
  const state = fold(
    [
      STARTED,
      ...failedTrack('coding', 'coding-i1a1', 1, 1),
      ...failedTrack('coding', 'coding-i2a1', 1, 2),
      ...failedTrack('coding', 'coding-i2a2', 2, 2),
      { type: 'node_ready', node: 'coding', inst: 'coding-i3a1', attempt: 1, slot: 3 },
      { type: 'registered', inst: 'coding-i3a1', commit: 'c', blobs: [] },
      { type: 'run_terminal', status: 'failed', why: '多轨失败' },
    ].map(rev),
  );
  deepStrictEqual(
    reopenTargets(state),
    [
      { node: 'coding', attempt: 2, slot: 1, inst: 'coding-i1a2' },
      { node: 'coding', attempt: 3, slot: 2, inst: 'coding-i2a3' },
    ],
    '轨 1、2 各追加一次（按 slot 序），轨 3 已成功不动',
  );
});

test('reopenTargets（ADR-034）: 无失败轨时回退最后一条 routed 的 goto；fanout goto / 无路由 → 无目标', () => {
  const routed: Event[] = [
    STARTED,
    { type: 'node_ready', node: 'coding', inst: 'coding-1', attempt: 1 },
    { type: 'registered', inst: 'coding-1', commit: 'c', blobs: [] },
    { type: 'routed', from: 'testing', to: 'coding', on: 'verdict:red', with: ['test-report'] },
    { type: 'run_terminal', status: 'failed', why: '环预算耗尽' },
  ];
  deepStrictEqual(reopenTargets(fold(routed.map(rev))), [{ node: 'coding', attempt: 2, inst: 'coding-2' }]);
  // 最后一条 routed 指向 fanout 多轨 → 不做（v1）
  const fanoutGoto: Event[] = [
    ...routed.slice(0, 2),
    { type: 'node_ready', node: 'coding', inst: 'coding-i1a1', attempt: 1, slot: 1 },
    { type: 'node_ready', node: 'coding', inst: 'coding-i2a1', attempt: 1, slot: 2 },
    routed[3]!,
    routed[4]!,
  ];
  deepStrictEqual(reopenTargets(fold(fanoutGoto.map(rev))), []);
  // 既无失败实例也无路由（规划拒绝）→ 无目标
  deepStrictEqual(
    reopenTargets(fold([STARTED, { type: 'run_terminal', status: 'failed', why: '规划拒绝' }].map(rev))),
    [],
  );
});
