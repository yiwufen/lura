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
  modelVariantSettingsPath,
  modelVariantPatchPath,
  nodePatchPath,
  SMOKE_MODEL,
} from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';

test('presets: 仓库模板三件齐且可加载', () => {
  const registry = loadRegistry(repoPresetsDir());
  deepStrictEqual([...registry.specs.keys()].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'req-analyst', 'tester', 'ux-dev', 'ux-eval']);
});

test('presets: install 复制模板 + 写 dsh 资产，注册表与内置图可直接消费', (t: TestContext) => {
  const home = tmpRoot(t);
  const r = installPresets({ home });

  deepStrictEqual([...r.installed].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'req-analyst', 'tester', 'ux-dev', 'ux-eval']);
  const registry = loadRegistry(r.presetsDir);
  strictEqual(registry.specs.size, 10);

  // 模板契约经内置图整体验证（PATH 检查桩掉：离线测试不依赖本机装了 dsh）
  const graph = loadBuiltinGraph('dev-flow@1.3.0', registry, { checkEnv: () => [] });
  strictEqual(graph.nodes.length, 6);
  // v5 默认路径第一跳：compose@1 与 composer 模板同批通过（ADR-010 决策 6）
  const compose = loadBuiltinGraph('compose', registry, { checkEnv: () => [] });
  strictEqual(compose.id, 'compose@1.0.0');

  // 每个模板的组装叠加与 node-spec 同目录
  for (const id of ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'req-analyst', 'tester', 'ux-dev', 'ux-eval']) {
    ok(existsSync(nodePatchPath(r.presetsDir, id)), `${id}/node.patch.yml`);
  }

  // dsh 资产：flash 档 settings + 指向它的 patch
  ok(readFileSync(modelSettingsPath(home), 'utf8').includes(SMOKE_MODEL.model));
  const patch = readFileSync(modelPatchPath(home), 'utf8');
  ok(patch.includes('- id: settings'));
  ok(patch.includes(modelSettingsPath(home)));

  // 模型变体（v6 增补）：ux-eval 声明 vision ⇒ settings-vision + patch 各一份；
  // ADR-016 全量物化——pro 档无任何 preset 声明也照样落盘（run 覆盖不依赖 preset 声明）
  ok(existsSync(modelVariantSettingsPath(home, 'vision')), 'settings-vision.yaml');
  const vpatch = readFileSync(modelVariantPatchPath(home, 'vision'), 'utf8');
  ok(vpatch.includes('- id: settings') && vpatch.includes(modelVariantSettingsPath(home, 'vision')));
  strictEqual(loadRegistry(r.presetsDir).specs.get('ux-eval')?.model, 'vision', 'spec 解析 model 字段');
  ok(existsSync(modelVariantSettingsPath(home, 'pro')), 'settings-pro.yaml（全量物化）');
  ok(readFileSync(modelVariantSettingsPath(home, 'pro'), 'utf8').includes('deepseek-v4-pro'), 'pro 档型号');
  ok(existsSync(modelVariantPatchPath(home, 'pro')), 'model.patch.pro.yml（全量物化）');
});

test('presets: 重装幂等（覆盖后仍可加载）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  installPresets({ home });
  strictEqual(loadRegistry(join(home, 'presets')).specs.size, 10);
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

  // v6：spec 声明模型变体 ⇒ 全局模型档与节点叠加之间插第三层 patch（仅声明处）
  const vexe = realNodeExecutable({
    home: '/tmp/orch-home',
    presetsDir: '/tmp/orch-home/presets',
    presetId: 'ux-eval',
    jobText: 'J',
    modelVariant: 'vision',
  });
  const i = vexe.args.indexOf('/tmp/orch-home/dsh/model.patch.vision.yml');
  ok(i > 0 && vexe.args[i - 1] === '--patch', '变体 patch 在 argv 中');
  ok(i < vexe.args.indexOf('/tmp/orch-home/presets/ux-eval/node.patch.yml'), '变体 patch 在节点叠加之前');
});
