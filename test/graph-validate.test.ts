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
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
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

test('validate: interrupts 规则（v4，ADR-009）——悬空腿/重复腿被拒，合法门禁通过', () => {
  // 悬空腿：coding->requirement 不是任何数据边的腿
  const r1 = validate(`${BASE}interrupts:\n  - { edge: coding->requirement, on: manual-confirm }\n`);
  ok(r1.errors.some((e) => e.includes('interrupts[0]') && e.includes('no such data edge leg')), r1.errors.join('\n'));
  // 同腿重复声明
  const dup = `${BASE}interrupts:\n  - { edge: coding->testing, on: manual-confirm }\n  - { edge: coding->testing, on: env-changed }\n`;
  const r2 = validate(dup);
  ok(r2.errors.some((e) => e.includes('duplicate interrupt')), r2.errors.join('\n'));
  // 合法：coding->testing 是 fan-in 边的腿；env-changed 预留词解析合法
  const r3 = validate(`${BASE}interrupts:\n  - { edge: coding->testing, on: manual-confirm }\n`);
  ok(r3.ok, r3.errors.join('\n'));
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

/** v2 反馈环规则矩阵（ADR-007）：BASE 的 coding→testing→(verdict:red)→coding 是环闭合路由 */
const REVIEWER_DECL = '  reviewer: { preset: reviewer@1.x, consumes: [test-report], produces: [review-report] }';

function withReviewer(edges: string): string {
  return `
graph: demo@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
${REVIEWER_DECL}
edges:
${edges}
failure_routes:
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
`;
}

test('validate: 成环路由缺 max 被拒（反馈预算必填，ADR-007）', () => {
  const r = validate(BASE.replace(', max: 2', ''));
  ok(r.errors.some((e) => e.includes('closes a feedback cycle') && e.includes('no max')), r.errors.join('\n'));
});

test('validate: 环内节点的出环边缺 when 出口谓词被拒', () => {
  // testing 在环内（coding→testing 数据边 + testing→coding 路由边）；testing→reviewer 是出环边
  const r = validate(withReviewer('  - { from: requirement, to: coding }\n  - { from: [requirement, coding], to: testing }\n  - { from: testing, to: reviewer }'));
  ok(r.errors.some((e) => e.includes(`exit from feedback cycle without 'when'`) && e.includes('-> reviewer')), r.errors.join('\n'));
});

test('validate: 出环边带 when 出口谓词则环合法', () => {
  const r = validate(withReviewer('  - { from: requirement, to: coding }\n  - { from: [requirement, coding], to: testing }\n  - { from: testing, to: reviewer, when: verdict:green }'));
  ok(r.ok, r.errors.join('\n'));
});

test('validate: when 边无可求值成员被拒；fan-in 出环边混合成员合法（ADR-009 决策 9）', () => {
  // from 全部非触发端 ⇒ 不可求值
  const r = validate(BASE.replace('- { from: requirement, to: coding }', '- { from: requirement, to: coding, when: verdict:green }'));
  ok(r.errors.some((e) => e.includes(`when 'verdict:green' unevaluable`)), r.errors.join('\n'));
  // fan-in 出环边：非验证生产者（coding）混验证者（testing）——v4 起合法（无 verdict 成员不参与求值）
  const mixed = validate(withReviewer('  - { from: requirement, to: coding }\n  - { from: [requirement, coding], to: testing }\n  - { from: [coding, testing], to: reviewer, when: verdict:green }'));
  ok(mixed.ok, mixed.errors.join('\n'));
});

test('validate: verdict 载体不可定位被拒——with 无触发端输出类型', () => {
  const r = validate(BASE.replace('with: [test-report]', 'with: [spec]'));
  ok(r.errors.some((e) => e.includes('no verdict carrier')), r.errors.join('\n'));
});

test('validate: 同触发端同谓词重复路由被拒', () => {
  const dup = BASE.replace(
    '  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }\n',
    '  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }\n  - { edge: coding->testing, on: verdict:red, goto: requirement, with: [test-report], max: 1 }\n',
  );
  const r = validate(dup);
  ok(r.errors.some((e) => e.includes(`duplicate route`) && e.includes("already routes on 'verdict:red'")), r.errors.join('\n'));
});

test('validate: 不成环的路由无须 max（一次性偏移合法）', () => {
  // goto reviewer：reviewer 经数据边不可达 testing，路由不闭环
  const r = validate(withReviewer('  - { from: requirement, to: coding }\n  - { from: [requirement, coding], to: testing }\n  - { from: testing, to: reviewer, when: verdict:green }')
    .replace('goto: coding, with: [test-report], max: 2', 'goto: reviewer, with: [test-report]'));
  ok(r.ok, r.errors.join('\n'));
});

test('validate: node 作用域 kind 路由——不成环无须 max，goto 经数据边回溯触发端则成环须 max', () => {
  const head = `
graph: demo@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
${REVIEWER_DECL}
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
  - { from: testing, to: reviewer, when: verdict:green }
failure_routes:
`;
  // goto reviewer：reviewer 无出边，不可达触发端 coding —— 不成环，无须 max
  const acyclic = `${head}  - { node: coding, on: kind:contract, goto: reviewer, with: [] }\n  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }\n`;
  ok(validate(acyclic).ok, validate(acyclic).errors.join('\n'));
  // goto requirement：requirement → coding 数据边回溯触发端 —— 成环，缺 max 被拒
  const cyclic = `${head}  - { node: coding, on: kind:contract, goto: requirement, with: [] }\n  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }\n`;
  const r = validate(cyclic);
  ok(r.errors.some((e) => e.includes('closes a feedback cycle') && e.includes('no max')), r.errors.join('\n'));
});

/** v3 并行基准图（ADR-008）：arch 分解 → coding fanout → testing 合并验证 + conflict 路由 */
const PARALLEL = `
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

test('validate: v3 并行基准图通过（fanout + conflict 路由零错误）', () => {
  const r = validate(PARALLEL);
  ok(r.ok, r.errors.join('\n'));
  strictEqual(r.errors.length, 0);
});

test('validate: fanout.source 不在 consumes 被拒', () => {
  const r = validate(PARALLEL.replace('fanout: {source: arch, count: work_packages}', 'fanout: {source: test-report, count: work_packages}'));
  ok(r.errors.some((e) => e.includes(`fanout.source 'test-report' not in its consumes`)), r.errors.join('\n'));
});

test('validate: fanout.source 在 consumes 但入边集合无生产者被拒（N 解析必须无歧义）', () => {
  const r = validate(
    PARALLEL
      .replace('  - { from: [requirement, architecture], to: coding }', '  - { from: [architecture], to: coding }')
      .replace('fanout: {source: arch, count: work_packages}', 'fanout: {source: spec, count: work_packages}'),
  );
  ok(
    r.errors.some((e) => e.includes(`fanout.source 'spec' needs exactly one producer`) && e.includes('got none')),
    r.errors.join('\n'),
  );
});

test('validate: conflict goto 带数据入边被拒（goto-only 形态）', () => {
  const r = validate(
    PARALLEL.replace('  - { from: [requirement, coding], to: testing }', '  - { from: [requirement, coding], to: testing }\n  - { from: architecture, to: resolve }'),
  );
  ok(r.errors.some((e) => e.includes(`goto 'resolve' must be goto-only`)), r.errors.join('\n'));
});

test('validate: conflict goto 不经 git 信道消费冲突类型被拒', () => {
  // architecture 只经 file 信道消费 spec——接收不了 patch 冲突现场
  const r = validate(PARALLEL.replace('goto: resolve, with: [] }', 'goto: architecture, with: [] }'));
  ok(
    r.errors.some((e) => e.includes(`must consume conflict type 'patch' via the git channel`)),
    r.errors.join('\n'),
  );
});

test('validate: conflict goto 的 file 信道输入在图内多生产者被拒', () => {
  // resolver 直接改为消费 spec（file 信道，图内唯一生产者 requirement）应合法；
  // 消费 test-report（file 信道）在图内也唯一（testing）——构造多生产者：再放一个 tester 实例节点
  const multi = `
graph: multi@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  audit: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  resolve: { preset: reviewer@1.x, consumes: [test-report], produces: [review-report] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
  - { from: [requirement, coding], to: audit }
failure_routes:
  - { edge: coding->testing, on: conflict, goto: resolve, with: [] }
`;
  const r = validate(multi);
  ok(
    r.errors.some((e) => e.includes(`goto input 'test-report' needs exactly one producer`) && e.includes('testing, audit')),
    r.errors.join('\n'),
  );
});
