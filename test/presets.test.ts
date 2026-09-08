import { test, type TestContext } from 'node:test';
import { strictEqual, ok, deepStrictEqual, throws } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import {
  installPresets,
  repoPresetsDir,
  modelSettingsPath,
  modelPatchPath,
  nodePatchPath,
  renderAgentDefaultModel,
  parseAgentDefaultModel,
  writeNodeModelOverride,
  SMOKE_MODEL,
  MODEL_CATALOG,
} from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';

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

  // dsh 资产：全局缺省档 settings + 指向它的 patch
  ok(readFileSync(modelSettingsPath(home), 'utf8').includes(SMOKE_MODEL.model));
  const patch = readFileSync(modelPatchPath(home), 'utf8');
  ok(patch.includes('- id: settings'));
  ok(patch.includes(modelSettingsPath(home)));

  // ADR-016 修订：档位/变体层废弃——只物化全局缺省档，节点默认型号随 spec（ux-eval 直接声明 vision-exp 型号）
  strictEqual(loadRegistry(r.presetsDir).specs.get('ux-eval')?.model, 'deepseek-v4-flash-vision-exp', 'spec 解析节点默认型号');
  ok(!existsSync(join(home, 'dsh', 'settings-pro.yaml')), '变体 settings 已废弃');
  ok(!existsSync(join(home, 'dsh', 'settings-vision.yaml')), '变体 settings 已废弃');
});

test('presets: 声明的默认型号不在清单内即拒装（fail-fast）', (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'bad-presets');
  cpSync(repoPresetsDir(), src, { recursive: true });
  const spec = join(src, 'ux-eval', 'node-spec.yml');
  writeFileSync(spec, readFileSync(spec, 'utf8').replace('model: deepseek-v4-flash-vision-exp', 'model: no-such-model'));
  throws(() => installPresets({ home: join(root, 'home'), presetsDir: src }), /不在模型清单/);
});

test('presets: 重装幂等（覆盖后仍可加载）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  installPresets({ home });
  strictEqual(loadRegistry(join(home, 'presets')).specs.size, 10);
});

test('presets: agent-default-model 渲染/解析往返；缺字段诚实 null', () => {
  const full = renderAgentDefaultModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'off' });
  deepStrictEqual(parseAgentDefaultModel(full), { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'off' });
  const minimal = renderAgentDefaultModel({ provider: 'p', model: 'm' });
  deepStrictEqual(parseAgentDefaultModel(minimal), { provider: 'p', model: 'm' }, '无思考深度行可解析');
  strictEqual(parseAgentDefaultModel('not: yaml: ['), null, '坏 YAML = null');
  strictEqual(parseAgentDefaultModel('agent-default-model:\n  provider: p\n'), null, '缺 model = null');
  ok(MODEL_CATALOG.includes('deepseek-v4-flash-vision-exp'), 'vision 实验档在清单');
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

  // ADR-016 修订：运行期生成的模型覆盖 patch 插在全局模型档与节点叠加之间
  const vexe = realNodeExecutable({
    home: '/tmp/orch-home',
    presetsDir: '/tmp/orch-home/presets',
    presetId: 'ux-eval',
    jobText: 'J',
    overridePatch: '/wt/.node-agent/model.patch.yaml',
  });
  const i = vexe.args.indexOf('/wt/.node-agent/model.patch.yaml');
  ok(i > 0 && vexe.args[i - 1] === '--patch', '覆盖 patch 在 argv 中');
  ok(
    i > vexe.args.indexOf('/tmp/orch-home/dsh/model.patch.yml'),
    '覆盖 patch 在全局模型档之后',
  );
  ok(i < vexe.args.indexOf('/tmp/orch-home/presets/ux-eval/node.patch.yml'), '覆盖 patch 在节点叠加之前');
});

test('presets: spawn 期模型覆盖文件生成——拷贝全局基线改写 + patch 指针（ADR-016 修订）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  const dir = join(home, 'wt', '.node-agent');
  mkdirSync(dir, { recursive: true });

  // 只改深度：型号保留全局基线（flash），effort 覆盖生效
  const patch1 = writeNodeModelOverride(dir, home, { effort: 'off' });
  const s1 = parseAgentDefaultModel(readFileSync(join(dir, 'model-settings.yaml'), 'utf8'));
  deepStrictEqual(s1, { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model, reasoningEffort: 'off' });
  ok(readFileSync(patch1, 'utf8').includes(join(dir, 'model-settings.yaml')), 'patch 指向实例 settings 文档');

  // 只改型号：深度保留全局基线（install 缺省无 effort 行 → 不落 effort）
  const patch2 = writeNodeModelOverride(dir, home, { model: 'deepseek-v4-pro' });
  const s2 = parseAgentDefaultModel(readFileSync(join(dir, 'model-settings.yaml'), 'utf8'));
  deepStrictEqual(s2, { provider: SMOKE_MODEL.provider, model: 'deepseek-v4-pro' });
  strictEqual(patch2, join(dir, 'model.patch.yaml'));

  // 全局档不可读：回退冒烟缺省（诚实降级不崩）
  const home2 = tmpRoot(t);
  mkdirSync(join(home2, 'a'), { recursive: true });
  const patch3 = writeNodeModelOverride(join(home2, 'a'), home2, { model: 'deepseek-v4-flash-vision-exp' });
  const s3 = parseAgentDefaultModel(readFileSync(join(home2, 'a', 'model-settings.yaml'), 'utf8'));
  deepStrictEqual(s3, { provider: 'deepseek-official', model: 'deepseek-v4-flash-vision-exp' });
  ok(patch3.endsWith('model.patch.yaml'));
});

test('presets: 模型清单封闭且含三个已知型号', () => {
  deepStrictEqual([...MODEL_CATALOG], ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-flash-vision-exp']);
});
