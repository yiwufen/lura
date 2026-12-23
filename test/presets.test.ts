import { test, type TestContext } from 'node:test';
import { strictEqual, ok, deepStrictEqual, throws as assertThrows } from 'node:assert';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import {
  installPresets,
  repoPresetsDir,
  nodePatchPath,
  renderAgentDefaultModelPatch,
  writeNodeModelOverride,
  agentBaseModel,
  SMOKE_MODEL,
} from '../src/nodespec/install.ts';
import {
  agentDefaultModelEntry,
  profilePatchPathIn,
  readProfilePatch,
} from '../src/nodespec/dshmodels.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { MANIFEST_FILE, writeManifest, type PresetManifest } from '../src/nodespec/manifest.ts';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';
import { APPROACH_SECTIONS, SPEC_SECTIONS } from '../src/report/sections.ts';

test('presets: 仓库模板三件齐且可加载', () => {
  const registry = loadRegistry(repoPresetsDir());
  deepStrictEqual([...registry.specs.keys()].sort(), ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'implementer', 'req-analyst', 'tester', 'ux-dev', 'ux-eval', 'verifier']);
});

test('presets: tester 环境事实沉淀纪律（引用 + 回写）成文于 completion（design ADR-023 增补）', () => {
  const tester = loadRegistry(repoPresetsDir()).specs.get('tester')!;
  // 存在性断言（不变量层）：引用纪律（项目级环境事实 skill 为准）与回写约定（notes 供人审固化）
  ok(tester.completion.includes('.dsh/skills/verify-'), 'completion 含项目级环境事实 skill 引用纪律');
  ok(tester.completion.includes('notes'), 'completion 含 test-report notes 回写约定');
  // 边界成文：验证判断与配方不进 preset 文本沉淀面
  ok(tester.completion.includes('不写进') || tester.completion.includes('不进'), '沉淀边界（验证配方不沉淀）在 completion 成文');
});

test('presets: 交付主链版本全仓无漂移（node-spec / usage 表 / 插件 references 表 / 图引用）', () => {
  const repoRoot = join(import.meta.dirname, '..');
  const registry = loadRegistry(repoPresetsDir());
  // preset 表行版本与 node-spec 一致（usage.md 与经 skill:refs 生成的 references/graphs.md 同源）；
  // M37 起覆盖交付主链三件——此前只盯 tester，implementer 的 usage 行落后两个版本无人察觉
  for (const id of ['req-analyst', 'implementer', 'tester']) {
    const version = registry.specs.get(id)!.version;
    for (const rel of ['docs/usage.md', join('plugins', 'lura', 'skills', 'lura', 'references', 'graphs.md')]) {
      const row = readFileSync(join(repoRoot, rel), 'utf8')
        .split('\n')
        .find((l) => l.startsWith(`| \`${id}\` |`));
      ok(row, `${rel} 含 ${id} 表行`);
      strictEqual(row!.match(new RegExp(`^\\| \`${id}\` \\| (\\S+) \\|`))![1], version, `${rel} ${id} 行版本与 node-spec 一致`);
    }
  }
  // 图引用语义不破：交付主链三件以 1.x range 被内置图引用（minor bump ⊆ 1.x）
  const refsOf = (graph: string, id: string): boolean =>
    readFileSync(join(repoRoot, 'graphs', graph), 'utf8').includes(`preset: ${id}@1.x`);
  ok(refsOf('dev-flow@1.3.0.yml', 'tester') && refsOf('dev-flow@1.3.0.yml', 'req-analyst'), 'dev-flow 的 tester / req-analyst 1.x 引用保持');
  for (const id of ['req-analyst', 'implementer', 'tester']) {
    ok(refsOf('code-loop@1.0.0.yml', id), `code-loop 的 ${id}@1.x 引用保持`);
  }
});

test('presets: 判据对账纪律成文（ADR-027）——req-analyst 对账、tester 任务原文优先与报而不红、implementer 思路两节', () => {
  const registry = loadRegistry(repoPresetsDir());
  // 存在性断言（不变量层，不钉措辞全文）
  const req = registry.specs.get('req-analyst')!.completion;
  for (const anchor of ['不得放宽', '落点', '需人审', '标准检查']) {
    ok(req.includes(anchor), `req-analyst completion 含「${anchor}」`);
  }
  // 规格制品固定两节：标题原样使用（报告读面按同一常量上浮）
  for (const name of SPEC_SECTIONS) {
    ok(req.includes(`## ${name}`), `req-analyst completion 含固定小节「## ${name}」`);
  }
  ok(req.includes('行为要求不得降级'), '行为要求不降级为字符串存在性检查');
  const tester = registry.specs.get('tester')!.completion;
  // 判据优先级：任务原文排在 spec 验收清单之前
  ok(/任务原文\s*>\s*inputs\/spec\.md/.test(tester), '判据优先级：任务原文 > spec 验收清单');
  for (const anchor of ['reservations', 'unverified', '标准检查', '范围收窄', '落点被换掉', '恒真断言', '不得只重跑生产节点自带的测试套件']) {
    ok(tester.includes(anchor), `tester completion 含「${anchor}」`);
  }
  // 思路制品固定两节：标题原样使用（报告读面按同一常量上浮）
  const impl = registry.specs.get('implementer')!.completion;
  for (const name of APPROACH_SECTIONS) {
    ok(impl.includes(`## ${name}`), `implementer completion 含固定小节「## ${name}」`);
  }
});

test('presets: install 复制模板（不再物化 <home>/dsh 模型资产——ADR-025 全局档在 profile patch），注册表与内置图可直接消费', (t: TestContext) => {
  const home = tmpRoot(t);
  const profilePatch = join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml');
  const r = installPresets({ home, profilePatch, dshHomeDir: join(home, 'dshhome') });

  // ADR-036：随包直接读、不复制进用户目录——默认安装零复制，注册表全部来自随包目录
  const ALL = ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'implementer', 'req-analyst', 'tester', 'ux-dev', 'ux-eval', 'verifier'];
  deepStrictEqual(r.bundled, ALL);
  deepStrictEqual(r.installed, [], '默认安装不复制随包模板');
  deepStrictEqual(r.cleaned, []);
  deepStrictEqual(r.retired, []);
  strictEqual(r.migratedFrom, null, '无旧资产可迁移');
  ok(existsSync(r.presetsDir), '用户层目录建立');
  deepStrictEqual(readdirSync(r.presetsDir), [], '用户层无副本');
  const registry = loadRegistry(r.presetsDir);
  strictEqual(registry.specs.size, 12);
  deepStrictEqual([...registry.sources.values()].filter((s) => s === 'user'), [], '全部由随包供给');
  for (const id of ALL) strictEqual(registry.presetDir(id), join(repoPresetsDir(), id), `${id} 来源目录 = 随包`);

  // 模板契约经内置图整体验证（PATH 检查桩掉：离线测试不依赖本机装了 dsh）
  const graph = loadBuiltinGraph('dev-flow@1.3.0', registry, { checkEnv: () => [] });
  strictEqual(graph.nodes.length, 6);
  // 旗舰交付环（ADR-024）：implementer 模板与 code-loop 同批通过
  const loop = loadBuiltinGraph('code-loop@1.0.0', registry, { checkEnv: () => [] });
  strictEqual(loop.nodes.length, 3);
  // 纪律修法（ADR-024 决策 6）：tester 伴随输出 verify-code（outputs ⊋ produces 的伴随先例，零类型流变更）
  // 环境事实沉淀纪律（design ADR-023 增补 2026-11-12）：tester@1.2.0
  // 判据对账纪律（ADR-027 2026-11-27）：tester@1.3.0、implementer@1.2.0
  // 预算档位修订（ADR-009 决策 10，2026-12-20）：req-analyst@1.3.0、arch@1.3.0
  const tester = registry.specs.get('tester')!;
  strictEqual(tester.version, '1.3.0');
  strictEqual(tester.outputs['verify-code']?.path, '.dsh-outputs/verify-code.test.ts');
  strictEqual(registry.specs.get('req-analyst')?.version, '1.3.0');
  strictEqual(registry.specs.get('arch')?.version, '1.3.0');
  strictEqual(registry.specs.get('implementer')?.version, '1.2.0');
  // 角色档位退役（ADR-035）：内置 preset 不再声明 wall_clock_s / max_tokens——预算来源只有 run 覆盖与异常兜底
  for (const spec of registry.specs.values()) {
    strictEqual(spec.budget?.wall_clock_s, undefined, `${spec.id} 不声明墙钟档位`);
    strictEqual(spec.budget?.max_tokens, undefined, `${spec.id} 不声明 token 档位`);
  }
  strictEqual(registry.specs.get('implementer')?.budget?.max_attempts, 2, 'max_attempts 仍解析（仅记录，重试权威在图）');
  // 思路制品增补（design §13.1 2026-11-12）：解题型生产者声明 approach 伴随输出；
  // 验证/评估者与机械执行节点不产（独立验证角色/无方案选择空间）；composer 例外（routing-decision 即思路同构物）
  for (const id of ['arch', 'coder', 'conflict-resolver', 'generalist', 'implementer', 'ux-dev']) {
    strictEqual(registry.specs.get(id)?.outputs.approach?.path, '.dsh-outputs/approach.md', `${id} 产思路制品`);
  }
  for (const id of ['composer', 'deployer', 'req-analyst', 'tester', 'ux-eval', 'verifier']) {
    strictEqual(registry.specs.get(id)?.outputs.approach, undefined, `${id} 不产思路制品`);
  }
  // ADR-010 决策 10/11/12：composer——graph 可选输出（拒绝出口）+ 四维决策记录 + 需求成立性先行；
  // 1.4.0：roster 不再携带预算（ADR-035）
  const composerSpec = registry.specs.get('composer')!;
  strictEqual(composerSpec.version, '1.4.0');
  strictEqual(composerSpec.outputs['graph']?.optional, true, 'graph 为可选输出（不产图时只写决策记录）');
  ok(composerSpec.completion.includes('需求成立性'), '完成标准含需求成立性检查');
  ok(composerSpec.completion.includes('"交付充分性"'), '决策记录四维');
  ok(composerSpec.completion.includes('"form": "rejected"'), '拒绝形态写入完成标准');
  const composerPatch = readFileSync(join(registry.presetDir('composer'), 'node.patch.yml'), 'utf8');
  ok(composerPatch.includes('form: rejected'), '人格含拒绝出口');
  const composerPreset = readFileSync(join(registry.presetDir('composer'), 'preset.yml'), 'utf8');
  ok(composerPreset.includes('拒绝记录') && !composerPreset.includes('ADR-') && !composerPreset.includes('v1.3.0'), '模板描述含拒绝出口、不含 ADR 编号，也不重复版本号（版本由 version 字段钉）');
  // v5 默认路径第一跳：compose@1 与 composer 模板同批通过（ADR-010 决策 6）
  const compose = loadBuiltinGraph('compose', registry, { checkEnv: () => [] });
  strictEqual(compose.id, 'compose@1.0.0');
  // 原子图族（ADR-026）：verifier 自足验证者模板与 verify-single 同批通过
  const verifySingle = loadBuiltinGraph('verify-single', registry, { checkEnv: () => [] });
  strictEqual(verifySingle.id, 'verify-single@1.0.0');
  strictEqual(registry.specs.get('verifier')?.consumes.length, 0, 'verifier 自足（consumes []）');
  strictEqual(registry.specs.get('verifier')?.outputs['verify-code']?.path, '.dsh-outputs/verify-code.test.ts', 'verifier 伴随验证代码（tester 同型）');

  // 每个模板的组装叠加与 node-spec 同目录
  for (const id of ['arch', 'coder', 'composer', 'conflict-resolver', 'deployer', 'generalist', 'implementer', 'req-analyst', 'tester', 'ux-dev', 'ux-eval', 'verifier']) {
    ok(existsSync(nodePatchPath(registry.presetDir(id))), `${id}/node.patch.yml`);
  }

  // ADR-025：<home>/dsh/ 模型资产不再物化（全局档 = profile patch 的 agent-default-model entry）
  ok(!existsSync(join(home, 'dsh')), 'dsh 资产目录整体不再生成');
  deepStrictEqual(agentBaseModel({ profilePatch }), { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model }, 'patch 无 entry = 读面回落冒烟档');

  // ADR-016 修订：节点默认型号随 spec（ux-eval 直接声明 vision-exp 型号）
  strictEqual(loadRegistry(r.presetsDir).specs.get('ux-eval')?.model, 'deepseek-v4-flash-vision-exp', 'spec 解析节点默认型号');
  deepStrictEqual(loadRegistry(r.presetsDir).specs.get('ux-eval')?.model_requires, ['vision'], 'spec 解析能力声明（ADR-016 修订四，显式字段）');
});

test('presets: install 单次迁移旧 <home>/dsh/settings.yaml 进 profile patch（patch 已有同 id entry 不覆盖）', (t: TestContext) => {
  const home = tmpRoot(t);
  const profilePatch = join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(home, 'dsh'), { recursive: true });
  writeFileSync(
    join(home, 'dsh', 'settings.yaml'),
    'agent-default-model:\n  provider: zai-coding-cn\n  model: glm-5.3-flash\nllm-pi-ai:\n  providers:\n    zai-coding-cn:\n      apiKeyEnv: ZAI_CODING_CN_API_KEY\n',
  );

  const r = installPresets({ home, profilePatch, dshHomeDir: join(home, 'dshhome') });
  strictEqual(r.migratedFrom, join(home, 'dsh', 'settings.yaml'), '迁移来源上报');
  ok(existsSync(`${join(home, 'dsh', 'settings.yaml')}.migrated`), '旧文件改名 .migrated 留档');
  const entries = readProfilePatch(profilePatch);
  deepStrictEqual(
    agentDefaultModelEntry(entries),
    { provider: 'zai-coding-cn', model: 'glm-5.3-flash' },
    'agent-default-model 段迁入 patch entry',
  );
  ok(entries.some((e) => e.id === 'llm-pi-ai' && typeof e.config?.['providers'] === 'object'), 'llm-pi-ai 段迁入 patch entry');

  // patch 已有 entry 时用户 patch 优先，不覆盖；幂等重装不再迁移
  writeFileSync(profilePatch, '- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: deepseek-v4-flash\n');
  const again = installPresets({ home, profilePatch, dshHomeDir: join(home, 'dshhome') });
  strictEqual(again.migratedFrom, null, '旧文件已改名，二次安装无迁移');
  strictEqual(readProfilePatch(profilePatch).length, 1, '既有 patch entry 不被覆盖');
});

test('presets: 重装幂等（二次安装零动作）', (t: TestContext) => {
  const home = tmpRoot(t);
  const profilePatch = join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml');
  installPresets({ home, profilePatch, dshHomeDir: join(home, 'dshhome') });
  const again = installPresets({ home, profilePatch, dshHomeDir: join(home, 'dshhome') });
  deepStrictEqual([again.installed, again.cleaned, again.retired], [[], [], []]);
  strictEqual(loadRegistry(join(home, 'presets')).specs.size, 12);
});

test('presets: 升级场景（ADR-036）——旧版安装器落下的托管副本不再卡升级：随包接管、不读旧 node-spec；改过的副本用户目录优先', (t: TestContext) => {
  const home = tmpRoot(t);
  const userDir = join(home, 'presets');
  // 旧版（如 0.7）安装器形态：req-analyst 副本 + 完整清单；node-spec 还是旧内容——声明 requires dsh（Codex-only 机器上曾把图校验卡死）
  cpSync(join(repoPresetsDir(), 'req-analyst'), join(userDir, 'req-analyst'), { recursive: true });
  const stale = parseYaml(readFileSync(join(userDir, 'req-analyst', 'node-spec.yml'), 'utf8')) as Record<string, unknown>;
  stale.environment = { requires: ['dsh'] };
  writeFileSync(join(userDir, 'req-analyst', 'node-spec.yml'), stringifyYaml(stale));
  writeManifest(join(userDir, 'req-analyst'), '0.7.0');

  // 升级后不跑任何命令：注册表直接以随包为准（旧副本被接管，不解析它的 node-spec）
  const registry = loadRegistry(userDir);
  strictEqual(registry.sources.get('req-analyst'), 'bundled', '托管副本由随包接管');
  strictEqual(registry.presetDir('req-analyst'), join(repoPresetsDir(), 'req-analyst'));
  strictEqual(registry.specs.get('req-analyst')?.version, '1.3.0', '解析的是随包 node-spec');
  deepStrictEqual([...registry.sources.values()].filter((s) => s === 'user'), []);
  const copy = registry.copies.find((c) => c.id === 'req-analyst')!;
  strictEqual(copy.disposition, 'managed');
  strictEqual(copy.installedFrom, '0.7.0');
  // 图校验不再被旧副本的 requires dsh 卡住：checkEnv 只会被问到随包 node-spec 的环境要求（空）
  const asked: string[] = [];
  const graph = loadBuiltinGraph('dev-flow@1.3.0', registry, { checkEnv: (exe) => { asked.push(exe); return false; } });
  strictEqual(graph.nodes.length, 6);
  deepStrictEqual(asked, [], '随包 preset 零环境要求——旧副本的 requires dsh 没有被读到');

  // 安装后改过（清单漂移）= 定制副本：用户目录优先，旧 node-spec 照常生效、图校验如实报缺 dsh
  writeFileSync(join(userDir, 'req-analyst', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  const custom = loadRegistry(userDir);
  strictEqual(custom.sources.get('req-analyst'), 'user', '定制副本用户目录优先');
  strictEqual(custom.presetDir('req-analyst'), join(userDir, 'req-analyst'));
  strictEqual(custom.specs.get('req-analyst')?.environment.requires[0], 'dsh', '定制副本的 node-spec 原样生效');
  assertThrows(() => loadBuiltinGraph('dev-flow@1.3.0', custom, { checkEnv: () => false }), /environment requires 'dsh' not found on PATH/);
  const m = JSON.parse(readFileSync(join(userDir, 'req-analyst', MANIFEST_FILE), 'utf8')) as PresetManifest;
  strictEqual(m.source, undefined, '旧清单无 source 字段');

  // 日常 presets install 不移动定制副本，用户目录继续优先
  const kept = installPresets({ home, profilePatch: join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml'), dshHomeDir: join(home, 'dshhome') });
  deepStrictEqual(kept.retired, []);
  strictEqual(loadRegistry(userDir).sources.get('req-analyst'), 'user', '默认安装保留定制副本');

  // 显式 --reset-official 才把它备份到唯一目录，随包版本回到生效
  const r = installPresets({
    home,
    resetOfficial: true,
    profilePatch: join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml'),
    dshHomeDir: join(home, 'dshhome'),
  });
  deepStrictEqual(r.retired, ['req-analyst']);
  strictEqual(r.retiredTo['req-analyst'], join(userDir, '.retired', 'req-analyst'));
  ok(existsSync(join(userDir, '.retired', 'req-analyst', 'node.patch.yml')), '备份在场');
  strictEqual(loadRegistry(userDir).sources.get('req-analyst'), 'bundled');
});

test('presets: 默认安装零改动；--reset-official 只删整树一致副本，带新增文件/旧版/改过副本均唯一备份且不覆盖既有备份', (t: TestContext) => {
  const home = tmpRoot(t);
  const userDir = join(home, 'presets');
  const opts = {
    home,
    profilePatch: join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml'),
    dshHomeDir: join(home, 'dshhome'),
  };
  // 完全一致的托管副本：显式重置时唯一可自动删除的类别
  cpSync(join(repoPresetsDir(), 'deployer'), join(userDir, 'deployer'), { recursive: true });
  writeManifest(join(userDir, 'deployer'), '0.7.0');
  // 清单干净但用户新增了文件：整树不一致，绝不能删除
  cpSync(join(repoPresetsDir(), 'coder'), join(userDir, 'coder'), { recursive: true });
  writeManifest(join(userDir, 'coder'), '0.7.0');
  writeFileSync(join(userDir, 'coder', 'notes.md'), '# 用户备注\n');
  // 修改过的定制副本
  cpSync(join(repoPresetsDir(), 'tester'), join(userDir, 'tester'), { recursive: true });
  writeManifest(join(userDir, 'tester'), '0.7.0');
  writeFileSync(join(userDir, 'tester', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  // 清单干净但内容属于旧版随包
  cpSync(join(repoPresetsDir(), 'arch'), join(userDir, 'arch'), { recursive: true });
  writeFileSync(join(userDir, 'arch', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 旧版随包}\n');
  writeManifest(join(userDir, 'arch'), '0.7.0');
  // 既有同名备份：重置时必须避开且原样保留
  mkdirSync(join(userDir, '.retired', 'coder'), { recursive: true });
  writeFileSync(join(userDir, '.retired', 'coder', 'sentinel.txt'), '不要覆盖\n');

  const plain = installPresets(opts);
  deepStrictEqual([plain.cleaned, plain.retired, plain.installed], [[], [], []]);
  for (const id of ['coder', 'tester', 'arch', 'deployer']) {
    ok(existsSync(join(userDir, id)), `默认安装保留 ${id}`);
  }
  ok(existsSync(join(userDir, 'coder', 'notes.md')), '默认安装不删除用户新增文件');
  strictEqual(loadRegistry(userDir).sources.get('tester'), 'user', '定制副本默认继续生效');

  const reset = installPresets({ ...opts, resetOfficial: true });
  deepStrictEqual(reset.cleaned, ['deployer']);
  deepStrictEqual(reset.retired, ['arch', 'coder', 'tester']);
  strictEqual(reset.retiredTo.coder, join(userDir, '.retired', 'coder-1'));
  strictEqual(reset.retiredTo.tester, join(userDir, '.retired', 'tester'));
  strictEqual(reset.retiredTo.arch, join(userDir, '.retired', 'arch'));
  ok(!existsSync(join(userDir, 'deployer')), '整树一致的副本由随包接管');
  strictEqual(readFileSync(join(userDir, '.retired', 'coder', 'sentinel.txt'), 'utf8'), '不要覆盖\n', '旧备份不被覆盖');
  strictEqual(readFileSync(join(userDir, '.retired', 'coder-1', 'notes.md'), 'utf8'), '# 用户备注\n', '带新增文件的副本完整备份');
  ok(!existsSync(join(userDir, 'coder')), '带新增文件的副本不被自动删除');
  ok(existsSync(join(userDir, '.retired', 'arch', 'node.patch.yml')), '旧版内容完整备份');
  ok(existsSync(join(userDir, '.retired', 'tester', 'node.patch.yml')), '定制内容完整备份');

  const again = installPresets({ ...opts, resetOfficial: true });
  deepStrictEqual([again.cleaned, again.retired], [[], []]);
  strictEqual(readFileSync(join(userDir, '.retired', 'coder', 'sentinel.txt'), 'utf8'), '不要覆盖\n', '幂等重置不动既有备份');
});

test('presets: --presets 重复安装同 id 使用唯一位次备份，不覆盖历史版本；与 resetOfficial 组合直接拒绝', (t: TestContext) => {
  const home = tmpRoot(t);
  const opts = { home, profilePatch: join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml'), dshHomeDir: join(home, 'dshhome') };
  const first = installPresets({ ...opts, presetsDir: repoPresetsDir() });
  ok(first.installed.includes('coder'));
  writeFileSync(join(home, 'presets', 'coder', 'marker.txt'), '第二次');
  const second = installPresets({ ...opts, presetsDir: repoPresetsDir() });
  ok(second.retired.includes('coder'));
  strictEqual(second.retiredTo.coder, join(home, 'presets', '.retired', 'coder'));
  writeFileSync(join(home, 'presets', 'coder', 'marker.txt'), '第三次');
  const third = installPresets({ ...opts, presetsDir: repoPresetsDir() });
  strictEqual(third.retiredTo.coder, join(home, 'presets', '.retired', 'coder-1'));
  strictEqual(readFileSync(join(home, 'presets', '.retired', 'coder', 'marker.txt'), 'utf8'), '第二次');
  strictEqual(readFileSync(join(home, 'presets', '.retired', 'coder-1', 'marker.txt'), 'utf8'), '第三次');
  assertThrows(
    () => installPresets({ ...opts, presetsDir: repoPresetsDir(), resetOfficial: true }),
    /--reset-official 不能与 --presets 同时使用/,
  );
});

test('presets: agent-default-model 单 entry patch 渲染（ADR-025）——往返可解析、effort 条件行', (t: TestContext) => {
  const full = renderAgentDefaultModelPatch({ provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'off' });
  const tmp = join(tmpRoot(t), 'p.yml');
  writeFileSync(tmp, full);
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(tmp)),
    { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'off' },
    '渲染 → patch 解析往返',
  );
  const minimal = renderAgentDefaultModelPatch({ provider: 'p', model: 'm' });
  ok(!minimal.includes('reasoningEffort'), '无思考深度 = 条件行缺席');
  ok(minimal.includes("- id: agent-default-model"), 'patch entry 形态');
});

test('exec: 真节点 argv——overridePatch 恒在场（ADR-025 + 黑盒回退修复）+ node.patch + job 文本单元素', () => {
  const exe = realNodeExecutable({
    presetDir: '/tmp/orch-home/presets/req-analyst',
    jobText: '你是节点。\n任务：X。',
    overridePatch: '/wt/.node-agent/model.patch.yaml',
  });
  strictEqual(exe.file, 'dsh');
  const i = exe.args.indexOf('/wt/.node-agent/model.patch.yaml');
  ok(i > 0 && exe.args[i - 1] === '--patch', '模型 patch 在 argv 中（黑盒/增强两路恒注入——loop 侧恒生成）');
  ok(i < exe.args.indexOf(join('/tmp/orch-home/presets', 'req-analyst', 'node.patch.yml')), '模型 patch 在节点叠加之前');
});

test('presets: 空 ov 生成 base 档 patch（黑盒回退修复回归锚：无覆盖 spawn 与读面同源同档）', (t: TestContext) => {
  const home = tmpRoot(t);
  const profilePatch = join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(home, 'dshhome', 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(
    profilePatch,
    '- id: agent-default-model\n  config:\n    provider: zai-coding-cn\n    model: glm-5.3\n    reasoningEffort: high\n',
  );
  const dir = join(home, 'wt', '.node-agent');
  mkdirSync(dir, { recursive: true });
  const patch = writeNodeModelOverride(dir, {}, undefined, { profilePatch });
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(patch)),
    { provider: 'zai-coding-cn', model: 'glm-5.3', reasoningEffort: 'high' },
    '空覆盖 = base 档原样（黑盒 headless spawn 注入它，档位与读面/增强模式一致）',
  );
  ok(
    readFileSync(patch, 'utf8').includes("- id: credentials") && readFileSync(patch, 'utf8').includes('disabled: false'),
    'spawn patch 恒含凭据插件启用行（dsh 0.2 headless 组合默认禁用——不启用则凭据文件无人读，MISSING_CREDENTIAL）',
  );
});

test('presets: spawn 期模型覆盖生成——agent-default-model 单 entry patch（无透传；ADR-025）', (t: TestContext) => {
  const home = tmpRoot(t);
  const profilePatch = join(home, 'dshhome', 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(home, 'dshhome', 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(
    profilePatch,
    '- id: agent-default-model\n  config:\n    provider: zai-coding-cn\n    model: glm-5.3-flash\n    reasoningEffort: high\n'
      + '- id: llm-pi-ai\n  config:\n    providers:\n      zai-coding-cn:\n        apiKeyEnv: ZAI_CODING_CN_API_KEY\n',
  );
  const dir = join(home, 'wt', '.node-agent');
  mkdirSync(dir, { recursive: true });

  // 只改深度：型号/provider 保留全局基线（patch 的 agent-default-model），effort 覆盖生效
  const patch1 = writeNodeModelOverride(dir, { effort: 'off' }, undefined, { profilePatch });
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(patch1)),
    { provider: 'zai-coding-cn', model: 'glm-5.3-flash', reasoningEffort: 'off' },
    '基线来自 profile patch 的 agent-default-model',
  );
  ok(
    readFileSync(patch1, 'utf8').includes('- id: llm-pi-ai') && readFileSync(patch1, 'utf8').includes('zai-coding-cn'),
    'providers 段随环境 patch 注入（黑盒回退的路由必需——headless profile 无用户配置，缺段 = NO_ADAPTER）',
  );

  // 复合 id：provider 与型号都按 <provider>/<型号> 改写（跨 provider 覆盖的机制前提）
  const patch2 = writeNodeModelOverride(dir, { model: 'zai-coding-cn/glm-4.7' }, undefined, { profilePatch });
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(patch2)),
    { provider: 'zai-coding-cn', model: 'glm-4.7', reasoningEffort: 'high' },
    '无 effort 覆盖 = 深度继承 profile patch 基线',
  );
  strictEqual(patch2, join(dir, 'model.patch.yaml'));

  // profile patch 无 entry：回退冒烟缺省（诚实降级不崩）
  const emptyPatch = join(home, 'empty', 'cordis.patch.yml');
  mkdirSync(join(home, 'empty'), { recursive: true });
  const patch3 = writeNodeModelOverride(dir, { model: 'deepseek-official/deepseek-v4-pro' }, undefined, { profilePatch: emptyPatch });
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(patch3)),
    { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
  );
});

test('presets: 裸型号 id（node-spec model:）生效——目录解析 provider，目录外回落基线 provider（ADR-016 修订四修复：不再静默丢弃）', (t: TestContext) => {
  const home = tmpRoot(t);
  const dir = join(home, 'wt', '.node-agent');
  mkdirSync(dir, { recursive: true });

  // 目录内唯一命中：裸 glm-5v-turbo 解析到 zai-coding-cn
  const patch1 = writeNodeModelOverride(
    dir,
    { model: 'glm-5v-turbo' },
    { groups: [{ provider: 'zai-coding-cn', models: [{ id: 'glm-5v-turbo', inputModalities: ['text', 'image'] }] }] },
    { profilePatch: join(home, 'nonexistent', 'cordis.patch.yml') },
  );
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(patch1)),
    { provider: 'zai-coding-cn', model: 'glm-5v-turbo' },
    '裸 id 经目录解析出 provider 后改写',
  );

  // 目录外（缺省态的 vision-exp）：回落基线 provider + 裸 id——
  // 修复前此处被静默丢弃（节点实际跑全局缺省 flash），显示与运行时不一致
  const patch2 = writeNodeModelOverride(dir, { model: 'deepseek-v4-flash-vision-exp' }, { groups: [] }, { profilePatch: join(home, 'nonexistent', 'cordis.patch.yml') });
  deepStrictEqual(
    agentDefaultModelEntry(readProfilePatch(patch2)),
    { provider: SMOKE_MODEL.provider, model: 'deepseek-v4-flash-vision-exp' },
    '目录外 = 基线 provider + 裸 id（fail-loud，配置错误由 dsh 请求期报错）',
  );
});

test('presets: profilePatchPathIn 路径形态', () => {
  strictEqual(
    profilePatchPathIn(join('h', 'dsh')),
    join('h', 'dsh', 'profiles', 'orchestra-node', 'cordis.patch.yml'),
  );
});
