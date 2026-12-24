import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph, type FrozenGraph } from '../src/graph/loader.ts';
import { graphNodeHashes, graphPlanHash } from '../src/graph/revision.ts';
import {
  archiveGraphVersion,
  discardUnacceptedGraphVersion,
  listGraphVersions,
  readGraphVersion,
  readGraphVersionText,
} from '../src/repo/graphs.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import type { Envelope } from '../src/events/types.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { currentRevision, nextAttempt, relevantRoutes } from '../src/scheduler/revision.ts';
import { conflictFired, exitHolds, isAbandoned, routeFiredCount, verdictRouteOf } from '../src/scheduler/routing.ts';
import { runGraphText } from '../src/report/verdicts.ts';
import { loadV2Graph, makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';

stubDshOnPath();

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

const BASE = `graph: revision-fixture@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  second: { preset: coder@1.x, consumes: [spec], produces: [patch] }
edges:
  - { from: first, to: second }
`;

const graphOf = (text: string): FrozenGraph => loadGraph(text, registry);
const logOf = (root: string, runId: string): EventLog => new EventLog(join(root, 'events', `${runId}.jsonl`));
const eventsOf = (root: string, runId: string): Envelope[] => logOf(root, runId).readAll();
const spawnedOf = (events: readonly Envelope[], inst: string): number =>
  events.filter((e) => e.type === 'spawned' && e.inst === inst).length;

interface Proj {
  root: string;
  repoDir: string;
  base: string;
  home: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# revision test\n' });
  const home = join(root, 'home');
  const p = await initProject({ home, source: { kind: 'local', path: src } });
  mkdirSync(join(p.root, 'events'), { recursive: true });
  return { root: p.root, repoDir: p.repoDir, base: p.base!, home };
}

test('revision hash: 元数据与集合顺序不改变语义，定义变化沿数据上游传播', () => {
  const chain = `graph: hash-chain@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  second: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  third: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  isolated: { preset: req-analyst@1.x, produces: [spec] }
edges:
  - { from: first, to: second }
  - { from: [first, second], to: third }
`;
  const g = graphOf(chain);
  const before = graphNodeHashes(g);
  const metadata = chain
    .replace('hash-chain@1.0.0', 'hash-chain@2.0.0')
    .replace('edges:\n  - { from: first, to: second }\n  - { from: [first, second], to: third }', 'edges:\n  - { from: [second, first], to: third }\n  - { from: first, to: second }');
  const same = graphOf(metadata);
  strictEqual(graphPlanHash(g), graphPlanHash(same), '图版本、边顺序与 from 成员顺序不属于执行语义');
  deepStrictEqual(graphNodeHashes(g), graphNodeHashes(same));
  const changed = graphOf(chain.replace('edges:\n', 'retry:\n  first: { max: 1, on: [timeout] }\nedges:\n'));
  const after = graphNodeHashes(changed);
  ok(before.first! !== after.first!, '节点定义变化');
  ok(before.second! !== after.second!, '直接下游重跑');
  ok(before.third! !== after.third!, '变化继续传播');
  strictEqual(before.isolated, after.isolated, '无关节点复用');
  ok(graphPlanHash(g) !== graphPlanHash(changed));
});

test('graph archive: 已接受版本不可覆盖，未接受孤儿版本可回收且历史可回读', async (t) => {
  const p = await setup(t);
  const r1 = await archiveGraphVersion(p.repoDir, 'archive-run', 1, BASE);
  const same = await archiveGraphVersion(p.repoDir, 'archive-run', 1, BASE);
  strictEqual(same.commit, r1.commit);
  await rejects(
    archiveGraphVersion(p.repoDir, 'archive-run', 1, `${BASE}# different\n`),
    /different content.*refusing to overwrite/,
  );
  const changed = BASE.replace('revision-fixture@1.0.0', 'revision-fixture@2.0.0');
  await archiveGraphVersion(p.repoDir, 'archive-run', 2, changed);
  await discardUnacceptedGraphVersion(p.repoDir, 'archive-run', 2);
  const replacement = `${BASE}# replacement\n`;
  await archiveGraphVersion(p.repoDir, 'archive-run', 2, replacement);
  deepStrictEqual((await listGraphVersions(p.repoDir, 'archive-run')).map((v) => v.rev), [1, 2]);
  strictEqual((await readGraphVersionText(p.repoDir, 'archive-run', 1))?.text, BASE);
  strictEqual((await readGraphVersionText(p.repoDir, 'archive-run', 2))?.text, replacement);
  strictEqual((await readGraphVersion(p.repoDir, 'archive-run', registry, 1))?.graph.id, 'revision-fixture@1.0.0');

  // archive 已写、graph_revised 未落的公共恢复路径：候选变化时回收孤儿并重用修订号。
  const runId = 'archive-run';
  const log = logOf(p.root, runId);
  log.append({ type: 'run_started', run: runId, graph: graphOf(BASE).id, base: p.base, task: '存档崩溃恢复', fake: true });
  const candidateText = BASE.replace('edges:\n', '  extra: { preset: req-analyst@1.x, produces: [spec] }\nedges:\n');
  const signal = new AbortController();
  signal.abort();
  const recovered = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId, graph: graphOf(BASE), graphText: BASE, signal: signal.signal,
    revision: { graph: graphOf(candidateText), text: candidateText, source: 'recovered.yml' }, fake: { behaviors: {} },
  });
  strictEqual(recovered.status, 'interrupted');
  strictEqual(eventsOf(p.root, runId).filter((e) => e.type === 'graph_revised').length, 1);
  deepStrictEqual((await listGraphVersions(p.repoDir, runId)).map((v) => v.rev), [1, 2]);
  strictEqual((await readGraphVersionText(p.repoDir, runId, 1))?.text, BASE);
  strictEqual((await readGraphVersionText(p.repoDir, runId, 2))?.text, candidateText);
});

test('resume --graph: 收敛致 failed 须 --retry；兼容成功节点复用，新增节点与兼容失败轨继续执行', async (t) => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE, task: '兼容复用',
    nodeTimes: { second: 5 },
    fake: { behaviors: {} }, signal: ac.signal, onSpawned: (info) => {
      if (info.inst === 'second-1') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');
  const candidateText = BASE.replace('edges:\n', '  extra: { preset: req-analyst@1.x, produces: [spec] }\nedges:\n');
  const revision = { graph: graphOf(candidateText), text: candidateText, source: 'candidate.yml' };
  // 在途实例按 crash 收敛且无重试可走 ⇒ run 转为 failed ⇒ 修订必须显式 --retry（收敛事实保留）
  const before = readFileSync(logOf(p.root, first.runId).file, 'utf8');
  await rejects(
    resumeRun({ root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE, revision, fake: { behaviors: {} } }),
    /转为 failed.*--retry/,
  );
  const converged = eventsOf(p.root, first.runId);
  ok(converged.some((e) => e.type === 'attempt_failed' && e.inst === 'second-1' && e.retry === false), '收敛事件保留');
  strictEqual(converged.filter((e) => e.type === 'graph_revised').length, 0, '本次修订未被接受');
  deepStrictEqual(await listGraphVersions(p.repoDir, first.runId).then((v) => v.map((x) => x.rev)), [1], '零新存档');
  ok(readFileSync(logOf(p.root, first.runId).file, 'utf8').length > before.length);

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE, revision,
    retry: true, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p.root, first.runId);
  const state = fold(events);
  strictEqual(currentRevision(state), 2);
  ok(events.some((e) => e.type === 'graph_revised' && e.reopen === true), 'failed run 的修订带 reopen');
  ok(events.some((e) => e.type === 'run_reopened' && e.inst === 'second-2'), '兼容失败轨是续命目标');
  strictEqual(events.filter((e) => e.type === 'graph_revised').length, 1);
  strictEqual(spawnedOf(events, 'first-1'), 1, '兼容成功节点不重跑');
  ok(state.insts.has('second-2'), '兼容失败轨获得新尝试');
  ok(state.insts.has('extra-1'), '新增节点执行');
  deepStrictEqual((await listGraphVersions(p.repoDir, first.runId)).map((v) => v.rev), [1, 2]);
  strictEqual((await readGraphVersionText(p.repoDir, first.runId, 1))?.text, BASE);
  strictEqual((await readGraphVersionText(p.repoDir, first.runId, 2))?.text, candidateText);
  const history = await runGraphText({
    repoDir: p.repoDir, runId: first.runId, events, home: p.home, rev: 1,
  });
  strictEqual(history?.text, BASE);
  strictEqual(history?.source, 'archive');
});

test('resume --graph: 上游定义变化使已成功的上游与下游按新语义重跑', async (t) => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE, task: '上游传播',
    nodeTimes: { second: 5 },
    fake: { behaviors: {} }, signal: ac.signal, onSpawned: (info) => {
      if (info.inst === 'second-1') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');
  const candidateText = BASE.replace('edges:\n', 'retry:\n  first: { max: 1, on: [timeout] }\nedges:\n');
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE,
    revision: { graph: graphOf(candidateText), text: candidateText, source: 'candidate.yml' },
    retry: true, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p.root, first.runId);
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'first-2'), '上游成功结果因定义变化而重跑');
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'second-2'), '下游因上游语义变化而重跑');
  ok(!events.some((e) => e.type === 'run_reopened' && e.inst === 'second-2'), '不兼容旧失败不走旧定义续命');
});

test('resume --graph: 同执行语义提交零修订事件，failed run 仍按普通续命执行', async (t) => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE, task: '同义图',
    nodeTimes: { second: 5 },
    fake: { behaviors: { second: 'timeout' } },
  });
  strictEqual(first.status, 'failed');
  const sameText = BASE
    .replace('revision-fixture@1.0.0', 'same-plan@9.9.9')
    .replace('edges:\n  - { from: first, to: second }', 'edges:\n  - { from: first, to: second }  # 顺序不变');
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE, retry: true,
    revision: { graph: graphOf(sameText), text: sameText, source: 'same.yml' },
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p.root, first.runId);
  strictEqual(events.filter((e) => e.type === 'graph_revised').length, 0);
  deepStrictEqual((await listGraphVersions(p.repoDir, first.runId)).map((v) => v.rev), [1]);
  ok(events.some((e) => e.type === 'run_reopened' && e.inst === 'second-2'));
});

test('resume --graph: failed 必须带 --retry，新定义下从新尝试继续', async (t) => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE, task: '失败守卫',
    nodeTimes: { second: 5 },
    fake: { behaviors: { second: 'timeout' } },
  });
  strictEqual(first.status, 'failed');
  const before = readFileSync(logOf(p.root, first.runId).file, 'utf8');
  const candidateText = BASE.replace('edges:\n', 'retry:\n  second: { max: 1, on: [timeout] }\nedges:\n');
  const revision = { graph: graphOf(candidateText), text: candidateText, source: 'candidate.yml' };
  await rejects(
    resumeRun({ root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE, revision, fake: { behaviors: {} } }),
    /failed.*--retry/,
  );
  strictEqual(readFileSync(logOf(p.root, first.runId).file, 'utf8'), before, '缺 --retry 时不落事件');
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE, revision,
    retry: true, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  ok(eventsOf(p.root, first.runId).some((e) => e.type === 'graph_revised' && e.rev === 2));
});

test('resume --graph: 移除原失败节点后无旧续命目标，新图独立收敛', async (t) => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: BASE, task: '移除失败节点',
    nodeTimes: { second: 5 },
    fake: { behaviors: { second: 'timeout' } },
  });
  strictEqual(first.status, 'failed');
  const candidateText = `graph: without-failed@1.0.0
nodes:
  replacement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: BASE, retry: true,
    revision: { graph: graphOf(candidateText), text: candidateText, source: 'replacement.yml' },
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p.root, first.runId);
  ok(!events.some((e) => e.type === 'run_reopened'), '被移除节点不产生续命目标');
  ok(!events.some((e) => e.type === 'spawned' && e.inst === 'second-2'));
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'replacement-1'));
});

test('resume --graph: 旧 ready/running 不进入新修订，孤儿先按旧图收敛，收敛致 failed 的修订须 --retry', async (t) => {
  const p = await setup(t);
  const initialText = `graph: old-active@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  parked: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
  const candidateText = `graph: new-active@1.0.0
nodes:
  replacement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
  const graph = graphOf(initialText);
  const runId = 'old-active-run';
  const log = logOf(p.root, runId);
  log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: '旧活动实例', fake: true });
  log.append({ type: 'node_ready', node: 'parked', inst: 'parked-1', attempt: 1 });
  log.append({ type: 'node_ready', node: 'first', inst: 'first-1', attempt: 1 });
  log.append({
    type: 'worktree_added', inst: 'first-1', path: join(p.root, 'worktrees', `${runId}-first-1`),
    branch: `run/${runId}/first-1`,
  });
  log.append({ type: 'spawned', inst: 'first-1', pid: 4_000_000, job_sha: 'old' });
  const revision = { graph: graphOf(candidateText), text: candidateText, source: 'replacement.yml' };
  await rejects(
    resumeRun({ root: p.root, repoDir: p.repoDir, runId, graph, graphText: initialText, revision, fake: { behaviors: {} } }),
    /转为 failed.*--retry/,
  );
  const converged = eventsOf(p.root, runId);
  ok(converged.some((e) => e.type === 'attempt_failed' && e.inst === 'first-1'), '孤儿先按旧图收敛（事实保留）');
  ok(converged.some((e) => e.type === 'run_terminal' && e.status === 'failed'));
  strictEqual(converged.filter((e) => e.type === 'graph_revised').length, 0, '收敛致 failed 的修订未被接受：零修订事件');
  deepStrictEqual(await listGraphVersions(p.repoDir, runId), [], '零存档');
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId, graph, graphText: initialText, revision,
    retry: true, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p.root, runId);
  const revisedAt = events.findIndex((e) => e.type === 'graph_revised');
  ok(revisedAt > events.findIndex((e) => e.type === 'attempt_failed' && e.inst === 'first-1'), '先收敛旧 running');
  const revised = events[revisedAt]!;
  ok(revised.type === 'graph_revised' && revised.reopen === true, 'failed run 的修订带 reopen');
  strictEqual(spawnedOf(events, 'parked-1'), 0, '旧 ready 永不派发');
  deepStrictEqual(
    events.slice(revisedAt + 1).filter((e) => e.type === 'spawned').map((e) => e.inst),
    ['replacement-1'],
  );
});

test('resume --graph: 自动重试预算跨修订累计，不因改图重置', async (t) => {
  const p = await setup(t);
  const initialText = BASE.replace('edges:\n', 'retry:\n  second: { max: 1, on: [timeout] }\nedges:\n');
  const graph = graphOf(initialText);
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, graphText: initialText, task: '预算累计',
    nodeTimes: { second: 5 },
    fake: { behaviors: { second: 'timeout' } },
  });
  strictEqual(first.status, 'failed');
  ok(eventsOf(p.root, first.runId).some((e) => e.type === 'spawned' && e.inst === 'second-2'), '初始自动重试一次');
  const candidateText = initialText.replace('retry:\n', '  extra: { preset: req-analyst@1.x, produces: [spec] }\nretry:\n');
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, graphText: initialText, retry: true,
    revision: { graph: graphOf(candidateText), text: candidateText, source: 'candidate.yml' },
    fake: { behaviors: { second: 'timeout' } },
  });
  strictEqual(result.status, 'failed');
  const events = eventsOf(p.root, first.runId);
  strictEqual(spawnedOf(events, 'second-3'), 1, '人工续命只追加一次');
  strictEqual(spawnedOf(events, 'second-4'), 0, '旧修订已耗尽的自动重试不因改图复活');
});

test('revision routing: 旧 verdict/放弃/conflict/路由重臂隔离，路由预算累计', () => {
  const dev = loadV2Graph(registry);
  const testing = dev.nodes.find((n) => n.name === 'testing')!;
  const verdictRoute = verdictRouteOf(dev, testing)!;
  const conflictRoute = {
    scope: { kind: 'edge' as const, from: 'coding', to: 'testing' },
    on: { kind: 'conflict' as const, raw: 'conflict' },
    goto: 'resolver',
    with: [],
  };
  const raw: Envelope[] = [
    { type: 'run_started', run: 'routes', graph: dev.id, base: 'b', task: '路由' },
    { type: 'node_ready', node: 'coding', inst: 'coding-1', attempt: 1 },
    { type: 'contract_checked', inst: 'coding-1', ok: true, verdict: 'red' },
    { type: 'registered', inst: 'coding-1', commit: 'c1', blobs: [] },
    { type: 'routed', from: 'coding', to: 'resolver', on: 'conflict', with: [] },
    { type: 'routed', from: 'testing', to: 'coding', on: 'exhausted', with: [] },
    { type: 'routed', from: 'testing', to: 'coding', on: verdictRoute.on.raw, with: [] },
  ].map((e, i) => ({ ...e, seq: i, t: '2026-12-23T00:00:00Z' }) as Envelope);
  const revised: Envelope = {
    type: 'graph_revised', seq: raw.length, t: '2026-12-23T00:00:00Z', rev: 2, parent: 1,
    graph: 'dev-flow@1.1.0', path: 'r2/graph.yml', by: 'user', source: 'dev-flow.yml',
    node_hashes: { coding: 'new', testing: 'new' }, prev_node_hashes: { coding: 'old', testing: 'old' },
  };
  const state = fold([...raw, revised]);
  strictEqual(exitHolds(state, ['coding'], 'verdict:red', { coding: 'new' }), false, '旧 verdict 不污染新定义');
  strictEqual(isAbandoned(state, 'coding'), false, '旧升级放弃不污染新修订');
  strictEqual(conflictFired(state, conflictRoute), false, '旧 conflict 不阻塞新修订');
  strictEqual(routeFiredCount(state, verdictRoute, 'testing'), 1, '修订前消耗仍计数');
  const current: Envelope = {
    type: 'routed', seq: raw.length + 1, t: '2026-12-23T00:00:01Z', from: 'testing', to: 'coding',
    on: verdictRoute.on.raw, with: [],
  };
  const next = fold([...raw, revised, current]);
  strictEqual(routeFiredCount(next, verdictRoute, 'testing'), 2, '路由预算跨修订累计');
  strictEqual(relevantRoutes(next).length, 1, '缺当前哈希时只认当前修订路由');
  strictEqual(relevantRoutes(next, { coding: 'old', testing: 'old' }).length, 4, '触发端定义未变：旧修订路由全部延续');
  strictEqual(relevantRoutes(next, { coding: 'old', testing: 'new' }).length, 2, 'testing 定义已变：其触发的旧路由隔离，coding 触发的 conflict 延续');
  strictEqual(relevantRoutes(next, { coding: 'new', testing: 'old' }).length, 3, 'goto 定义变化不抹掉 testing 触发的已触发义务');
  strictEqual(isAbandoned(state, 'testing', { coding: 'old', testing: 'new' }), false, '升级路由触发端定义已变 ⇒ 旧放弃隔离');
  strictEqual(isAbandoned(state, 'testing', { coding: 'new', testing: 'old' }), true, '升级路由触发端定义未变 ⇒ 放弃延续');
  strictEqual(conflictFired(state, conflictRoute, { coding: 'old', testing: 'new' }), true, 'conflict 触发端定义未变 ⇒ 已触发事实延续');
  strictEqual(conflictFired(state, conflictRoute, { coding: 'new', testing: 'old' }), false, 'conflict 触发端定义已变 ⇒ 隔离');
  strictEqual(conflictFired(next, conflictRoute), false);

  const reverted = fold([
    ...raw,
    revised,
    { type: 'node_ready', node: 'coding', inst: 'coding-2', attempt: 2 },
    { type: 'contract_checked', inst: 'coding-2', ok: true, verdict: 'green' },
    { type: 'registered', inst: 'coding-2', commit: 'c2', blobs: [] },
    { type: 'graph_revised', rev: 3, parent: 2, graph: 'dev-flow@1.1.0', path: 'r3/graph.yml', by: 'user', source: 'dev-flow.yml', node_hashes: { coding: 'old' }, prev_node_hashes: { coding: 'new' } },
  ].map((e, i) => ({ ...e, seq: raw.length + i, t: '2026-12-23T00:00:00Z' }) as Envelope));
  strictEqual(exitHolds(reverted, ['coding'], 'verdict:red', { coding: 'old' }), true, '修订回退时复用较旧但仍兼容的成功结论，不被较新不兼容实例遮蔽');
});

test('revision naming 与失败重开：attempt 避开全部历史名，崩溃窗口只补缺少的 run_reopened', async (t) => {
  const p = await setup(t);
  const initialText = `graph: crash-window@1.0.0
nodes:
  first: { preset: req-analyst@1.x, produces: [spec] }
  second: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;
  const candidateText = initialText.replace('edges: []\n', '  third: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n');
  const initial = graphOf(initialText);
  const candidate = graphOf(candidateText);
  const runId = 'crash-window-run';
  const log = logOf(p.root, runId);
  log.append({ type: 'run_started', run: runId, graph: initial.id, base: p.base, task: '崩溃窗口', fake: true });
  for (const node of ['first', 'second']) {
    const inst = `${node}-1`;
    log.append({ type: 'node_ready', node, inst, attempt: 1 });
    log.append({ type: 'attempt_failed', inst, kind: 'contract', retry: false, detail: 'seed' });
  }
  log.append({ type: 'run_terminal', status: 'failed', why: 'seed' });
  await archiveGraphVersion(p.repoDir, runId, 1, initialText);
  await archiveGraphVersion(p.repoDir, runId, 2, candidateText);
  const hashes = graphNodeHashes(candidate);
  log.append({
    type: 'graph_revised', rev: 2, parent: 1, graph: candidate.id, path: 'r2/graph.yml',
    by: 'user', source: 'candidate.yml', node_hashes: hashes, prev_node_hashes: graphNodeHashes(initial),
    reopen: true,
  });
  log.append({ type: 'run_reopened', by: 'user', node: 'first', attempt: 2, inst: 'first-2' });
  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId, graph: candidate, graphText: candidateText,
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = eventsOf(p.root, runId);
  deepStrictEqual(
    events.filter((e) => e.type === 'run_reopened').map((e) => e.inst),
    ['first-2', 'second-2'],
    '已有目标不重复，只补缺少目标',
  );
  strictEqual(spawnedOf(events, 'first-2'), 1);
  strictEqual(spawnedOf(events, 'second-2'), 1);
  const naming = fold([
    { type: 'run_started', run: 'names', graph: 'g', base: 'b', seq: 0, t: '2026-12-23T00:00:00Z' },
    { type: 'node_ready', node: 'first', inst: 'first-7', attempt: 7, seq: 1, t: '2026-12-23T00:00:00Z' },
    { type: 'node_ready', node: 'other', inst: 'first-8', attempt: 1, seq: 2, t: '2026-12-23T00:00:00Z' },
  ] as Envelope[]);
  deepStrictEqual(nextAttempt(naming, 'first'), { attempt: 9, inst: 'first-9' }, '历史实例名全 run 去重');
});

test('resume --graph: delivered 与 aborted 拒绝修订且事件零变化', async (t) => {
  const p = await setup(t);
  const graph = graphOf(BASE);
  const candidateText = BASE.replace('edges:\n', '  extra: { preset: req-analyst@1.x, produces: [spec] }\nedges:\n');
  for (const status of ['delivered', 'aborted'] as const) {
    const runId = `terminal-${status}`;
    const log = logOf(p.root, runId);
    log.append({ type: 'run_started', run: runId, graph: graph.id, base: p.base, task: status });
    log.append({ type: 'run_terminal', status, why: 'seed' });
    const before = readFileSync(log.file, 'utf8');
    await rejects(
      resumeRun({
        root: p.root, repoDir: p.repoDir, runId, graph, graphText: BASE,
        revision: { graph: graphOf(candidateText), text: candidateText, source: 'candidate.yml' },
        fake: { behaviors: {} },
      }),
      new RegExp(status),
    );
    strictEqual(readFileSync(log.file, 'utf8'), before);
    deepStrictEqual(await listGraphVersions(p.repoDir, runId), []);
  }
});
