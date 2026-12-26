/**
 * Antigravity（agy）节点运行时适配器（ADR-040）离线验证：
 * 运行时解析、探活（安装/版本/增强件）、思考深度词表、目录归一、ACP/文本目录解析、
 * 黑盒 `agy -p` argv（POSIX 沙箱+--add-dir+--settings 与 Windows --dangerously-skip-permissions）、
 * 增强件可执行体与 ORCH_AGY_* env 隔离、isDefault 钉住、非 agy provider 型号 fail-loud、
 * persona 前置注入、runtimeSupportsBlackboxImages。零模型调用。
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
  runtimeSupportsBlackboxImages,
} from '../src/nodespec/runtime.ts';
import {
  AGY_EFFORTS_BASE,
  AGY_PROVIDER,
  agyEfforts,
  agyInstalled,
  agyRunnerEntry,
  normalizeAgyModels,
  resetAgyAuthCache,
  resetAgyModelCatalogCache,
  resetAgyVersionCache,
  setAgyAuthOverride,
  setAgyModelCatalogOverride,
  setAgyVersionOverride,
} from '../src/nodespec/agymodels.ts';
import {
  extractAcpPromptImageCapable,
  extractAcpSessionCatalog,
  parseAgyModelsText,
} from '../packages/agy-node-runner/src/catalog.ts';
import { formatAgyPromptText } from '../packages/agy-node-runner/src/input.ts';
import { readPresetPersona } from '../src/nodespec/persona.ts';
import { setPlatformDialectOverride } from '../src/scheduler/process.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { attachmentTreePath } from '../src/task-input/contract.ts';

const FAKE_CATALOG = {
  groups: [
    {
      provider: AGY_PROVIDER,
      models: [
        {
          id: 'gemini-3.1-pro-high',
          name: 'Gemini 3.1 Pro (High)',
          inputModalities: ['text', 'image'],
          reasoningEfforts: ['low', 'high', 'ultra'],
          isDefault: true,
        },
        {
          id: 'gemini-3-flash',
          name: 'Gemini 3 Flash',
          inputModalities: ['text'],
          reasoningEfforts: ['medium'],
        },
      ],
    },
  ],
};

function isolated(t: TestContext): void {
  setAgyModelCatalogOverride(FAKE_CATALOG);
  resetAgyVersionCache();
  resetAgyAuthCache();
  setPlatformDialectOverride('linux');
  t.after(() => {
    setAgyModelCatalogOverride(null);
    setAgyVersionOverride(undefined);
    setAgyAuthOverride(undefined);
    resetAgyVersionCache();
    resetAgyAuthCache();
    resetAgyModelCatalogCache();
    setPlatformDialectOverride(undefined);
  });
}

function fakeAgyOnPath(root: string): string {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'agy'), '');
  writeFileSync(join(bin, 'agy.cmd'), '');
  return bin;
}

test('运行时闭集与黑盒图片能力声明：dsh / codex / agy', () => {
  assert.deepEqual([...RUNTIME_IDS], ['dsh', 'codex', 'agy']);
  assert.equal(parseRuntimeId('agy'), 'agy');
  assert.equal(getRuntime('agy').id, 'agy');
  assert.equal(runtimeSupportsBlackboxImages('dsh'), false);
  assert.equal(runtimeSupportsBlackboxImages('codex'), true);
  assert.equal(runtimeSupportsBlackboxImages('agy'), false);
});

test('agy 探测：缺席 = 未装且不可判定；在场 + 版本可读 = supported；随包桥接在场', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const bin = fakeAgyOnPath(root);
  const missing = getRuntime('agy').probe({ pathEnv: '' });
  assert.deepEqual(missing, { id: 'agy', installed: false, version: null, supported: false, enhanced: true });
  assert.equal(agyInstalled(''), false);

  const found = getRuntime('agy').probe({ pathEnv: bin });
  assert.equal(found.installed, true);
  assert.equal(found.version, null, '空占位文件不可执行 → 版本不可读');
  assert.equal(found.supported, false);

  setAgyVersionOverride({ version: '1.2.3-rc1' });
  const known = getRuntime('agy').probe({ pathEnv: bin });
  assert.deepEqual(known, { id: 'agy', installed: true, version: '1.2.3-rc1', supported: true, enhanced: true });
  assert.equal(agyInstalled(bin), true);
  assert.ok(readFileSync(agyRunnerEntry('runner')).length > 0);
  assert.ok(readFileSync(agyRunnerEntry('model-list')).length > 0);
});

test('agy 思考深度：基线词表 ∪ 目录声明；空目录回落基线', (t) => {
  isolated(t);
  assert.deepEqual([...agyEfforts()], [...AGY_EFFORTS_BASE, 'ultra']);
  setAgyModelCatalogOverride({ groups: [] });
  assert.deepEqual([...getRuntime('agy').efforts()], [...AGY_EFFORTS_BASE]);
});

test('agy 目录线形归一与 ACP / 文本解析：坏条目丢弃、缺省与图片能力保留', () => {
  assert.equal(extractAcpPromptImageCapable({ agentCapabilities: { promptCapabilities: { image: true } } }), true);
  assert.equal(extractAcpPromptImageCapable({ agentCapabilities: { promptCapabilities: { image: false } } }), false);
  assert.equal(extractAcpPromptImageCapable({}), null);

  const extracted = extractAcpSessionCatalog(
    {
      models: {
        currentModelId: 'gemini-3.1-pro-high',
        availableModels: [
          { modelId: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro' },
          { modelId: 'gemini-3-flash', name: 'Gemini 3 Flash', _meta: { inputModalities: ['text'] } },
        ],
      },
      configOptions: [
        {
          id: 'model',
          currentValue: 'gemini-3.1-pro-high',
          options: [
            { value: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro' },
            { value: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
          ],
        },
        {
          id: 'thought_level',
          options: [
            { value: 'low' },
            { value: 'Extra High' },
            { value: 'max' },
          ],
        },
      ],
    },
    true,
  );
  assert.deepEqual(extracted.efforts, ['low', 'xhigh', 'max']);
  assert.equal(extracted.models.length, 2, 'availableModels 非空时不重复合并 configOptions[id=model] 家族别名');
  assert.deepEqual(extracted.models[0], {
    id: 'gemini-3.1-pro-high',
    displayName: 'Gemini 3.1 Pro',
    inputModalities: ['text', 'image'],
    supportedReasoningEfforts: ['low', 'xhigh', 'max'],
    isDefault: true,
  });
  assert.deepEqual(extracted.models[1]?.inputModalities, ['text'], '型号显式 _meta.inputModalities 优先于全局 promptCapabilities');

  const configFallback = extractAcpSessionCatalog(
    {
      configOptions: [
        {
          id: 'model',
          currentValue: 'gemini-4-neon',
          options: [
            { value: 'gemini-4-neon', name: 'Gemini Neon' },
            { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
          ],
        },
      ],
    },
    true,
  );
  assert.deepEqual(
    configFallback.models.map((m) => ({ id: m.id, isDefault: m.isDefault })),
    [
      { id: 'gemini-4-neon', isDefault: true },
      { id: 'claude-sonnet-5-5', isDefault: undefined },
    ],
  );

  const textModels = parseAgyModelsText(
    [
      'Available models:',
      '  \x1b[32mgemini-3.1-pro-high\x1b[0m   Gemini 3.1 Pro (High)',
      '  gemini-3-flash        Gemini 3 Flash',
      '  provider:custom-v2    Custom Model',
      'Note: requires active login',
      'Info: 2 models available',
      'Default: gemini-3.1-pro-high',
      'Warning: ignore me',
    ].join('\n'),
  );
  assert.deepEqual(textModels, [
    { id: 'gemini-3.1-pro-high', displayName: 'Gemini 3.1 Pro (High)' },
    { id: 'gemini-3-flash', displayName: 'Gemini 3 Flash' },
    { id: 'provider:custom-v2', displayName: 'Custom Model' },
  ]);

  const normalized = normalizeAgyModels([
    { id: 'm1', displayName: 'M1', inputModalities: ['text', 99, 'image'], supportedReasoningEfforts: ['low', 'high'], isDefault: true },
    { id: '' },
    null,
    { id: 'm2', name: 'M2' },
  ]);
  assert.deepEqual(normalized, {
    groups: [
      {
        provider: 'agy',
        models: [
          { id: 'm1', name: 'M1', inputModalities: ['text', 'image'], reasoningEfforts: ['low', 'high'], isDefault: true },
          { id: 'm2', name: 'M2', inputModalities: [] },
        ],
      },
    ],
  });
  assert.deepEqual(normalizeAgyModels(undefined), { groups: [] });
});

test('agy 黑盒可执行体：`agy -p` argv（POSIX 沙箱+--add-dir+--settings；win32 --dangerously-skip-permissions）与含图单点拦截', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const presets = repoPresetsDir();
  const cwd = join(root, 'wt');
  const persona = readPresetPersona(join(presets, 'coder'));
  const base = { presetDir: join(presets, 'coder'), jobText: 'job 文本', cwd, enhanced: false, agentDir: join(root, 'agent') };

  const linux = getRuntime('agy').executable({
    ...base,
    model: 'agy/gemini-3.1-pro-high',
    effort: 'high',
    workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' },
  });
  assert.equal(linux.exe.file, 'agy');
  assert.equal(linux.exe.args[0], '-p');
  assert.equal(linux.exe.args[1], formatAgyPromptText('job 文本', persona));
  assert.equal(linux.exe.args[2], '--disable-slash-commands');
  assert.equal(linux.exe.args[3], '--sandbox');
  assert.equal(linux.exe.args[4], '--add-dir');
  assert.equal(linux.exe.args[5], '/repo/x');
  assert.equal(linux.exe.args[6], '--settings');
  const settings = JSON.parse(linux.exe.args[7]!) as { toolPermission: string; enableTerminalSandbox: boolean; permissions: { allow: string[] } };
  assert.equal(settings.toolPermission, 'always-proceed');
  assert.equal(settings.enableTerminalSandbox, true);
  assert.deepEqual(settings.permissions.allow, ['write_file(/repo/x)', 'read_url(*)']);
  assert.deepEqual(linux.exe.args.slice(8), ['--model', 'gemini-3.1-pro-high', '--effort', 'high']);
  assert.deepEqual(linux.env, { ORCH_NODE: '1' });

  // 无覆盖 → 钉目录 isDefault
  const bare = getRuntime('agy').executable(base);
  assert.ok(bare.exe.args.includes('--model'));
  assert.equal(bare.exe.args[bare.exe.args.indexOf('--model') + 1], 'gemini-3.1-pro-high');

  // 空目录 → 诚实省略 --model
  setAgyModelCatalogOverride({ groups: [] });
  assert.ok(!getRuntime('agy').executable(base).exe.args.includes('--model'));
  setAgyModelCatalogOverride(FAKE_CATALOG);

  // win32 → --dangerously-skip-permissions，无 --sandbox / --add-dir / --settings
  setPlatformDialectOverride('win32');
  const win = getRuntime('agy').executable({
    ...base,
    model: 'agy/gemini-3.1-pro-high',
    workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' },
  });
  assert.deepEqual(win.exe.args, [
    '-p',
    formatAgyPromptText('job 文本', persona),
    '--disable-slash-commands',
    '--dangerously-skip-permissions',
    '--model',
    'gemini-3.1-pro-high',
  ]);

  // 单一咽喉拦截：worktree 物化了原生图片附件时，黑盒模式（enhanced=false）必抛错；纯文本附件放行
  setPlatformDialectOverride('linux');
  const txtCwd = join(root, 'wt-txt');
  const txtRel = attachmentTreePath(0, 'note.txt');
  mkdirSync(join(txtCwd, '.lura-input', 'files'), { recursive: true });
  writeFileSync(join(txtCwd, '.lura-input', txtRel), 'hello');
  writeFileSync(
    join(txtCwd, '.lura-input', 'manifest.json'),
    JSON.stringify({
      version: 1,
      files: [{ path: txtRel, name: 'note.txt', mediaType: 'text/plain', size: 5, blob: 'a'.repeat(40) }],
    }),
  );
  assert.equal(getRuntime('agy').executable({ ...base, cwd: txtCwd }).exe.file, 'agy');

  const imgCwd = join(root, 'wt-img');
  const imgRel = attachmentTreePath(0, 'shot.png');
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  mkdirSync(join(imgCwd, '.lura-input', 'files'), { recursive: true });
  writeFileSync(join(imgCwd, '.lura-input', imgRel), pngBytes);
  writeFileSync(
    join(imgCwd, '.lura-input', 'manifest.json'),
    JSON.stringify({
      version: 1,
      files: [{ path: imgRel, name: 'shot.png', mediaType: 'image/png', size: pngBytes.length, blob: 'b'.repeat(40) }],
    }),
  );
  assert.throws(
    () => getRuntime('agy').executable({ ...base, cwd: imgCwd }),
    /agy 黑盒模式无法确认图片已送达模型/,
  );
});

test('agy 增强件可执行体与 ORCH_AGY_* env 全量归属隔离（绝不泄漏父环境）', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const presets = repoPresetsDir();
  const cwd = join(root, 'wt');
  const persona = readPresetPersona(join(presets, 'coder'));
  const saved: Record<string, string | undefined> = {};
  for (const k of ['ORCH_AGY_MODEL', 'ORCH_AGY_EFFORT', 'ORCH_AGY_REPO_DIR', 'ORCH_AGY_PERSONA']) {
    saved[k] = process.env[k];
    process.env[k] = 'leaked';
  }
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const full = getRuntime('agy').executable({
    presetDir: join(presets, 'coder'),
    jobText: 'j',
    cwd,
    enhanced: true,
    agentDir: join(root, 'agent'),
    model: 'agy/gemini-3-flash',
    effort: 'max',
    workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' },
  });
  assert.equal(full.exe.file, process.execPath);
  assert.deepEqual(full.exe.args, [agyRunnerEntry('runner'), 'j']);
  assert.deepEqual(full.env, {
    ORCH_NODE: '1',
    ORCH_AGY_MODEL: 'gemini-3-flash',
    ORCH_AGY_EFFORT: 'max',
    ORCH_AGY_SANDBOX: 'workspace-write',
    ORCH_AGY_REPO_DIR: '/repo/x',
    ORCH_AGY_PERSONA: persona,
  });

  // 空目录 + 无人格 preset：全部置空串不继承父环境
  setAgyModelCatalogOverride({ groups: [] });
  const empty = getRuntime('agy').executable({
    presetDir: join(presets, 'no-such-preset'),
    jobText: 'j',
    cwd,
    enhanced: true,
    agentDir: join(root, 'agent'),
  });
  assert.deepEqual(empty.env, {
    ORCH_NODE: '1',
    ORCH_AGY_MODEL: '',
    ORCH_AGY_EFFORT: '',
    ORCH_AGY_SANDBOX: 'workspace-write',
    ORCH_AGY_REPO_DIR: '',
    ORCH_AGY_PERSONA: '',
  });

  setPlatformDialectOverride('win32');
  const win = getRuntime('agy').executable({
    presetDir: join(presets, 'no-such-preset'),
    jobText: 'j',
    cwd,
    enhanced: true,
    agentDir: join(root, 'agent'),
    workspace: { spec: { outputs: {} } as never, repoDir: '/repo/x' },
  });
  assert.equal(win.env['ORCH_AGY_SANDBOX'], 'danger-full-access');
  assert.equal(win.env['ORCH_AGY_REPO_DIR'], '');
});

test('agy 型号校验与读侧解析：非 agy provider fail-loud；缺省档标签与值域列表', (t) => {
  isolated(t);
  const root = tmpRoot(t);
  const base = { presetDir: join(repoPresetsDir(), 'no-such-preset'), jobText: 'j', cwd: root, enhanced: true, agentDir: join(root, 'a') };
  assert.throws(
    () => getRuntime('agy').executable({ ...base, model: 'bad-bare-model' }),
    /须为 <provider>\/<型号> 复合形态/,
  );
  assert.throws(
    () => getRuntime('agy').executable({ ...base, model: 'codex/gpt-5' }),
    /agy 运行时不提供 provider 'codex'/,
  );
  assert.equal(resolveRuntimeModel('agy', 'gemini-3-flash'), 'agy/gemini-3-flash');
  assert.equal(resolveRuntimeModel('agy', 'agy/gemini-3-flash'), 'agy/gemini-3-flash');
  assert.equal(runtimeBaseModelLabel('agy'), 'agy/gemini-3.1-pro-high');
  assert.deepEqual(runtimeModelIds('agy'), ['agy/gemini-3.1-pro-high', 'agy/gemini-3-flash']);
  setAgyModelCatalogOverride({ groups: [] });
  assert.equal(runtimeBaseModelLabel('agy'), 'agy/');
});
