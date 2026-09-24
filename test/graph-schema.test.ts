import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { parseGraph, rangeMatches } from '../src/graph/schema.ts';

const VALID = `
graph: demo@1.2.3
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder, consumes: [spec], produces: [patch] }
edges:
  - { from: requirement, to: coding }
failure_routes:
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
retry:
  coding: { max: 2, on: [crash, contract] }
`;

test('graph-schema: 合法图解析并归一化', () => {
  const doc = parseGraph(VALID);
  strictEqual(doc.name, 'demo');
  strictEqual(doc.version, '1.2.3');
  strictEqual(doc.nodes['coding']?.preset.range, null); // 裸名 = 任意版本
  deepStrictEqual(doc.nodes['requirement']?.consumes, []); // consumes 缺省 = []
  strictEqual(doc.edges.length, 1);
  deepStrictEqual(doc.edges[0]?.from, ['requirement']); // 字符串 from 归一为数组
  strictEqual(doc.failureRoutes[0]?.scope.kind, 'edge');
  deepStrictEqual(doc.failureRoutes[0]?.on, { raw: 'verdict:red', kind: 'verdict', value: 'red' });
  strictEqual(doc.failureRoutes[0]?.max, 2);
  deepStrictEqual(doc.retry['coding'], { max: 2, on: ['crash', 'contract'] });
});

test('graph-schema: 单节点无边图合法', () => {
  const doc = parseGraph('graph: solo@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n');
  strictEqual(doc.edges.length, 0);
  strictEqual(doc.failureRoutes.length, 0);
  deepStrictEqual(doc.retry, {});
});

test('graph-schema: description 可选人读元数据（design §6.1 增补）——合法/缺省缺席/空串非串拒绝', () => {
  const doc = parseGraph('graph: g@1.0.0\ndescription: 一句话写图的用途与适用场景\nnodes:\n  a: { preset: p, produces: [x] }\n');
  strictEqual(doc.description, '一句话写图的用途与适用场景');
  // 缺省合法：字段缺席（既有图零改动继续合法，读面诚实缺席）
  const bare = parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n');
  strictEqual(bare.description, undefined);
  throws(() => parseGraph('graph: g@1.0.0\ndescription: ""\nnodes:\n  a: { preset: p, produces: [x] }\n'), /description: optional human-readable/);
  throws(() => parseGraph('graph: g@1.0.0\ndescription: "   "\nnodes:\n  a: { preset: p, produces: [x] }\n'), /description: optional human-readable/);
  throws(() => parseGraph('graph: g@1.0.0\ndescription: 42\nnodes:\n  a: { preset: p, produces: [x] }\n'), /description: optional human-readable/);
});

test('graph-schema: retry.on 缺省 = 全部失败类别（v1.5 含 budget-exhausted）', () => {
  const doc = parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\nretry:\n  a: { max: 1 }\n');
  deepStrictEqual(doc.retry['a']?.on, ['crash', 'timeout', 'contract', 'budget-exhausted']);
});

test('graph-schema: 未知字段拒绝（root/边），fanout 归专属用例', () => {
  throws(() => parseGraph('graph: g@1.0.0\nnodes: {}\nbogus: 1\n'), /bogus: unknown root field/);
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\nedges:\n  - { from: a, to: a, weight: 2 }\n'),
    /weight: unknown field/,
  );
});

test('graph-schema: fanout 字段（v3，ADR-008）——显式 {source, count} 合法，裸 auto 拒绝', () => {
  const doc = parseGraph(
    'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y], fanout: {source: x, count: work_packages} }\nedges:\n  - { from: a, to: b }\n',
  );
  deepStrictEqual(doc.nodes['b']?.fanout, { source: 'x', count: 'work_packages' });
  strictEqual(doc.nodes['a']?.fanout, undefined);
  // 裸 auto = 无来源魔法基数，拒绝并提示显式形态
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x], fanout: auto }\n'),
    /bare 'auto' rejected/,
  );
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x], fanout: {source: x} }\n'),
    /fanout\.count: required/,
  );
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x], fanout: {source: x, count: w, extra: 1} }\n'),
    /fanout\.extra: unknown field/,
  );
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x], fanout: 3 }\n'),
    /fanout: must be \{source/,
  );
});

test('graph-schema: graph 头与 preset 引用形态校验', () => {
  throws(() => parseGraph('graph: no-version\nnodes:\n  a: { preset: p, produces: [x] }\n'), /graph: required/);
  throws(() => parseGraph('graph: g@1.0\nnodes:\n  a: { preset: p, produces: [x] }\n'), /invalid version/);
  throws(() => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p@^1.0, produces: [x] }\n'), /bad version range/);
  throws(() => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p@1.x, produces: [] }\n'), /produces: must not be empty/);
});

test('graph-schema: edges 形态校验（空/重复成员/重边/自环归验证）', () => {
  const head = 'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y] }\n';
  throws(() => parseGraph(`${head}edges:\n  - { from: [], to: b }\n`), /from: must not be empty/);
  throws(() => parseGraph(`${head}edges:\n  - { from: [a, a], to: b }\n`), /duplicate member/);
  throws(
    () => parseGraph(`${head}edges:\n  - { from: a, to: b }\n  - { from: a, to: b }\n`),
    /duplicate edge/,
  );
});

test('graph-schema: failure_routes 谓词词汇与作用域绑定（ADR-007）', () => {
  const head = 'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y] }\nedges:\n  - { from: a, to: b }\n';
  // 作用域由谓词决定：verdict/conflict 挂边，exhausted/kind 挂节点
  throws(() => parseGraph(`${head}failure_routes:\n  - { edge: a->b, on: exhausted, goto: a }\n`), /belongs to the node form/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { node: a, on: verdict:red, goto: b }\n`), /belongs to the edge form/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { edge: a->b, on: kind:crash, goto: a }\n`), /belongs to the node form/);
  // v1 词汇废除
  throws(() => parseGraph(`${head}failure_routes:\n  - { node: a, on: fail, goto: b }\n`), /superseded by 'verdict:red'/);
  // 封闭词汇：未知谓词 / 未知失败种类
  throws(() => parseGraph(`${head}failure_routes:\n  - { edge: a->b, on: verdict:amber, goto: a }\n`), /unknown predicate/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { node: a, on: kind:panic, goto: b }\n`), /unknown failure kind/);
  // 形态错误
  throws(() => parseGraph(`${head}failure_routes:\n  - { on: verdict:red, goto: a }\n`), /exactly one of 'edge' or 'node'/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { edge: a-b, on: verdict:red, goto: a }\n`), /must look like/);
});

test('graph-schema: 路由 max 反馈预算与 when 出口谓词形态', () => {
  const head = 'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y] }\n';
  throws(() => parseGraph(`${head}edges:\n  - { from: a, to: b }\nfailure_routes:\n  - { edge: a->b, on: verdict:red, goto: a, max: 0 }\n`), /max: must be an integer >= 1/);
  throws(() => parseGraph(`${head}edges:\n  - { from: a, to: b }\nfailure_routes:\n  - { edge: a->b, on: verdict:red, goto: a, max: two }\n`), /max: must be an integer >= 1/);
  throws(() => parseGraph(`${head}edges:\n  - { from: a, to: b }\nfailure_routes:\n  - { edge: a->b, on: verdict:red, goto: a, budget: 5 }\n`), /budget: unknown field/);
  const withExit = parseGraph(`${head}edges:\n  - { from: a, to: b, when: verdict:green }\n`);
  strictEqual(withExit.edges[0]?.when, 'verdict:green');
  throws(() => parseGraph(`${head}edges:\n  - { from: a, to: b, when: verdict:amber }\n`), /when: must be one of/);
});

test('graph-schema: interrupts 与 retry 形态校验', () => {
  const head = 'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y] }\nedges:\n  - { from: a, to: b }\n';
  throws(() => parseGraph(`${head}interrupts:\n  - { edge: a->b, on: '' }\n`), /on: required trigger/);
  // v4 封闭词汇（ADR-009）：未知触发词拒绝；v1 时代的自由文本（如 deploy-target-changed）不再合法
  throws(() => parseGraph(`${head}interrupts:\n  - { edge: a->b, on: deploy-target-changed }\n`), /unknown trigger 'deploy-target-changed'/);
  const gated = parseGraph(`${head}interrupts:\n  - { edge: a->b, on: manual-confirm }\n  - { edge: a->b, on: env-changed }\n`);
  strictEqual(gated.interrupts[0]?.on.kind, 'manual-confirm');
  strictEqual(gated.interrupts[1]?.on.kind, 'env-changed');
  throws(() => parseGraph(`${head}retry:\n  a: { max: -1 }\n`), /max: must be an integer >= 0/);
  throws(() => parseGraph(`${head}retry:\n  a: { max: 1, on: [verdict] }\n`), /on: must be an array from/);
});

test('semver 区间匹配（D-6）：1.x / 1.2.x / 精确', () => {
  ok(rangeMatches('1.x', '1.9.3'));
  ok(!rangeMatches('1.x', '2.0.0'));
  ok(rangeMatches('1.2.x', '1.2.9'));
  ok(!rangeMatches('1.2.x', '1.3.0'));
  ok(rangeMatches('1.2.3', '1.2.3'));
  ok(!rangeMatches('1.2.3', '1.2.4'));
});
