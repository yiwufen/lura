import { join } from 'node:path';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { BudgetGuard, wallClockWrapupText } from '../src/scheduler/budget.ts';
import { softTargetOf } from '../src/budget-policy.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { Envelope } from '../src/events/types.ts';
import type { FakePluginPlan } from '../src/fake/plan.ts';

/**
 * 墙钟软目标（ADR-009 决策 10）：到 S（H − 余量）经协议注入收尾指令，到 H 才终止。
 * 断言落在不变量层：注入事件恰一条、scope/level/used/delivered 如实、终止序列与归因不变；
 * used/max 由 H/S 变量给出，不钉 run id 或夹具字面量。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');

interface Proj {
  root: string;
  repoDir: string;
  base: string;
  registryRoot: string;
  /** setup 写进夹具副本的墙钟（退役字段，运行时不执法）；run() 缺省经显式 --node-time 给出 */
  wallClockS: number;
}

/** 夹具副本保留退役的 wall_clock_s / max_tokens 声明（ADR-035：不执法）；执法值一律由 run() 经显式
 *  --node-time / --node-budget 给出（默认策略用例传 null 不覆盖，钉住 preset 声明不执法） */
async function setup(t: TestContext, maxTokens: number, wallClockS: number): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const presets = join(root, 'presets-wall-clock');
  cpSync(FIXTURES, presets, { recursive: true });
  const spec = join(presets, 'req-analyst', 'node-spec.yml');
  writeFileSync(
    spec,
    readFileSync(spec, 'utf8').replace(
      /budget: \{ wall_clock_s: \d+ \}/,
      `budget: { wall_clock_s: ${wallClockS}, max_tokens: ${maxTokens} }`,
    ),
  );
  return { root, repoDir: proj.repoDir, base: proj.base!, registryRoot: presets, wallClockS };
}

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

type Injected = Extract<Envelope, { type: 'node_injected' }>;

const injectionsOf = (events: Envelope[]): Injected[] =>
  events.filter((e): e is Injected => e.type === 'node_injected');

async function run(
  p: Proj,
  plugin: FakePluginPlan | undefined,
  /** 缺省 = 显式 --node-time 取 setup 的 H（ADR-035：preset 墙钟不执法）；null = 不覆盖，走默认策略 */
  nodeTimes?: Record<string, number> | null,
  /** 显式 --node-budget（ADR-035：preset 的 max_tokens 不执法，夹具里写的值只是退役声明） */
  nodeBudgets?: Record<string, number>,
): Promise<RunResult> {
  const registry = loadRegistry(p.registryRoot);
  const graph = loadGraph(
    ['graph: wall-clock-soft@1.0.0', 'nodes:', '  a: { preset: req-analyst@1.x, produces: [spec] }'].join('\n'),
    registry,
  );
  const times = nodeTimes === null ? undefined : (nodeTimes ?? { a: p.wallClockS });
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    task: 't',
    fake: plugin ? { behaviors: {}, plugins: { a: plugin } } : { behaviors: { a: 'timeout' } },
    ...(times !== undefined ? { nodeTimes: times } : {}),
    ...(nodeBudgets !== undefined ? { nodeBudgets } : {}),
  });
}

/** 预算口径读数：in/out 四六开、无缓存桶 → total = 四桶和 */
const usageOf = (total: number): Record<string, number> => {
  const i = Math.round(total * 0.4);
  return { uncachedInputTokens: i, outputTokens: total - i, cacheReadTokens: 0, cacheWriteTokens: 0 };
};

/** defy 桩跑过 H 的节奏：turn 间隔 400ms，轮数按需给足 */
const defyPast = (turns: number): FakePluginPlan => ({
  reasons: Array.from({ length: turns }, () => 'completed'),
  usageIntervalMs: 400,
  sock: 'defy',
});

test('softTargetOf：余量 = min(max(900, 0.25·H), 0.5·H)', () => {
  strictEqual(softTargetOf(3600), 2700);
  strictEqual(softTargetOf(1800), 900);
  strictEqual(softTargetOf(900), 450);
  strictEqual(softTargetOf(600), 300);
  strictEqual(softTargetOf(10), 5);
});

test('wallClockWrapupText：含剩余秒数与墙钟总秒数、收尾与标注未完成的要求', () => {
  const text = wallClockWrapupText(900, 3600);
  ok(text.includes('剩余约 900 秒'), text);
  ok(text.includes('本节点墙钟共约 3600 秒'), text);
  ok(text.includes('停止新的探索与扩展'), text);
  ok(text.includes('基于已有进展收尾'), text);
  ok(text.includes('当前最佳成果写入约定位置并按完成标准提交'), text);
  ok(text.includes('标注未完成的部分'), text);
});

test('默认策略不定时收尾（ADR-035）：preset 声明 3s 墙钟、不覆盖 → 无软目标注入、不终止，桩跑过 3s 照常交付', async (t) => {
  const p = await setup(t, 1_000_000, 3);
  // defy 跑 10 轮 × 400ms ≈ 4s > 声明的 3s：若 preset 墙钟仍执法，H=3 先到 → timeout
  const result = await run(p, defyPast(10), null);
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  strictEqual(injectionsOf(events).length, 0, '默认策略无墙钟软目标，也无终止');
  ok(!events.some((e) => e.type === 'attempt_failed'));
  const started = events[0] as Extract<Envelope, { type: 'run_started' }>;
  strictEqual(started.node_times, undefined, '未覆盖：run_started 不记 node_times');
});

test('obey：到 S 注入收尾指令 → 桩收尾交付，恰一条 wall-clock soft 事件且 delivered=true', async (t) => {
  // H=8 → S=4：整套件并行时进程启动与下行投递会变慢，给 S 前后各留数秒余量（断言不变）
  const H = 8;
  const S = softTargetOf(H);
  const p = await setup(t, 1_000_000, H);
  const result = await run(p, { reasons: ['completed'], sock: 'obey', waitMs: 10_000 });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  const injections = injectionsOf(events);
  strictEqual(injections.length, 1, '恰一条注入事件');
  const inj = injections[0]!;
  strictEqual(inj.scope, 'wall-clock');
  strictEqual(inj.level, 'soft');
  strictEqual(inj.delivered, true, '协议下行真投递');
  strictEqual(inj.used, S);
  strictEqual(inj.max, H);
  ok(!events.some((e) => e.type === 'attempt_failed'), '软目标不置超时、不改退出归因');
});

test('defy：到 S 注入（delivered=true）但桩无视 → H 到点终止，timeout 归因不变', async (t) => {
  // H=6 → S=3：下行端点须在 S 前就绪，桩跑 20 轮（8s）确保越过 H
  const H = 6;
  const S = softTargetOf(H);
  const p = await setup(t, 1_000_000, H);
  const result = await run(p, defyPast(20));
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'timeout', 'defy + 墙钟先到：终止序列与归因不变');
  const soft = injectionsOf(events).filter((e) => e.level === 'soft');
  strictEqual(soft.length, 1, '恰一条 soft 注入');
  strictEqual(soft[0]!.scope, 'wall-clock');
  strictEqual(soft[0]!.delivered, true);
  strictEqual(soft[0]!.used, S);
  strictEqual(soft[0]!.max, H);
});

test('显式 --node-time 覆盖即 H 不延期：事件 used=S、max=H，终态 timeout', async (t) => {
  const H = 2;
  const S = softTargetOf(H);
  const p = await setup(t, 1_000_000, 3600);
  const result = await run(p, defyPast(10), { a: H });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'timeout', '覆盖值进同一执法序列');
  const inj = injectionsOf(events);
  strictEqual(inj.length, 1);
  strictEqual(inj[0]!.scope, 'wall-clock');
  strictEqual(inj[0]!.used, S);
  strictEqual(inj[0]!.max, H);
});

test('黑盒无下行端点：到 S 事件照落、delivered=false（不按 sawHello 跳过）', async (t) => {
  const H = 3;
  const S = softTargetOf(H);
  const p = await setup(t, 1_000_000, H);
  const result = await run(p, undefined); // fake 无 plugin → 黑盒；mode=timeout 挂死过 H
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const inj = injectionsOf(events);
  strictEqual(inj.length, 1, '黑盒也恰一条软目标事件');
  strictEqual(inj[0]!.scope, 'wall-clock');
  strictEqual(inj[0]!.delivered, false, '无监听端点：不伪称送达');
  strictEqual(inj[0]!.used, S);
  strictEqual(inj[0]!.max, H);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'timeout');
});

test('与 token 软线去重：token 先注入（scope=tokens）→ 墙钟 S 到不再落第二条 soft', async (t) => {
  // H=10 → S=5：token 软线约 1.2s 先注入，桩跑 20 轮（8s）越过 S 后、H 前自然退出
  const H = 10;
  const S = softTargetOf(H);
  const max = 10_000;
  const p = await setup(t, max, H);
  // token 上限经显式 --node-budget 给出（夹具里的 max_tokens 不执法，ADR-035）；第三轮过 token 软线，
  // defy 无视注入继续跑到 S 之后，墙钟回调须看到共用标志
  const plugin: FakePluginPlan = {
    reasons: Array.from({ length: 20 }, () => 'completed'),
    usage: [usageOf(2000), usageOf(5000), usageOf(8500)],
    sock: 'defy',
    usageIntervalMs: 400,
  };
  const result = await run(p, plugin, undefined, { a: max });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  const soft = injectionsOf(events).filter((e) => e.level === 'soft');
  strictEqual(soft.length, 1, '总 soft 事件恰一条——两软线共用一次注入');
  strictEqual(soft[0]!.scope, 'tokens');
  strictEqual(soft[0]!.delivered, true);
  ok(!injectionsOf(events).some((e) => e.scope === 'wall-clock'), '墙钟回调不重复落事件');
});

test('BudgetGuard.didInject / markInjected：注入标志一次置位', () => {
  const guard = new BudgetGuard(join(tmpdir(), 'lura-nonexistent-ctrl.sock'), 10_000, 'n1');
  strictEqual(guard.didInject, false);
  guard.markInjected();
  strictEqual(guard.didInject, true);
  guard.markInjected();
  strictEqual(guard.didInject, true);
});