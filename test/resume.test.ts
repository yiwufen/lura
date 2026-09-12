import { join } from 'node:path';
import { mkdirSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { setGroupAddressingOverride, setTreeKillDialectOverride } from '../src/scheduler/process.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';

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
});
