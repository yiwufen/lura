import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry, type Registry } from '../src/nodespec/registry.ts';
import { parseNodeSpec, type NodeSpec } from '../src/nodespec/schema.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { composeJob } from '../src/job/compose.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { git } from '../src/repo/git.ts';
import { artifactsRef } from '../src/repo/refs.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';

/**
 * v5 M16 验收（roadmap §3.9，ADR-010）：composer 两段式——
 * 默认路径 compose@1 先行 → 图制品过同一套静态验证 → graph_adopted 冻结为执行图续跑；
 * 不合法 = contract 打回重写；耗尽 = 诚实地板（归因 compose 节点，无静默回退）；
 * --graph 显式 = 用户已决策，composer 不介入；compose 阶段/采纳后断电 → resume 收敛。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const RELEASE_PRESETS = join(import.meta.dirname, '..', 'presets');
const registry = loadRegistry(FIXTURES);
const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const V2_GRAPH = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml');

/** 发行版契约注册表（§8.33）：契约字段（id/version/consumes/produces/outputs/evidence）逐 preset 读随包
 *  presets/ 的 node-spec.yml，environment 剥除（requires:dsh 的 PATH 检查是无 dsh 环境的拒图项，
 *  环境非契约验证对象——presets.test.ts 的 checkEnv 桩掉先例同义）。由构造保证与发行版同步，零 fixtures 漂移面 */
function releaseContractRegistry(): Registry {
  const specs = new Map<string, NodeSpec>();
  for (const name of readdirSync(RELEASE_PRESETS)) {
    const file = join(RELEASE_PRESETS, name, 'node-spec.yml');
    const spec = parseNodeSpec(readFileSync(file, 'utf8'), file);
    specs.set(spec.id, { ...spec, environment: { requires: [] } });
  }
  return { dir: RELEASE_PRESETS, specs };
}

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

function composeGraph(): ReturnType<typeof loadBuiltinGraph> {
  return loadBuiltinGraph('compose', registry);
}

function eventsOf(p: Proj, runId: string): Envelope[] {
  return new EventLog(join(p.root, 'events', `${runId}.jsonl`)).readAll();
}

function sh(file: string, args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 120_000 }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

test('e2e v5: 默认路径 → composer 产单节点图 → graph_adopted → deliver delivered（基线形态）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '小任务一杆到底',
    fake: { behaviors: { compose: 'compose-single' } }, registry,
  });
  strictEqual(result.status, 'delivered', result.why);
  ok(result.mainline, 'generalist git 信道交付，mainline 前进');

  const events = eventsOf(p, result.runId);
  // 两段式事件序：compose 登记在前、graph_adopted 居中、采纳图节点在后（run 终态以采纳图为对象）
  const adoptedIdx = events.findIndex((e) => e.type === 'graph_adopted');
  ok(adoptedIdx > 0, 'graph_adopted 存在');
  strictEqual((events[adoptedIdx] as Extract<Envelope, { type: 'graph_adopted' }>).graph, 'single@1.0.0');
  ok(events[adoptedIdx]!.seq > events.find((e) => e.type === 'registered')!.seq, '采纳晚于 compose 登记');
  ok(events.slice(adoptedIdx).some((e) => e.type === 'spawned' && e.inst === 'deliver-1'), '采纳图节点续跑');
  strictEqual(events.filter((e) => e.type === 'graph_adopted').length, 1, '采纳恰一次');

  // fold 推导：run 图身份切换、insts 含两段实例；决策记录制品落登记树（唯一审计锚点）
  const state = fold(events);
  strictEqual(state.adopted?.graph, 'single@1.0.0');
  strictEqual(state.run?.graph, 'single@1.0.0');
  ok(state.insts.has('compose-1') && state.insts.has('deliver-1'));
  const reg = events.find((e) => e.type === 'registered' && e.inst === 'compose-1') as Extract<Envelope, { type: 'registered' }>;
  ok(reg.blobs.some((b) => b.p === 'compose-1/routing-decision.json'), '决策记录随图制品登记');
  ok(reg.blobs.some((b) => b.p === 'compose-1/graph.yml'), '图制品登记');
});

test('e2e v5: 默认路径 → composer 产线性流图 → 四节点续跑 delivered（现场构图形态，发行版契约）', async (t: TestContext) => {
  const p = await setup(t);
  // flow 桩契约随发行版 presets/（coder@2.x + architecture）——
  // 验证注册表 = 随包契约的内存形态（environment 剥除，无 dsh 环境不拒图），fixtures 语义不再覆盖该矩阵
  const rel = releaseContractRegistry();
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: loadBuiltinGraph('compose', rel), task: '多制品交付',
    fake: { behaviors: { compose: 'compose-flow' } }, registry: rel,
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result.runId);
  const state = fold(events);
  strictEqual(state.adopted?.graph, 'flow@1.1.0');
  for (const inst of ['requirement-1', 'architecture-1', 'coding-1', 'testing-1']) {
    ok(state.insts.get(inst)?.phase === 'succeeded', `${inst} 在采纳图上交付`);
  }
  ok(result.why.includes('flow@1.1.0'), result.why);
});

test('e2e v5: 图制品不合法 → contract 打回重写 → 二轮通过采纳 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '重写通过',
    fake: { behaviors: { compose: 'compose-invalid-first' } }, registry,
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result.runId);
  const fails = events.filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 1, '首轮不合法恰一次 contract 失败');
  strictEqual(fails[0]!.kind, 'contract');
  strictEqual(fails[0]!.inst, 'compose-1', '失败归因到首登记实例（打回重写）');
  const state = fold(events);
  ok(state.insts.has('compose-2'), '重写为全新 attempt');
  strictEqual(state.insts.get('compose-1')?.phase, 'failed', '被否决的登记实例翻 failed（不再重裁）');
  strictEqual(state.adopted?.graph, 'single@1.0.0');
});

test('e2e v5: 屡次不合法 → 重试耗尽 → 诚实地板 failed，归因 compose 节点（无静默回退）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '耗尽',
    fake: { behaviors: { compose: 'compose-invalid' } }, registry,
  });
  strictEqual(result.status, 'failed', result.status);

  const events = eventsOf(p, result.runId);
  strictEqual(events.filter((e) => e.type === 'node_ready').length, 3, 'compose max=2 重试共 3 次 attempt');
  ok(!events.some((e) => e.type === 'graph_adopted'), '从未采纳');
  ok(result.why.includes("节点 'compose'"), result.why);
  ok(result.why.includes('静态验证'), '拒绝理由 = 静态验证原文（可读归因）');
  ok(result.why.includes('run 判定失败'), '无静默回退 dev-flow');
});

test('e2e v5: 断电于 compose 执行中 → resume 孤儿收敛 crash 重试 → 采纳续跑 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '断电恢复',
    fake: { behaviors: { compose: 'timeout' } }, registry,
    signal: ac.signal,
    onSpawned: (info) => { if (info.inst === 'compose-1') ac.abort(); },
  });
  strictEqual(first.status, 'interrupted');
  const events = eventsOf(p, first.runId);
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'compose-1') && !events.some((e) => e.type === 'graph_adopted'));

  const done = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph: composeGraph(),
    fake: { behaviors: { compose: 'compose-single' } }, registry,
  });
  strictEqual(done.status, 'delivered', done.why);
  const final = eventsOf(p, done.runId);
  const state = fold(final);
  strictEqual(state.adopted?.graph, 'single@1.0.0', '重裁在 resume 幂等完成');
  ok(state.insts.get('compose-2')?.phase === 'succeeded', 'crash 重试全新 attempt');
  ok(state.insts.get('deliver-1')?.phase === 'succeeded');
});

test('e2e v5: 断电于采纳后执行中 → resume 按登记树重载采纳图 → 收敛 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '采纳后断电',
    fake: { behaviors: { compose: 'compose-single', deliver: 'timeout' } }, registry,
    signal: ac.signal,
    onSpawned: (info) => { if (info.inst === 'deliver-1') ac.abort(); },
  });
  strictEqual(first.status, 'interrupted');
  const state0 = fold(eventsOf(p, first.runId));
  strictEqual(state0.adopted?.graph, 'single@1.0.0', '断电前已采纳');

  // cli.resolveRunGraph 同语义：采纳图无内置名可查——从 run 登记树重载（ADR-010 决策 6）
  const content = await git(['show', `${artifactsRef(first.runId)}:${state0.adopted!.path}`], { gitDir: p.repoDir });
  const adopted = loadGraph(content, registry, { ctx: `采纳图制品 ${state0.adopted!.path}` });
  strictEqual(adopted.id, 'single@1.0.0');

  const done = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph: adopted,
    fake: { behaviors: { compose: 'compose-single' } }, registry,
  });
  strictEqual(done.status, 'delivered', done.why);
  const state = fold(eventsOf(p, done.runId));
  strictEqual(state.insts.get('deliver-2')?.phase, 'succeeded', '采纳图 retry 语义生效（crash 重试）');
  strictEqual(state.adopted?.graph, 'single@1.0.0', '采纳不重复');
});

test('cli v5: run 无 --graph = 默认路径两段式；--graph 显式 = 用户已决策 composer 不介入', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# cli v5\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'v5smoke', '--task', 'CLI 默认路径', '--source', src,
    '--home', home, '--presets', FIXTURES, '--fake', '--inject', 'compose=compose-single',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('delivered'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId, runRes.stdout);
  const state = fold(new EventLog(join(home, 'projects', 'v5smoke', 'events', `${runId}.jsonl`)).readAll());
  strictEqual(state.run?.graph, 'single@1.0.0', 'status 侧 run 图身份 = 采纳图');

  const statusRes = await sh(process.execPath, [CLI, 'status', '--project', 'v5smoke', '--run', runId, '--home', home]);
  ok(statusRes.stdout.includes('single@1.0.0'), statusRes.stdout);
  ok(statusRes.stdout.includes('compose-1: succeeded'), statusRes.stdout);
  ok(statusRes.stdout.includes('deliver-1: succeeded'), statusRes.stdout);

  const explicit = await sh(process.execPath, [
    CLI, 'run', '--project', 'v5smoke', '--task', '显式选图', '--graph', V2_GRAPH,
    '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(explicit.code, 0, explicit.stderr + explicit.stdout);
  const runId2 = /run: (r\S+)/.exec(explicit.stdout)?.[1];
  const state2 = fold(new EventLog(join(home, 'projects', 'v5smoke', 'events', `${runId2}.jsonl`)).readAll());
  strictEqual(state2.run?.graph, 'dev-flow@1.1.0');
  ok(!state2.adopted, '显式图不产采纳');
  ok(!state2.insts.has('compose-1'), 'composer 不出场（ADR-010 决策 5）');
});

test('cli v5: run --fake 零注入 = compose 节点默认 compose-single（用户级默认路径开箱即用）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# cli v5 zero-inject\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'v5inject', '--task', '零注入默认路径', '--source', src,
    '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('delivered'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  const state = fold(new EventLog(join(home, 'projects', 'v5inject', 'events', `${runId}.jsonl`)).readAll());
  strictEqual(state.run?.graph, 'single@1.0.0');
  ok(state.insts.get('compose-1')?.phase === 'succeeded');
  ok(state.insts.get('deliver-1')?.phase === 'succeeded');
});

test('unit v5: composeJob 四信号渲染——Node Spec 清单 + 机器事实进 job 文本（指针纪律）', () => {
  const g = composeGraph();
  const compose = g.nodes[0]!;
  const job = composeJob({
    graph: g, node: compose.name, branch: 'run/x/compose-1', base: 'base', task: 'T',
    inputs: {},
    roster: [
      { preset: 'composer@1.0.0', consumes: [], produces: ['graph', 'routing-decision'] },
      { preset: 'generalist@1.0.0', consumes: [], produces: ['patch'] },
    ],
    decisionFacts: { concurrency: 4, memGb: 32, budgetTokens: 500000 },
  });
  ok(job.text.includes('可用 Node Spec（构图素材面'), '清单段在场');
  ok(job.text.includes('- generalist@1.0.0（consumes []，produces [patch]）'), '逐 preset 一行');
  ok(job.text.includes('并发槽 4、总内存 32 GB、run 级预算 500000 tokens'), '机器事实行');
  const noBudget = composeJob({
    graph: g, node: compose.name, branch: 'b', base: 'x', task: 'T', inputs: {},
    decisionFacts: { concurrency: 4, memGb: 32 },
  });
  ok(noBudget.text.includes('run 级预算 未声明（无预算约束）'), '预算未声明显式陈述');
  ok(!noBudget.text.includes('可用图（'), '非注入面不出现可用图段（同构非产图节点）');
});

test('unit v5: composeJob 可用图清单渲染（ADR-010 2026-09-19 增补第五信号）', () => {
  const g = composeGraph();
  const compose = g.nodes[0]!;
  const job = composeJob({
    graph: g, node: compose.name, branch: 'b', base: 'x', task: 'T', inputs: {},
    graphCatalog: [
      { id: 'mine@0.1.0', file: '/h/graphs/mine@0.1.0.yml', source: 'registered' },
      { id: 'dev-flow@1.3.0', file: '/pkg/graphs/dev-flow@1.3.0.yml', source: 'builtin' },
    ],
  });
  ok(job.text.includes('可用图（「某内置图」形态的候选'), '可用图段在场');
  ok(job.text.includes('- mine@0.1.0（registered）：/h/graphs/mine@0.1.0.yml'), '逐图一行 = id + 来源 + 路径（指针纪律）');
  ok(job.text.includes('- dev-flow@1.3.0（builtin）：/pkg/graphs/dev-flow@1.3.0.yml'), '内置图与注册图同列');
});
test('e2e ADR-010 决策 11: 规划拒绝 → run failed（why 带 reason）、不重试不派发、resume 幂等', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '需求不成立',
    fake: { behaviors: { compose: 'compose-reject' } }, registry,
  });
  strictEqual(result.status, 'failed', result.status);
  ok(result.why.includes('规划拒绝执行'), result.why);
  ok(result.why.includes('显式 --graph'), '处置建议（显式图跳过规划）在 why 里');
  const events = eventsOf(p, result.runId);
  const state = fold(events);
  ok(!events.some((e) => e.type === 'attempt_failed'), '拒绝不产生 attempt_failed（不重试）');
  ok(!events.some((e) => e.type === 'graph_adopted'), '无采纳');
  deepStrictEqual([...state.insts.keys()], ['compose-1'], '除 compose 外无节点实例');
  const reg = events.find((e) => e.type === 'registered') as Extract<Envelope, { type: 'registered' }>;
  ok(reg.blobs.some((b) => b.p === 'compose-1/routing-decision.json'), '拒绝记录随实例登记');
  ok(!reg.blobs.some((b) => b.p === 'compose-1/graph.yml'), '不产图');
  const decision = JSON.parse(
    await git(['show', `${artifactsRef(result.runId)}:compose-1/routing-decision.json`], { gitDir: p.repoDir }),
  ) as { form: string; reason: string };
  strictEqual(decision.form, 'rejected');
  ok(result.why.includes(decision.reason), 'why 带规划 reason 原文');

  const again = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: result.runId, graph: composeGraph(),
    fake: { behaviors: { compose: 'compose-reject' } }, registry,
  });
  strictEqual(again.status, 'failed');
  strictEqual(again.why, result.why, 'resume 返回同一终态');
  strictEqual(eventsOf(p, result.runId).length, events.length, 'resume 不追加事件（幂等）');
});

test('e2e ADR-010 决策 11: 决策未拒绝但 graph 可选输出缺席 → contract 打回 → 耗尽 failed（attempt_failed 带 detail）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '只写决策不产图',
    fake: { behaviors: { compose: 'compose-no-graph' } }, registry,
  });
  strictEqual(result.status, 'failed', result.status);
  ok(result.why.includes('未拒绝') || result.why.includes('可选输出'), result.why);
  const events = eventsOf(p, result.runId);
  const fails = events.filter((e): e is Extract<Envelope, { type: 'attempt_failed' }> => e.type === 'attempt_failed');
  strictEqual(fails.length, 3, 'compose max=2 重试共 3 次尝试');
  for (const f of fails) {
    strictEqual(f.kind, 'contract');
    ok(f.detail !== undefined && f.detail.includes('未产出图制品'), 'attempt_failed 带 detail');
  }
  ok(!events.some((e) => e.type === 'graph_adopted'), '从未采纳');
  const spawned = events.filter((e): e is Extract<Envelope, { type: 'spawned' }> => e.type === 'spawned');
  ok(spawned.every((e) => e.inst.startsWith('compose-')), '无执行节点派发');
});

test('e2e ADR-010 决策 12: 决策缺「交付充分性」打回 → 重试 job 带上次失败行 → 二轮采纳 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: composeGraph(), task: '重写反馈',
    fake: { behaviors: { compose: 'compose-echo-job' } }, registry,
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p, result.runId);
  const fails = events.filter((e): e is Extract<Envelope, { type: 'attempt_failed' }> => e.type === 'attempt_failed');
  strictEqual(fails.length, 1, '首轮恰一次 contract 失败');
  strictEqual(fails[0]!.kind, 'contract');
  ok(fails[0]!.detail?.includes('交付充分性'), `失败详情带维度名：${fails[0]!.detail}`);
  ok(events.some((e) => e.type === 'graph_adopted'), '二轮采纳');

  const content = await git(['show', `${artifactsRef(result.runId)}:compose-2/routing-decision.json`], { gitDir: p.repoDir });
  const decision = JSON.parse(content) as { rationale: Record<string, string> };
  const dims = Object.values(decision.rationale);
  strictEqual(dims.length, 4, '四维齐全');
  for (const v of dims) ok(v.includes('上一次尝试（第 1 次）未通过：产物契约不符 contract：'), v);
  // 重试反馈来自事件日志（attempt_failed.detail），不是上一次的工作区
  strictEqual(fold(events).insts.get('compose-1')?.failedDetail, fails[0]!.detail);
});

test('unit ADR-010 决策 12: 重试反馈行——首次尝试不出现；有则输入清单之后、roster 之前', () => {
  const g = composeGraph();
  const compose = g.nodes[0]!;
  const first = composeJob({ graph: g, node: compose.name, branch: 'b', base: 'x', task: 'T', inputs: {} });
  ok(!first.text.includes('上一次尝试'), '首次尝试（attempt 1）无反馈行');
  const retry = composeJob({
    graph: g, node: compose.name, branch: 'b', base: 'x', task: 'T', inputs: {},
    priorFailure: { attempt: 1, kind: 'contract', detail: '理由缺维度「交付充分性」或为空' },
    roster: [{ preset: 'generalist@1.0.0', consumes: [], produces: ['patch'] }],
  });
  const line = retry.text.split('\n').find((l) => l.includes('上一次尝试'));
  strictEqual(
    line,
    '- 上一次尝试（第 1 次）未通过：产物契约不符 contract：理由缺维度「交付充分性」或为空（本次是重试，针对原因修正；工作区全新，上一次的产物不在场）',
  );
  ok(retry.text.indexOf('上一次尝试') < retry.text.indexOf('可用 Node Spec'), '反馈行在 roster 之前');
});