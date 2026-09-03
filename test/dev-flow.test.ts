import { join } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { builtinGraphPath, loadBuiltinGraph, resolveBuiltinGraphFile } from '../src/graph/builtin.ts';
import { loadGraph, resolveInputs } from '../src/graph/loader.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { loadV2Graph } from './helpers.ts';

/** T1.5/T12.1/T15.1：发包内置图 = dev-flow@1.3.0（v4 部署流 + 人工门禁，真实模板注册表）；
 * v2/v3 线性图（1.1.0/1.2.0）钉在测试夹具里保回归语义。 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

test('dev-flow: 内置图文件存在且经同一条 loader 路径通过（v4 部署流）', () => {
  const file = builtinGraphPath('dev-flow@1.3.0');
  ok(file.endsWith(join('graphs', 'dev-flow@1.3.0.yml')), file);
  const g = loadBuiltinGraph('dev-flow@1.3.0', loadRegistry(repoPresetsDir()), { checkEnv: () => [] });
  strictEqual(g.id, 'dev-flow@1.3.0');
  strictEqual(g.nodes.length, 6);
  strictEqual(g.edges.length, 4);
  deepStrictEqual(g.nodes.find((n) => n.name === 'coding')?.fanout, { source: 'arch', count: 'work_packages' });
  ok(g.failureRoutes.some((r) => r.on.kind === 'conflict' && r.goto === 'resolve'), '应声明 conflict 解决路由');
  // v4：deploy 节点 + 人工门禁（ADR-009）+ 出环边 when（决策 9 混合成员求值）
  const deploy = g.nodes.find((n) => n.name === 'deploy');
  ok(deploy && deploy.spec.id === 'deployer');
  const gate = g.interrupts[0];
  ok(gate && gate.edge.from === 'testing' && gate.edge.to === 'deploy' && gate.on.kind === 'manual-confirm');
  const deployEdge = g.edges.find((e) => e.to === 'deploy');
  strictEqual(deployEdge?.when, 'verdict:green');
});

test('dev-flow: v2/v3 线性图夹具可加载（回归语义钉住）', () => {
  const g2 = loadV2Graph(registry);
  strictEqual(g2.id, 'dev-flow@1.1.0');
  strictEqual(g2.nodes.length, 3);
  // 1.2.0 引用 coder@2.x / conflict-resolver——用发货模板注册表（夹具无这两个 preset 形态）
  const shipped = loadRegistry(repoPresetsDir());
  const g3 = loadGraph(
    readFileSync(join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.2.0.yml'), 'utf8'),
    shipped,
    { ctx: 'dev-flow@1.2.0', checkEnv: () => [] },
  );
  strictEqual(g3.id, 'dev-flow@1.2.0');
  strictEqual(g3.nodes.length, 5);
});

test('dev-flow: 冻结图内容——preset 命中、retry、failure_route、入边', () => {
  const g = loadV2Graph(registry);
  const coding = g.nodes.find((n) => n.name === 'coding');
  ok(coding);
  strictEqual(coding!.preset.version, '1.0.0');
  strictEqual(coding!.preset.range, '1.x');
  deepStrictEqual(coding!.spec.consumes, ['spec']);
  deepStrictEqual(coding!.retry, { max: 2, on: ['crash', 'contract'] });
  deepStrictEqual(coding!.inEdges, [{ from: ['requirement'] }]);

  const testing = g.nodes.find((n) => n.name === 'testing');
  deepStrictEqual(testing!.inEdges, [{ from: ['requirement', 'coding'] }]);

  const route = g.failureRoutes[0];
  ok(route && route.scope.kind === 'edge' && route.scope.from === 'coding' && route.scope.to === 'testing');
  strictEqual(route.goto, 'coding');
  deepStrictEqual(route.with, ['test-report']);
  const requirement = g.nodes.find((n) => n.name === 'requirement');
  // T4.5 实测回写：无 retry 的节点被中断收敛即判死 run；requirement/testing 给 crash 一轮重试通道
  deepStrictEqual(requirement!.retry, { max: 1, on: ['crash'] });
  deepStrictEqual(testing!.retry, { max: 1, on: ['crash'] });
});

test('dev-flow: resolveInputs 双信道解析（design §8.2）', () => {
  const g = loadV2Graph(registry);
  deepStrictEqual(resolveInputs(g, 'coding'), {
    spec: { producer: 'requirement', channel: 'file', path: '.dsh-outputs/spec.md' },
  });
  deepStrictEqual(resolveInputs(g, 'testing'), {
    spec: { producer: 'requirement', channel: 'file', path: '.dsh-outputs/spec.md' },
    patch: { producer: 'coding', channel: 'git' },
  });
  throws(() => resolveInputs(g, 'nope'), /no such node/);
});

test('dev-flow: 内置图被夹具外注册表拒绝（错误信息含图身份与编号清单）', () => {
  throws(
    () => loadV2Graph({ dir: '/nowhere', specs: new Map() }),
    (e: Error) => {
      // 4 = 三个 preset 未安装 + with 类型随之为空（全量收集的连带错误，根因在前三条）
      ok(e.message.includes('graph dev-flow@1.1.0 rejected (4 errors)'), e.message);
      ok(e.message.includes('1. '), e.message);
      ok(e.message.includes("preset 'req-analyst' not installed"), e.message);
      return true;
    },
  );
});

test('builtin 图引用：裸名 = latest（目录内最高 semver），区间复用 rangeMatches', () => {
  const g = loadBuiltinGraph('dev-flow', loadRegistry(repoPresetsDir()), { checkEnv: () => [] });
  strictEqual(g.id, 'dev-flow@1.3.0');
});

test('builtin 图引用解析：精确优先、数值序取高、无命中错误列可用版本', () => {
  const dir = mkdtempSync(join(tmpdir(), 'graphs-'));
  for (const f of ['foo@1.0.0.yml', 'foo@1.2.0.yml', 'foo@1.10.0.yml', 'bar@2.0.0.yml']) {
    writeFileSync(join(dir, f), '');
  }
  strictEqual(resolveBuiltinGraphFile('foo@1.2.0', dir), join(dir, 'foo@1.2.0.yml'));
  strictEqual(resolveBuiltinGraphFile('foo', dir), join(dir, 'foo@1.10.0.yml'));
  strictEqual(resolveBuiltinGraphFile('foo@1.x', dir), join(dir, 'foo@1.10.0.yml'));
  throws(() => resolveBuiltinGraphFile('foo@2.x', dir), /no builtin graph 'foo@2\.x' \(available: 1\.0\.0, 1\.2\.0, 1\.10\.0\)/);
  throws(() => resolveBuiltinGraphFile('nope', dir), /no builtin graph 'nope' \(no version installed for 'nope'\)/);
  throws(() => resolveBuiltinGraphFile('x', join(dir, 'missing')), /graphs dir not found/);
});
