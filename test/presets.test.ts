import { test, type TestContext } from 'node:test';
import { strictEqual, ok, deepStrictEqual } from 'node:assert';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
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
} from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';

test('presets: 仓库模板三件齐且可加载', () => {
  const registry = loadRegistry(repoPresetsDir());
  deepStrictEqual([...registry.specs.keys()].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'implementer', 'req-analyst', 'tester', 'ux-dev', 'ux-eval']);
});

test('presets: install 复制模板 + 写 dsh 资产，注册表与内置图可直接消费', (t: TestContext) => {
  const home = tmpRoot(t);
  const r = installPresets({ home });

  deepStrictEqual([...r.installed].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'implementer', 'req-analyst', 'tester', 'ux-dev', 'ux-eval']);
  const registry = loadRegistry(r.presetsDir);
  strictEqual(registry.specs.size, 11);

  // 模板契约经内置图整体验证（PATH 检查桩掉：离线测试不依赖本机装了 dsh）
  const graph = loadBuiltinGraph('dev-flow@1.3.0', registry, { checkEnv: () => [] });
  strictEqual(graph.nodes.length, 6);
  // 旗舰交付环（ADR-024）：implementer 模板与 code-loop 同批通过
  const loop = loadBuiltinGraph('code-loop@1.0.0', registry, { checkEnv: () => [] });
  strictEqual(loop.nodes.length, 3);
  // 纪律修法（ADR-024 决策 6）：tester 伴随输出 verify-code（outputs ⊋ produces 的伴随先例，零类型流变更）
  const tester = registry.specs.get('tester')!;
  strictEqual(tester.version, '1.1.0');
  strictEqual(tester.outputs['verify-code']?.path, '.dsh-outputs/verify-code.test.ts');
  strictEqual(registry.specs.get('req-analyst')?.version, '1.1.0');
  // v5 默认路径第一跳：compose@1 与 composer 模板同批通过（ADR-010 决策 6）
  const compose = loadBuiltinGraph('compose', registry, { checkEnv: () => [] });
  strictEqual(compose.id, 'compose@1.0.0');

  // 每个模板的组装叠加与 node-spec 同目录
  for (const id of ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'implementer', 'req-analyst', 'tester', 'ux-dev', 'ux-eval']) {
    ok(existsSync(nodePatchPath(r.presetsDir, id)), `${id}/node.patch.yml`);
  }

  // dsh 资产：全局缺省档 settings + 指向它的 patch
  ok(readFileSync(modelSettingsPath(home), 'utf8').includes(SMOKE_MODEL.model));
  const patch = readFileSync(modelPatchPath(home), 'utf8');
  ok(patch.includes('- id: settings'));
  ok(patch.includes(modelSettingsPath(home)));

  // ADR-016 修订：档位/变体层废弃——只物化全局缺省档，节点默认型号随 spec（ux-eval 直接声明 vision-exp 型号）
  strictEqual(loadRegistry(r.presetsDir).specs.get('ux-eval')?.model, 'deepseek-v4-flash-vision-exp', 'spec 解析节点默认型号');
  deepStrictEqual(loadRegistry(r.presetsDir).specs.get('ux-eval')?.model_requires, ['vision'], 'spec 解析能力声明（ADR-016 修订四，显式字段）');
  ok(!existsSync(join(home, 'dsh', 'settings-pro.yaml')), '变体 settings 已废弃');
  ok(!existsSync(join(home, 'dsh', 'settings-vision.yaml')), '变体 settings 已废弃');
});

test('presets: 重装幂等（覆盖后仍可加载）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  installPresets({ home });
  strictEqual(loadRegistry(join(home, 'presets')).specs.size, 11);
});

test('presets: agent-default-model 渲染/解析往返；缺字段诚实 null', () => {
  const full = renderAgentDefaultModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'off' });
  deepStrictEqual(parseAgentDefaultModel(full), { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'off' });
  const minimal = renderAgentDefaultModel({ provider: 'p', model: 'm' });
  deepStrictEqual(parseAgentDefaultModel(minimal), { provider: 'p', model: 'm' }, '无思考深度行可解析');
  strictEqual(parseAgentDefaultModel('not: yaml: ['), null, '坏 YAML = null');
  strictEqual(parseAgentDefaultModel('agent-default-model:\n  provider: p\n'), null, '缺 model = null');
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
    join('/tmp/orch-home', 'dsh/model.patch.yml'),
    '--patch',
    join('/tmp/orch-home/presets', 'req-analyst', 'node.patch.yml'),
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
    i > vexe.args.indexOf(join('/tmp/orch-home', 'dsh/model.patch.yml')),
    '覆盖 patch 在全局模型档之后',
  );
  ok(i < vexe.args.indexOf(join('/tmp/orch-home/presets', 'ux-eval', 'node.patch.yml')), '覆盖 patch 在节点叠加之前');
});

test('presets: spawn 期模型覆盖文件生成——复合 id + 用户 settings 透传 + patch 指针（ADR-016 修订二）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  const dir = join(home, 'wt', '.node-agent');
  mkdirSync(dir, { recursive: true });

  // 只改深度：型号/provider 保留全局基线，effort 覆盖生效
  const patch1 = writeNodeModelOverride(dir, home, { effort: 'off' });
  const s1 = parseAgentDefaultModel(readFileSync(join(dir, 'model-settings.yaml'), 'utf8'));
  deepStrictEqual(s1, { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model, reasoningEffort: 'off' });
  ok(readFileSync(patch1, 'utf8').includes(join(dir, 'model-settings.yaml')), 'patch 指向实例 settings 文档');

  // 复合 id：provider 与型号都按 <provider>/<型号> 改写（跨 provider 覆盖的机制前提）
  const patch2 = writeNodeModelOverride(dir, home, { model: 'zai-coding-cn/glm-4.7' });
  const s2 = parseAgentDefaultModel(readFileSync(join(dir, 'model-settings.yaml'), 'utf8'));
  deepStrictEqual(s2, { provider: 'zai-coding-cn', model: 'glm-4.7' });
  strictEqual(patch2, join(dir, 'model.patch.yaml'));

  // 全局档不可读：回退冒烟缺省（诚实降级不崩）
  const home2 = tmpRoot(t);
  mkdirSync(join(home2, 'a'), { recursive: true });
  const patch3 = writeNodeModelOverride(join(home2, 'a'), home2, { model: 'deepseek-official/deepseek-v4-pro' });
  const s3 = parseAgentDefaultModel(readFileSync(join(home2, 'a', 'model-settings.yaml'), 'utf8'));
  deepStrictEqual(s3, { provider: 'deepseek-official', model: 'deepseek-v4-pro' });
  ok(patch3.endsWith('model.patch.yaml'));
});

test('presets: 裸型号 id（node-spec model:）生效——目录解析 provider，目录外回落基线 provider（ADR-016 修订四修复：不再静默丢弃）', (t: TestContext) => {
  const home = tmpRoot(t);
  installPresets({ home });
  const dir = join(home, 'wt', '.node-agent');
  mkdirSync(dir, { recursive: true });

  // 目录内唯一命中：裸 glm-5v-turbo 解析到 zai-coding-cn
  writeNodeModelOverride(
    dir,
    home,
    { model: 'glm-5v-turbo' },
    { groups: [{ provider: 'zai-coding-cn', models: [{ id: 'glm-5v-turbo', inputModalities: ['text', 'image'] }] }] },
  );
  deepStrictEqual(
    parseAgentDefaultModel(readFileSync(join(dir, 'model-settings.yaml'), 'utf8')),
    { provider: 'zai-coding-cn', model: 'glm-5v-turbo' },
    '裸 id 经目录解析出 provider 后改写',
  );

  // 目录外（settings 缺省态的 vision-exp）：回落基线 provider + 裸 id——
  // 修复前此处被静默丢弃（节点实际跑全局缺省 flash），显示与运行时不一致
  writeNodeModelOverride(dir, home, { model: 'deepseek-v4-flash-vision-exp' }, { groups: [] });
  deepStrictEqual(
    parseAgentDefaultModel(readFileSync(join(dir, 'model-settings.yaml'), 'utf8')),
    { provider: SMOKE_MODEL.provider, model: 'deepseek-v4-flash-vision-exp' },
    '目录外 = 基线 provider + 裸 id（fail-loud，配置错误由 dsh 请求期报错）',
  );
});
