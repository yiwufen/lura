import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { git } from '../src/repo/git.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph, type FrozenGraph } from '../src/graph/loader.ts';
import { loadBuiltinGraph, resolveBuiltinGraphFile } from '../src/graph/builtin.ts';
import { graphNodeHashes } from '../src/graph/revision.ts';
import { archiveGraphVersion, listGraphVersions } from '../src/repo/graphs.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import type { Envelope } from '../src/events/types.ts';
import { dispatchableNodes, runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { reopenTargets } from '../src/scheduler/reopen.ts';
import { currentRevision } from '../src/scheduler/revision.ts';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';

stubDshOnPath();

/**
 * ADR-037 修订一差分回归：修改图中与在途工作无关的部分后，其余部分的执行行为与直接 resume 一致。
 * 每个场景各跑两份同样的阶段一日志并截断到同一时刻（= supervisor 在该时刻崩溃、无在途实例），
 * 对照组普通 resume，实验组带修订续跑，按实例名逐步对账。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);
const DEV_TEXT = readFileSync(join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml'), 'utf8').replace(/\r\n/g, '\n');
/** 修订候选 = 原图 + 一个无入边的无关节点（graph 名与版本不变：哈希只看执行语义） */
const withExtra = (text: string): string =>
  text.replace('nodes:\n', 'nodes:\n  extra: { preset: req-analyst@1.x, produces: [spec] }\n');

const PARALLEL_YAML = `
graph: parallel@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  architecture: { preset: arch@1.x, consumes: [spec], produces: [arch] }
  coding: { preset: parallel-coder@1.x, consumes: [spec, arch], produces: [patch], fanout: {source: arch, count: work_packages} }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  resolve: { preset: resolver@1.x, consumes: [patch], produces: [patch] }
edges:
  - { from: requirement, to: architecture }
  - { from: [requirement, architecture], to: coding }
  - { from: [requirement, coding], to: testing }
failure_routes:
  - { edge: coding->testing, on: conflict, goto: resolve, with: [] }
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
retry:
  coding: { max: 1, on: [crash] }
`;

const GATE_YAML = `
graph: gate@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
interrupts:
  - { edge: coding->testing, on: manual-confirm }
`;

interface Proj {
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# revision parity\n', 'app.js': 'console.log(1);\n' });
  const p = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  mkdirSync(join(p.root, 'events'), { recursive: true });
  return { root: p.root, repoDir: p.repoDir, base: p.base! };
}

const logOf = (p: Proj, runId: string): EventLog => new EventLog(join(p.root, 'events', `${runId}.jsonl`));
const eventsOf = (p: Proj, runId: string): Envelope[] => logOf(p, runId).readAll();
const isSpawn = (e: Envelope, inst: string): boolean => e.type === 'spawned' && e.inst === inst;
const spawnedFrom = (events: readonly Envelope[], fromSeq: number): string[] =>
  events.flatMap((e) => (e.type === 'spawned' && e.seq >= fromSeq ? [e.inst] : []));
const gatesFired = (events: readonly Envelope[]): number => events.filter((e) => e.type === 'interrupt_fired').length;
const seqOf = (events: readonly Envelope[], pred: (e: Envelope) => boolean): number => {
  const e = events.find(pred);
  ok(e !== undefined, '事件必须存在');
  return e.seq;
};

const branchesOf = (events: readonly Envelope[]): string[] =>
  events.flatMap((e) => (e.type === 'worktree_added' ? [e.branch] : []));

/** 截断到锚点事件之前（= 该时刻崩溃），返回锚点事件 seq；对照组与实验组用同一锚点。
 *  截断点之后才物化的分支在真实崩溃里不存在：一并删除，否则续跑以同一实例名物化时撞分支名。 */
async function cutBefore(p: Proj, runId: string, anchor: (e: Envelope) => boolean): Promise<number> {
  const log = logOf(p, runId);
  const events = log.readAll();
  const idx = events.findIndex(anchor);
  ok(idx > 0, '截断锚点必须存在');
  const kept = new Set(branchesOf(events.slice(0, idx)));
  for (const branch of new Set(branchesOf(events.slice(idx)))) {
    if (!kept.has(branch)) await git(['update-ref', '-d', `refs/heads/${branch}`], { gitDir: p.repoDir });
  }
  writeFileSync(log.file, events.slice(0, idx).map((e) => JSON.stringify(e)).join('\n') + '\n');
  return events[idx]!.seq;
}

interface Cut {
  p: Proj;
  runId: string;
  cutSeq: number;
}

async function phaseUpTo(
  t: TestContext,
  opts: { graph: FrozenGraph; text: string; behaviors: Record<string, string>; jobs?: number; anchor: (e: Envelope) => boolean },
): Promise<Cut> {
  const p = await setup(t);
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: opts.graph, graphText: opts.text, task: '修订差分',
    jobs: opts.jobs, fake: { behaviors: opts.behaviors },
  });
  strictEqual(first.status, 'delivered', first.why);
  const cutSeq = await cutBefore(p, first.runId, opts.anchor);
  return { p, runId: first.runId, cutSeq };
}

test('parity: verdict 红回环待重臂时修订无关节点——修复与复验和直接 resume 一致', async (t) => {
  const dev = loadGraph(DEV_TEXT, registry, { ctx: 'dev-flow@1.1.0' });
  const candidateText = withExtra(DEV_TEXT);
  const candidate = loadGraph(candidateText, registry, { ctx: 'dev-flow-extra' });
  const behaviors = { testing: 'red-first' };
  // testing-1 红报告已登记、回环 routed 已落、修复 coding-2 尚未就绪
  const anchor = (e: Envelope): boolean => e.type === 'node_ready' && e.inst === 'coding-2';
  const ctl = await phaseUpTo(t, { graph: dev, text: DEV_TEXT, behaviors, anchor });
  const exp = await phaseUpTo(t, { graph: dev, text: DEV_TEXT, behaviors, anchor });

  const pending = fold(eventsOf(ctl.p, ctl.runId));
  deepStrictEqual(dispatchableNodes(pending, dev, []).map(n => n.name).sort(), ['coding', 'testing']);

  const ctlDone = await resumeRun({
    root: ctl.p.root, repoDir: ctl.p.repoDir, runId: ctl.runId, graph: dev, graphText: DEV_TEXT, fake: { behaviors },
  });
  strictEqual(ctlDone.status, 'delivered', ctlDone.why);
  const expDone = await resumeRun({
    root: exp.p.root, repoDir: exp.p.repoDir, runId: exp.runId, graph: dev, graphText: DEV_TEXT,
    revision: { graph: candidate, text: candidateText, source: 'dev-flow-extra.yml' }, fake: { behaviors },
  });
  strictEqual(expDone.status, 'delivered', expDone.why);

  const ctlSpawn = spawnedFrom(eventsOf(ctl.p, ctl.runId), ctl.cutSeq);
  const expEvents = eventsOf(exp.p, exp.runId);
  const expSpawn = spawnedFrom(expEvents, exp.cutSeq);
  deepStrictEqual(ctlSpawn, ['coding-2', 'testing-2'], '对照组：红报告之后修复 coding-2 并复验');
  deepStrictEqual(expSpawn.filter((i) => i !== 'extra-1'), ctlSpawn, '实验组除新增节点外与对照组逐实例一致');
  strictEqual(expSpawn.filter((i) => i === 'extra-1').length, 1, '新增节点执行一次');
  const state = fold(expEvents);
  strictEqual(currentRevision(state), 2);
  strictEqual(state.insts.get('testing-2')?.verdict, 'green', '复验读到修复后的结果，未停在旧红报告');
  strictEqual(expEvents.filter((e) => isSpawn(e, 'requirement-1')).length, 1, '定义未变的成功节点不重跑');
  strictEqual(expEvents.filter((e) => e.type === 'run_terminal').length, 1);
});

test('parity: fanout 部分派发时修订无关节点——未派发轨以新实例名重排，期望轨数不塌缩', async (t) => {
  const graph = loadGraph(PARALLEL_YAML, registry, { ctx: 'parallel' });
  const candidateText = withExtra(PARALLEL_YAML);
  const candidate = loadGraph(candidateText, registry, { ctx: 'parallel-extra' });
  const behaviors = { architecture: 'arch-plan@3', coding: 'fanout-clean' };
  // jobs=1：轨 1 已登记，轨 2/3 仍 ready 未派发（锚点 = 轨 2 的首个非 node_ready 事件）
  const anchor = (e: Envelope): boolean => e.type !== 'node_ready' && 'inst' in e && e.inst === 'coding-i2a1';
  const ctl = await phaseUpTo(t, { graph, text: PARALLEL_YAML, behaviors, jobs: 1, anchor });
  const exp = await phaseUpTo(t, { graph, text: PARALLEL_YAML, behaviors, jobs: 1, anchor });

  const ctlDone = await resumeRun({
    root: ctl.p.root, repoDir: ctl.p.repoDir, runId: ctl.runId, graph, graphText: PARALLEL_YAML, jobs: 1, fake: { behaviors },
  });
  strictEqual(ctlDone.status, 'delivered', ctlDone.why);
  const expDone = await resumeRun({
    root: exp.p.root, repoDir: exp.p.repoDir, runId: exp.runId, graph, graphText: PARALLEL_YAML, jobs: 1,
    revision: { graph: candidate, text: candidateText, source: 'parallel-extra.yml' }, fake: { behaviors },
  });
  strictEqual(expDone.status, 'delivered', expDone.why);

  const ctlSpawn = spawnedFrom(eventsOf(ctl.p, ctl.runId), ctl.cutSeq);
  const expEvents = eventsOf(exp.p, exp.runId);
  const expSpawn = spawnedFrom(expEvents, exp.cutSeq).filter((i) => i !== 'extra-1');
  deepStrictEqual(ctlSpawn, ['coding-i2a1', 'coding-i3a1', 'testing-1'], '对照组：剩余两轨依次派发后消费者合并');
  deepStrictEqual(expSpawn, ['coding-i2a2', 'coding-i3a2', 'testing-1'], '旧 ready 轨以新实例名重新就绪，消费者在全部轨之后');
  const testingSpawn = seqOf(expEvents, (e) => isSpawn(e, 'testing-1'));
  for (const inst of ['coding-i1a1', 'coding-i2a2', 'coding-i3a2']) {
    ok(seqOf(expEvents, (e) => e.type === 'registered' && e.inst === inst) < testingSpawn, `${inst} 登记先于消费者派发`);
  }
  const state = fold(expEvents);
  strictEqual(state.insts.get('coding-i1a1')?.phase, 'succeeded', '已登记轨复用');
  strictEqual(expEvents.filter((e) => e.type === 'run_terminal').length, 1);
});

test('parity: 人工门禁——两端定义未变时已确认事实延续，任一端定义变化须重新确认', async (t) => {
  const graph = loadGraph(GATE_YAML, registry, { ctx: 'gate' });
  const extraText = withExtra(GATE_YAML);
  const recodedText = `${GATE_YAML}retry:\n  coding: { max: 1, on: [timeout] }\n`;
  const paused = async (): Promise<Proj & { runId: string }> => {
    const p = await setup(t);
    const first = await runGraph({
      root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: GATE_YAML, task: '门禁修订', fake: { behaviors: {} },
    });
    strictEqual(first.status, 'interrupted', first.why);
    ok(first.awaitingConfirm, '阶段一自然停在门禁');
    return { ...p, runId: first.runId };
  };

  // (a) 对照：普通 resume 放行，门禁只触发过一次
  const ctl = await paused();
  const ctlDone = await resumeRun({ root: ctl.root, repoDir: ctl.repoDir, runId: ctl.runId, graph, graphText: GATE_YAML, fake: { behaviors: {} } });
  strictEqual(ctlDone.status, 'delivered', ctlDone.why);
  const ctlEvents = eventsOf(ctl, ctl.runId);
  strictEqual(gatesFired(ctlEvents), 1);
  ok(ctlEvents.some((e) => isSpawn(e, 'testing-1')));

  // (b) 门禁两端定义未变的修订：不重复询问；旧 ready 以新实例名派发，coding 不重跑
  const kept = await paused();
  const keptDone = await resumeRun({
    root: kept.root, repoDir: kept.repoDir, runId: kept.runId, graph, graphText: GATE_YAML,
    revision: { graph: loadGraph(extraText, registry, { ctx: 'gate-extra' }), text: extraText, source: 'gate-extra.yml' },
    fake: { behaviors: {} },
  });
  strictEqual(keptDone.status, 'delivered', keptDone.why);
  const keptEvents = eventsOf(kept, kept.runId);
  strictEqual(gatesFired(keptEvents), 1, '已确认的门禁不重复触发');
  ok(keptEvents.some((e) => isSpawn(e, 'testing-2')), '旧 ready 轨以新实例名派发');
  ok(!keptEvents.some((e) => isSpawn(e, 'testing-1')), '旧修订 ready 自身不派发');
  ok(!keptEvents.some((e) => isSpawn(e, 'coding-2')), '门禁另一端定义未变不重跑');

  // (c) 门禁一端（coding）定义变化：门禁重新触发，消费者被挡住
  const changed = await paused();
  const changedDone = await resumeRun({
    root: changed.root, repoDir: changed.repoDir, runId: changed.runId, graph, graphText: GATE_YAML,
    revision: { graph: loadGraph(recodedText, registry, { ctx: 'gate-recoded' }), text: recodedText, source: 'gate-recoded.yml' },
    fake: { behaviors: {} },
  });
  strictEqual(changedDone.status, 'interrupted', changedDone.why);
  ok(changedDone.awaitingConfirm, '门禁重新触发');
  const changedEvents = eventsOf(changed, changed.runId);
  strictEqual(gatesFired(changedEvents), 2, '两端任一定义变化须重新确认');
  ok(changedEvents.some((e) => isSpawn(e, 'coding-2')), '定义变化的节点重跑');
  ok(!changedEvents.some((e) => e.type === 'spawned' && e.inst.startsWith('testing-')), '消费者仍被门禁挡住');
});

test('reopen 崩溃窗口：无失败轨时按路由回退补 run_reopened，以重开事件自己的哈希为准', async (t) => {
  const dev = loadGraph(DEV_TEXT, registry, { ctx: 'dev-flow@1.1.0' });
  const candidateText = withExtra(DEV_TEXT);
  const candidate = loadGraph(candidateText, registry, { ctx: 'dev-flow-extra' });
  const p = await setup(t);
  const behaviors = { testing: 'red-always' };
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph: dev, graphText: DEV_TEXT, task: '续命崩溃窗口', fake: { behaviors },
  });
  strictEqual(first.status, 'failed', first.why);
  const runId = first.runId;
  strictEqual(eventsOf(p, runId).filter((e) => e.type === 'routed' && e.from === 'testing').length, 2, '反馈预算耗尽即 failed');

  // 模拟 graph_revised{reopen} 已落盘、run_reopened 未落盘的崩溃窗口
  await archiveGraphVersion(p.repoDir, runId, 2, candidateText);
  logOf(p, runId).append({
    type: 'graph_revised', rev: 2, parent: 1, graph: candidate.id, path: 'r2/graph.yml',
    by: 'user', source: 'dev-flow-extra.yml', node_hashes: graphNodeHashes(candidate), prev_node_hashes: graphNodeHashes(dev),
    reopen: true,
  });
  const before = eventsOf(p, runId);
  const reject = () => resumeRun({
    ...p, runId, graph: candidate, fake: { behaviors },
    nodeParams: { nodeRuntimes: { coding: 'dsh' }, nodeEfforts: { coding: 'low' } },
  });
  await rejects(reject, /--node-effort coding=/);
  const recovered = eventsOf(p, runId);
  deepStrictEqual(recovered.slice(before.length).map(e => e.type), ['run_reopened']);
  ok(dispatchableNodes(fold(recovered), candidate, []).some(n => n.name === 'coding'));
  await rejects(reject, /--node-effort coding=/);
  deepStrictEqual(eventsOf(p, runId), recovered);
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId, graph: candidate, graphText: candidateText, fake: { behaviors },
  });
  strictEqual(result.status, 'failed', '测试仍红且预算已耗尽：诚实 failed');
  const events = eventsOf(p, runId);
  const reopened = events.flatMap((e) => (e.type === 'run_reopened' ? [e.inst] : []));
  deepStrictEqual(reopened, ['coding-4'], '补齐路由回退目标（最后一条 routed 的 goto），且只补一次');
  strictEqual(events.filter((e) => isSpawn(e, 'coding-4')).length, 1);
  ok(events.some((e) => isSpawn(e, 'testing-4')), '修复后复验');
  strictEqual(events.filter((e) => e.type === 'run_terminal').length, 2, '收敛回 failed');
});

test('修订只作用于执行图：规划段拒绝修订，候选图含构图节点拒绝修订，均零事件', async (t) => {
  const compose = loadBuiltinGraph('compose', registry);
  const composeText = readFileSync(resolveBuiltinGraphFile('compose'), 'utf8');
  const baseText = `graph: parity-base@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
  const base = loadGraph(baseText, registry, { ctx: 'parity-base' });

  const planning = await setup(t);
  const planningRun = 'planning-run';
  const planningLog = logOf(planning, planningRun);
  planningLog.append({ type: 'run_started', run: planningRun, graph: compose.id, base: planning.base, task: '规划段', fake: true });
  planningLog.append({ type: 'node_ready', node: 'compose', inst: 'compose-1', attempt: 1 });
  const beforePlanning = readFileSync(planningLog.file, 'utf8');
  await rejects(
    resumeRun({
      root: planning.root, repoDir: planning.repoDir, runId: planningRun, graph: compose,
      revision: { graph: base, text: baseText, source: 'base.yml' }, fake: { behaviors: {} },
    }),
    /规划段/,
  );
  strictEqual(readFileSync(planningLog.file, 'utf8'), beforePlanning, '拒绝不落事件');
  deepStrictEqual(await listGraphVersions(planning.repoDir, planningRun), [], '拒绝不存档');

  const explicit = await setup(t);
  const explicitRun = 'explicit-run';
  const explicitLog = logOf(explicit, explicitRun);
  explicitLog.append({ type: 'run_started', run: explicitRun, graph: base.id, base: explicit.base, task: '显式图', fake: true });
  explicitLog.append({ type: 'node_ready', node: 'first', inst: 'first-1', attempt: 1 });
  const beforeExplicit = readFileSync(explicitLog.file, 'utf8');
  await rejects(
    resumeRun({
      root: explicit.root, repoDir: explicit.repoDir, runId: explicitRun, graph: base,
      revision: { graph: compose, text: composeText, source: 'compose.yml' }, fake: { behaviors: {} },
    }),
    /构图节点/,
  );
  strictEqual(readFileSync(explicitLog.file, 'utf8'), beforeExplicit, '拒绝不落事件');
  deepStrictEqual(await listGraphVersions(explicit.repoDir, explicitRun), [], '拒绝不存档');
});
test('ADR-041：fanout 部分失败按轨续命，复验仍可能重臂全部成功轨', async t => {
  const graph = loadGraph(PARALLEL_YAML, registry, { ctx: 'parallel' });
  const behaviors = { architecture: 'arch-plan@2', coding: 'fanout-clean', testing: 'red-first' };
  const { p, runId } = await phaseUpTo(t, { graph, text: PARALLEL_YAML, behaviors, jobs: 1,
    anchor: e => e.type === 'node_ready' && e.inst === 'testing-1' });
  const log = logOf(p, runId);
  const before = log.readAll();
  const last = before.findIndex(e => e.type === 'registered' && e.inst === 'coding-i2a1');
  ok(last > 0);
  const failed = fold([...before.slice(0, last), {
    type: 'attempt_failed', inst: 'coding-i2a1', kind: 'crash', retry: false, seq: last, t: '',
  }]);
  const targets = reopenTargets(failed, graph);
  deepStrictEqual(targets.map(t => t.slot), [2]);
  const scope = (s: ReturnType<typeof fold>, retry: typeof targets) => dispatchableNodes(s, graph, retry).map(n => n.name).sort();
  deepStrictEqual(scope(failed, targets), ['coding', 'resolve', 'testing']);
  deepStrictEqual(scope(fold(before), []), ['coding', 'resolve', 'testing']);
  log.append({ type: 'routed', from: 'testing', to: 'coding', on: 'verdict:red', with: ['test-report'] });
  deepStrictEqual(scope(fold(log.readAll()), []), ['coding', 'resolve', 'testing']);
});
