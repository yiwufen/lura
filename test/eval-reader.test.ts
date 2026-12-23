/**
 * 评估器读面的钉子（ADR-028）：golden 日志逐位复现 M31 文档数；
 * invalid 规则逐条可触发。纪律：reader 每新读一个字段，同步在这里加一条 golden 断言。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bill,
  emptyUsage,
  EVENT_TYPES,
  failedByProcess,
  foldEvents,
  lastProcessFailure,
  lastVerifier,
  parseMainline,
  readEventLog,
  verifierRounds,
  wallSeconds,
} from '../eval/reader.ts';

const GOLDEN = join(import.meta.dirname, '..', 'eval', 'fixtures', 'golden', 'm31-rmw4ddp9yncyx.jsonl');

test('eval reader: golden 日志逐位复现 M31 文档数——713.8s / 879,591 / delivered / 回环 0', () => {
  const f = readEventLog(GOLDEN);
  assert.deepEqual(f.invalid, []);
  assert.equal(f.runId, 'rmw4ddp9yncyx');
  assert.equal(f.graph, 'code-loop-pilot@1.0.0');
  assert.equal(f.base, '6b162764916fef79d2d6de91edf901f519531765');
  assert.equal(f.task?.length, 179);
  assert.equal(f.fake, false);
  assert.equal(f.status, 'delivered');
  assert.equal(f.nonterminal, false);
  assert.equal(f.why, '图 code-loop-pilot@1.0.0 全部 3 个节点成功交付');
  assert.equal(f.mainlineRef, 'refs/heads/run/rmw4ddp9yncyx/mainline');
  assert.equal(f.mainlineSha, '7f36b92aad8466856db7ac016ad0ebd38aeb3391');
  assert.equal(wallSeconds(f), 82.381 + 392.746 + 238.709);
  assert.equal(f.redLoops, 0);
  assert.equal(f.enhanced, true);
  assert.deepEqual(
    f.nodes.map((n) => [n.inst, n.node, n.attempts, n.exitCode, n.exitReason, n.registered, n.verdict, n.enhanced]),
    [
      ['requirement-1', 'requirement', 1, 0, 'completed', true, null, true],
      ['dev-1', 'dev', 1, 0, 'completed', true, null, true],
      ['verify-1', 'verify', 1, 0, 'completed', true, 'green', true],
    ],
  );
  assert.equal(lastVerifier(f)?.inst, 'verify-1');
  assert.equal(f.failures.length, 0);
  assert.equal(failedByProcess(f), false);
});

test('eval reader: 用量是每 inst 的累计量表——按 inst 取末值，不逐条求和', () => {
  const f = readEventLog(GOLDEN);
  assert.deepEqual(f.tokens?.raw, { uncachedInputTokens: 68069, outputTokens: 12546, cacheWriteTokens: 0, cacheReadTokens: 798976 });
  assert.equal(f.tokens?.total, 879591);
  assert.deepEqual(f.nodes.find((n) => n.inst === 'dev-1')?.usage, {
    uncachedInputTokens: 26319,
    outputTokens: 5714,
    cacheWriteTokens: 0,
    cacheReadTokens: 574016,
  });
  // 逐条求和的错读形态：55 条事件的四键原始和，与文档数差一个数量级以上
  const lines = readFileSync(GOLDEN, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { type: string; tokens?: Record<string, number> });
  const naive = lines
    .filter((e) => e.type === 'node_usage')
    .reduce((sum, e) => sum + Object.values(e.tokens ?? {}).reduce((a, b) => a + b, 0), 0);
  assert.equal(naive, 10859313);
  assert.ok(naive > 12 * f.tokens!.total);
});

test('eval reader: bill 四桶原样相加（ADR-017 修订一）——缓存读全价', () => {
  const u = emptyUsage();
  u.uncachedInputTokens = 1000;
  u.outputTokens = 100;
  u.cacheWriteTokens = 50;
  u.cacheReadTokens = 10000;
  assert.equal(bill(u), 1000 + 100 + 50 + 10000);
});

test('eval reader: 事件类型闭集 20 类，与产品冻结清单同长', () => {
  assert.equal(EVENT_TYPES.length, 20);
  assert.equal(new Set(EVENT_TYPES).size, 20);
});

test('eval reader: run_reopened 清终态回未终态，续命后的新终态为准（ADR-034）', () => {
  const started = JSON.stringify({ seq: 0, type: 'run_started', run: 'r1', graph: 'g@1', base: 'b', fake: true });
  const failed = JSON.stringify({ seq: 5, type: 'run_terminal', status: 'failed', why: '重试耗尽' });
  const reopened = JSON.stringify({ seq: 6, type: 'run_reopened', by: 'user', inst: 'dev-3', node: 'dev', attempt: 3 });
  const half = foldEvents([started, failed, reopened]);
  assert.deepEqual(half.invalid, []);
  assert.equal(half.nonterminal, true);
  assert.equal(half.status, null);
  assert.equal(half.why, null);
  assert.equal(half.reopened, 1);
  assert.equal(half.nodes.find((n) => n.inst === 'dev-3')?.node, 'dev');
  const done = foldEvents([started, failed, reopened, JSON.stringify({ seq: 9, type: 'run_terminal', status: 'delivered', why: 'ok' })]);
  assert.equal(done.status, 'delivered');
  assert.equal(done.nonterminal, false);
  assert.equal(done.reopened, 1);
});


test('eval reader: graph_revised 推进当前修订，实例保留所属版本，reopen 清旧终态', () => {
  const started = JSON.stringify({ seq: 0, type: 'run_started', run: 'r2', graph: 'g@1', base: 'b', fake: true });
  const ready = JSON.stringify({ seq: 1, type: 'node_ready', node: 'dev', inst: 'dev-1', attempt: 1 });
  const failed = JSON.stringify({ seq: 2, type: 'run_terminal', status: 'failed', why: '失败' });
  const revised = JSON.stringify({
    seq: 3, type: 'graph_revised', rev: 2, parent: 1, graph: 'g@2', path: 'r2/graph.yml',
    by: 'user', source: 'g@2.yml', node_hashes: { dev: 'new' }, prev_node_hashes: { dev: 'old' }, reopen: true,
  });
  const reopened = JSON.stringify({ seq: 4, type: 'run_reopened', by: 'user', inst: 'dev-2', node: 'dev', attempt: 2 });
  const f = foldEvents([started, ready, failed, revised, reopened]);
  assert.deepEqual(f.invalid, []);
  assert.equal(f.graph, 'g@2');
  assert.equal(f.graphRev, 2);
  assert.equal(f.graphRevisions, 1);
  assert.equal(f.status, null);
  assert.deepEqual(f.nodes.map((n) => [n.inst, n.rev]), [['dev-1', 1], ['dev-2', 2]]);
  const bad = foldEvents([started, JSON.stringify({ seq: 1, type: 'graph_revised', rev: 3, parent: 2, graph: 'g@3', path: 'r3/graph.yml', by: 'user', source: 'x', node_hashes: {}, prev_node_hashes: {} })]);
  assert.ok(bad.invalid.some((x) => x.includes('修订序非法')));
});
test('eval reader: 未知事件类型 → invalid，且不被消费', () => {
  const f = foldEvents([
    JSON.stringify({ seq: 0, type: 'run_started', run: 'r1', graph: 'g@1', base: 'b', fake: true }),
    JSON.stringify({ seq: 1, type: 'teleported', inst: 'dev-1' }),
  ]);
  assert.deepEqual(f.invalid, ['unknown event type: teleported']);
  assert.equal(f.nodes.length, 0);
});

test('eval reader: 坏行、缺 type、缺 inst、缺 run_started、终态不在闭集 → invalid', () => {
  const f = foldEvents(['{not json', JSON.stringify({ seq: 1 }), JSON.stringify({ seq: 2, type: 'node_ready', node: 'dev' }), '{}']);
  assert.equal(f.invalid.filter((r) => r === 'malformed event line').length, 1);
  assert.ok(f.invalid.includes('event without type'));
  assert.ok(f.invalid.includes('inst-keyed event without inst'));
  assert.ok(f.invalid.includes('missing run_started'));
  const g = foldEvents([
    JSON.stringify({ seq: 0, type: 'run_started', run: 'r1' }),
    JSON.stringify({ seq: 1, type: 'run_terminal', status: 'paused' }),
  ]);
  assert.ok(g.invalid.includes('run_terminal.status 不在闭集: paused'));
});

test('eval reader: 累计用量回落与非法读数 → invalid', () => {
  const base = JSON.stringify({ seq: 0, type: 'run_started', run: 'r1' });
  const down = foldEvents([
    base,
    JSON.stringify({ seq: 1, type: 'node_usage', inst: 'dev-1', turn: 1, tokens: { outputTokens: 50 } }),
    JSON.stringify({ seq: 2, type: 'node_usage', inst: 'dev-1', turn: 2, tokens: { outputTokens: 20 } }),
  ]);
  assert.deepEqual(down.invalid, ['node_usage(dev-1): 累计用量回落']);
  const bad = foldEvents([base, JSON.stringify({ seq: 1, type: 'node_usage', inst: 'dev-1', turn: 1, tokens: { outputTokens: -1 } })]);
  assert.deepEqual(bad.invalid, ['node_usage(dev-1): tokens.outputTokens 不是非负数']);
  const notObject = foldEvents([base, JSON.stringify({ seq: 1, type: 'node_usage', inst: 'dev-1', turn: 1, tokens: 5 })]);
  assert.deepEqual(notObject.invalid, ['node_usage(dev-1): node_usage.tokens 不是对象']);
});

test('eval reader: parseMainline 只认 run 命名空间下的 mainline 引用', () => {
  assert.deepEqual(parseMainline('refs/heads/run/abc/mainline@0123456789abcdef'), { ref: 'refs/heads/run/abc/mainline', sha: '0123456789abcdef' });
  assert.equal(parseMainline('refs/heads/run/abc/dev-1@0123456789'), null);
  assert.equal(parseMainline(undefined), null);
});

test('eval reader: 过程失败（节点重试耗尽）与环耗尽可区分', () => {
  const started = JSON.stringify({ seq: 0, type: 'run_started', run: 'r1', graph: 'code-loop@1.0.0', fake: true });
  const processRun = foldEvents([
    started,
    JSON.stringify({ seq: 1, type: 'node_ready', node: 'dev', inst: 'dev-1', attempt: 1 }),
    JSON.stringify({ seq: 2, type: 'exited', inst: 'dev-1', code: 1, wall_s: 3 }),
    JSON.stringify({ seq: 3, type: 'attempt_failed', inst: 'dev-1', kind: 'crash', retry: true }),
    JSON.stringify({ seq: 4, type: 'node_ready', node: 'dev', inst: 'dev-2', attempt: 2 }),
    JSON.stringify({ seq: 5, type: 'attempt_failed', inst: 'dev-2', kind: 'crash', retry: false }),
    JSON.stringify({ seq: 6, type: 'run_terminal', status: 'failed', why: "节点 'dev' 第 2 次尝试失败" }),
  ]);
  assert.equal(processRun.status, 'failed');
  assert.equal(failedByProcess(processRun), true);
  assert.deepEqual(lastProcessFailure(processRun), { inst: 'dev-2', kind: 'crash', retry: false });
  assert.equal(processRun.nodes.find((n) => n.inst === 'dev-1')?.exitCode, 1);
  assert.equal(processRun.tokens, null);
  assert.equal(processRun.enhanced, false);

  const exhausted = foldEvents([
    started,
    ...[1, 2, 3, 4].flatMap((k) => [
      JSON.stringify({ seq: k * 3, type: 'node_ready', node: 'verify', inst: `verify-${k}`, attempt: k }),
      JSON.stringify({ seq: k * 3 + 1, type: 'contract_checked', inst: `verify-${k}`, ok: true, missing: [], verdict: 'red' }),
      ...(k < 4 ? [JSON.stringify({ seq: k * 3 + 2, type: 'routed', from: 'verify', to: 'dev', on: 'verdict:red', with: ['test-report'] })] : []),
    ]),
    JSON.stringify({ seq: 20, type: 'run_terminal', status: 'failed', why: '反馈预算耗尽' }),
  ]);
  assert.equal(exhausted.redLoops, 3);
  assert.equal(failedByProcess(exhausted), false);
  assert.equal(lastProcessFailure(exhausted), null);
  assert.deepEqual(verifierRounds(exhausted).map((n) => n.inst), ['verify-1', 'verify-2', 'verify-3', 'verify-4']);
  assert.equal(lastVerifier(exhausted)?.inst, 'verify-4');
});
