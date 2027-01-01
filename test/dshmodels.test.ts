import { test, type TestContext } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';
import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot, writeDshHost } from './helpers.ts';
import {
  agentDefaultModelEntry,
  catalogIds,
  checkVisionRequirement,
  describeDshEnvIssues,
  dshEnvIssues,
  dshLaunch,
  dshVersionInfo,
  findDshPackageRoot,
  findPiAiDataDir,
  profilePatchPathIn,
  readModelCatalog,
  readProfilePatch,
  resolveModelComposite,
  splitComposite,
  syncProviderConfigFromProfiles,
} from '../src/nodespec/dshmodels.ts';

/** dsh 环境模型目录聚合（ADR-016 修订二/四 → ADR-025 事实源迁移）：目录 = dsh web 模型列表
 *  同源——deepseek-official（patch llm-deepseek.models 覆盖或缺省）+ llm-pi-ai providers
 *  （patch 显式清单在场即聚合；pi-ai 内置数据补 builtin 目录与 input 声明）。
 *  覆盖值 = <provider>/<型号> 复合；能力 = 声明（未声明一律 text），判定零型号本质推断。 */

/** pi-ai provider 段的 config 片段（测试内拼接用） */
const PI_AI = (providersYaml: string): string =>
  `- id: llm-pi-ai\n  name: '@deepseek-ai/dsh-llm-pi-ai'\n  config:\n    providers:\n${providersYaml}`;

/** 搭一个最小 pi-ai 数据目录 + orchestra-node profile patch 夹具 */
function setup(t: TestContext, patchYaml: string): { profilePatch: string; dataDir: string } {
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
  const profilePatch = join(root, 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(root, 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(profilePatch, patchYaml);
  return { profilePatch, dataDir };
}

test('dshmodels: 目录聚合——deepseek 缺省（无模态声明 = text）+ pi-ai provider（input 声明透传）', async (t: TestContext) => {
  const { profilePatch, dataDir } = setup(
    t,
    PI_AI('      zai-coding-cn:\n        apiKeyEnv: ZAI_CODING_CN_API_KEY\n'),
  );
  const cat = readModelCatalog({ profilePatch, piAiDataDir: dataDir, pathEnv: '' });
  deepStrictEqual(
    cat.groups[0],
    { provider: 'deepseek-official', models: [{ id: 'deepseek-flash', inputModalities: ['text'] }, { id: 'deepseek-v4-pro', inputModalities: ['text'] }] },
    'deepseek 兜底目录：dsh 不可读时只保留纯文本缺省，不声明视觉能力',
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

test('dshmodels: patch llm-deepseek.models 覆盖（含 inputModalities 声明）；patch 显式 models 优先于 pi-ai 数据', async (t: TestContext) => {
  const { profilePatch, dataDir } = setup(
    t,
    '- id: llm-deepseek\n  name: \'@deepseek-ai/dsh-llm-deepseek-api-key\'\n  config:\n    models:\n'
      + '      - id: deepseek-v4-flash\n'
      + '      - id: deepseek-v4-flash-vision-exp\n        inputModalities: [text, image]\n'
      + PI_AI('      zai-coding-cn:\n        apiKeyEnv: K\n        models:\n          - id: glm-custom\n'),
  );
  const cat = readModelCatalog({ profilePatch, piAiDataDir: dataDir, pathEnv: '' });
  deepStrictEqual(
    cat.groups[0].models,
    [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }, { id: 'deepseek-v4-flash-vision-exp', inputModalities: ['text', 'image'] }],
    'patch 覆盖 deepseek 目录且声明生效',
  );
  deepStrictEqual(
    cat.groups[1].models,
    [{ id: 'glm-custom', inputModalities: ['text'] }],
    'patch 显式 models 优先；目录外 id 无声明回落 text',
  );
});

test('dshmodels: pi-ai 合并链——entry.input ?? 内置按 id ?? defaultInput；modelOverrides 给内置型号补声明', async (t: TestContext) => {
  const { profilePatch, dataDir } = setup(
    t,
    PI_AI(
      '      zai-coding-cn:\n        apiKeyEnv: K\n'
        + '        defaultInput: [text, image]\n'
        + '        models:\n'
        + '          - id: glm-4.7\n'                                      // 无声明 → 内置按 id（text）
        + '          - id: glm-4.7-air\n'                                  // 目录外无声明 → defaultInput（text+image）
        + '          - id: glm-5v-turbo\n            input: [text]\n'      // 显式声明压过内置 image（用户事实优先）
        + '          - id: glm-vision-custom\n      input: [text, image]\n', // 目录外但显式声明
    ),
  );
  const cat = readModelCatalog({ profilePatch, piAiDataDir: dataDir, pathEnv: '' });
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
  const { profilePatch, dataDir } = setup(
    t,
    PI_AI('      zai-coding-cn:\n        apiKeyEnv: K\n        modelOverrides:\n          glm-4.7:\n            input: [text, image]\n'),
  );
  const cat = readModelCatalog({ profilePatch, piAiDataDir: dataDir, pathEnv: '' });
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

test('dshmodels: 清单缺席 + pi-ai 数据缺失的 provider 诚实缺席；显式清单在场 + 数据目录缺席仍聚合（ADR-025：patch 清单是事实源，数据目录只补 builtin/模态）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const profilePatch = join(root, 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(root, 'profiles', 'orchestra-node'), { recursive: true });

  writeFileSync(profilePatch, PI_AI('      no-data-provider:\n        apiKeyEnv: K\n'));
  const cat = readModelCatalog({ profilePatch, piAiDataDir: dataDir, pathEnv: '' });
  deepStrictEqual(cat.groups.map((g) => g.provider), ['deepseek-official'], '无清单无数据 provider 跳过不造假');

  writeFileSync(
    profilePatch,
    PI_AI('      zai-coding-cn:\n        apiKeyEnv: K\n        models:\n          - id: glm-5.3\n'),
  );
  const noData = readModelCatalog({ profilePatch, piAiDataDir: null, pathEnv: '' });
  deepStrictEqual(
    noData.groups.find((g) => g.provider === 'zai-coding-cn')?.models,
    [{ id: 'glm-5.3', inputModalities: ['text'] }],
    '显式清单在场 = 组聚合（数据目录缺席只降模态：defaultInput 缺省 text）',
  );

  writeFileSync(profilePatch, 'not: [yaml');
  const bad = readModelCatalog({ profilePatch, piAiDataDir: dataDir, pathEnv: '' });
  deepStrictEqual(bad.groups.map((g) => g.provider), ['deepseek-official'], '坏 patch 降级缺省目录');
});

test('dshmodels: profile patch 读取矩阵——缺席/非数组/坏条目跳过；agentDefaultModelEntry 好形/坏形/缺席', async (t: TestContext) => {
  deepStrictEqual(readProfilePatch('/nonexistent/cordis.patch.yml'), [], '缺席 = 空数组');

  const tmp = join(tmpRoot(t), 'cordis.patch.yml');
  writeFileSync(tmp, '- id: a\n  config:\n    k: v\n- bad\n- id: \n- id: b\n');
  const parsed = readProfilePatch(tmp);
  deepStrictEqual(parsed, [{ id: 'a', config: { k: 'v' } }, { id: 'b' }], '坏条目（非对象/空 id）跳过');
  strictEqual(agentDefaultModelEntry(parsed), null, '无 agent-default-model entry = null');
  deepStrictEqual(
    agentDefaultModelEntry([{ id: 'agent-default-model', config: { provider: 'p', model: 'm', reasoningEffort: 'high' } }]),
    { provider: 'p', model: 'm', reasoningEffort: 'high' },
  );
  strictEqual(agentDefaultModelEntry([{ id: 'agent-default-model', config: { provider: 'p' } }]), null, '缺 model = null');

  writeFileSync(tmp, 'k: v\n');
  deepStrictEqual(readProfilePatch(tmp), [], '非数组文档 = 空数组');
});

test('dsh launch pins the selected bin and isolates Node resolution settings', t => {
  const root = tmpRoot(t);
  writeDshHost(root);
  const env = { PATH: join(root, 'bin'), NODE_PATH: 'unused', NODE_OPTIONS: '--preserve-symlinks', ORCH_NODE: '1' };
  const plan = dshLaunch(['--version'], env);
  strictEqual(plan.file, process.execPath);
  deepStrictEqual(plan.args, [realpathSync(join(root, 'lib', 'bin.js')), '--version']);
  deepStrictEqual(plan.env, { PATH: env.PATH, ORCH_NODE: '1' });
  strictEqual(env.NODE_PATH, 'unused');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', bin: { dsh: 'other.js' } }));
  strictEqual(findDshPackageRoot(env.PATH), null);
});

test('dshmodels: dshVersionInfo——包根 package.json version 窗口判定（核实已安装的宿主和依赖）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const mk = (version: string): string => {
    const pkg = join(root, `dsh-${version.replace(/[^0-9]/g, '_')}`, 'bin');
    mkdirSync(pkg, { recursive: true });
    writeDshHost(join(pkg, '..'), version);
    return pkg;
  };
  strictEqual(dshVersionInfo('/nonexistent'), null, '未装 = null');
  const old = dshVersionInfo(mk('0.1.5-rc.1'));
  strictEqual(old?.supported, false, '0.1.x 窗口外');
  strictEqual(old?.version, '0.1.5-rc.1');
  for (const version of ['0.2.2-rc.1', '0.2.2-alpha.3', '0.4.1-alpha.2', '1.0.0']) {
    strictEqual(dshVersionInfo(mk(version))?.supported, false, version);
  }
  for (const version of ['unknown', '0.2', '0.2.2-rc.02', '0.2.2-rc.2junk!']) {
    strictEqual(dshVersionInfo(mk(version)), null, version);
  }
  for (const version of ['0.2.2-rc.2', '0.3.0-rc.4', '0.4.0-rc.2']) {
    const bin = mk(version);
    strictEqual(dshVersionInfo(bin)?.supported, true);
    writeDshHost(join(bin, '..'), version, '4.4.3');
    strictEqual(dshVersionInfo(bin)?.supported, false);
  }

  const nested = mk('0.2.2-rc.3');
  const local = join(nested, '..', 'node_modules', '@deepseek-ai', 'dsh-agent', 'node_modules', 'zod');
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, 'index.js'), '');
  writeFileSync(join(local, 'index.cjs'), '');
  for (const version of ['4.6.5', '4.6.6-rc.1', 'unknown']) {
    writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'zod', version }));
    strictEqual(dshVersionInfo(nested)?.supported, false, version);
  }
  writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'zod', version: '4.6.7', exports: { '.': { import: './index.js', require: './index.cjs' } } }));
  strictEqual(dshVersionInfo(nested)?.supported, true);
  writeFileSync(join(local, 'package.json'), '{}');
  strictEqual(dshVersionInfo(nested)?.supported, false);

  for (const part of ['agent-loop', 'tool-todo']) {
    const bin = mk('0.2.2-rc.4');
    const dir = join(bin, '..', 'node_modules', '@deepseek-ai', 'dsh-' + part, 'node_modules', 'zod');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.js'), '');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'zod', version: '4.4.3' }));
    strictEqual(dshVersionInfo(bin)?.supported, false, part);
    rmSync(dir, { recursive: true });
  }
  const bin = mk('0.2.2-rc.5');
  const parent = join(bin, '..', 'node_modules', '@deepseek-ai', 'dsh-agent-loop');
  const helper = join(parent, 'node_modules', 'helper');
  const zod = join(helper, 'node_modules', 'zod');
  mkdirSync(zod, { recursive: true });
  const manifest = (dir: string, pkg: object) => writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  manifest(parent, { name: '@deepseek-ai/dsh-agent-loop', version: '0.2.2-rc.5', dependencies: { zod: '4.6.6', helper: '1' } });
  manifest(helper, { name: 'helper', version: '1', peerDependencies: { zod: '*' }, devDependencies: { absent: '*' } });
  manifest(zod, { name: 'zod', version: '4.4.3' });
  strictEqual(dshVersionInfo(bin)?.supported, false);
  rmSync(zod, { recursive: true });
  strictEqual(dshVersionInfo(bin)?.supported, true);
  rmSync(helper, { recursive: true });
  strictEqual(dshVersionInfo(bin), null);
  const badPkg = mk('0.2.0');
  writeFileSync(join(badPkg, '..', 'package.json'), '{ not json');
  strictEqual(dshVersionInfo(badPkg), null, '坏 package.json = null');
});

test('dshmodels: 矛盾检测矩阵——legacy settings / 迁移痕迹他 profile 配置 / 已就位无矛盾', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dshHome = join(root, 'dshhome');
  const patch = profilePatchPathIn(dshHome);
  mkdirSync(join(root, 'profiles'), { recursive: true });
  mkdirSync(join(dshHome, 'profiles', 'orchestra-node'), { recursive: true });

  // 无任何痕迹 = 零 issue（干净新机器合法形态）
  deepStrictEqual(dshEnvIssues({ profilePatch: patch, dshHomeDir: dshHome, pathEnv: '/nonexistent-dsh' }), [], '干净环境无矛盾');

  // legacy settings.yaml 在场（0.1.x 世界 / dsh ≥0.2 未首启）
  writeFileSync(join(dshHome, 'settings.yaml'), 'llm-pi-ai: {}');
  const legacy = dshEnvIssues({ profilePatch: patch, dshHomeDir: dshHome, pathEnv: '/nonexistent-dsh' });
  strictEqual(legacy.length, 1);
  strictEqual(legacy[0]!.kind, 'legacy-settings');

  // dsh 首启迁移后：settings.yaml.imported 痕迹 + orchestra-node patch 无 llm-pi-ai = config-elsewhere
  renameSync(join(dshHome, 'settings.yaml'), join(dshHome, 'settings.yaml.imported'));
  const migrated = dshEnvIssues({ profilePatch: patch, dshHomeDir: dshHome, pathEnv: '/nonexistent-dsh' });
  strictEqual(migrated.length, 1);
  strictEqual(migrated[0]!.kind, 'config-elsewhere', '迁移痕迹 + patch 缺段 = 配置在别处');
  ok(migrated[0]!.kind === 'config-elsewhere' && migrated[0]!.found[0]!.includes('settings.yaml.imported'), '指认痕迹文件');

  // 他 profile 有 llm-pi-ai（dsh web 配置形态）
  rmSync(join(dshHome, 'settings.yaml.imported'), { force: true });
  mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true });
  writeFileSync(join(dshHome, 'profiles', 'web', 'cordis.patch.yml'), PI_AI('      zai-coding-cn:\n        apiKeyEnv: K\n'));
  const elsewhere = dshEnvIssues({ profilePatch: patch, dshHomeDir: dshHome, pathEnv: '/nonexistent-dsh' });
  strictEqual(elsewhere.length, 1);
  ok(elsewhere[0]!.kind === 'config-elsewhere' && elsewhere[0]!.found.join().includes(join('profiles', 'web')), '指认 web profile');

  // 配置就位（orchestra-node patch 有 llm-pi-ai）= 矛盾清零
  writeFileSync(patch, PI_AI('      zai-coding-cn:\n        apiKeyEnv: K\n'));
  deepStrictEqual(dshEnvIssues({ profilePatch: patch, dshHomeDir: dshHome, pathEnv: '/nonexistent-dsh' }), [], '配置就位后他 profile 不再算矛盾');

  // 版本拒载项在无 dsh 的测试环境不可注入 pathEnv 短路——文案由 describeDshEnvIssues 锚
  ok(
    describeDshEnvIssues([{ kind: 'version-unsupported', version: '0.1.5-rc.1' }]).includes('npm install -g @deepseek-ai/dsh'),
    '拒载文案给升级路径',
  );
});

test('dshmodels: 复合 id 拆分——首个斜杠分隔，无斜杠/空段 = null', () => {
  deepStrictEqual(splitComposite('zai-coding-cn/glm-4.7'), ['zai-coding-cn', 'glm-4.7']);
  deepStrictEqual(splitComposite('deepseek-official/deepseek-v4-pro'), ['deepseek-official', 'deepseek-v4-pro']);
  strictEqual(splitComposite('plain-model'), null, '裸 id 非复合');
  strictEqual(splitComposite('/leading'), null);
  strictEqual(splitComposite('trailing/'), null);
});

test('dshmodels: findPiAiDataDir 无 dsh 环境 = null（桩/裸环境诚实降级）', () => {
  strictEqual(findPiAiDataDir('/nonexistent-path-dir'), null);
});

test('dshmodels: findDshPackageRoot——PATH 入口在包树内上溯命中包根（跨宿主）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const pkg = join(root, 'pkg');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  writeDshHost(pkg);
  strictEqual(
    findDshPackageRoot(join(pkg, 'bin')),
    realpathSync(pkg),
    'win32 靠 npm shim、POSIX 靠单名解析，realpath 归一后命中包根',
  );
});

test('dshmodels: win32 npm shim 环境——shim 副本抽真身后定位包根，目录聚合恢复（win32 宿主实锚）', async (t: TestContext) => {
  if (process.platform !== 'win32') {
    // win32 方言实形态（.cmd shim 副本 + 宿主 realpath/PATHEXT）；跨宿主 shim 语义由
    // pathenv.selectedNodeEntry 参数化用例锚。以 skip 如实呈现——早退的绿勾是零验证。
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
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', bin: { dsh: 'lib/bin.js' } }));
  writeFileSync(join(pkg, 'lib', 'bin.js'), '// entry\n');
  // npm 全局装形态：shim 副本在 bin 目录，%dp0% 变量引用包内真身（与实机 dsh.cmd 同款）
  writeFileSync(join(bin, 'dsh.cmd'), `@ECHO off\r\nSET dp0=%~dp0\r\n"%dp0%\\node.exe"  "%dp0%\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*\r\n`);
  strictEqual(findDshPackageRoot(bin), realpathSync(pkg), 'shim 真身上溯命中包根（修复前 realpath 停在 shim 恒 null）');
  strictEqual(findPiAiDataDir(bin), realpathSync(dataDir));
  const profilePatch = join(root, 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(root, 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(profilePatch, PI_AI('      zai-coding-cn:\n        apiKeyEnv: ZAI_CODING_CN_API_KEY\n'));
  const cat = readModelCatalog({ profilePatch, pathEnv: bin });
  deepStrictEqual(
    cat.groups.find((g) => g.provider === 'zai-coding-cn')?.models,
    [{ id: 'glm-5.3', name: 'GLM-5.3', inputModalities: ['text'] }],
    'web /api/models 同链路：patch 声明的 provider 组不再被静默丢弃',
  );
});

/** 假 dsh 包 + 可选 llm-deepseek 模块源码：验证目录从已安装包公开导出读取 */
function fakeDsh(t: TestContext, moduleSource?: string): { bin: string; profilePatch: string } {
  const root = tmpRoot(t);
  const pkg = join(root, 'pkg');
  const bin = join(pkg, 'bin');
  mkdirSync(bin, { recursive: true });
  writeDshHost(pkg);
  if (moduleSource !== undefined) {
    const mod = join(pkg, 'node_modules', '@deepseek-ai', 'dsh-llm-deepseek');
    mkdirSync(mod, { recursive: true });
    writeFileSync(join(mod, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-llm-deepseek', main: 'index.cjs' }));
    writeFileSync(join(mod, 'index.cjs'), moduleSource);
  }
  return { bin, profilePatch: join(root, 'missing.yml') };
}

test('dshmodels: dsh 默认型号声明从已安装包读取（meta.default 优先，名称与 inputModalities 透传）', (t: TestContext) => {
  const { bin, profilePatch } = fakeDsh(
    t,
    `exports.deepSeekConfigFields = { models: { meta: { default: [
      { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text', 'image'] },
      { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' }
    ] } } };`,
  );
  const cat = readModelCatalog({ profilePatch, piAiDataDir: null, pathEnv: bin });
  deepStrictEqual(cat.groups[0], {
    provider: 'deepseek-official',
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text', 'image'] },
      { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', inputModalities: ['text'] },
    ],
  });
});

test('dshmodels: meta.default 缺席时回退 plainOptions(Config({})).models，仍与 dsh 公开导出同源', (t: TestContext) => {
  const { bin, profilePatch } = fakeDsh(
    t,
    `exports.deepSeekConfigFields = {};
     exports.Config = (v) => v;
     exports.plainOptions = (v) => ({ ...v, models: [
       { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text', 'image'] },
       { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', inputModalities: ['text'] }
     ] });`,
  );
  const cat = readModelCatalog({ profilePatch, piAiDataDir: null, pathEnv: bin });
  deepStrictEqual(cat.groups[0].models, [
    { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text', 'image'] },
    { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', inputModalities: ['text'] },
  ]);
});

test('dshmodels: 模块缺失或导出坏形时诚实回退纯文本缺省目录，不推断视觉能力', (t: TestContext) => {
  for (const [label, source] of [
    ['模块缺失', undefined],
    ['导出坏形', 'exports.deepSeekConfigFields = { models: { meta: { default: "bad" } } };'],
    ['模块抛错', 'throw new Error("broken");'],
  ] as const) {
    const { bin, profilePatch } = fakeDsh(t, source);
    const cat = readModelCatalog({ profilePatch, piAiDataDir: null, pathEnv: bin });
    deepStrictEqual(
      cat.groups[0],
      {
        provider: 'deepseek-official',
        models: [
          { id: 'deepseek-flash', inputModalities: ['text'] },
          { id: 'deepseek-v4-pro', inputModalities: ['text'] },
        ],
      },
      `${label}：回退常量不带模态`,
    );
  }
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
    { errors: ['node \'ux-eval\' 需要 vision（model_requires），有效型号 \'deepseek-official/deepseek-v4-flash\' 无 image 输入声明（inputModalities: [text]）——运行时将拒绝图片输入；请改选带 image 声明的型号：--node-model ux-eval=<provider>/<型号>'], warnings: [] },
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

  // spec.model 目录内命中（patch 声明形态）= 放行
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
test('dshmodels: 配置同步矩阵（ADR-025 修订决策 7）——无源不动 / web 合入+补缺 / 已有不覆盖 / 多源 web 优先 / 特有保留 / 删不跟删 / 无变化不写', async (t: TestContext) => {
  const root = tmpRoot(t);
  const mkHome = (profile: string, patchYaml: string): string => {
    const dir = join(root, profile, 'profiles', profile);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'cordis.patch.yml'), patchYaml);
    return join(root, profile);
  };
  const orchestraPatch = join(root, 'orch', 'profiles', 'orchestra-node', 'cordis.patch.yml');
  mkdirSync(join(root, 'orch', 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(orchestraPatch, '[]\n');

  // ① 无源：不动
  const none = syncProviderConfigFromProfiles(orchestraPatch, { dshHomeDir: join(root, 'no-such-home') });
  deepStrictEqual(none, { sources: [], updatedProviders: [], filledDefaultModel: null }, '无源 = 空结果不写盘');
  strictEqual(readProfilePatch(orchestraPatch).length, 0);

  // ② web 有 llm-pi-ai + agent-default-model → providers 合入 + 全局档补缺
  mkHome('web', PI_AI('      zai-coding-cn:\n        apiKeyEnv: ZAI_CODING_CN_API_KEY\n        models:\n          - id: glm-5.3\n')
    + "- id: agent-default-model\n  config:\n    provider: zai-coding-cn\n    model: glm-5.3\n");
  const home = join(root, 'web');
  const first = syncProviderConfigFromProfiles(orchestraPatch, { dshHomeDir: home });
  deepStrictEqual(first.updatedProviders, ['zai-coding-cn'], 'provider 合入');
  deepStrictEqual(first.filledDefaultModel, { provider: 'zai-coding-cn', model: 'glm-5.3' }, '全局档补缺');
  const synced = readProfilePatch(orchestraPatch);
  ok(synced.some((e) => e.id === 'llm-pi-ai' && (e.config?.['providers'] as Record<string, unknown>)['zai-coding-cn'] !== undefined), 'llm-pi-ai entry 落盘');
  deepStrictEqual(agentDefaultModelEntry(synced), { provider: 'zai-coding-cn', model: 'glm-5.3' });

  // ③ 幂等重跑：源无变化 → updatedProviders 空
  const again = syncProviderConfigFromProfiles(orchestraPatch, { dshHomeDir: home });
  deepStrictEqual(again.updatedProviders, [], '镜像态无变化');
  strictEqual(again.filledDefaultModel, null);

  // ④ 已有 agent-default-model 不覆盖（用户为 Lura 特意选过档）
  writeFileSync(orchestraPatch, "- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: deepseek-v4-flash\n");
  syncProviderConfigFromProfiles(orchestraPatch, { dshHomeDir: home });
  strictEqual(agentDefaultModelEntry(readProfilePatch(orchestraPatch))?.model, 'deepseek-v4-flash', '补缺不覆盖');

  // ⑤ 多源 web 优先 + Lura 特有保留 + 源删不跟删
  const headlessHome = mkHome('headless', PI_AI('      zai-coding-cn:\n        apiKeyEnv: OTHER_KEY\n      kimi:\n        apiKeyEnv: K\n'));
  // headless 与 web 同在 → dshHome 需含两个 profile：重建共享 home
  const sharedDir = join(root, 'shared');
  mkdirSync(join(sharedDir, 'profiles', 'web'), { recursive: true });
  mkdirSync(join(sharedDir, 'profiles', 'headless'), { recursive: true });
  writeFileSync(join(sharedDir, 'profiles', 'web', 'cordis.patch.yml'), PI_AI('      zai-coding-cn:\n        apiKeyEnv: ZAI_CODING_CN_API_KEY\n'));
  writeFileSync(join(sharedDir, 'profiles', 'headless', 'cordis.patch.yml'), PI_AI('      zai-coding-cn:\n        apiKeyEnv: HEADLESS_KEY\n      kimi:\n        apiKeyEnv: K\n'));
  writeFileSync(orchestraPatch, PI_AI('      zai-coding-cn:\n        apiKeyEnv: ZAI_CODING_CN_API_KEY\n      orchestra-only:\n        apiKeyEnv: ORCH\n'));
  const multi = syncProviderConfigFromProfiles(orchestraPatch, { dshHomeDir: sharedDir });
  ok(multi.updatedProviders.includes('kimi'), 'headless 特有 provider 合入');
  strictEqual(multi.updatedProviders.includes('zai-coding-cn'), false, 'web 值与镜像一致 = 无更新');
  const after = readProfilePatch(orchestraPatch).find((e) => e.id === 'llm-pi-ai')?.config?.['providers'] as Record<string, { apiKeyEnv?: string }>;
  strictEqual(after['zai-coding-cn']?.apiKeyEnv, 'ZAI_CODING_CN_API_KEY', 'web 优先覆盖 headless（字母序 headless 先、web 后）');
  strictEqual(after['orchestra-only']?.apiKeyEnv, 'ORCH', 'Lura 特有保留');
  strictEqual(after['kimi'] !== undefined, true, '多源合并');

  // ⑥ 源删 provider → 不跟删（保守）
  writeFileSync(join(sharedDir, 'profiles', 'headless', 'cordis.patch.yml'), '[]\n');
  writeFileSync(join(sharedDir, 'profiles', 'web', 'cordis.patch.yml'), '[]\n');
  const afterDel = syncProviderConfigFromProfiles(orchestraPatch, { dshHomeDir: sharedDir });
  deepStrictEqual(afterDel.updatedProviders, [], '源清空 = 无更新动作');
  const kept = readProfilePatch(orchestraPatch).find((e) => e.id === 'llm-pi-ai')?.config?.['providers'] as Record<string, unknown>;
  ok(kept['kimi'] !== undefined && kept['zai-coding-cn'] !== undefined, '镜像不被源删除回收');
});
