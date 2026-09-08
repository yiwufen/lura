import { join } from 'node:path';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import type { FrozenGraph } from '../src/graph/loader.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';
import type { FakePluginPlan } from '../src/fake/plan.ts';

/**
 * v2 M8 验收（roadmap §3.6，ADR-007）：条件边求值器执行语义——
 * 多轮收敛、反馈预算超限（诚实地板 / goto 升级路由）、exhausted 放弃终态（§8.5-13 清偿）、
 * 回路由后中断 resume、with 证据回带物化、预算软着陆在修复轮生效。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

interface Proj {
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

async function run(
  p: Proj,
  opts: {
    behaviors?: Record<string, string>;
    plugins?: Record<string, FakePluginPlan>;
    graph?: FrozenGraph;
    onSpawned?: Parameters<typeof runGraph>[0]['onSpawned'];
  },
): Promise<RunResult> {
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph: opts.graph ?? loadV2Graph(registry),
    task: '做一个玩具功能',
    fake: { behaviors: opts.behaviors ?? {}, plugins: opts.plugins },
    onSpawned: opts.onSpawned,
  });
}

/** reviewer 下游图：testing 的出环边带 when 门控，coding 升级路由把证据带给 reviewer */
const REVIEWER_GRAPH = `
graph: escalate@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  reviewer: { preset: reviewer@1.x, consumes: [test-report], produces: [review-report] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
  - { from: testing, to: reviewer, when: verdict:green }
failure_routes:
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 1 }
  - { node: coding, on: exhausted, goto: reviewer, with: [test-report] }
`;

/** 放弃终态图：coding 耗尽升级到无入边的 auditor，原节点判放弃（v1 此形态死锁，§8.5-13） */
const ABANDON_GRAPH = `
graph: abandon@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  auditor: { preset: req-analyst, produces: [spec] }
edges:
  - { from: requirement, to: coding }
failure_routes:
  - { node: coding, on: exhausted, goto: auditor, with: [] }
retry:
  coding: { max: 1, on: [crash] }
`;

test('e2e v2: red×2 多轮收敛——routed 记谓词原文，with 证据逐轮回带物化', async (t: TestContext) => {
  const p = await setup(t);
  const seen: Record<string, string[]> = {};
  const result = await run(p, {
    behaviors: { testing: 'red-first@2' },
    onSpawned: (info) => {
      const dir = join(info.worktree, 'inputs');
      seen[info.inst] = existsSync(dir) ? readdirSync(dir) : [];
    },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  const routed = events.filter((e) => e.type === 'routed');
  strictEqual(routed.length, 2, '两轮红各回路由一次');
  ok(routed.every((e) => e.on === 'verdict:red'), '事件记谓词原文（roadmap v2 要点一）');

  const state = fold(events);
  strictEqual(state.nodeFacts.get('coding')?.attempts, 3);
  strictEqual(state.nodeFacts.get('testing')?.attempts, 3);
  // 证据回带：修复轮的 inputs/ 含上一轮 test-report（design §10.4——不盲修）
  ok(seen['coding-2']?.includes('testing-1'), `coding-2 应物化 testing-1 的证据: ${seen['coding-2']}`);
  ok(seen['coding-3']?.includes('testing-2'), `coding-3 应物化 testing-2 的证据: ${seen['coding-3']}`);
});

test('e2e v2: 反馈预算耗尽且 goto 无升级路由——诚实地板终态失败', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { behaviors: { testing: 'red-always' } });
  strictEqual(result.status, 'failed', result.why);
  ok(result.why.includes('反馈预算耗尽'), result.why);
  ok(result.why.includes('max=2'), result.why);

  const state = fold(eventsOf(p, result));
  strictEqual(state.terminal?.status, 'failed');
  strictEqual(state.nodeFacts.get('coding')?.attempts, 3, 'max=2 ⇒ 两轮修复后第三红到顶');
  strictEqual(state.routes.filter((r) => r.on === 'verdict:red').length, 2);
});

test('e2e v2: 反馈预算耗尽且声明升级路由——证据回带 goto 目标后收敛交付', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(REVIEWER_GRAPH, registry);
  const seen: Record<string, string[]> = {};
  const result = await run(p, {
    behaviors: { testing: 'red-always' },
    graph,
    onSpawned: (info) => {
      const dir = join(info.worktree, 'inputs');
      seen[info.inst] = existsSync(dir) ? readdirSync(dir) : [];
    },
  });
  strictEqual(result.status, 'delivered', result.why);

  const routed = eventsOf(p, result).filter((e) => e.type === 'routed');
  deepStrictEqual(
    routed.map((e) => `${e.from}-${e.to}-${e.on}`),
    ['testing-coding-verdict:red', 'coding-reviewer-exhausted'],
  );
  // 升级目标经 when 门控豁免（路由重臂）+ with 载荷直达：reviewer 拿到最新红报告
  ok(seen['reviewer-1']?.includes('testing-2'), `reviewer 应物化 testing-2 的红报告: ${seen['reviewer-1']}`);
});

test('e2e v2: exhausted 升级后原节点判放弃——delivered 不再死锁（implementation §8.5-13 清偿）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(ABANDON_GRAPH, registry);
  const result = await run(p, { behaviors: { coding: 'crash' }, graph });
  strictEqual(result.status, 'delivered', result.why);
  ok(result.why.includes('放弃'), result.why);

  const state = fold(eventsOf(p, result));
  ok(state.routes.some((r) => r.from === 'coding' && r.on === 'exhausted' && r.to === 'auditor'));
  ok(state.insts.has('auditor-1'), '升级目标已物化执行');
  strictEqual(state.nodeFacts.get('coding')?.attempts, 2, 'max=1 ⇒ 两次尝试后升级');
  // 放弃是推导的：coding 无成功登记，但 run 终态 delivered
  strictEqual((state.nodeFacts.get('coding')?.lastRegSeq ?? 0), 0);
});

test('e2e v2: 回路由后中断 → resume 收敛孤儿续跑 delivered（修复轮的崩溃恢复）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    task: '中断恢复',
    fake: { behaviors: { testing: 'red-first' } },
    signal: ac.signal,
    onSpawned: (info) => {
      if (info.inst === 'coding-2') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');

  const result = await resumeRun({
    root: p.root,
    repoDir: p.repoDir,
    runId: first.runId,
    graph,
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);

  const state = fold(eventsOf(p, result));
  strictEqual(state.routes.filter((r) => r.on === 'verdict:red').length, 1);
  strictEqual(state.nodeFacts.get('coding')?.attempts, 3, '孤儿按 crash 收敛 → 重试修复轮');
});

test('e2e v2: 预算软着陆在修复轮生效——多轮任务的 guard 逐 inst 独立', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const presets = join(root, 'presets-v2-budget');
  cpSync(FIXTURES, presets, { recursive: true });
  const coderSpec = join(presets, 'coder', 'node-spec.yml');
  writeFileSync(
    coderSpec,
    readFileSync(coderSpec, 'utf8').replace(
      'budget: { wall_clock_s: 1800, max_attempts: 2 }',
      'budget: { wall_clock_s: 600, max_tokens: 10000 }',
    ),
  );
  const reg = loadRegistry(presets);

  // ADR-017 口径：3000+3500+20000×0.1 = 8500 落软线区间 [8000, 10000)
  const usage = { uncachedInputTokens: 3000, outputTokens: 3500, cacheReadTokens: 20_000, cacheWriteTokens: 0 };
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadV2Graph(reg),
    task: '预算×反馈',
    fake: {
      behaviors: { testing: 'red-first' },
      plugins: { coding: { reasons: ['completed'], usage: [usage] } },
    },
  });
  strictEqual(result.status, 'delivered', result.why);

  const injected = eventsOf({ root: proj.root, repoDir: proj.repoDir, base: proj.base! }, result).filter(
    (e) => e.type === 'node_injected',
  );
  const softRounds = injected.filter((e) => e.level === 'soft').map((e) => e.inst);
  ok(softRounds.includes('coding-1') && softRounds.includes('coding-2'), `两个修复轮各触发软线注入: ${softRounds}`);
});
