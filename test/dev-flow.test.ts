import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { builtinGraphPath, loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadGraph, resolveInputs } from '../src/graph/loader.ts';

/** T1.5：内置图 dev-flow@1.0 与固定夹具注册表——加载即过全部静态验证。 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

test('dev-flow: 内置图文件存在且经同一条 loader 路径通过', () => {
  const file = builtinGraphPath('dev-flow@1.0.0');
  ok(file.endsWith(join('graphs', 'dev-flow@1.0.0.yml')), file);
  strictEqual(readFileSync(file, 'utf8').split('\n')[0], '# v1 内置交付流（roadmap D-1：requirement → coding → testing 三节点线性图）');
  const g = loadBuiltinGraph('dev-flow@1.0.0', registry);
  strictEqual(g.id, 'dev-flow@1.0.0');
  strictEqual(g.nodes.length, 3);
  strictEqual(g.edges.length, 2);
});

test('dev-flow: 冻结图内容——preset 命中、retry、failure_route、入边', () => {
  const g = loadBuiltinGraph('dev-flow@1.0.0', registry);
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
  const g = loadBuiltinGraph('dev-flow@1.0.0', registry);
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
    () => loadBuiltinGraph('dev-flow@1.0.0', { dir: '/nowhere', specs: new Map() }),
    (e: Error) => {
      // 4 = 三个 preset 未安装 + with 类型随之为空（全量收集的连带错误，根因在前三条）
      ok(e.message.includes('graph dev-flow@1.0.0 rejected (4 errors)'), e.message);
      ok(e.message.includes('1. '), e.message);
      ok(e.message.includes("preset 'req-analyst' not installed"), e.message);
      return true;
    },
  );
});
