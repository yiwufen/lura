/**
 * 节点运行时适配器（ADR-032）离线验证：run 级运行时解析、codex 探测（安装/版本/增强件）、
 * 思考深度词表、model/list 目录归一、黑盒 `codex exec` argv（双平台方言）、增强件可执行体与 env、
 * persona → developerInstructions、非 codex provider 型号 fail-loud、读侧型号解析；覆盖链末端 = 目录缺省档由适配器
 * 显式钉住（空目录诚实省略）与 ORCH_CODEX_* 不继承父环境（ADR-032 修订三）；dsh 适配器回归。零模型调用。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import {
  RUNTIME_IDS,
  getRuntime,
  parseRuntimeId,
  resolveRuntimeModel,
  runtimeBaseModelLabel,
  runtimeModelIds,
} from '../src/nodespec/runtime.ts';
import {
  CODEX_EFFORTS_BASE,
  CODEX_PROVIDER,
  codexEfforts,
  codexInstalled,
  codexRunnerEntry,
  codexVersionInfo,
  normalizeCodexModels,
  resetCodexAuthCache,
  resetCodexModelCatalogCache,
  resetCodexVersionCache,
  setCodexAuthOverride,
  setCodexModelCatalogOverride,
  setCodexVersionOverride,
} from '../src/nodespec/codexmodels.ts';
import { readPresetPersona } from '../src/nodespec/persona.ts';
import { setPlatformDialectOverride } from '../src/scheduler/process.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { resolveModelComposite } from '../src/nodespec/dshmodels.ts';

const FAKE_CATALOG = {
  groups: [
    {
      provider: CODEX_PROVIDER,
      models: [
        { id: 'gpt-fake', name: 'Fake GPT', inputModalities: ['text', 'image'], reasoningEfforts: ['low', 'high', 'ultra'], isDefault: true },
        { id: 'gpt-fake-mini', inputModalities: ['text'], reasoningEfforts: ['medium'] },
      ],
    },
  ],
};

function isolated(t: TestContext): void {
  setCodexModelCatalogOverride(FAKE_CATALOG);
  resetCodexVersionCache();
  resetCodexAuthCache();
  setPlatformDialectOverride('linux');
  t.after(() => {
    setCodexModelCatalogOverride(null);
    setCodexVersionOverride(undefined);
    setCodexAuthOverride(undefined);
    resetCodexVersionCache();
    resetCodexAuthCache();
    resetCodexModelCatalogCache();
    setPlatformDialectOverride(undefined);
  });
}

/** 假 codex 落 PATH（win32 需 PATHEXT 后缀，posix 需裸名） */
function fakeCodexOnPath(root: string): string {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'codex'), '');
  writeFileSync(join(bin, 'codex.cmd'), '');
  return bin;
}

test('运行时解析：缺省 dsh；闭集 dsh/codex/agy；未知值 fail-loud 不回落', () => {
  assert.deepEqual([...RUNTIME_IDS], ['dsh', 'codex', 'agy']);
  assert.equal(parseRuntimeId(undefined), 'dsh');
  assert.equal(parseRuntimeId('dsh'), 'dsh');
  assert.equal(parseRuntimeId('codex'), 'codex');
  assert.equal(parseRuntimeId('agy'), 'agy');
  assert.throws(() => parseRuntimeId('claude'), /unknown runtime 'claude'.*dsh, codex, agy/);
  assert.throws(() => parseRuntimeId(''), /unknown runtime ''/);
  assert.equal(getRuntime('dsh').id, 'dsh');
  assert.equal(getRuntime('codex').id, 'codex');
  assert.equal(getRuntime('agy').id, 'agy');
});

test('codex 探测：命令缺席 = 未装且不可判定；在场 + 版本可读 = supported；增强件在场', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const bin = fakeCodexOnPath(root);
  const missing = getRuntime('codex').probe({ pathEnv: '' });
  assert.deepEqual(missing, { id: 'codex', installed: false, version: null, supported: false, enhanced: true }, '随包桥接在场 → enhanced');
  assert.equal(codexInstalled(''), false);
  const found = getRuntime('codex').probe({ pathEnv: bin });
  assert.equal(found.installed, true);
  assert.equal(found.version, null, '空占位文件不可执行 → 版本不可读，诚实 null');
  assert.equal(found.supported, false, '装了但版本不可读 = 不可判定 supported:false（不假装兼容）');
  setCodexVersionOverride({ version: '0.179.0-alpha.5.1' });
  const known = getRuntime('codex').probe({ pathEnv: bin });
  assert.deepEqual(known, { id: 'codex', installed: true, version: '0.179.0-alpha.5.1', supported: true, enhanced: true });
  assert.equal(codexInstalled(bin), true);
  assert.ok(existsRunner(), '桥接入口存在于开发态路径');
});

function existsRunner(): boolean {
  try {
    readFileSync(codexRunnerEntry('runner'));
    readFileSync(codexRunnerEntry('model-list'));
    return true;
  } catch {
    return false;
  }
}

test('codex 思考深度：基线词表 ∪ 目录型号声明（去重、顺序稳定）；目录缺席仍可用', (t) => {
  isolated(t);
  assert.deepEqual([...codexEfforts()], [...CODEX_EFFORTS_BASE, 'ultra'], '目录的 low/high 已在基线，ultra 追加');
  setCodexModelCatalogOverride({ groups: [] });
  assert.deepEqual([...getRuntime('codex').efforts()], [...CODEX_EFFORTS_BASE], '空目录 = 基线词表');
  assert.deepEqual([...getRuntime('dsh').efforts()], ['off', 'high', 'max'], 'dsh 词表不变');
});

test('model/list 线形归一：坏条目丢弃、模态与深度过滤、isDefault 保留、空 = 诚实空目录', () => {
  const cat = normalizeCodexModels([
    { id: 'a', displayName: 'A', inputModalities: ['text', 42, 'image'], supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { effort: 'medium' }, 'high', { nope: 1 }], isDefault: true },
    { id: '' }, { id: 7 }, null, 'str', { displayName: 'no id' },
    { id: 'b', supportedReasoningEfforts: 'not-array' },
  ]);
  assert.deepEqual(cat, {
    groups: [
      {
        provider: 'codex',
        models: [
          { id: 'a', name: 'A', inputModalities: ['text', 'image'], reasoningEfforts: ['low', 'medium', 'high'], isDefault: true },
          { id: 'b', inputModalities: [] },
        ],
      },
    ],
  });
  assert.deepEqual(normalizeCodexModels(undefined), { groups: [] });
  assert.deepEqual(normalizeCodexModels({ data: [] }), { groups: [] }, '非数组 = 空目录');
});

test('codex 黑盒可执行体：`codex exec` argv 事实（POSIX：workspace-write + --add-dir；win32：全权限、无 --add-dir）', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const presets = repoPresetsDir();
  const cwd = join(root, 'wt');
  const base = { presetDir: join(presets, 'coder'), jobText: 'job 文本（含 空格与"引号"）', cwd, enhanced: false, agentDir: join(root, 'agent') };
  const linux = getRuntime('codex').executable({ ...base, model: 'codex/gpt-fake', effort: 'high', workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' } });
  assert.equal(linux.exe.file, 'codex');
  assert.deepEqual(linux.exe.args, [
    'exec', '-C', cwd,
    '--add-dir', '/repo/x', '-c', 'sandbox_workspace_write.network_access=true',
    '-s', 'workspace-write',
    '-m', 'gpt-fake',
    '-c', 'model_reasoning_effort=high',
    '-c', `developer_instructions=${readPresetPersona(join(presets, 'coder'))}`,
    '--skip-git-repo-check', 'job 文本（含 空格与"引号"）',
  ]);
  assert.deepEqual(linux.env, { ORCH_NODE: '1' }, '黑盒只需防递归闸');
  // 无额外写根 / 无 run 覆盖 / 无深度：型号钉目录缺省档（isDefault），其余参数缺席
  const bare = getRuntime('codex').executable(base);
  assert.deepEqual(bare.exe.args, ['exec', '-C', cwd, '-s', 'workspace-write', '-m', 'gpt-fake', '-c', `developer_instructions=${readPresetPersona(join(presets, 'coder'))}`, '--skip-git-repo-check', 'job 文本（含 空格与"引号"）']);
  // 目录不可读（无 isDefault）= 钉不住 → 诚实省略 -m，交宿主自身配置（发起处另有警告）
  setCodexModelCatalogOverride({ groups: [] });
  const noCatalog = getRuntime('codex').executable(base);
  assert.ok(!noCatalog.exe.args.includes('-m'), '空目录不传 -m');
  setCodexModelCatalogOverride(FAKE_CATALOG);
  // 无人格的 preset：不传 developer_instructions
  const noPersona = getRuntime('codex').executable({ ...base, presetDir: join(presets, 'no-such-preset') });
  assert.ok(!noPersona.exe.args.some((a) => String(a).startsWith('developer_instructions=')));
  // win32（ADR-031 修订一）：全权限、省 --add-dir 与 network 配置
  setPlatformDialectOverride('win32');
  const win = getRuntime('codex').executable({ ...base, model: 'codex/gpt-fake', workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' } });
  assert.deepEqual(win.exe.args, ['exec', '-C', cwd, '-s', 'danger-full-access', '-m', 'gpt-fake', '-c', `developer_instructions=${readPresetPersona(join(presets, 'coder'))}`, '--skip-git-repo-check', 'job 文本（含 空格与"引号"）']);
});

test('codex 增强件可执行体：随包 runner + env 配置（型号/深度/沙箱/写根/人格）；写根只在 workspace-write 下传', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const presets = repoPresetsDir();
  const cwd = join(root, 'wt');
  const persona = readPresetPersona(join(presets, 'coder'));
  const run = (extra: Record<string, unknown>) =>
    getRuntime('codex').executable({ presetDir: join(presets, 'coder'), jobText: 'j', cwd, enhanced: true, agentDir: join(root, 'agent'), ...extra });
  const full = run({ model: 'codex/gpt-fake', effort: 'xhigh', workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' } });
  assert.equal(full.exe.file, process.execPath, '以当前 node 直启随包 runner（与 FAKE_SCRIPT 同型）');
  assert.deepEqual(full.exe.args, [codexRunnerEntry('runner'), 'j'], 'job 文本恒为单个 argv 元素');
  assert.deepEqual(full.env, {
    ORCH_NODE: '1',
    ORCH_CODEX_MODEL: 'gpt-fake',
    ORCH_CODEX_EFFORT: 'xhigh',
    ORCH_CODEX_SANDBOX: 'workspace-write',
    ORCH_CODEX_REPO_DIR: '/repo/x',
    ORCH_CODEX_PERSONA: persona,
  });
  const bare = run({});
  assert.deepEqual(bare.env, {
    ORCH_NODE: '1',
    ORCH_CODEX_MODEL: 'gpt-fake',
    ORCH_CODEX_EFFORT: '',
    ORCH_CODEX_SANDBOX: 'workspace-write',
    ORCH_CODEX_REPO_DIR: '',
    ORCH_CODEX_PERSONA: persona,
  }, '无覆盖 = 钉目录缺省档；未设项显式置空串（runner 视为缺席），不从父环境继承');
  setPlatformDialectOverride('win32');
  const win = run({ workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' } });
  assert.equal(win.env['ORCH_CODEX_SANDBOX'], 'danger-full-access');
  assert.equal(win.env['ORCH_CODEX_REPO_DIR'], '', '全权限下写根无意义，置空不继承');
});

test('codex 缺省档钉住与 env 隔离：空目录诚实省略；父环境的 ORCH_CODEX_* 一个都不泄漏到 runner；黑盒同钉', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const cwd = join(root, 'wt');
  // 无人格的 preset：persona 也走「未设项置空」分支
  const base = { presetDir: join(repoPresetsDir(), 'no-such-preset'), jobText: 'j', cwd, enhanced: true, agentDir: join(root, 'agent') };
  // 父环境带满适配器私有键（Lura 自身跑在 codex 节点内 / 用户 shell 导出过）——runner 一个都不该收到
  const saved: Record<string, string | undefined> = {};
  for (const k of ['ORCH_CODEX_MODEL', 'ORCH_CODEX_EFFORT', 'ORCH_CODEX_REPO_DIR', 'ORCH_CODEX_PERSONA']) {
    saved[k] = process.env[k];
    process.env[k] = 'leaked';
  }
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  // 目录不可读：钉不住 → 显式清空（runner 视为缺席 → 交宿主自身配置），绝不继承 leaked
  setCodexModelCatalogOverride({ groups: [] });
  const empty = getRuntime('codex').executable(base);
  assert.equal(empty.env['ORCH_CODEX_MODEL'], '', '空目录：型号置空，不继承父环境');
  assert.equal(empty.env['ORCH_CODEX_EFFORT'], '', '无覆盖：深度置空，不继承父环境');
  assert.equal(empty.env['ORCH_CODEX_REPO_DIR'], '', '无写根：置空，不继承父环境（写根是沙箱面）');
  assert.equal(empty.env['ORCH_CODEX_PERSONA'], '', '无人格：置空，不继承父环境');
  // 目录可读：钉 isDefault，压过父环境的泄漏值
  setCodexModelCatalogOverride(FAKE_CATALOG);
  const pinned = getRuntime('codex').executable(base);
  assert.equal(pinned.env['ORCH_CODEX_MODEL'], 'gpt-fake', 'isDefault 压过父环境 leaked');
  assert.equal(pinned.env['ORCH_CODEX_EFFORT'], '', 'codex 目录无缺省深度事实：深度仍置空（不伪造）');
  // 显式覆盖 > 缺省档
  assert.equal(getRuntime('codex').executable({ ...base, model: 'codex/gpt-fake-mini' }).env['ORCH_CODEX_MODEL'], 'gpt-fake-mini');
  // 黑盒路径不经 runner（env 只有防递归闸），型号经 -m 同样钉住
  const blackBox = getRuntime('codex').executable({ ...base, enhanced: false });
  assert.deepEqual(blackBox.env, { ORCH_NODE: '1' });
  assert.deepEqual(blackBox.exe.args, ['exec', '-C', cwd, '-s', 'workspace-write', '-m', 'gpt-fake', '--skip-git-repo-check', 'j']);
  setCodexModelCatalogOverride({ groups: [] });
  assert.ok(!getRuntime('codex').executable({ ...base, enhanced: false }).exe.args.includes('-m'), '空目录：黑盒同样诚实省略');
});

test('codex 运行时型号纪律：非 codex provider / 非复合形态 fail-loud（不静默换底座）', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const base = { presetDir: join(repoPresetsDir(), 'coder'), jobText: 'j', cwd: root, enhanced: true, agentDir: join(root, 'agent') };
  assert.throws(() => getRuntime('codex').executable({ ...base, model: 'deepseek-official/deepseek-v4-pro' }), /codex 运行时不提供 provider 'deepseek-official'/);
  assert.throws(() => getRuntime('codex').executable({ ...base, model: 'gpt-fake' }), /须为 <provider>\/<型号> 复合形态/);
  // 黑盒形态同一纪律
  assert.throws(() => getRuntime('codex').executable({ ...base, enhanced: false, model: 'zai-coding-cn/glm-4.7' }), /不提供 provider 'zai-coding-cn'/);
});

test('读侧与执行同源：型号解析到运行时目录（裸 id → codex provider）；基线档标注', (t) => {
  isolated(t);
  assert.deepEqual(runtimeModelIds('codex'), ['codex/gpt-fake', 'codex/gpt-fake-mini']);
  assert.equal(resolveRuntimeModel('codex', 'gpt-fake-mini'), 'codex/gpt-fake-mini');
  assert.equal(resolveRuntimeModel('codex', 'codex/gpt-fake'), 'codex/gpt-fake');
  assert.equal(runtimeBaseModelLabel('codex'), 'codex/gpt-fake', '目录 isDefault 型号 = 运行时缺省档');
  setCodexModelCatalogOverride({ groups: [] });
  assert.equal(runtimeBaseModelLabel('codex'), 'codex/', '无目录 = 空型号诚实降级');
  // 目录外裸 id：按运行时 provider 补前缀（目录具建议性；能力拦截另判）
  assert.equal(resolveModelComposite('nope-model', getRuntime('codex').modelCatalog(), CODEX_PROVIDER), 'codex/nope-model');
});

test('dsh 适配器回归：词表/基线/可执行体形态不变（运行时抽象不改动 dsh 路径）', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  mkdirSync(join(root, 'agent'));
  const dsh = getRuntime('dsh');
  assert.deepEqual([...dsh.efforts()], ['off', 'high', 'max']);
  const exe = dsh.executable({
    presetDir: join(repoPresetsDir(), 'coder'), jobText: 'j', cwd: root, enhanced: false, agentDir: join(root, 'agent'),
    model: 'deepseek-official/deepseek-v4-pro', effort: 'high',
  });
  assert.equal(exe.env['ORCH_NODE'], '1', '防递归闸恒注入');
  assert.ok(exe.exe.args.length > 0);
  // 覆盖 patch 随 agentDir 落地（ADR-016/025：spawn 期单 entry patch）
  const patch = readFileSync(join(root, 'agent', 'model.patch.yaml'), 'utf8');
  assert.match(patch, /deepseek-v4-pro/);
  assert.match(patch, /high/);
});

test('persona 抽取：system-prompt.config.persona；缺席/坏形/非数组 = undefined', (t) => {
  const root = tmpRoot(t);
  const dir = join(root, 'presets');
  mkdirSync(join(dir, 'p1'), { recursive: true });
  writeFileSync(join(dir, 'p1', 'node.patch.yml'), '- id: tool-web\n  disabled: true\n- id: system-prompt\n  config:\n    persona: "  你是评审  "\n- id: other\n  config:\n    persona: "不是首个"\n');
  assert.equal(readPresetPersona(join(dir, 'p1')), '  你是评审  ', '原样透传（不裁剪）');
  mkdirSync(join(dir, 'p2'), { recursive: true });
  writeFileSync(join(dir, 'p2', 'node.patch.yml'), '- id: system-prompt\n  config:\n    persona: "   "\n');
  assert.equal(readPresetPersona(join(dir, 'p2')), undefined, '空白人格 = 无');
  writeFileSync(join(dir, 'p2', 'node.patch.yml'), 'id: system-prompt\nconfig:\n  persona: x\n');
  assert.equal(readPresetPersona(join(dir, 'p2')), undefined, '非数组文档 = 无');
  writeFileSync(join(dir, 'p2', 'node.patch.yml'), '- id: system-prompt\n  config: [1, 2]\n');
  assert.equal(readPresetPersona(join(dir, 'p2')), undefined, 'config 非对象 = 无');
  writeFileSync(join(dir, 'p2', 'node.patch.yml'), '- [unclosed\n');
  assert.equal(readPresetPersona(join(dir, 'p2')), undefined, '坏 YAML = 无');
  assert.equal(readPresetPersona(join(dir, 'missing')), undefined, '无 patch 文件 = 无');
  // 发包 preset：coder 有人格，generalist 等 person 都能读
  assert.ok((readPresetPersona(join(repoPresetsDir(), 'coder')) ?? '').includes('编码工程师'));
});
