import { test, type TestContext } from 'node:test';
import { strictEqual, ok, deepStrictEqual } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import {
  installPresets,
  repoPresetsDir,
  modelSettingsPath,
  modelPatchPath,
  nodePatchPath,
  SMOKE_MODEL,
} from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';

test('presets: 仓库模板三件齐且可加载', () => {
  const registry = loadRegistry(repoPresetsDir());
  deepStrictEqual([...registry.specs.keys()].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'req-analyst', 'tester']);
});

test('presets: install 复制模板 + 写 dsh 资产，注册表与内置图可直接消费', (t: TestContext) => {
  const home = tmpRoot(t);
  const r = installPresets({ home });

  deepStrictEqual([...r.installed].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'req-analyst', 'tester']);
  const registry = loadRegistry(r.presetsDir);
  strictEqual(registry.specs.size, 8);

  // 模板契约经内置图整体验证（PATH 检查桩掉：离线测试不依赖本机装了 dsh）
  const graph = loadBuiltinGraph('dev-flow@1.3.0', registry, { checkEnv: () => [] });
  strictEqual(graph.nodes.length, 6);
  // v5 默认路径第一跳：compose@1 与 composer 模板同批通过（ADR-010 决策 6）
  const compose = loadBuiltinGraph('compose', registry, { checkEnv: () => [] });
  strictEqual(compose.id, 'compose@1.0.0');

  // 每个模板的组装叠加与 node-spec 同目录
  for (const id of ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'req-analyst', 'tester']) {
    ok(existsSync(nodePatchPath(r.presetsDir, id)), `${id}/node.patch.yml`);
  }

  // dsh 资产：flash 档 settings + 指向它的 patch
  ok(readFileSync(modelSettingsPath(home), 'utf8').includes(SMOKE_MODEL.model));
  const patch = readFileSync(modelPatchPath(home), 'utf8');
  ok(patch.includes('- id: settings'));
  ok(patch.includes(modelSettingsPath(home)));
});

test('presets: 重装幂等（覆盖后仍可加载）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  installPresets({ home });
  strictEqual(loadRegistry(join(home, 'presets')).specs.size, 8);
});

test('exec: 真节点 argv——双 --patch + job 文本单元素', () => {
  const exe = realNodeExecutable({
    home: '/tmp/orch-home',
    presetsDir: '/tmp/orch-home/presets',
    presetId: 'req-analyst',
    jobText: '你是节点。\n任务：X。',
  });
  strictEqual(exe.file, 'dsh');
  deepStrictEqual(exe.args, [
    '--profile',
    'headless',
    '--patch',
    '/tmp/orch-home/dsh/model.patch.yml',
    '--patch',
    '/tmp/orch-home/presets/req-analyst/node.patch.yml',
    '你是节点。\n任务：X。',
  ]);
});
