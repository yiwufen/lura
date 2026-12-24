import { join, basename } from 'node:path';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph, type FrozenGraph } from '../src/graph/loader.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { EventLog } from '../src/events/log.ts';
import { fold, type NodeParamSet } from '../src/events/fold.ts';
import type { Envelope } from '../src/events/types.ts';
import { artifactsRef } from '../src/repo/refs.ts';
import { git } from '../src/repo/git.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import {
  describeParamDelta,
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