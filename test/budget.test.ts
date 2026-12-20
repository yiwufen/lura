import { join } from 'node:path';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { ok, strictEqual, deepStrictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { SOFT_LIMIT_RATIO, sendCommand } from '../src/scheduler/budget.ts';
import { createServer } from 'node:net';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';
import type { FakePluginPlan } from '../src/fake/plan.ts';

/**
 * M6 预算软着陆（design §13.1 budget.max_tokens，判断在 supervisor、插件零决策）：
 * 软线 inject（obey 桩收尾交付）、硬限 cancel（budget-exhausted 归因）、
 * 注入被无视（defy）→ 墙钟 kill 兜底、黑盒节点不受预算执行影响。
 * 计量口径（ADR-017）：未命中输入+输出+缓存写+缓存读×0.1——cacheRead 专测两例锁定折算而非剔除。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');

interface Proj {
  root: string;
  repoDir: string;
  base: string;
  /** 夹具副本（node-spec 已注入 max_tokens），供图加载 */
  registryRoot: string;
}

/** 夹具副本给 requirement 注入 token 预算（墙钟同步收紧，供 defy 兜底用例） */
async function setup(t: TestContext, maxTokens: number, wallClockS: number): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const presets = join(root, 'presets-budget');
  cpSync(FIXTURES, presets, { recursive: true });
  const spec = join(presets, 'req-analyst', 'node-spec.yml');
  writeFileSync(
    spec,
    readFileSync(spec, 'utf8').replace(
      /budget: \{ wall_clock_s: \d+ \}/,
      `budget: { wall_clock_s: ${wallClockS}, max_tokens: ${maxTokens} }`,
    ),
  );
  return { root, repoDir: proj.repoDir, base: proj.base!, registryRoot: presets };
}

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

async function runBudget(
  p: Proj,
  plugin: FakePluginPlan | undefined,
): Promise<RunResult> {
  const registry = loadRegistry(p.registryRoot);
  const graph = loadGraph(
    ['graph: budget@1.0.0', 'nodes:', '  a: { preset: req-analyst@1.x, produces: [spec] }'].join('\n'),
    registry,
  );
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    task: 't',
    fake: plugin ? { behaviors: {}, plugins: { a: plugin } } : { behaviors: {} },
  });
}

/** 预算口径读数：in/out 四六开、无缓存桶 → 折算值 = total（ADR-017 口径下的名义对齐） */
const usageOf = (total: number): Record<string, number> => {
  const i = Math.round(total * 0.4);
  return { uncachedInputTokens: i, outputTokens: total - i, cacheReadTokens: 0, cacheWriteTokens: 0 };
};

test('软着陆成功：软线 usage → inject → obey 桩收尾交付，node_injected(level=soft) 落日志', async (t: TestContext) => {
  const max = 10_000;
  const p = await setup(t, max, 60);
  // 三轮读数：第三轮过软线（8k）未过硬线——注入应在此时发生
  const result = await runBudget(p, {
    reasons: ['completed', 'completed', 'completed'],
    usage: [usageOf(2000), usageOf(5000), usageOf(8500)],
    sock: 'obey',
    usageIntervalMs: 250,
    waitMs: 10_000,
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  const injections = events.filter((e) => e.type === 'node_injected');
  strictEqual(injections.length, 1, '软线注入幂等一次');
  const inj = injections[0] as Extract<Envelope, { type: 'node_injected' }>;
  strictEqual(inj.level, 'soft');
  strictEqual(inj.delivered, true, '协议下行真投递（obey 桩 socket 在听，§6.14 delivered 事实）');
  ok(inj.used >= max * SOFT_LIMIT_RATIO && inj.used < max, `used=${inj.used} 应在软线与硬限之间`);
});

test('硬限：usage 超 max → cancel → 桩 exit 1 → budget-exhausted 归因（supervisor 主动 cancel 路径）', async (t: TestContext) => {
  const max = 5000;
  const p = await setup(t, max, 60);
  // 第一轮低于软线无动作；第二轮直接过硬线——cancel 优先于软线注入
  const result = await runBudget(p, {
    reasons: ['completed', 'completed'],
    usage: [usageOf(1000), usageOf(9000)],
    sock: 'obey', // obey 等待窗口中被硬限 cancel（inject 从未到达）
    usageIntervalMs: 250,
    waitMs: 10_000,
  });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const injections = events.filter((e) => e.type === 'node_injected');
  strictEqual(injections.length, 1);
  strictEqual(injections[0]!.level, 'hard');
  strictEqual(injections[0]!.delivered, true, 'cancel 真投递');
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'budget-exhausted', 'guard.didCancel → budget-exhausted（非 crash）');
  ok(result.why.includes('budget-exhausted'), result.why);
});

test('注入被无视（defy）且未过硬限：墙钟兜底杀 → timeout 归因（软着陆失败回退 kill 语义）', async (t: TestContext) => {
  const p = await setup(t, 100_000, 1); // 墙钟 1s
  // 六轮低用量（总 60k < 软线 80k）：无注入无取消，桩工作时长（6×400ms）超过墙钟
  const result = await runBudget(p, {
    reasons: Array.from({ length: 6 }, () => 'completed'),
    usage: Array.from({ length: 6 }, () => usageOf(10_000)),
    sock: 'defy',
    usageIntervalMs: 400,
    waitMs: 100,
  });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'timeout', 'defy + 墙钟先到：黑盒观察权威');
});

test('黑盒节点（无协议行为）：max_tokens 无读数输入不动作，行为与 v1 一致', async (t: TestContext) => {
  const p = await setup(t, 1_000, 60);
  const result = await runBudget(p, undefined);
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  strictEqual(events.filter((e) => e.type === 'node_injected' || e.type === 'node_usage' || e.type === 'node_hello').length, 0);
});

test('run 级预算覆盖（ADR-016 --node-budget）：spec 无 max_tokens 也可经覆盖获得执法', async (t: TestContext) => {
  // 原始夹具（req-analyst node-spec 只有墙钟无 token 上限）：不覆盖 = 无 guard；
  // 覆盖 10k + 插件读数第三轮过软线（8500 ∈ [8000, 10000)）→ 软线注入即「覆盖参数进了 BudgetGuard」的直接证据
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const registry = loadRegistry(FIXTURES);
  const graph = loadGraph(
    ['graph: budget-ov@1.0.0', 'nodes:', '  a: { preset: req-analyst@1.x, produces: [spec] }'].join('\n'),
    registry,
  );
  const max = 10_000;
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base!,
    graph,
    task: 't',
    fake: {
      behaviors: {},
      plugins: {
        a: {
          reasons: ['completed', 'completed', 'completed'],
          usage: [usageOf(2000), usageOf(5000), usageOf(8500)],
          sock: 'obey',
          usageIntervalMs: 250,
          waitMs: 10_000,
        },
      },
    },
    nodeBudgets: { a: max },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = new EventLog(join(proj.root, 'events', `${result.runId}.jsonl`)).readAll();
  const injections = events.filter((e) => e.type === 'node_injected');
  strictEqual(injections.length, 1, '覆盖上限产生 guard：软线注入一次');
  strictEqual((injections[0] as Extract<Envelope, { type: 'node_injected' }>).level, 'soft');
  const started = events[0] as Extract<Envelope, { type: 'run_started' }>;
  deepStrictEqual(started.node_budgets, { a: max }, '覆盖事实入 run_started');
});

test('run 级墙钟覆盖（ADR-016 修订三 --node-time）：spec 墙钟 60s、覆盖 1s → 桩未完先杀 → timeout 归因', async (t: TestContext) => {
  // spec 墙钟 60s 远大于桩工作时长（6×400ms）：若覆盖无效则桩干完交付——失败即覆盖生效的直接证据
  const p = await setup(t, 100_000, 60);
  const registry = loadRegistry(p.registryRoot);
  const graph = loadGraph(
    ['graph: budget-time-ov@1.0.0', 'nodes:', '  a: { preset: req-analyst@1.x, produces: [spec] }'].join('\n'),
    registry,
  );
  const result = await runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    task: 't',
    fake: {
      behaviors: {},
      plugins: {
        a: {
          reasons: Array.from({ length: 6 }, () => 'completed'),
          usage: Array.from({ length: 6 }, () => usageOf(10_000)),
          sock: 'defy',
          usageIntervalMs: 400,
          waitMs: 100,
        },
      },
    },
    nodeTimes: { a: 1 },
  });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'timeout', '覆盖 1s 先于桩完成到点：覆盖参数进了 launchNode 墙钟');
  const started = events[0] as Extract<Envelope, { type: 'run_started' }>;
  deepStrictEqual(started.node_times, { a: 1 }, '覆盖事实入 run_started');
});

test('cacheRead 折算（ADR-017）：纯缓存读 85k × 0.1 = 8.5k 落软线区间 → soft inject（1:1 会硬限、剔除会无动作）', async (t: TestContext) => {
  const max = 10_000;
  const p = await setup(t, max, 60);
  const result = await runBudget(p, {
    reasons: ['completed'],
    usage: [{ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 85_000, cacheWriteTokens: 0 }],
    sock: 'obey',
    usageIntervalMs: 250,
    waitMs: 10_000,
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result);
  const injections = events.filter((e) => e.type === 'node_injected');
  strictEqual(injections.length, 1);
  const inj = injections[0] as Extract<Envelope, { type: 'node_injected' }>;
  strictEqual(inj.level, 'soft');
  ok(inj.used >= max * SOFT_LIMIT_RATIO && inj.used < max, `used=${inj.used} 应为折算值 8500`);
});

test('纯缓存读失控仍被硬限接住（ADR-017 不剔除）：cacheRead 150k × 0.1 = 15k ≥ max → budget-exhausted', async (t: TestContext) => {
  const p = await setup(t, 10_000, 60);
  const result = await runBudget(p, {
    reasons: ['completed'],
    usage: [{ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 150_000, cacheWriteTokens: 0 }],
    sock: 'obey',
    usageIntervalMs: 250,
    waitMs: 10_000,
  });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p, result);
  const fail = events.find((e) => e.type === 'attempt_failed')!;
  strictEqual(fail.kind, 'budget-exhausted', '折算后仍超硬限：护栏不因口径修订失效');
});

test('sendCommand 的 delivered 语义：只认 {"ok":true}；ok:false / 坏回复 / 无回复 / 端点不存在 = false；分片回复拼得出', async (t: TestContext) => {
  // 协议 §4：收到回复 ≠ 投递成功——node_injected.delivered 不得把 {ok:false} 记成已投递
  const path =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\orch-budget-test-${process.pid}-${Date.now()}`
      : join(tmpRoot(t), 'ctrl.sock');
  type Mode = 'ok' | 'reject' | 'garbage' | 'silent' | 'split';
  let mode: Mode = 'ok';
  const server = createServer((conn) => {
    conn.on('error', () => {});
    conn.on('data', () => {
      if (mode === 'silent') return;
      const reply =
        mode === 'reject' ? '{"ok":false,"error":"no-turn"}\n' : mode === 'garbage' ? 'not json\n' : '{"ok":true}\n';
      if (mode === 'split') {
        conn.write(reply.slice(0, 5));
        setTimeout(() => conn.end(reply.slice(5)), 30);
        return;
      }
      conn.end(reply);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => resolve());
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  for (const [m, expected] of [['ok', true], ['reject', false], ['garbage', false], ['silent', false], ['split', true]] as const) {
    mode = m;
    const got = await sendCommand(path, '{"cmd":"cancel"}', m === 'silent' ? 300 : 3_000);
    strictEqual(got, expected, `mode=${m}`);
  }
  strictEqual(await sendCommand(`${path}-absent`, '{"cmd":"cancel"}', 500), false, '端点不存在 = false');
});
