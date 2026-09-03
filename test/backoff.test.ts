import { join } from 'node:path';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, retryBackoffMs, BACKOFF_CAP_MS } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { fold, type FoldState } from '../src/events/fold.ts';
import type { InstState } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';

/**
 * v4 M14 重试退避（roadmap T14.3，ADR-009 决策 7）：同 kind 连续失败的重试延迟派发
 * （30s 起翻倍封顶 5min），contract 确定性失败不退避；推导源全在既有事件
 * （attempt_failed 的 kind 与时刻），零新增持久字段。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

/** 单节点可重试图：crash/contract 各一轮额度 */
const GRAPH = `
graph: backoff@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
retry:
  requirement: { max: 1, on: [crash, contract] }
`;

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

function tOf(events: Envelope[], type: string, inst: string): number {
  const ev = events.find((e) => e.type === type && 'inst' in e && e.inst === inst);
  return ev ? new Date(ev.t).getTime() : 0;
}

test('backoff: 同 kind 连续失败重试延迟派发（crash 退避生效）→ 收敛 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(GRAPH, registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '退避生效',
    fake: { behaviors: { requirement: 'crash-first' } },
    backoffBaseMs: 400,
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const failAt = tOf(events, 'attempt_failed', 'requirement-1');
  const retrySpawnAt = tOf(events, 'spawned', 'requirement-2');
  ok(retrySpawnAt - failAt >= 380, `重试派发应晚于退避基值（实际间隔 ${retrySpawnAt - failAt}ms）`);
  ok(events.some((e) => e.type === 'attempt_failed' && 'inst' in e && e.inst === 'requirement-1' && e.kind === 'crash'));
});

test('backoff: contract 失败不退避（确定性失败立即重试）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadGraph(GRAPH, registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: 'contract 不退避',
    fake: { behaviors: { requirement: 'contract-missing' } },
    backoffBaseMs: 60_000, // 一分钟基值下若误退避，重试必然超时可见
  });
  // contract-missing 恒败：max=1 耗尽 → run failed（诚实地板）——但第二次尝试必须立即派发
  strictEqual(result.status, 'failed');
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  ok(events.some((e) => e.type === 'spawned' && 'inst' in e && e.inst === 'requirement-2'), 'contract 重试立即派发');
  const failAt = tOf(events, 'attempt_failed', 'requirement-1');
  const retrySpawnAt = tOf(events, 'spawned', 'requirement-2');
  ok(retrySpawnAt - failAt < 30_000, `间隔应远小于退避基值（实际 ${retrySpawnAt - failAt}ms）`);
});

/** 手造 InstState 桶（unit 层验证公式：翻倍/封顶/断链/contract） */
function mkInst(over: Partial<InstState> & { node: string; attempt: number; phase: InstState['phase'] }): InstState {
  return { readySeq: 0, ...over } as InstState;
}

test('backoff unit: 翻倍/封顶/成功断链/contract 零退避', () => {
  const base = 30_000;
  const at = '2026-09-03T00:00:00Z';
  const state: FoldState = {
    run: null,
    insts: new Map<string, InstState>([
      ['requirement-1', mkInst({ node: 'requirement', attempt: 1, phase: 'failed', failedKind: 'crash', failedAt: at })],
      ['requirement-2', mkInst({ node: 'requirement', attempt: 2, phase: 'failed', failedKind: 'crash', failedAt: at })],
      ['requirement-3', mkInst({ node: 'requirement', attempt: 3, phase: 'ready' })],
    ]),
    orphans: [],
    registrations: new Map(),
    routes: [],
    gates: [],
    nodeFacts: new Map(),
    terminal: null,
  };
  const anchor = Date.parse(at);
  strictEqual(retryBackoffMs(state, { node: 'requirement', attempt: 3 }, base), anchor + 60_000, '连续 2 次 crash ⇒ base×2');
  state.insts.set('requirement-2', mkInst({ node: 'requirement', attempt: 2, phase: 'succeeded' }));
  strictEqual(retryBackoffMs(state, { node: 'requirement', attempt: 3 }, base), 0, '中间夹成功（红重臂形态）⇒ 断链零退避');
  state.insts.set('requirement-2', mkInst({ node: 'requirement', attempt: 2, phase: 'failed', failedKind: 'contract', failedAt: at }));
  strictEqual(retryBackoffMs(state, { node: 'requirement', attempt: 3 }, base), 0, 'contract 不退避');
  // 封顶：6 连 crash ⇒ base×2^5 超上限
  const big: FoldState = {
    run: null,
    insts: new Map<string, InstState>(),
    orphans: [],
    registrations: new Map(),
    routes: [],
    gates: [],
    nodeFacts: new Map(),
    terminal: null,
  };
  for (let i = 1; i <= 6; i++) {
    big.insts.set(`requirement-${i}`, mkInst({ node: 'requirement', attempt: i, phase: 'failed', failedKind: 'timeout', failedAt: at }));
  }
  big.insts.set('coder-7', mkInst({ node: 'requirement', attempt: 7, phase: 'ready' }));
  strictEqual(retryBackoffMs(big, { node: 'requirement', attempt: 7 }, base), anchor + BACKOFF_CAP_MS, '翻倍封顶 5min');
  strictEqual(retryBackoffMs(big, { node: 'requirement', attempt: 1 }, base), 0, '首次派发零退避');
});
