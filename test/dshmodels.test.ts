import { test, type TestContext } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import {
  catalogIds,
  checkVisionRequirement,
  findDshPackageRoot,
  findPiAiDataDir,
  readModelCatalog,
  renderOverrideSettingsDoc,
  resolveModelComposite,
  splitComposite,
} from '../src/nodespec/dshmodels.ts';

/** dsh 环境模型目录聚合（ADR-016 修订二/四）：目录 = dsh web 模型列表同源——
 *  deepseek-official（settings llm-deepseek.models 覆盖或缺省）+ llm-pi-ai providers（pi-ai 数据）。
 *  覆盖值 = <provider>/<型号> 复合；能力 = 声明（inputModalities/input，出口统一 inputModalities），
 *  未声明一律 text——判定零型号本质推断。 */

/** 搭一个最小 pi-ai 数据目录 + dsh settings 夹具 */
function setup(t: TestContext, settingsYaml: string): { settingsFile: string; dataDir: string } {
  const root = tmpRoot(t);
  const dataDir = join(root, 'pi-ai', 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    join(dataDir, 'zai-coding-cn.json'),
    JSON.stringify({
      'openai-completions': {
        'glm-4.7': { id: 'glm-4.7', name: 'GLM-4.7', provider: 'zai-coding-cn', input: ['text'] },
        'glm-5-turbo': { id: 'glm-5-turbo', name: 'GLM-5-Turbo', provider: 'zai-coding-cn', input: ['text'] },
        'glm-5v-turbo': { id: 'glm-5v-turbo', name: 'GLM-5V-Turbo', provider: 'zai-coding-cn', input: ['text', 'image'] },
      },
    }),
  );
  writeFileSync(join(dataDir, 'other.json'), JSON.stringify({ api: { 'm-1': { id: 'm-1' } } }));
  const settingsFile = join(root, 'settings.yaml');
  writeFileSync(settingsFile, settingsYaml);
  return { settingsFile, dataDir };
}

test('dshmodels: 目录聚合——deepseek 缺省（无模态声明 = text）+ pi-ai provider（input 声明透传）', async (t: TestContext) => {
  const { settingsFile, dataDir } = setup(
    t,
    'llm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: ZAI_CODING_CN_API_KEY\n',
  );
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(
    cat.groups[0],
    { provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }, { id: 'deepseek-v4-pro', inputModalities: ['text'] }] },
    'deepseek 缺省目录：兜底常量不带模态，未声明一律 text',
  );
  deepStrictEqual(cat.groups[1], {
    provider: 'zai-coding-cn',
    models: [
      { id: 'glm-4.7', name: 'GLM-4.7', inputModalities: ['text'] },
      { id: 'glm-5-turbo', name: 'GLM-5-Turbo', inputModalities: ['text'] },
      { id: 'glm-5v-turbo', name: 'GLM-5V-Turbo', inputModalities: ['text', 'image'] },
    ],
  }, 'pi-ai provider 目录：内置 input 声明透传（image 型号可判）');
  ok(catalogIds(cat).includes('zai-coding-cn/glm-4.7'), '复合 id 入值域');
});

test('dshmodels: settings llm-deepseek.models 覆盖（含 inputModalities 声明）；settings 显式 models 优先于 pi-ai 数据', async (t: TestContext) => {
  const { settingsFile, dataDir } = setup(
    t,
    'llm-deepseek:\n  models:\n    - id: deepseek-v4-flash\n    - id: deepseek-v4-flash-vision-exp\n      inputModalities: [text, image]\nllm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: K\n      models:\n        - id: glm-custom\n',
  );
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(
    cat.groups[0].models,
    [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }, { id: 'deepseek-v4-flash-vision-exp', inputModalities: ['text', 'image'] }],
    'settings 覆盖 deepseek 目录且声明生效',
  );
  deepStrictEqual(
    cat.groups[1].models,
    [{ id: 'glm-custom', inputModalities: ['text'] }],
    'settings 显式 models 优先；目录外 id 无声明回落 text',
  );
});

test('dshmodels: pi-ai 合并链——entry.input ?? 内置按 id ?? defaultInput；modelOverrides 给内置型号补声明', async (t: TestContext) => {
  const { settingsFile, dataDir } = setup(
    t,
    'llm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: K\n'
      + '      defaultInput: [text, image]\n'
      + '      models:\n'
      + '        - id: glm-4.7\n'                                   // 无声明 → 内置按 id（text）
      + '        - id: glm-4.7-air\n'                               // 目录外无声明 → defaultInput（text+image）
      + '        - id: glm-5v-turbo\n'
      + '          input: [text]\n'                                 // 显式声明压过内置 image（用户事实优先）
      + '        - id: glm-vision-custom\n'
      + '          input: [text, image]\n',                          // 目录外但显式声明
  );
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(
    cat.groups[1].models,
    [
      { id: 'glm-4.7', name: 'GLM-4.7', inputModalities: ['text'] },
      { id: 'glm-4.7-air', inputModalities: ['text', 'image'] },
      { id: 'glm-5v-turbo', name: 'GLM-5V-Turbo', inputModalities: ['text'] },
      { id: 'glm-vision-custom', inputModalities: ['text', 'image'] },
    ],
    '合并链复刻 dsh-llm-pi-ai：entry.input ?? 内置 ?? defaultInput',
  );
});

test('dshmodels: pi-ai modelOverrides（无清单形态）给内置型号补声明——漏读会误杀合法配置', async (t: TestContext) => {
  const { settingsFile, dataDir } = setup(
    t,
    'llm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: K\n      modelOverrides:\n        glm-4.7:\n          input: [text, image]\n',
  );
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(
    cat.groups[1].models.find((m) => m.id === 'glm-4.7'),
    { id: 'glm-4.7', name: 'GLM-4.7', inputModalities: ['text', 'image'] },
    'modelOverrides 补丁生效；未被补丁的内置型号保持原声明',
  );
  deepStrictEqual(
    cat.groups[1].models.find((m) => m.id === 'glm-5v-turbo')?.inputModalities,
    ['text', 'image'],
    '未被补丁的内置 image 型号不受影响',
  );
});

test('dshmodels: pi-ai 数据缺失的 provider 诚实缺席；坏 YAML settings = 仅 deepseek 缺省', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const settingsFile = join(root, 'settings.yaml');
  writeFileSync(settingsFile, 'llm-pi-ai:\n  providers:\n    no-data-provider:\n      apiKeyEnv: K\n');
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(cat.groups.map((g) => g.provider), ['deepseek-official'], '无数据 provider 跳过不造假');

  writeFileSync(settingsFile, 'not: [yaml');
  const bad = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(bad.groups.map((g) => g.provider), ['deepseek-official'], '坏 settings 降级缺省目录');
});

test('dshmodels: 复合 id 拆分——首个斜杠分隔，无斜杠/空段 = null', () => {
  deepStrictEqual(splitComposite('zai-coding-cn/glm-4.7'), ['zai-coding-cn', 'glm-4.7']);
  deepStrictEqual(splitComposite('deepseek-official/deepseek-v4-pro'), ['deepseek-official', 'deepseek-v4-pro']);
  strictEqual(splitComposite('plain-model'), null, '裸 id 非复合');
  strictEqual(splitComposite('/leading'), null);
  strictEqual(splitComposite('trailing/'), null);
});

test('dshmodels: 生成 settings 文档 = 用户 settings 全量透传 + agent-default-model 改写', async (t: TestContext) => {
  const { settingsFile } = setup(
    t,
    'ui-onboarding:\n  welcomeNoticeVersion: 1\nllm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: ZAI_CODING_CN_API_KEY\nagent-default-model:\n  provider: deepseek-official\n  model: deepseek-v4-flash\n  reasoningEffort: high\n',
  );
  const doc = renderOverrideSettingsDoc(
    { provider: 'zai-coding-cn', model: 'glm-4.7', reasoningEffort: 'off' },
    settingsFile,
  );
  ok(doc.includes('zai-coding-cn'), 'llm-pi-ai 插件段随文档透传（整文档替换语义下缺段 = provider 未注册）');
  ok(doc.includes('apiKeyEnv: ZAI_CODING_CN_API_KEY'), '凭据引用段保留');
  ok(doc.includes('model: glm-4.7'), 'agent-default-model 已改写');
  ok(doc.includes('reasoningEffort: off'), '思考深度已改写');
  ok(doc.includes('welcomeNoticeVersion: 1'), '无关段原样保留');
  ok(!doc.includes('deepseek-v4-flash'), '旧缺省型号不再出现');
});

test('dshmodels: findPiAiDataDir 无 dsh 环境 = null（桩/裸环境诚实降级）', () => {
  strictEqual(findPiAiDataDir('/nonexistent-path-dir'), null);
});

test('dshmodels: findDshPackageRoot——PATH 入口在包树内上溯命中包根（跨宿主）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const pkg = join(root, 'pkg');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  writeFileSync(join(pkg, 'bin', 'dsh'), '#!/bin/sh\n');
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh' }));
  strictEqual(
    findDshPackageRoot(join(pkg, 'bin')),
    realpathSync(pkg),
    'win32 靠裸名兜底、POSIX 靠单名解析，realpath 归一后命中包根',
  );
});

test('dshmodels: win32 npm shim 环境——shim 副本抽真身后定位包根，目录聚合恢复（win32 宿主实锚）', async (t: TestContext) => {
  if (process.platform !== 'win32') {
    // win32 方言实形态（.cmd shim 副本 + 宿主 realpath/PATHEXT）；跨宿主 shim 语义由
    // pathenv.commandEntryCandidates 参数化用例锚。以 skip 如实呈现——早退的绿勾是零验证。
    t.skip('win32 宿主实锚');
    return;
  }
  const root = tmpRoot(t);
  const bin = join(root, 'npm-bin');
  const pkg = join(bin, 'node_modules', '@deepseek-ai', 'dsh');
  const dataDir = join(pkg, 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'providers', 'data');
  mkdirSync(join(pkg, 'lib'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'zai-coding-cn.json'), JSON.stringify({
    'openai-completions': { 'glm-5.3': { id: 'glm-5.3', name: 'GLM-5.3', input: ['text'] } },
  }));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh' }));
  writeFileSync(join(pkg, 'lib', 'bin.js'), '// entry\n');
  // npm 全局装形态：shim 副本在 bin 目录，%dp0% 变量引用包内真身（与实机 dsh.cmd 同款）
  writeFileSync(join(bin, 'dsh.cmd'), `@ECHO off\r\nSET dp0=%~dp0\r\n"%dp0%\\node.exe"  "%dp0%\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*\r\n`);
  strictEqual(findDshPackageRoot(bin), realpathSync(pkg), 'shim 真身上溯命中包根（修复前 realpath 停在 shim 恒 null）');
  strictEqual(findPiAiDataDir(bin), realpathSync(dataDir));
  const settingsFile = join(root, 'settings.yaml');
  writeFileSync(settingsFile, 'llm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: ZAI_CODING_CN_API_KEY\n');
  const cat = readModelCatalog({ settingsFile, pathEnv: bin });
  deepStrictEqual(
    cat.groups.find((g) => g.provider === 'zai-coding-cn')?.models,
    [{ id: 'glm-5.3', name: 'GLM-5.3', inputModalities: ['text'] }],
    'web /api/models 同链路：settings 声明的 provider 组不再被静默丢弃',
  );
});

test('dshmodels: 裸 id 解析——目录命中（优先基线组 → 唯一命中）；目录外回落基线 provider', () => {
  const catalog = {
    groups: [
      { provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }] },
      { provider: 'zai-coding-cn', models: [{ id: 'glm-4.7', inputModalities: ['text'] }, { id: 'glm-5v-turbo', inputModalities: ['text', 'image'] }] },
      { provider: 'other', models: [{ id: 'glm-4.7', inputModalities: ['text'] }] },
    ],
  };
  strictEqual(resolveModelComposite('deepseek-official/deepseek-v4-flash', catalog, 'deepseek-official'), 'deepseek-official/deepseek-v4-flash', '复合形态原样返回');
  strictEqual(resolveModelComposite('deepseek-v4-flash', catalog, 'deepseek-official'), 'deepseek-official/deepseek-v4-flash', '基线组内命中');
  strictEqual(resolveModelComposite('glm-5v-turbo', catalog, 'deepseek-official'), 'zai-coding-cn/glm-5v-turbo', '非基线组唯一命中');
  strictEqual(resolveModelComposite('glm-4.7', catalog, 'zai-coding-cn'), 'zai-coding-cn/glm-4.7', '基线组为 zai 时组内优先');
  strictEqual(resolveModelComposite('deepseek-v4-flash-vision-exp', catalog, 'deepseek-official'), 'deepseek-official/deepseek-v4-flash-vision-exp', '目录外回落基线 provider + 裸 id（fail-loud）');
  strictEqual(resolveModelComposite('glm-4.7', catalog, 'deepseek-official'), 'deepseek-official/glm-4.7', '目录外且跨组重名歧义 = 回落基线（不猜）');
});

test('dshmodels: 发起期能力判定矩阵——声明事实三态（image 有/无/目录外）× 有效型号三源', () => {
  const catalog = {
    groups: [
      {
        provider: 'deepseek-official',
        models: [
          { id: 'deepseek-v4-flash', inputModalities: ['text'] },
          { id: 'deepseek-v4-pro', inputModalities: ['text'] },
        ],
      },
      { provider: 'zai-coding-cn', models: [{ id: 'glm-4.7', inputModalities: ['text'] }, { id: 'glm-5v-turbo', inputModalities: ['text', 'image'] }] },
    ],
  };
  const base = { provider: 'deepseek-official', model: 'deepseek-v4-flash' };
  const visionNode = { name: 'ux-eval', spec: { model: 'deepseek-v4-flash-vision-exp', model_requires: ['vision'] } };
  const plainNode = { name: 'coder', spec: { model: undefined, model_requires: undefined } };

  // 覆盖三态
  deepStrictEqual(
    checkVisionRequirement([visionNode], { 'ux-eval': 'deepseek-official/deepseek-v4-flash' }, catalog, base),
    { errors: ['node \'ux-eval\' 需要 vision（model_requires），有效型号 \'deepseek-official/deepseek-v4-flash\' 无 image 输入声明（inputModalities: [text]）——dsh 将拒绝图片输入；请改选带 image 声明的型号，或在 dsh settings 中为该型号声明 inputModalities'], warnings: [] },
    '覆盖到无 image 声明型号 = error（用户实测场景）',
  );
  deepStrictEqual(
    checkVisionRequirement([visionNode], { 'ux-eval': 'zai-coding-cn/glm-5v-turbo' }, catalog, base),
    { errors: [], warnings: [] },
    '覆盖到 image 声明型号 = 放行',
  );
  deepStrictEqual(
    checkVisionRequirement([visionNode], { 'ux-eval': 'zai-coding-cn/glm-9-unlisted' }, catalog, base).errors.length,
    0,
    '覆盖值域必在目录内（CLI 值域校验），此形态由警告分支覆盖（见下）',
  );

  // spec.model 默认（目录外 → fail-open 警告）
  const specDefault = checkVisionRequirement([visionNode], undefined, catalog, base);
  strictEqual(specDefault.errors.length, 0, 'spec.model 目录外无事实 = 不拦');
  strictEqual(specDefault.warnings.length, 1, '放行伴随提示');
  ok(specDefault.warnings[0]!.includes("不在模型目录内"), '提示文案点名型号与原因');

  // spec.model 目录内命中（settings 声明形态）= 放行
  const withVisionInCatalog = { name: 'ux-eval', spec: { model: 'deepseek-v4-flash-vision-exp', model_requires: ['vision'] } };
  const catWithVision = {
    groups: [
      { provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash-vision-exp', inputModalities: ['text', 'image'] }] },
    ],
  };
  deepStrictEqual(
    checkVisionRequirement([withVisionInCatalog], undefined, catWithVision, base),
    { errors: [], warnings: [] },
    'spec.model 目录内 image 声明 = 放行',
  );

  // 无声明节点 = 全放行（自由选择语义保留）
  deepStrictEqual(
    checkVisionRequirement([plainNode], { coder: 'deepseek-official/deepseek-v4-flash' }, catalog, base),
    { errors: [], warnings: [] },
    '未声明 model_requires 的节点不参与判定',
  );

  // needs-vision 节点无任何型号来源 → 全局缺省（flash，text）= error（可行动的拒绝文案）
  const noSource = { name: 'ux-eval', spec: { model: undefined, model_requires: ['vision'] } };
  const globalDefault = checkVisionRequirement([noSource], undefined, catalog, base);
  strictEqual(globalDefault.errors.length, 1, 'needs-vision 节点落在 text 全局缺省 = 拒绝');
  ok(globalDefault.errors[0]!.includes('deepseek-official/deepseek-v4-flash'), '报因点名有效型号');
});
