import { join } from 'node:path';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadV2Graph } from './helpers.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { buildRunReport } from '../src/report/run.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/** T4.3：交付报告与失败归因的 C端可读文案（design §7.5/§10.5）。 */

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
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

async function reportOf(p: Proj, result: RunResult): Promise<string> {
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  return buildRunReport({ repoDir: p.repoDir, runId: result.runId, events });
}

test('report: 交付态——mainline、逐节点尝试与制品、溯源、路由记录', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '给玩具加乘方',
    fake: { behaviors: { testing: 'red-first' } },
  });
  strictEqual(result.status, 'delivered', result.why);

  const text = await reportOf(p, result);
  ok(text.includes('状态：delivered'), text);
  ok(text.includes('任务：给玩具加乘方'), text);
  ok(text.includes(`mainline：${result.mainline}`), text);

  // 逐节点尝试数与制品（实例命名空间路径）
  ok(text.includes('coding（2 次尝试）'), text);
  ok(text.includes('requirement-1/spec.md'), text);
  ok(text.includes('coding-2/test-report.json'), text);
  ok(text.includes('testing-2/test-report.json'), text);

  // 溯源：preset 与输入指针（运行时搬运工写的 .meta，非生产者自述）
  ok(text.includes('req-analyst@'), text);
  ok(text.includes('输入：spec:requirement-1'), text);

  // verdict 红 = 路由事实
  ok(text.includes('testing → coding（on: verdict:red，携 test-report）'), text);
});

test('report: 失败态——归因链（节点、尝试、kind、缺失明细、重试耗尽）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '失败归因演示',
    fake: { behaviors: { coding: 'contract-missing' } },
  });
  strictEqual(result.status, 'failed');

  const text = await reportOf(p, result);
  ok(text.includes('状态：failed'), text);
  ok(text.includes('── 失败归因 ──'), text);
  ok(text.includes(`  ${result.why}`), text);
  ok(text.includes('expected file missing at .dsh-outputs/test-report.json'), '契约缺失明细即证据');
  ok(text.includes('重试已耗尽'), result.why);

  // 归因链逐 attempt：第 1/2 次带重试标记，第 3 次（耗尽）不带
  const lineOf = (inst: string): string => text.split('\n').find((l) => l.includes(`  ${inst}（`)) ?? '';
  ok(lineOf('coding-1').includes('contract') && lineOf('coding-1').includes('已安排重试'), lineOf('coding-1'));
  ok(lineOf('coding-3').includes('contract') && !lineOf('coding-3').includes('已安排重试'), lineOf('coding-3'));
  // 显式图失败（无 composer 采纳）不属误路由——无重跑建议
  ok(!text.includes('重跑建议'), text);
});

test('report: 中断态——孤儿提示与 resume 指引', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const ac = new AbortController();
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '中断报告',
    fake: { behaviors: { requirement: 'timeout' } },
    signal: ac.signal,
    onSpawned: () => ac.abort(),
  });
  strictEqual(result.status, 'interrupted');

  const text = await reportOf(p, result);
  ok(text.includes('状态：running'), text);
  ok(text.includes('run 未终态，1 个 attempt 在跑未收敛：requirement-1'), text);
  ok(text.includes(`resume --run ${result.runId} 可续跑`), text);
});

test('report v5: 默认路径采纳——路由决策呈现（选中形态/三维理由/否决项）；delivered 无重跑建议', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('compose', registry), task: '小任务一杆到底',
    fake: { behaviors: { compose: 'compose-single' } }, registry,
  });
  strictEqual(result.status, 'delivered', result.why);

  const text = await reportOf(p, result);
  ok(text.includes('图采纳：compose-1 登记的图制品（compose-1/graph.yml）→ single@1.0.0'), text);
  ok(text.includes('路由决策（compose-1/routing-decision.json）：'), text);
  ok(text.includes('选中形态：single-node → single@1.0.0'), text);
  // 三维理由逐行（rationale entries 迭代渲染，维度名来自制品自身）
  for (const dim of ['token成本', '失败面', '归因难度']) {
    ok(text.includes(`理由·${dim}：fake compose#1 权衡`), text);
  }
  ok(text.includes('否决：builtin-graph——fake compose#1 否决理由'), text);
  ok(!text.includes('重跑建议'), 'delivered 不给重跑建议', text);
});

test('report v5: 采纳单节点图终态失败——失败归因给 --graph dev-flow 重跑建议（误路由唯一补救）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('compose', registry), task: '误路由演示',
    fake: { behaviors: { compose: 'compose-single', deliver: 'crash' } }, registry,
  });
  strictEqual(result.status, 'failed', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, slug: 'demo' });
  ok(text.includes('── 失败归因 ──'), text);
  ok(text.includes('deliver（2 次尝试）'), text);
  const advice = text.split('\n').find((l) => l.includes('重跑建议')) ?? '';
  ok(advice.includes('--graph dev-flow'), advice);
  ok(advice.includes('--project demo'), advice);
  ok(advice.includes('--task "误路由演示"'), advice);
  ok(advice.includes('误路由唯一补救'), advice);
});
