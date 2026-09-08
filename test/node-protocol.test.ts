import { join } from 'node:path';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { buildRunReport } from '../src/report/run.ts';
import {
  NodeEventTail,
  fmtTokens,
  foldFacts,
  parseProtocolLines,
  refineFailureKind,
} from '../src/scheduler/nodeevents.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';
import type { FakeMode, FakePluginPlan } from '../src/fake/plan.ts';

/**
 * v1.5 节点代理协议（M5）：翻译点纯函数 + FAKE 桩（协议参考实现）全链路——
 * 增强链路（hello/usage 落事件、budget-exhausted 归因、retry.on 匹配、report 展示）、
 * 黑盒回归（无协议行为与 v1 一致）、半写兜底（被杀时黑盒观察权威）。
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
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { home: join(root, 'home'), root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

async function run(
  p: Proj,
  opts: { behaviors?: Record<string, FakeMode>; plugins?: Record<string, FakePluginPlan> },
): Promise<RunResult> {
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph: loadV2Graph(registry),
    task: '做一个玩具功能',
    fake: { behaviors: opts.behaviors ?? {}, plugins: opts.plugins },
  });
}

const USAGE = { uncachedInputTokens: 1200, outputTokens: 340, cacheReadTokens: 5600, cacheWriteTokens: 780 };

// ── 翻译点纯函数 ──

test('协议解析：坏行丢弃、空行忽略', () => {
  const lines = parseProtocolLines(
    ['{"type":"hello","proto":1}', '', 'not json', '{"type":"turn","n":1,"reason":"completed"}'].join('\n'),
  );
  strictEqual(lines.length, 2);
  strictEqual(lines[1]!.reason, 'completed');
});

test('尾部折叠与 kind 细化：max-tokens → budget-exhausted，黑盒观察兜底', () => {
  const facts = foldFacts([
    { type: 'hello', proto: 1, impl: 'x@1' },
    { type: 'turn', n: 2, reason: 'max-tokens' },
  ]);
  ok(facts.sawHello && facts.impl === 'x@1' && facts.lastTurn?.reason === 'max-tokens');
  strictEqual(refineFailureKind('crash', facts), 'budget-exhausted');
  strictEqual(refineFailureKind('timeout', facts), 'timeout', '被杀/超时：观察权威，插件声明不覆盖');
  strictEqual(refineFailureKind('crash', foldFacts([{ type: 'turn', n: 1, reason: 'error' }])), 'crash');
  strictEqual(refineFailureKind('crash', foldFacts([])), 'crash', '无协议残留：纯黑盒');
});

test('NodeEventTail：增量消费、半行不取、facts 终读含尾部补全', async (t: TestContext) => {
  const root = tmpRoot(t);
  const file = join(root, 'events.jsonl');
  const tail = new NodeEventTail(file, 'x-1');
  writeFileSync(file, `{"type":"hello","proto":1}\n{"type":"turn","n":1,"reason":"completed"}\n{"type":"usage","tur`);
  strictEqual(tail.poll().length, 2, '第三行无换行符：不消费');
  writeFileSync(file, `{"type":"hello","proto":1}\n{"type":"turn","n":1,"reason":"completed"}\n{"type":"usage","turn":1,"tokens":{}}\n`);
  strictEqual(tail.poll().length, 1, '补全后只取新增');
  strictEqual(tail.facts().lastTurn?.reason, 'completed');
  deepStrictEqual(fmtTokens(USAGE), '2.9k tok（in 1.2k / out 340 / cacheR 5.6k×0.1 / cacheW 780）');
});

test('fmtTokens 数量级升档：千级 k、百万级 M、进位即升档（不出现 1000.0k）', () => {
  deepStrictEqual(
    fmtTokens({ uncachedInputTokens: 89_800, outputTokens: 131_400, cacheReadTokens: 30_043_000, cacheWriteTokens: 0 }),
    '3.2M tok（in 89.8k / out 131.4k / cacheR 30.0M×0.1 / cacheW 0）',
    '分项按原始读数升 M（×0.1 标注折算），总量取预算口径（ADR-017）随之升档',
  );
  deepStrictEqual(
    fmtTokens({ uncachedInputTokens: 999_950, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }),
    '1.0M tok（in 1.0M / out 0 / cacheR 0 / cacheW 0）',
    'k 位四舍五入到 1000.0 即升 M 档',
  );
  deepStrictEqual(
    fmtTokens({ uncachedInputTokens: 999_949, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }),
    '999.9k tok（in 999.9k / out 0 / cacheR 0 / cacheW 0）',
    'k 位未进位仍驻 k 档',
  );
});

// ── e2e：FAKE 桩 = 协议参考实现 ──

test('e2e 增强链路：hello/usage 落事件、fold 推导增强态与用量、report 汇总成本', async (t: TestContext) => {
  const p = await setup(t);
  const plugins: Record<string, FakePluginPlan> = {
    requirement: { reasons: ['completed'], usage: [USAGE] },
    coding: { reasons: ['completed'], usage: [USAGE] },
    testing: { reasons: ['completed'], usage: [USAGE] },
  };
  const result = await run(p, { plugins });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  strictEqual(events.filter((e) => e.type === 'node_hello').length, 3);
  const usages = events.filter((e) => e.type === 'node_usage');
  strictEqual(usages.length, 3);
  deepStrictEqual(usages[0]!.tokens, USAGE);

  const state = fold(events);
  const coding = state.insts.get('coding-1')!;
  ok(coding.enhancedBy === 'fake-node@1', 'fold 推导增强实现 id');
  deepStrictEqual(coding.usage!.tokens, USAGE);

  const report = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events });
  ok(report.includes('token 成本') && report.includes('3/3 实例'), report);
});

test('e2e budget-exhausted：归因细化 + retry.on 字面量匹配', async (t: TestContext) => {
  const p = await setup(t);
  // 图声明 on: [budget-exhausted]；行为 = crash-first + 插件声明 reason=max-tokens
  const graph = loadGraph(
    ['graph: budget@1.0.0', 'nodes:', '  a: { preset: req-analyst, produces: [spec] }', 'retry:', '  a: { max: 1, on: [budget-exhausted] }'].join('\n'),
    registry,
  );
  const result = await runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    task: 't',
    fake: {
      behaviors: { a: 'crash-first' },
      plugins: { a: { reasons: ['max-tokens'] } },
    },
  });
  strictEqual(result.status, 'delivered', 'budget-exhausted 命中 on：重试后成功');
  const events = eventsOf(p, result);
  const fails = events.filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 1);
  strictEqual(fails[0]!.kind, 'budget-exhausted');
  strictEqual(fails[0]!.retry, true);
  const exited = events.find((e) => e.type === 'exited' && e.inst === 'a-1');
  strictEqual(exited?.detail?.reason, 'max-tokens', 'exited 携带插件归因');
});

test('e2e budget-exhausted 不在 on 内：不重试、诚实地板失败', async (t: TestContext) => {
  const p = await setup(t);
  // dev-flow 的 coding retry on=[crash, contract]（不含 budget-exhausted）
  const result = await run(p, {
    behaviors: { coding: 'crash-first' },
    plugins: { coding: { reasons: ['max-tokens'] } },
  });
  strictEqual(result.status, 'failed');
  ok(result.why.includes('budget-exhausted'), result.why);
  const fails = eventsOf(p, result).filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 1);
  strictEqual(fails[0]!.kind, 'budget-exhausted');
  strictEqual(fails[0]!.retry, false);
});

test('e2e 黑盒回归：无协议行为 → 零 node_* 事件，行为与 v1 一致', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, {});
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  strictEqual(events.filter((e) => e.type === 'node_hello' || e.type === 'node_usage').length, 0);
  ok(fold(events).insts.get('coding-1')!.enhancedBy === undefined);
});

test('e2e 半写兜底：插件已报 completed 但进程挂死被杀 → timeout 归因（观察权威）', async (t: TestContext) => {
  const p = await setup(t);
  // coder 夹具墙钟改 2s（既有模式：复制夹具改预算）。v5 收紧：1s 在全量套件并行负载下
  // 与桩进程启动+写协议行赛跑（先杀后写 = 归因路径不在本测试语义内），2s 消除竞态且语义不变
  const presets = join(p.home, '..', 'presets-fast');
  cpSync(FIXTURES, presets, { recursive: true });
  const coderYml = join(presets, 'coder', 'node-spec.yml');
  writeFileSync(coderYml, readFileSync(coderYml, 'utf8').replace('wall_clock_s: 1800', 'wall_clock_s: 2'));
  const reg = loadRegistry(presets);

  const result = await runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph: loadV2Graph(reg),
    task: 't',
    fake: {
      behaviors: { coding: 'timeout' },
      plugins: { coding: { reasons: ['completed'] } },
    },
  });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'timeout', '被杀时插件无从写终态：黑盒观察权威');
  const exited = events.find((e) => e.type === 'exited' && e.inst === 'coding-1')!;
  strictEqual(exited.detail?.reason, 'completed', '残留行仍进 exited 归因（审计不丢）');
  strictEqual(events.filter((e) => e.type === 'node_hello').length, 1, 'hello 已实时落事件');
});
