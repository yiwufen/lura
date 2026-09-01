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
  - { edge: coding->testing, on: fail, goto: coding, with: [test-report] }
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
  deepStrictEqual(doc.retry['coding'], { max: 2, on: ['crash', 'contract'] });
});

test('graph-schema: 单节点无边图合法', () => {
  const doc = parseGraph('graph: solo@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n');
  strictEqual(doc.edges.length, 0);
  strictEqual(doc.failureRoutes.length, 0);
  deepStrictEqual(doc.retry, {});
});

test('graph-schema: retry.on 缺省 = 全部失败类别（v1.5 含 budget-exhausted）', () => {
  const doc = parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\nretry:\n  a: { max: 1 }\n');
  deepStrictEqual(doc.retry['a']?.on, ['crash', 'timeout', 'contract', 'budget-exhausted']);
});

test('graph-schema: 未知字段拒绝，fanout 提示 v3', () => {
  throws(() => parseGraph('graph: g@1.0.0\nnodes: {}\nbogus: 1\n'), /bogus: unknown root field/);
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x], fanout: auto }\n'),
    /fanout: v3 graph-language feature/,
  );
  throws(
    () => parseGraph('graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\nedges:\n  - { from: a, to: a, weight: 2 }\n'),
    /weight: unknown field/,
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

test('graph-schema: failure_routes 两种形态与 on 绑定', () => {
  const head = 'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y] }\nedges:\n  - { from: a, to: b }\n';
  throws(() => parseGraph(`${head}failure_routes:\n  - { edge: a->b, on: exhausted, goto: a }\n`), /on: must be 'fail'/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { node: a, on: fail, goto: b }\n`), /on: must be 'exhausted'/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { on: fail, goto: a }\n`), /exactly one of 'edge' or 'node'/);
  throws(() => parseGraph(`${head}failure_routes:\n  - { edge: a-b, on: fail, goto: a }\n`), /must look like/);
});

test('graph-schema: interrupts 与 retry 形态校验', () => {
  const head = 'graph: g@1.0.0\nnodes:\n  a: { preset: p, produces: [x] }\n  b: { preset: q, consumes: [x], produces: [y] }\nedges:\n  - { from: a, to: b }\n';
  throws(() => parseGraph(`${head}interrupts:\n  - { edge: a->b, on: '' }\n`), /on: required non-empty/);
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
