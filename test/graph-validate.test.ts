import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { parseGraph } from '../src/graph/schema.ts';
import { pathEnvChecker, validateGraph } from '../src/graph/validate.ts';
import { tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/**
 * M1 验收（roadmap §3）：非法图（类型断链/悬空路由/孤儿环）全部在加载时被拒且错误可读。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

function validate(text: string, opts: Parameters<typeof validateGraph>[2] = {}) {
  return validateGraph(parseGraph(text), registry, opts);
}

/** 与内置 dev-flow 同构的合法基准图（节点/边展开写，便于用例局部替换） */
const BASE = `
graph: demo@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
failure_routes:
  - { edge: coding->testing, on: fail, goto: coding, with: [test-report] }
retry:
  coding: { max: 2, on: [crash, contract] }
`;

test('validate: 基准图通过（九条规则零错误）', () => {
  const r = validate(BASE);
  ok(r.ok, r.errors.join('\n'));
  strictEqual(r.errors.length, 0);
});

test('validate: 类型断链被拒——fan-in 并集缺类型，错误列出缺口', () => {
  const broken = BASE.replace('- { from: [requirement, coding], to: testing }', '- { from: [coding], to: testing }');
  const r = validate(broken);
  ok(!r.ok);
  const typeBreak = r.errors.find((e) => e.includes('type break'));
  ok(typeBreak, r.errors.join('\n'));
  ok(typeBreak!.includes("missing: spec"), typeBreak!);
  ok(typeBreak!.includes('testing'), typeBreak!);
});

test('validate: failure_routes 悬空被拒——goto/边腿/with 载荷三种', () => {
  const r1 = validate(BASE.replace('goto: coding', 'goto: nope'));
  ok(r1.errors.some((e) => e.includes(`goto 'nope' is not a node`)), r1.errors.join('\n'));

  // 反向腿不存在：requirement->testing 是 fan-in 边的合法腿，不能当悬空用例
  const r2 = validate(BASE.replace('edge: coding->testing', 'edge: testing->coding'));
  ok(r2.errors.some((e) => e.includes('no such edge leg')), r2.errors.join('\n'));

  const r3 = validate(BASE.replace('with: [test-report]', 'with: [ghost-report]'));
  ok(r3.errors.some((e) => e.includes(`with type 'ghost-report' unknown`)), r3.errors.join('\n'));
});

test('validate: 孤儿环被拒——环 + 不可达 + 无出口三重错误', () => {
  const orphanCycle = `
graph: demo@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  x: { preset: req-analyst, produces: [spec] }
  y: { preset: coder, consumes: [spec], produces: [patch] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
  - { from: x, to: y }
  - { from: y, to: x }
`;
  const r = validate(orphanCycle);
  ok(!r.ok);
  ok(r.errors.some((e) => e.includes('cycle in edges') && e.includes('x -> y -> x')), r.errors.join('\n'));
  ok(r.errors.some((e) => e.includes(`'x': unreachable orphan`)), r.errors.join('\n'));
  ok(r.errors.some((e) => e.includes(`'x': dead-end orphan`)), r.errors.join('\n'));
});

test('validate: 数据流主环被拒（v1 无条件边，环一律非法）', () => {
  const cyclic = `
graph: demo@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
edges:
  - { from: requirement, to: coding }
  - { from: coding, to: requirement }
`;
  const r = validate(cyclic);
  ok(r.errors.some((e) => e.includes('cycle in edges')), r.errors.join('\n'));
});

test('validate: 对账（D-8）——图内联声明与 node-spec 不一致被拒', () => {
  const r = validate(BASE.replace('coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }', 'coding: { preset: coder@1.x, consumes: [spec], produces: [patch, extra] }'));
  ok(r.errors.some((e) => e.includes('produces mismatch') && e.includes('extra: extra')), r.errors.join('\n'));
});

test('validate: 版本（D-6）——range 不命中被拒，裸名任意通过', () => {
  const r = validate(BASE.replace('preset: coder@1.x', 'preset: coder@2.x'));
  ok(r.errors.some((e) => e.includes(`'coder@2.x' does not match installed coder@1.0.0`)), r.errors.join('\n'));
  const bare = validate(BASE.replace('preset: coder@1.x', 'preset: coder'));
  ok(bare.ok, bare.errors.join('\n'));
});

test('validate: 未安装的 preset 被拒且指明注册表目录', () => {
  const r = validate(BASE.replace('preset: coder@1.x', 'preset: ghost'));
  ok(r.errors.some((e) => e.includes(`preset 'ghost' not installed`) && e.includes(FIXTURES)), r.errors.join('\n'));
});

test('validate: 同一 from 集合双生产者同类型 = 输入歧义被拒', () => {
  const ambiguous = `
graph: demo@1.0.0
nodes:
  r1: { preset: req-analyst@1.x, produces: [spec] }
  r2: { preset: req-analyst, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
edges:
  - { from: [r1, r2], to: coding }
`;
  const r = validate(ambiguous);
  ok(r.errors.some((e) => e.includes('ambiguous input') && e.includes("'spec'") && e.includes('r1, r2')), r.errors.join('\n'));
});

test('validate: 多错误全量收集（非 fail-fast）', () => {
  const two = BASE
    .replace('goto: coding', 'goto: nope')
    .replace('retry:\n  coding:', 'retry:\n  ghost-node:');
  const r = validate(two);
  strictEqual(r.errors.length, 2, r.errors.join('\n'));
  ok(r.errors.some((e) => e.includes(`goto 'nope'`)));
  ok(r.errors.some((e) => e.includes(`retry: unknown node 'ghost-node'`)));
});

test('validate: interrupts 悬空边被拒（语义 v4 预留，引用校验 v1 生效）', () => {
  const r = validate(`${BASE}interrupts:\n  - { edge: coding->requirement, on: model-config-changed }\n`);
  ok(r.errors.some((e) => e.includes('interrupts[0]') && e.includes('no such edge leg')), r.errors.join('\n'));
});

test('validate: 环境要求——PATH 命中通过、缺失被拒、注入检查器可覆盖', (t: TestContext) => {
  const home = tmpRoot(t);
  const presets = join(home, 'agent-presets');
  mkdirSync(join(presets, 'docker-builder'), { recursive: true });
  writeFileSync(
    join(presets, 'docker-builder', 'node-spec.yml'),
    'id: docker-builder\nversion: 1.0.0\nproduces: [image]\noutputs: {image: {channel: file, path: .dsh-outputs/image.tar}}\ncompletion: build image\nenvironment: {requires: [definitely-missing-cmd-dsh-test]}\nbudget: {wall_clock_s: 60}\n',
  );
  const reg = loadRegistry(presets);
  const text = 'graph: g@1.0.0\nnodes:\n  b: { preset: docker-builder, produces: [image] }\n';
  const doc = parseGraph(text);

  const r1 = validateGraph(doc, reg);
  ok(r1.errors.some((e) => e.includes(`environment requires 'definitely-missing-cmd-dsh-test' not found`)), r1.errors.join('\n'));

  const r2 = validateGraph(doc, reg, { checkEnv: () => true });
  ok(r2.ok, r2.errors.join('\n'));

  // 默认检查器走真实 PATH：临时 bin 目录放入可执行文件后命中
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'definitely-missing-cmd-dsh-test'), '#!/bin/sh\n');
  const oldPath = process.env.PATH;
  process.env.PATH = bin;
  try {
    ok(pathEnvChecker('definitely-missing-cmd-dsh-test'));
    ok(validateGraph(doc, reg).ok);
  } finally {
    process.env.PATH = oldPath;
  }
});

test('validate: 边引用不存在的节点被拒', () => {
  const r = validate(BASE.replace('from: requirement, to: coding', 'from: ghost, to: coding'));
  ok(r.errors.some((e) => e.includes('from [ghost] not a node')), r.errors.join('\n'));
});
