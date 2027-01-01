import { join, basename } from 'node:path';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { createTaskInput } from '../src/repo/task-input.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph, type FrozenGraph } from '../src/graph/loader.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { EventLog } from '../src/events/log.ts';
import { fold, type NodeParamSet } from '../src/events/fold.ts';
import type { Envelope } from '../src/events/types.ts';
import { artifactsRef } from '../src/repo/refs.ts';
import { git } from '../src/repo/git.ts';
import { getRuntime, involvedRuntimes, RUNTIME_IDS, type RuntimeId, type RuntimeAdapter } from '../src/nodespec/runtime.ts';
import { dispatchableNodes, runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import {
  describeParamDelta,
  validateNodeParamDelta,
  drainParamRequests,
  listParamRequests,
  paramMailboxDir,
  readParamResult,
  writeParamRequest,
} from '../src/scheduler/params.ts';
import { reconcile } from '../src/report/reconcile.ts';
import { makeSrcRepo, stubDshHome, stubDshOnPath, tmpRoot } from './helpers.ts';

/**
 * ADR-038 运行中节点参数修订：参数是派发事实不是图结构——mailbox 请求只在派发边界消费，
 * 在途实例按原参数跑完，已成功节点不重跑；终态/规划段/非法值拒绝零事件；request_id 崩溃幂等。
 */
stubDshOnPath();
// DSH_HOME 隔离：修订校验按运行时目录验型号（缺省读本机 ~/.dsh——真机目录因人而异、CI 只有 deepseek 缺省）；
// 夹具固定声明 text 型号与带 image 声明的型号，进程内 drain 与 CLI 子进程同源
stubDshHome('params', `- id: llm-deepseek
  config:
    models:
      - id: deepseek-v4-pro
      - id: deepseek-v4-flash
      - id: deepseek-v4-flash-vision-exp
        inputModalities: [text, image]
`);

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const registry = loadRegistry(FIXTURES);
/** 文本型号（无 image 声明）；vision 型号（夹具 patch 带 image 声明）用于能力拦截的反例与放行 */
const MODEL_PRO = 'deepseek-official/deepseek-v4-pro';
const MODEL_VISION = 'deepseek-official/deepseek-v4-flash-vision-exp';

const BASE = `graph: params-fixture@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  second: { preset: arch@1.x, consumes: [spec], produces: [arch] }
edges:
  - { from: first, to: second }
`;
/** second 崩一次后自动重试（重试 = 新派发，按设计应用新参数） */
const RETRY = `${BASE}retry:
  second: { max: 1, on: [crash] }
`;
const VISION_GRAPH = `graph: params-vision@1.0.0
nodes:
  shot: { preset: vision-eval@1.x, produces: [shot] }
edges: []
`;

const graphOf = (text: string): FrozenGraph => loadGraph(text, registry, { ctx: 'params-fixture' });
const logOf = (root: string, runId: string): EventLog => new EventLog(join(root, 'events', `${runId}.jsonl`));
const eventsOf = (root: string, runId: string): Envelope[] => logOf(root, runId).readAll();
const seqOf = (events: readonly Envelope[], type: string, inst?: string): number => {
  const hit = events.find((e) => e.type === type && (inst === undefined || 'inst' in e && e.inst === inst));
  ok(hit !== undefined, `事件 ${type}${inst ? ` ${inst}` : ''} 存在`);
  return hit.seq;
};

interface Proj {
  root: string;
  repoDir: string;
  base: string;
  home: string;
  slug: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# params revision test\n' });
  const home = join(root, 'home');
  const p = await initProject({ home, source: { kind: 'local', path: src } });
  mkdirSync(join(p.root, 'events'), { recursive: true });
  return { root: p.root, repoDir: p.repoDir, base: p.base!, home, slug: basename(p.root) };
}

const artifactOf = (p: Proj, runId: string, path: string): Promise<string> =>
  git(['show', `${artifactsRef(runId)}:${path}`], { gitDir: p.repoDir });

function sh(args: readonly string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { timeout: 120_000 }, (err, stdout) => {
      resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout) });
    });
  });
}

test('node params: 运行前预置的请求在首次派发前消费——首个节点即用新参数，未修订节点无覆盖', async (t) => {
  const p = await setup(t);
  const runId = 'params-preseeded';
  const req = writeParamRequest(p.root, runId, { nodeModels: { first: MODEL_PRO }, nodeEfforts: { first: 'max' } }, 'web');
  const result = await runGraph({
    runId, root: p.root, repoDir: p.repoDir, base: p.base, graph: graphOf(BASE), graphText: BASE,
    task: '预置修订', fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  ok((await artifactOf(p, runId, 'first-1/spec.md')).includes(`params: model=${MODEL_PRO} effort=max`));
  ok(!(await artifactOf(p, runId, 'second-1/arch.yml')).includes('params:'), '未修订的节点无覆盖');
  const events = eventsOf(p.root, runId);
  const revs = events.filter((e) => e.type === 'node_params_revised');
  strictEqual(revs.length, 1);
  strictEqual(revs[0]!.request_id, req.requestId);
  strictEqual(revs[0]!.source, 'web');
  strictEqual(listParamRequests(p.root, runId).length, 0, '请求消费后删除');
  const res = readParamResult(p.root, runId, req.requestId);
  ok(res !== null && res.ok && res.seq === revs[0]!.seq, '结果文件带事件 seq');
  deepStrictEqual(res!.applied, { nodeModels: { first: MODEL_PRO }, nodeEfforts: { first: 'max' } });
  // 读面：fold 叠加 + 实例快照 + reconcile 透出
  const state = fold(events);
  deepStrictEqual(state.nodeParams, { nodeModels: { first: MODEL_PRO }, nodeEfforts: { first: 'max' } });
  strictEqual(state.paramRevisions.length, 1);
  strictEqual(state.paramRevisions[0]!.source, 'web');
  const view = reconcile(state, { supervisor: 'dead', groups: {} });
  deepStrictEqual(view.nodeParams, state.nodeParams);
  deepStrictEqual(view.paramRevisions, state.paramRevisions);
  deepStrictEqual(view.insts.find((i) => i.inst === 'first-1')!.params, { model: MODEL_PRO, effort: 'max' });
  strictEqual(view.insts.find((i) => i.inst === 'second-1')!.params, undefined);
});

test('node params: 运行中修订——在途实例按原参数跑完，后续节点与自动重试用新参数，已成功节点不重跑', async (t) => {
  const p = await setup(t);
  const runId = 'params-inflight';
  const spawned: string[] = [];
  let requestId = '';
  const result = await runGraph({
    runId, root: p.root, repoDir: p.repoDir, base: p.base, graph: graphOf(RETRY), graphText: RETRY,
    task: '在途修订', backoffBaseMs: 10, paramPollMs: 50,
    fake: {
      behaviors: { second: 'crash-first' },
      plugins: { first: { reasons: ['completed'], usageIntervalMs: 50, sock: 'obey', waitMs: 800 } },
    },
    onSpawned: (info) => {
      spawned.push(info.inst);
      if (info.inst === 'first-1') {
        requestId = writeParamRequest(p.root, runId, { nodeModels: { first: MODEL_PRO, second: MODEL_VISION }, nodeTimes: { second: 120 } }, 'revise').requestId;
      }
    },
  });
  strictEqual(result.status, 'delivered', result.why);
  ok(!(await artifactOf(p, runId, 'first-1/spec.md')).includes('params:'), '在途 first-1 按原参数（无覆盖）跑完');
  ok((await artifactOf(p, runId, 'second-2/arch.yml')).includes(`params: model=${MODEL_VISION} time=120`), '重试派发用新参数');
  const events = eventsOf(p.root, runId);
  const revSeq = seqOf(events, 'node_params_revised');
  ok(revSeq > seqOf(events, 'spawned', 'first-1') && revSeq < seqOf(events, 'spawned', 'second-1'), '修订落在 first 派发后、second 派发前');
  const res = readParamResult(p.root, runId, requestId);
  ok(res !== null && res.ok && res.applied !== undefined);
  deepStrictEqual(res!.applied, { nodeModels: { first: MODEL_PRO, second: MODEL_VISION }, nodeTimes: { second: 120 } });
  const state = fold(events);
  strictEqual(state.insts.get('first-1')!.params, undefined, '在途实例快照不被修订回写');
  deepStrictEqual(state.insts.get('second-1')!.params, { model: MODEL_VISION, time: 120 });
  deepStrictEqual(state.insts.get('second-2')!.params, { model: MODEL_VISION, time: 120 });
  strictEqual(state.nodeParams.nodeModels?.first, MODEL_PRO, 'first 的修订对其后续重试同样有效');
  // 已成功节点不重跑：first 只派发一次
  deepStrictEqual(spawned.filter((i) => i.startsWith('first-')), ['first-1']);
});

test('node params: 不存在的节点、非法值与 vision 不满足被拒绝——零事件、结果带原因、请求删除', async (t) => {
  const p = await setup(t);
  const runId = 'params-reject';
  const g = graphOf(VISION_GRAPH);
  const log = logOf(p.root, runId);
  log.append({ type: 'run_started', run: runId, graph: g.id, base: p.base, task: '拒绝路径', fake: true });
  const unknownNode = writeParamRequest(p.root, runId, { nodeModels: { nope: MODEL_PRO } }, 'web');
  const badModel = writeParamRequest(p.root, runId, { nodeModels: { shot: 'nope/x' } }, 'web');
  const badBudget = writeParamRequest(p.root, runId, { nodeBudgets: { shot: 0 } }, 'web');
  const noVision = writeParamRequest(p.root, runId, { nodeModels: { shot: MODEL_PRO } }, 'web');
  const results = await drainParamRequests({ root: p.root, run: runId, graph: g, runtime: 'dsh', log, events: log.readAll() });
  strictEqual(results.length, 4);
  for (const r of results) strictEqual(r.ok, false, JSON.stringify(r));
  ok(results.find((r) => r.requestId === unknownNode.requestId)!.error!.includes(`不存在的节点 'nope'`));
  ok(results.find((r) => r.requestId === badModel.requestId)!.error!.includes('未知模型'));
  ok(results.find((r) => r.requestId === badBudget.requestId)!.error!.includes('正整数'));
  ok(results.find((r) => r.requestId === noVision.requestId)!.error!.includes('模型能力拦截'));
  strictEqual(log.readAll().filter((e) => e.type === 'node_params_revised').length, 0, '拒绝零事件');
  strictEqual(listParamRequests(p.root, runId).length, 0, '请求删除');
  for (const r of results) ok(readParamResult(p.root, runId, r.requestId)?.ok === false, '结果文件回写');
  // vision 型号放行
  const good = writeParamRequest(p.root, runId, { nodeModels: { shot: MODEL_VISION } }, 'web');
  const [okResult] = await drainParamRequests({ root: p.root, run: runId, graph: g, runtime: 'dsh', log, events: log.readAll() });
  strictEqual(okResult!.ok, true, okResult!.error);
  // 坏请求文件：写拒绝结果并删除，不让客户端无限等
  const dir = paramMailboxDir(p.root, runId);
  writeFileSync(join(dir, 'broken.req.json'), '{not json');
  const [broken] = await drainParamRequests({ root: p.root, run: runId, graph: g, runtime: 'dsh', log, events: log.readAll() });
  strictEqual(broken!.ok, false);
  ok(broken!.error!.includes('不可解析'));
  strictEqual(listParamRequests(p.root, runId).length, 0);
  strictEqual(log.readAll().filter((e) => e.type === 'node_params_revised').length, 1);
});

test('node params: failed run 可修订，resume --retry 按新参数重试；delivered 后修订与 --node-* 均拒绝', async (t) => {
  const p = await setup(t);
  const runId = 'params-failed';
  const graph = graphOf(BASE);
  const first = await runGraph({
    runId, root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE,
    task: '失败后改参数', fake: { behaviors: { second: 'crash' } },
  });
  strictEqual(first.status, 'failed');
  const log = logOf(p.root, runId);
  const req = writeParamRequest(p.root, runId, { nodeModels: { second: MODEL_PRO } }, 'revise');
  const [r] = await drainParamRequests({ root: p.root, run: runId, graph, runtime: 'dsh', log, events: log.readAll() });
  strictEqual(r!.ok, true, 'failed 允许修订（终态不变）');
  strictEqual(fold(log.readAll()).terminal?.status, 'failed');
  const resumed = await resumeRun({ root: p.root, repoDir: p.repoDir, runId, graph, graphText: BASE, retry: true, fake: { behaviors: {} } });
  strictEqual(resumed.status, 'delivered', resumed.why);
  ok((await artifactOf(p, runId, 'second-2/arch.yml')).includes(`params: model=${MODEL_PRO}`), '续命重试按新参数');
  // delivered：mailbox 拒绝、resume --node-* 拒绝，零事件
  const before = log.readAll().length;
  const req2 = writeParamRequest(p.root, runId, { nodeModels: { second: MODEL_PRO } }, 'web');
  const [r2] = await drainParamRequests({ root: p.root, run: runId, graph, runtime: 'dsh', log, events: log.readAll() });
  strictEqual(r2!.ok, false);
  ok(r2!.error!.includes('已 delivered'));
  await rejects(
    resumeRun({ root: p.root, repoDir: p.repoDir, runId, graph, graphText: BASE, fake: { behaviors: {} }, nodeParams: { nodeModels: { second: MODEL_PRO } } }),
    /已 delivered/,
  );
  strictEqual(log.readAll().length, before, '拒绝零事件');
  strictEqual(listParamRequests(p.root, runId).length, 0);
  ok(readParamResult(p.root, runId, req2.requestId)?.ok === false);
  ok(readParamResult(p.root, runId, req.requestId)?.ok === true);
});

test('node params: resume --node-* 在 failed run 上落事件（终态不变）；规划段拒绝', async (t) => {
  const p = await setup(t);
  const runId = 'params-resume-flag';
  const graph = graphOf(BASE);
  await runGraph({
    runId, root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE,
    task: 'resume 旗标', fake: { behaviors: { second: 'crash' } },
  });
  const out = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId, graph, graphText: BASE, fake: { behaviors: {} },
    nodeParams: { nodeEfforts: { second: 'max' }, nodeTimes: { first: 900 } },
  });
  strictEqual(out.status, 'failed', '不带 --retry 终态不变');
  const events = eventsOf(p.root, runId);
  const revs = events.filter((e) => e.type === 'node_params_revised');
  strictEqual(revs.length, 1);
  strictEqual(revs[0]!.source, 'resume');
  const state = fold(events);
  deepStrictEqual(state.nodeParams, { nodeEfforts: { second: 'max' }, nodeTimes: { first: 900 } });
  // 规划段（compose 图、未采纳）：mailbox 与 resume --node-* 都拒绝
  const composeRun = 'params-planning';
  const compose = loadBuiltinGraph('compose', registry);
  const planned = await runGraph({
    runId: composeRun, root: p.root, repoDir: p.repoDir, base: p.base, graph: compose,
    task: '规划段', fake: { behaviors: { compose: 'crash' } }, registry,
  });
  strictEqual(planned.status, 'failed');
  const clog = logOf(p.root, composeRun);
  const creq = writeParamRequest(p.root, composeRun, { nodeModels: { compose: MODEL_PRO } }, 'web');
  const [cr] = await drainParamRequests({ root: p.root, run: composeRun, graph: compose, runtime: 'dsh', log: clog, events: clog.readAll() });
  strictEqual(cr!.ok, false);
  ok(cr!.error!.includes('仍在规划段'));
  await rejects(
    resumeRun({ root: p.root, repoDir: p.repoDir, runId: composeRun, graph: compose, fake: { behaviors: {} }, nodeParams: { nodeModels: { compose: MODEL_PRO } } }),
    /仍在规划段/,
  );
  strictEqual(clog.readAll().filter((e) => e.type === 'node_params_revised').length, 0, '规划段零事件');
  ok(readParamResult(p.root, composeRun, creq.requestId)?.ok === false);
});

test('node params: request_id 崩溃幂等——事件已落、请求残留 → 补结果删请求、不重复落事件', async (t) => {
  const p = await setup(t);
  const runId = 'params-crash';
  const graph = graphOf(BASE);
  const log = logOf(p.root, runId);
  log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '幂等', fake: true });
  const ev = log.append({ type: 'node_params_revised', by: 'user', request_id: 'crash-1', source: 'web', node_models: { first: MODEL_PRO } });
  const dir = paramMailboxDir(p.root, runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'crash-1.req.json'), JSON.stringify({ requestId: 'crash-1', source: 'web', delta: { nodeModels: { first: MODEL_PRO } } }));
  const [r] = await drainParamRequests({ root: p.root, run: runId, graph, runtime: 'dsh', log, events: log.readAll() });
  strictEqual(r!.ok, true);
  strictEqual(r!.seq, ev.seq, '指向已落事件');
  strictEqual(log.readAll().filter((e) => e.type === 'node_params_revised').length, 1, '不重复落事件');
  strictEqual(listParamRequests(p.root, runId).length, 0, '请求删除');
  ok(readParamResult(p.root, runId, 'crash-1')?.ok === true, '补写结果');
});

test('node params CLI: revise 无 supervisor 直写、mailbox 等待、拒绝退出码；resume --node-* 续跑；confirm 拒绝', async (t) => {
  const p = await setup(t);
  const runId = 'params-cli';
  const graph = graphOf(BASE);
  await runGraph({
    runId, root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE,
    task: 'CLI 修订', fake: { behaviors: { second: 'crash' } },
  });
  const common = ['--project', p.slug, '--run', runId, '--home', p.home, '--presets', FIXTURES];
  // 拒绝：节点不在图 → 退出码 1，原因照原样
  const bad = await sh(['revise', ...common, '--node-model', `nope=${MODEL_PRO}`]);
  strictEqual(bad.code, 1, bad.stdout);
  ok(bad.stdout.includes(`不存在的节点 'nope'`), bad.stdout);
  // 无 supervisor：直写（取锁消费），退出码 0
  const good = await sh(['revise', ...common, '--node-model', `second=${MODEL_PRO}`, '--node-effort', 'second=max']);
  strictEqual(good.code, 0, good.stdout);
  ok(good.stdout.includes('节点参数已修订'), good.stdout);
  const log = logOf(p.root, runId);
  const revs = log.readAll().filter((e) => e.type === 'node_params_revised');
  strictEqual(revs.length, 1);
  strictEqual(revs[0]!.source, 'revise');
  // supervisor 活着（锁文件指向本测试进程）：走 mailbox，--wait 内未消费 → 退出码 0 仍待生效
  mkdirSync(join(p.root, 'locks'), { recursive: true });
  writeFileSync(join(p.root, 'locks', `${runId}.lock`), JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }) + '\n');
  const pending = await sh(['revise', ...common, '--node-time', 'second=600', '--wait', '300']);
  strictEqual(pending.code, 0, pending.stdout);
  ok(pending.stdout.includes('仍在等待生效'), pending.stdout);
  const queued = listParamRequests(p.root, runId);
  strictEqual(queued.length, 1, '请求留在 mailbox 等持锁者消费');
  ok(readParamResult(p.root, runId, queued[0]!.requestId) === null, '尚无结果');
  // 持锁者（supervisor）消费后结果可读
  await drainParamRequests({ root: p.root, run: runId, graph, runtime: 'dsh', log, events: log.readAll() });
  ok(readParamResult(p.root, runId, queued[0]!.requestId)?.ok === true);
  // 锁释放后 resume --retry --node-*：一步改好并按新参数重试
  unlinkSync(join(p.root, 'locks', `${runId}.lock`));
  const resumed = await sh(['resume', ...common, '--fake', '--retry', '--node-budget', 'second=500000']);
  strictEqual(resumed.code, 0, resumed.stdout);
  ok(resumed.stdout.includes('delivered'), resumed.stdout);
  const events = eventsOf(p.root, runId);
  strictEqual(events.filter((e) => e.type === 'node_params_revised').length, 3, 'CLI revise ×2 + resume --node-*');
  ok((await artifactOf(p, runId, 'second-2/arch.yml')).includes(`params: model=${MODEL_PRO} effort=max budget=500000 time=600`), '叠加后的有效参数用于重试');
  // confirm 不接受 --node-*
  const confirm = await sh(['confirm', ...common, '--fake', '--node-model', `second=${MODEL_PRO}`]);
  strictEqual(confirm.code, 1, confirm.stdout);
  ok(confirm.stdout.includes('confirm 不支持 --node-model'), confirm.stdout);
  // delivered 后 revise → 退出码 1
  const late = await sh(['revise', ...common, '--node-model', `second=${MODEL_PRO}`]);
  strictEqual(late.code, 1, late.stdout);
  ok(late.stdout.includes('revise：') && late.stdout.includes('delivered'), late.stdout);
});
test('node params: null = 清除覆盖——同批先设后清按序叠加，后续派发回到默认；CLI `node=` 同义且节点名仍校验', async (t) => {
  const p = await setup(t);
  const runId = 'params-clear';
  // 运行前预置两条请求（文件名序 = 消费序）：0001 设模型 + 预算，0002 清除模型——首派前同批消费，按序叠加
  const dir = paramMailboxDir(p.root, runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '0001-set.req.json'), JSON.stringify({ requestId: '0001-set', source: 'web', delta: { nodeModels: { first: MODEL_PRO }, nodeBudgets: { first: 123 } } }));
  writeFileSync(join(dir, '0002-clear.req.json'), `${JSON.stringify({ requestId: '0002-clear', source: 'web', delta: { nodeModels: { first: null } } })}\n`);
  const result = await runGraph({
    runId, root: p.root, repoDir: p.repoDir, base: p.base, graph: graphOf(BASE), graphText: BASE,
    task: '清除覆盖', fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const first = await artifactOf(p, runId, 'first-1/spec.md');
  ok(first.includes('params: budget=123'), first);
  ok(!first.includes('model='), `模型覆盖已清除，首派不带 model：${first}`);
  const events = eventsOf(p.root, runId);
  const revs = events.filter((e) => e.type === 'node_params_revised');
  strictEqual(revs.length, 2);
  deepStrictEqual(revs[1]!.node_models, { first: null });
  const state = fold(events);
  deepStrictEqual(state.nodeParams, { nodeBudgets: { first: 123 } }, 'null 删键，其余项保留');
  deepStrictEqual(state.paramRevisions[1]!.nodeModels, { first: null }, '修订历史原样记增量');
  const applied = readParamResult(p.root, runId, '0002-clear')!.applied;
  deepStrictEqual(applied, { nodeBudgets: { first: 123 } }, '结果的 applied = 同批按序叠加后的有效值');
  ok(describeParamDelta({ nodeModels: { first: null }, nodeTimes: { first: null } }).includes('first: 模型 回到默认'));
  strictEqual(reconcile(state, { supervisor: 'dead', groups: {} }).nodeParams.nodeModels, undefined);
  // CLI：`node=` 留空 = 清除（failed run 上落事件、终态不变）；清除项的节点名同样按当前图校验
  const failedRun = 'params-clear-cli';
  await runGraph({
    runId: failedRun, root: p.root, repoDir: p.repoDir, base: p.base, graph: graphOf(BASE), graphText: BASE,
    task: 'CLI 清除', fake: { behaviors: { second: 'crash' } },
  });
  const common = ['--project', p.slug, '--run', failedRun, '--home', p.home, '--presets', FIXTURES];
  const bad = await sh(['revise', ...common, '--node-model', 'nope=']);
  strictEqual(bad.code, 1, bad.stdout);
  ok(bad.stdout.includes(`不存在的节点 'nope'`), bad.stdout);
  const cleared = await sh(['revise', ...common, '--node-model', 'first=', '--node-effort', 'first=', '--node-budget', 'first=', '--node-time', 'first=']);
  strictEqual(cleared.code, 0, cleared.stdout);
  ok(cleared.stdout.includes('回到默认'), cleared.stdout);
  const flog = logOf(p.root, failedRun);
  const ev = flog.readAll().find((e) => e.type === 'node_params_revised');
  ok(ev !== undefined && ev.type === 'node_params_revised', 'CLI 清除落事件');
  if (ev === undefined || ev.type !== 'node_params_revised') return;
  deepStrictEqual([ev.node_models, ev.node_efforts, ev.node_budgets, ev.node_times], [{ first: null }, { first: null }, { first: null }, { first: null }]);
  deepStrictEqual(fold(flog.readAll()).nodeParams, {}, '四项清除后无任何覆盖');
  strictEqual(fold(flog.readAll()).terminal?.status, 'failed', '终态不变');
});
test('ADR-041 CLI: code-loop 三底座、重放与非法覆盖', async (t) => {
  const p = await setup(t);
  const common = ['--project', p.slug, '--home', p.home, '--fake'];
  const run = ['run', ...common, '--task', '混编'];
  const mixed = 'requirement=agy,dev=codex,verify=dsh';
  const result = await sh([...run, '--graph', 'code-loop', '--node-runtime', mixed]);
  strictEqual(result.code, 0, result.stdout);
  const id = /run: (\S+)/.exec(result.stdout)![1]!;
  const events = eventsOf(p.root, id);
  const state = fold(events);
  deepStrictEqual(state.run?.nodeRuntimes, { requirement: 'agy', dev: 'codex', verify: 'dsh' });
  for (const [node, runtime] of Object.entries({ requirement: 'agy', dev: 'codex', verify: 'dsh' })) {
    strictEqual(state.insts.get(node + '-1')?.runtime, runtime);
  }
  for (const [inst, path] of Object.entries({
    'requirement-1': 'spec.md', 'dev-1': 'approach.md', 'verify-1': 'verify-code.test.ts',
  })) {
    const artifact = await artifactOf(p, id, inst + '/' + path);
    ok(artifact.includes('runtime: ' + state.insts.get(inst)!.runtime), artifact);
  }
  ok(events.every(e => e.type !== 'spawned' || (!('runtime' in e) && !('model' in e))));
  strictEqual((await sh(['resume', ...common, '--run', id])).code, 0);
  deepStrictEqual(eventsOf(p.root, id), events);
  strictEqual((await sh(['confirm', ...common, '--run', id, '--node-runtime', mixed])).code, 1);
  strictEqual((await sh([...run, '--node-runtime', mixed])).code, 1);
  strictEqual((await sh([...run, '--graph', 'code-loop', '--node-runtime', 'dev=unknown'])).code, 1);
  strictEqual((await sh([...run, '--graph', 'code-loop', '--node-runtime', 'dev=bad', '--node-runtime', mixed])).code, 1);
});

function stubRuntime(t: TestContext, id: RuntimeId, methods: Partial<RuntimeAdapter>): void {
  const adapter = getRuntime(id);
  const saved = Object.fromEntries(Object.keys(methods).map(k => [k, adapter[k as keyof RuntimeAdapter]]));
  Object.assign(adapter, methods);
  t.after(() => { Object.assign(adapter, saved); });
}

test('ADR-041：增量按键查目录与深度，切换或清除用合并结果，清除型号复查 vision', t => {
  const graph = graphOf(BASE);
  const current = { nodeModels: { first: 'old/model' }, nodeEfforts: { first: 'off' } };
  let catalogs = 0, depths = 0;
  stubRuntime(t, 'codex', {
    modelCatalog: () => { catalogs++; return { groups: [] }; },
    efforts: () => { depths++; return ['high']; },
  });
  validateNodeParamDelta(graph, 'codex', { nodeBudgets: { first: 5 }, nodeTimes: { first: 2 } }, current);
  strictEqual(catalogs + depths, 0);
  validateNodeParamDelta(graph, 'codex', { nodeEfforts: { first: 'high' } }, current);
  strictEqual(catalogs, 0);
  throws(() => validateNodeParamDelta(graph, 'codex', { nodeModels: { first: 'a/b' } }, current), /未知模型/);
  strictEqual(depths, 1);
  for (const runtime of ['codex', null] as const) {
    const delta = { nodeRuntimes: { first: runtime } };
    const opts = { fake: true };
    throws(() => validateNodeParamDelta(graph, 'codex', delta, current, opts), /codex.*--node-model first=/);
    const cleared = { ...delta, nodeModels: { first: null } };
    throws(() => validateNodeParamDelta(graph, 'codex', cleared, current, opts), /codex.*--node-effort first=/);
    validateNodeParamDelta(graph, 'codex', { ...cleared, nodeEfforts: { first: null } }, current, opts);
    validateNodeParamDelta(graph, 'codex', delta, { nodeEfforts: { first: 'high' } }, opts);
  }
  const vision = graphOf(VISION_GRAPH);
  const fallback = { ...vision, nodes: vision.nodes.map(n => ({ ...n, spec: { ...n.spec, model: MODEL_PRO } })) };
  throws(() => validateNodeParamDelta(fallback, 'dsh', { nodeModels: { shot: null } }, { nodeModels: { shot: MODEL_VISION } }), /vision/);
});

test('ADR-041：只探测图内有效底座，安装、版本和原生图片传输独立于模型能力', t => {
  const graph = graphOf(BASE);
  const seen: RuntimeId[] = [];
  let installed = true, supported = true, enhanced = false;
  for (const id of RUNTIME_IDS) stubRuntime(t, id, { probe: () => {
    seen.push(id);
    return { id, installed, supported, enhanced, version: null };
  } });
  const nodeRuntimes = { first: 'codex', second: 'codex' } as const;
  deepStrictEqual(involvedRuntimes(graph, 'dsh', { nodeRuntimes: { ...nodeRuntimes, removed: 'agy' } }), ['codex']);
  deepStrictEqual(involvedRuntimes(undefined, 'agy'), ['agy']);
  validateNodeParamDelta(graph, 'dsh', { nodeRuntimes }, {}, { launch: true, hasNativeImages: true, noPlugin: true });
  deepStrictEqual(seen, ['codex']);
  const change = (id: RuntimeId, noPlugin = false) =>
    validateNodeParamDelta(graph, id, { nodeRuntimes: { first: null } }, {}, { hasNativeImages: true, noPlugin });
  for (const id of ['dsh', 'agy'] as const) {
    enhanced = false;
    throws(() => change(id), /图片/);
    enhanced = true;
    change(id);
    throws(() => change(id, true), /图片/);
  }
  supported = false;
  throws(() => change('dsh'), /npm install -g @deepseek-ai\/dsh/);
  installed = false;
  for (const id of RUNTIME_IDS) throws(() => change(id), /未定位/);
});

test('ADR-041：A 成功后卸载 agy，B 从 codex 切到 dsh，只探测 dsh，复用 A', async t => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const runId = 'linear-switch';
  const run = { ...p, graph, runId, graphText: BASE, registry };
  const initial = await runGraph({
    ...run, task: '线性续命', fake: { behaviors: { second: 'crash' } },
    nodeRuntimes: { first: 'agy', second: 'codex' },
  });
  strictEqual(initial.status, 'failed');
  const seen: RuntimeId[] = [];
  let installed = false;
  for (const id of RUNTIME_IDS) stubRuntime(t, id, { probe: () => {
    seen.push(id);
    return { id, installed: id === 'dsh' && installed, supported: true, enhanced: false, version: null };
  } });
  const script = join(import.meta.dirname, '..', 'src', 'fake', 'node.ts');
  let executed: string | undefined;
  stubRuntime(t, 'dsh', {
    executable: options => {
      executed = options.model;
      return {
        exe: { file: process.execPath, args: [script] },
        env: { FAKE_NODE_PLAN: JSON.stringify({ preset: 'arch', node: 'second', attempt: 2, outputs: graph.nodes[1]!.spec.outputs, mode: 'ok' }) },
      };
    },
  });
  const retry = { ...run, retry: true, nodeParams: { nodeRuntimes: { second: 'dsh' as const } } };
  const before = eventsOf(p.root, runId);
  await rejects(() => resumeRun(retry), /second.*dsh/);
  deepStrictEqual(eventsOf(p.root, runId), before);
  installed = true;
  const done = await resumeRun(retry);
  strictEqual(done.status, 'delivered', done.why);
  deepStrictEqual([...new Set(seen)], ['dsh']);
  const state = fold(eventsOf(p.root, runId));
  deepStrictEqual([...state.insts.values()].map(i => i.runtime), ['agy', 'codex', 'dsh']);
  ok(executed);
  strictEqual(state.insts.get('second-2')!.model, executed);
});

test('ADR-041 CLI：失败后热切冲突不落事件；同批显式清除后续跑，已完成节点不重跑', async t => {
  const p = await setup(t);
  const runId = 'switch-cli';
  stubRuntime(t, 'codex', { efforts: () => ['low'] });
  const graph = graphOf(BASE);
  const common = ['--home', p.home, '--project', p.slug, '--run', runId, '--presets', FIXTURES];
  await runGraph({ ...p, runId, graph, graphText: BASE, task: '切换', fake: { behaviors: { second: 'crash' } },
    nodeRuntimes: { first: 'agy', second: 'codex' }, nodeEfforts: { second: 'low' } });
  const before = eventsOf(p.root, runId);
  const conflict = await sh(['resume', ...common, '--retry', '--node-runtime', 'second=']);
  ok(conflict.stdout.includes('--node-effort second='), conflict.stdout);
  deepStrictEqual(eventsOf(p.root, runId), before);
  const revised = await sh(['revise', ...common, '--node-runtime', 'first=,second=codex', '--node-effort', 'second=']);
  strictEqual(revised.code, 0, revised.stdout);
  const state = fold(eventsOf(p.root, runId));
  strictEqual(state.terminal?.status, 'failed');
  deepStrictEqual(state.nodeParams, { nodeRuntimes: { second: 'codex' } });
  const resumed = await sh(['resume', ...common, '--retry', '--node-runtime', 'second=']);
  strictEqual(resumed.code, 0, resumed.stdout);
  const finished = fold(eventsOf(p.root, runId));
  deepStrictEqual(finished.nodeParams, {});
  deepStrictEqual([...finished.insts.values()].map(i => i.runtime), ['agy', 'codex', 'dsh']);
  ok((await artifactOf(p, runId, 'second-2/arch.yml')).includes('runtime: dsh'));
});

test('ADR-041：收敛孤儿与未收集尝试后参数冲突，仅保留恢复事件，再次拒收不重复', async t => {
  const p = await setup(t);
  const graph = graphOf(RETRY);
  const text = RETRY.replace('max: 1', 'max: 2');
  const revision = { graph: graphOf(text), source: 'changed.yml', text };
  for (const exited of [true, false]) {
    const runId = exited ? 'uncollected' : 'orphan';
    const log = logOf(p.root, runId);
    log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '恢复', fake: true, node_runtimes: { second: 'agy' }, node_efforts: { second: 'low' } });
    log.append({ type: 'node_ready', node: 'second', inst: 'second-1', attempt: 1 });
    log.append({ type: 'spawned', inst: 'second-1', pid: 2147483646, job_sha: 'test' });
    if (exited) log.append({ type: 'exited', inst: 'second-1', code: 0, wall_s: 0 });
    const retry = () => resumeRun({ ...p, runId, graph, revision, retry: true, fake: {}, nodeParams: { nodeRuntimes: { second: 'dsh' } } });
    await rejects(retry, /--node-effort second=/);
    const recovered = log.readAll();
    deepStrictEqual(recovered.filter(e => e.type !== 'enforcement_gap').map(e => e.type),
      ['run_started', 'node_ready', 'spawned', 'exited', 'attempt_failed', 'node_ready']);
    await rejects(retry, /--node-effort second=/);
    deepStrictEqual(log.readAll(), recovered);
  }
});

test('ADR-041：换图按候选定义预检，删点忽略残留键，冲突不接受图或续命', async t => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const runId = 'scope-revision';
  stubRuntime(t, 'codex', { efforts: () => ['low'] });
  const run = { ...p, runId, graph, graphText: BASE, registry };
  await runGraph({ ...run, task: '改图', fake: { behaviors: { second: 'crash' } },
    nodeRuntimes: { first: 'agy', second: 'codex' }, nodeEfforts: { second: 'low' } });
  const probed: RuntimeId[] = [];
  for (const id of RUNTIME_IDS) stubRuntime(t, id, { probe: () => {
    probed.push(id);
    return { id, installed: id === 'dsh', supported: true, version: null, enhanced: false };
  } });
  const candidate = (text: string) => ({ graph: graphOf(text), text, source: 'candidate.yml' });
  const changed = candidate(BASE + 'retry:\n  first: { max: 1, on: [crash] }\n');
  const before = eventsOf(p.root, runId);
  const retry = { ...run, revision: changed, retry: true };
  await rejects(() => resumeRun({ ...retry, nodeParams: { nodeRuntimes: { second: 'dsh' } } }), /--node-effort second=/);
  await rejects(() => resumeRun({ ...retry, nodeParams: { nodeBudgets: { first: 500 } } }), /first.*agy/);
  deepStrictEqual(eventsOf(p.root, runId), before);
  probed.length = 0;
  const removed = candidate(BASE.slice(0, BASE.indexOf('  second:')) + 'edges: []\n');
  const done = await resumeRun({ ...retry, revision: removed });
  strictEqual(done.status, 'delivered', done.why);
  deepStrictEqual(probed, []);
  strictEqual(fold(eventsOf(p.root, runId)).insts.size, 2);
});

test('ADR-041：发起后环境变化阻止真实派发，保留已接受的参数与 ready', async t => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const runId = 'dispatch-recheck';
  let calls = 0;
  stubRuntime(t, 'dsh', {
    probe: () => ({ id: 'dsh', installed: ++calls < 3, supported: true, version: '0.3', enhanced: false }),
    executable: () => { throw new Error('不应装配执行器'); },
  });
  writeParamRequest(p.root, runId, { nodeRuntimes: { first: 'dsh' } }, 'revise');
  await rejects(() => runGraph({ ...p, registry, graph, runId, task: '环境变化' }), /first.*dsh.*未定位/);
  const events = eventsOf(p.root, runId);
  strictEqual(events.filter(e => e.type === 'node_params_revised').length, 1);
  ok(!events.some(e => e.type === 'spawned'));
  strictEqual(fold(events).insts.get('first-1')?.phase, 'ready');
});

test('ADR-041：在途运行时冻结，mailbox 切换只影响待派发与自动重试', async t => {
  const p = await setup(t);
  const runId = 'switch-live';
  const result = await runGraph({
    ...p, runId, graph: graphOf(RETRY), task: '运行中切换', fake: { behaviors: { second: 'crash-first' } },
    onSpawned: ({ inst }) => {
      if (inst === 'first-1') writeParamRequest(p.root, runId, { nodeRuntimes: { first: 'agy', second: 'codex' } }, 'web');
      if (inst === 'second-1') writeParamRequest(p.root, runId, { nodeRuntimes: { second: 'agy' } }, 'revise');
    },
  });
  strictEqual(result.status, 'delivered', result.why);
  const state = fold(eventsOf(p.root, runId));
  deepStrictEqual([...state.insts.values()].map(i => i.runtime), ['dsh', 'codex', 'agy']);
  strictEqual(state.nodeParams.nodeRuntimes?.first, 'agy');
  ok((await artifactOf(p, runId, 'second-2/arch.yml')).includes('runtime: agy'));
});

test('ADR-041：mailbox 同批按已接受增量校验，非法底座与冲突均不吞键', async t => {
  const p = await setup(t);
  const run = 'mailbox-runtime';
  const graph = graphOf(BASE);
  const log = logOf(p.root, run);
  log.append({ type: 'run_started', run, graph: graph.id, base: p.base, task: '批量', fake: true });
  const dir = paramMailboxDir(p.root, run);
  mkdirSync(dir, { recursive: true });
  stubRuntime(t, 'codex', { modelCatalog: () => ({ groups: [] }) });
  const deltas = [
    { nodeModels: { first: MODEL_PRO } },
    { nodeRuntimes: { first: 'codex' }, nodeTimes: { second: 3 } },
    { nodeRuntimes: { first: 'unknown' } },
    { nodeRuntimes: { first: 3 } },
    { nodeRuntimes: { first: 'codex' }, nodeModels: { first: null } },
  ];
  deltas.forEach((delta, i) => writeFileSync(join(dir, i + '.req.json'), JSON.stringify({ delta })));
  const results = await drainParamRequests({ root: p.root, run, graph, runtime: 'dsh', log, events: log.readAll() });
  deepStrictEqual(results.map(r => r.ok), [true, false, false, false, true]);
  ok(results[1]!.error!.includes('--node-model first='));
  ok(results[2]!.error!.includes('unknown runtime'));
  deepStrictEqual(fold(log.readAll()).nodeParams, { nodeRuntimes: { first: 'codex' } });
  strictEqual(log.readAll().length, 3);
});

test('ADR-041：并发派发拒绝先收尾在途子进程，续跑复用成功实例', async t => {
  const p = await setup(t);
  const runId = 'dispatch-drain';
  const graphText = `graph: parallel@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  second: { preset: req-analyst@1.x, produces: [spec] }
  third: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
  let available = true;
  stubRuntime(t, 'codex', {
    probe: () => ({ id: 'codex', installed: available, supported: true, version: null, enhanced: false }),
    executable: () => { throw new Error('不应装配 codex'); },
  });
  stubRuntime(t, 'dsh', {
    executable: () => ({
      exe: { file: process.execPath, args: ['-e', `setTimeout(() => {
        const fs = require('node:fs');
        fs.mkdirSync('.dsh-outputs', { recursive: true });
        fs.writeFileSync('.dsh-outputs/spec.md', 'done');
      }, 350)`] }, env: {},
    }),
  });
  await rejects(() => runGraph({ ...p, runId, graphText, registry, graph: graphOf(graphText), task: '并发', jobs: 2,
    nodeRuntimes: { second: 'codex' }, onSpawned: () => { available = false; },
  }), /second.*codex.*未定位/);
  const events = eventsOf(p.root, runId);
  const started = events.filter(e => e.type === 'spawned');
  deepStrictEqual(started.map(e => e.inst), ['first-1']);
  throws(() => process.kill(started[0]!.pid, 0), { code: 'ESRCH' });
  const state = fold(events);
  strictEqual(state.insts.get('first-1')?.phase, 'succeeded');
  strictEqual(state.insts.get('second-1')?.phase, 'ready');
  const resumed = await sh(['resume', '--project', p.slug, '--home', p.home, '--run', runId, '--presets', FIXTURES, '--fake']);
  strictEqual(resumed.code, 0, resumed.stdout);
  deepStrictEqual(eventsOf(p.root, runId).filter(e => e.type === 'spawned').map(e => e.inst), ['first-1', 'second-1', 'third-1']);
});

for (const images of [false, true]) test(`ADR-041：工作树准备后复核${images ? '图片送达' : '版本'}，拒绝不落 spawned`, async t => {
  const p = await setup(t);
  const runId = 'late-probe';
  const filePath = join(p.home, 'a.png');
  writeFileSync(filePath, Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  const input = images ? (await createTaskInput(p.repoDir, runId, '附件', [{ filePath, name: 'a.png', mediaType: 'image/png' }])).commit : undefined;
  stubRuntime(t, 'dsh', {
    probe: () => {
      const prepared = existsSync(join(p.root, 'worktrees', runId + '-first-1'));
      const supported = images || !prepared;
      return { id: 'dsh', installed: true, supported, enhanced: !prepared, version: supported ? '0.3.0' : '0.1.9' };
    },
    executable: () => { throw new Error('不应装配执行器'); },
  });
  await rejects(() => runGraph({ ...p, runId, registry, graph: graphOf(BASE), task: '附件', input }),
    images ? /first.*dsh.*图片/ : /first.*dsh.*0\.1\.9/);
  const events = eventsOf(p.root, runId);
  ok(events.some(e => e.type === 'worktree_added'));
  ok(!events.some(e => e.type === 'spawned'));
  strictEqual(fold(events).insts.get('first-1')?.phase, 'ready');
});

for (const n of [1, 2]) test(`ADR-041：dev-flow 已物化 ${n} 轨，按实际合并可能性预检 resolve`, async t => {
  const p = await setup(t);
  const runId = 'resolver-retry';
  const presets = loadRegistry(repoPresetsDir());
  const graph = loadBuiltinGraph('dev-flow@1.3.0', presets);
  const run = { ...p, runId, graph, registry: presets, backoffBaseMs: 0 };
  const failed = await runGraph({ ...run, task: '冲突预检', nodeRuntimes: { testing: 'codex', resolve: 'agy' },
    fake: { behaviors: { architecture: 'arch-plan@' + n, coding: 'fanout-clean', testing: 'crash' } } });
  strictEqual(failed.status, 'failed', failed.why);
  const before = eventsOf(p.root, runId);
  const unmaterialized = fold(before.slice(0, before.findIndex(e => e.type === 'node_ready' && e.inst === 'coding-i1a1')));
  ok(dispatchableNodes(unmaterialized, graph, []).some(x => x.name === 'resolve'), '未物化的 fanout 可能多轨');
  const seen = new Set<RuntimeId>();
  for (const id of RUNTIME_IDS) stubRuntime(t, id, { probe: () => {
    seen.add(id);
    return { id, installed: id === 'dsh', supported: true, enhanced: false, version: null };
  } });
  const tester = graph.nodes.find(x => x.name === 'testing')!;
  stubRuntime(t, 'dsh', { executable: () => ({
    exe: { file: process.execPath, args: [join(import.meta.dirname, '..', 'src', 'fake', 'node.ts')] },
    env: { FAKE_NODE_PLAN: JSON.stringify({ preset: tester.spec.id, node: 'testing', attempt: 3,
      outputs: tester.spec.outputs, verdictOutput: 'test-report', mode: 'ok' }) },
  }) });
  const retry = () => resumeRun({ ...run, retry: true, nodeParams: { nodeRuntimes: { testing: 'dsh' } } });
  if (n === 2) {
    await rejects(retry, /resolve.*agy/);
    deepStrictEqual(eventsOf(p.root, runId), before);
  } else {
    const result = await retry();
    ok(result.awaitingConfirm, result.why);
    deepStrictEqual([...seen], ['dsh']);
  }
});

for (const cmd of ['run', 'confirm']) test(`ADR-041 CLI：${cmd} 拒绝等号形式的节点底座参数`, async t => {
  const p = await setup(t);
  const common = ['--project', p.slug, '--home', p.home, '--fake'];
  const run = ['run', ...common, '--task', '混编', '--graph', 'code-loop'];
  const args = cmd === 'run' ? [...run, '--node-runtime=dev=bad'] :
    ['confirm', ...common, '--run', /run: (\S+)/.exec((await sh(run)).stdout)![1]!, '--node-runtime=dev=codex'];
  const result = await sh(args);
  strictEqual(result.code, 1, result.stdout);
  ok(result.stdout.includes('--node-runtime'), result.stdout);
});

for (const mode of ['settling', 'plain', 'override', 'invalid'] as const) {
  test(`ADR-041：拒派收尾与续跑按提交序消费 mailbox（${mode}）`, async t => {
    const p = await setup(t);
    const runId = 'mailbox-' + mode;
    const graphText = `graph: parallel@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  second: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
    const run = { ...p, runId, graphText, registry, graph: graphOf(graphText), jobs: 2, paramPollMs: 25 };
    const executed: RuntimeId[] = [];
    let available = true;
    let requestId = '';
    const submit = () => {
      requestId = writeParamRequest(p.root, runId, {
        nodeRuntimes: { second: 'dsh' }, ...(mode === 'invalid' && { nodeBudgets: { first: -1 } }),
      }, 'revise').requestId;
    };
    for (const id of RUNTIME_IDS) stubRuntime(t, id, {
      probe: () => ({ id, installed: id !== 'codex' || available, supported: true, version: null, enhanced: false }),
      baseModel: () => ({ provider: id, model: 'fake' }),
      executable: () => {
        executed.push(id);
        return { exe: { file: process.execPath, args: ['-e', `setTimeout(() => {
          const fs = require('node:fs');
          fs.mkdirSync('.dsh-outputs', { recursive: true });
          fs.writeFileSync('.dsh-outputs/spec.md', 'done');
        }, ${mode === 'settling' ? 500 : 10})`] }, env: {} };
      },
    });
    await rejects(() => runGraph({ ...run, task: '拒派', nodeRuntimes: { second: 'codex' },
      onSpawned: () => {
        available = false;
        if (mode === 'settling') setTimeout(submit, 100);
      },
    }), /second.*codex.*未定位/);
    const before = eventsOf(p.root, runId);
    strictEqual(fold(before).insts.get('first-1')?.phase, 'succeeded');
    strictEqual(fold(before).insts.get('second-1')?.phase, 'ready');
    if (mode === 'settling') {
      strictEqual(readParamResult(p.root, runId, requestId)?.ok, true);
      ok(seqOf(before, 'node_params_revised') < seqOf(before, 'exited'));
      deepStrictEqual(listParamRequests(p.root, runId), []);
    } else submit(); // 模拟 supervisor 释放锁前后遗留的请求
    const override = mode === 'override' || mode === 'invalid';
    const done = await resumeRun({ ...run, nodeParams: override ? { nodeRuntimes: { second: 'agy' } } : undefined });
    strictEqual(done.status, 'delivered', done.why);
    strictEqual(readParamResult(p.root, runId, requestId)?.ok, mode !== 'invalid');
    deepStrictEqual(listParamRequests(p.root, runId), []);
    const events = eventsOf(p.root, runId);
    const changes = events.filter(e => e.type === 'node_params_revised').map(e => e.node_runtimes?.second);
    deepStrictEqual(changes, [...(mode === 'invalid' ? [] : ['dsh']), ...(override ? ['agy'] : [])]);
    const expected = override ? 'agy' : 'dsh';
    deepStrictEqual(executed, ['dsh', expected]);
    const second = fold(events).insts.get('second-1')!;
    strictEqual(second.runtime, expected);
    strictEqual(second.model, expected + '/fake');
  });
}

test('ADR-041 CLI：遗留切换先于续跑型号校验，失败终态不带 retry 也按提交序处理', async t => {
  const p = await setup(t);
  const runId = 'mailbox-model';
  await runGraph({ ...p, runId, graph: graphOf(BASE), graphText: BASE, task: '遗留切换',
    fake: { behaviors: { second: 'crash' } }, nodeRuntimes: { second: 'codex' } });
  const req = writeParamRequest(p.root, runId, { nodeRuntimes: { second: 'dsh' } }, 'revise');
  const common = ['resume', '--project', p.slug, '--home', p.home, '--run', runId, '--presets', FIXTURES, '--fake'];
  const result = await sh([...common, '--node-model', 'second=' + MODEL_PRO]);
  ok(result.stdout.includes('节点参数已修订'), result.stdout);
  strictEqual(readParamResult(p.root, runId, req.requestId)?.ok, true);
  const state = fold(eventsOf(p.root, runId));
  strictEqual(state.terminal?.status, 'failed');
  strictEqual(state.nodeParams.nodeModels?.second, MODEL_PRO);
  const resumed = await sh([...common, '--retry']);
  strictEqual(resumed.code, 0, resumed.stdout);
  strictEqual(fold(eventsOf(p.root, runId)).insts.get('second-2')?.runtime, 'dsh');
});

test('ADR-041：同一轮积压多条请求按提交序消费', async t => {
  const p = await setup(t);
  const run = 'ordered';
  const ids = Array.from({ length: 12 }, (_, i) =>
    writeParamRequest(p.root, run, { nodeTimes: { first: i + 1 } }, 'web').requestId);
  deepStrictEqual(listParamRequests(p.root, run).map(r => r.requestId), ids);
});
