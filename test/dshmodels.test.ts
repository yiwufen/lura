import { test, type TestContext } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import { catalogIds, findPiAiDataDir, readModelCatalog, renderOverrideSettingsDoc, splitComposite } from '../src/nodespec/dshmodels.ts';

/** dsh 环境模型目录聚合（ADR-016 修订二）：目录 = dsh web 模型列表同源——
 *  deepseek-official（settings llm-deepseek.models 覆盖或缺省）+ llm-pi-ai providers（pi-ai 数据）。
 *  覆盖值 = <provider>/<型号> 复合；生成 settings 文档 = 用户 settings 全量透传 + agent-default-model 改写。 */

/** 搭一个最小 pi-ai 数据目录 + dsh settings 夹具 */
function setup(t: TestContext, settingsYaml: string): { settingsFile: string; dataDir: string } {
  const root = tmpRoot(t);
  const dataDir = join(root, 'pi-ai', 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    join(dataDir, 'zai-coding-cn.json'),
    JSON.stringify({
      'openai-completions': {
        'glm-4.7': { id: 'glm-4.7', name: 'GLM-4.7', provider: 'zai-coding-cn' },
        'glm-5-turbo': { id: 'glm-5-turbo', name: 'GLM-5-Turbo', provider: 'zai-coding-cn' },
      },
    }),
  );
  writeFileSync(join(dataDir, 'other.json'), JSON.stringify({ api: { 'm-1': { id: 'm-1' } } }));
  const settingsFile = join(root, 'settings.yaml');
  writeFileSync(settingsFile, settingsYaml);
  return { settingsFile, dataDir };
}

test('dshmodels: 目录聚合——deepseek 缺省 + settings 配置的 pi-ai provider（数据驱动）', async (t: TestContext) => {
  const { settingsFile, dataDir } = setup(
    t,
    'llm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: ZAI_CODING_CN_API_KEY\n',
  );
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(cat.groups[0], { provider: 'deepseek-official', models: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }, 'deepseek 缺省目录');
  deepStrictEqual(cat.groups[1], {
    provider: 'zai-coding-cn',
    models: [{ id: 'glm-4.7', name: 'GLM-4.7' }, { id: 'glm-5-turbo', name: 'GLM-5-Turbo' }],
  }, 'pi-ai provider 目录（含人读名）');
  ok(catalogIds(cat).includes('zai-coding-cn/glm-4.7'), '复合 id 入值域');
});

test('dshmodels: settings llm-deepseek.models 覆盖缺省目录；settings 显式 models 优先于 pi-ai 数据', async (t: TestContext) => {
  const { settingsFile, dataDir } = setup(
    t,
    'llm-deepseek:\n  models:\n    - id: deepseek-v4-flash\n    - id: deepseek-v4-flash-vision-exp\nllm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: K\n      models:\n        - id: glm-custom\n',
  );
  const cat = readModelCatalog({ settingsFile, piAiDataDir: dataDir });
  deepStrictEqual(cat.groups[0].models.map((m) => m.id), ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'], 'settings 覆盖 deepseek 目录');
  deepStrictEqual(cat.groups[1].models.map((m) => m.id), ['glm-custom'], 'settings 显式 models 优先');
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
