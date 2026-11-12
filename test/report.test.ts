import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { loadV2Graph } from './helpers.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { buildRunReport } from '../src/report/run.ts';
import { collectVerdicts } from '../src/report/verdicts.ts';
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

test('report M24: 验证结论上浮——collectVerdicts 图反查载体 + 登记树 summary + 报告头部一节（D-14）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '给玩具加乘方',
    fake: { behaviors: { testing: 'red-first' } },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const graphText = readFileSync(join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml'), 'utf8');

  const verdicts = await collectVerdicts({ repoDir: p.repoDir, runId: result.runId, events, graphText, presetsDir: FIXTURES });
  ok(verdicts !== null, '图可回读 → 收集成立');
  // red-first：testing#1 red（路由事实，历史轮）→ coding 重试 → testing#2 green（终轮）
  const final = verdicts!.find((v) => v.node === 'testing' && v.inst === 'testing-2');
  ok(final !== undefined, '终轮 testing 在列');
  strictEqual(final!.verdict, 'green');
  strictEqual(final!.summary, 'fake testing#2', 'summary 全文从登记树制品上浮');
  ok(final!.path.startsWith('testing-2/'), `证据路径在实例命名空间：${final!.path}`);
  // 载体 = 图数据反查（verdict 路由触发端）；coding 有 test-report 制品但非载体 → 不在列
  ok(verdicts!.every((v) => v.node === 'testing'), `仅 verdict 载体在列：${JSON.stringify(verdicts!.map((v) => v.node))}`);

  // 报告头部一节：结论行含 verdict 与 summary 原文
  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, verdicts });
  ok(text.includes('── 验证结论 ──'), text.slice(0, 400));
  ok(text.includes('testing testing-2 green——fake testing#2'), text);

  // 图不可回读（显式路径图同型）→ 诚实缺席；报告无该节
  const none = await collectVerdicts({ repoDir: p.repoDir, runId: result.runId, events, graphText: null, presetsDir: FIXTURES });
  strictEqual(none, null);
  const textBare = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events });
  ok(!textBare.includes('── 验证结论 ──'), 'verdicts 缺省时报告不出现空节');
});

test('report: 解决思路上浮——生产者 approach 制品按统一文件名渲染首行摘要与指针（design §13.1 2026-11-12）', async (t: TestContext) => {
  const p = await setup(t);
  const registry = loadRegistry(repoPresetsDir());
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('code-loop@1.0.0', registry, { checkEnv: () => [] }),
    task: '思路上浮演示', registry, fake: {},
  });
  strictEqual(result.status, 'delivered', result.why);

  const text = await reportOf(p, result);
  ok(text.includes('── 解决思路 ──'), text.slice(0, 400));
  // 首行摘要去 # 前缀（FAKE 桩产物首行 = "# fake artifact (implementer@…)"）+ 登记树指针
  ok(/dev dev-1：fake artifact \(implementer@/.test(text), text);
  ok(text.includes('全文：dev-1/approach.md'), text);
  // 生产者边界在节内成立：req-analyst/tester 不产思路，不出现
  const section = text.split('── 解决思路 ──')[1]!.split('──')[0]!;
  ok(!section.includes('requirement'), 'req 节点不在思路节');
  ok(!section.includes('verify'), '验证节点不在思路节');
});
