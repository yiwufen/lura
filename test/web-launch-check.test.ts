import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpRoot, writeDshHost } from './helpers.ts';
import { EventLog } from '../src/events/log.ts';
import type { RunDetail } from '../src/web/ui/api.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { setPlatformDialectOverride } from '../src/scheduler/process.ts';
import {
  setCodexAuthOverride,
  setCodexModelCatalogOverride,
  setCodexVersionOverride,
} from '../src/nodespec/codexmodels.ts';
import { checkLaunch, type LaunchCheck } from '../src/web/launch-check.ts';
import { startWebServer } from '../src/web/server.ts';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  assert.equal(res.status, 200);
  return await res.json() as T;
}

function fixture(t: TestContext) {
  setPlatformDialectOverride('linux');
  t.after(() => setPlatformDialectOverride(undefined));
  const root = tmpRoot(t);
  const home = join(root, 'lura');
  const dshHome = join(root, 'dsh-home');
  const pathEnv = join(root, 'bin');
  mkdirSync(pathEnv);
  mkdirSync(dshHome);
  const version = (v: string) => writeDshHost(root, v);
  version('0.2.2-rc.2');
  const composer = join(home, 'presets', 'composer');
  const install = () => {
    mkdirSync(composer, { recursive: true });
    writeFileSync(join(composer, 'node-spec.yml'), readFileSync(join(repoPresetsDir(), 'composer', 'node-spec.yml')));
    writeFileSync(join(composer, 'node.patch.yml'), '[]');
  };
  return { opts: { home, dshHome, pathEnv }, version, composer, install };
}

test('web 预检：命令缺席、旧版本、未知版本与凭据文件缺席不是同一结论', t => {
  const { opts, version, install } = fixture(t);
  install();
  assert.equal(checkLaunch({ ...opts, pathEnv: '' }).block?.kind, 'dsh-missing');
  const first = tmpRoot(t);
  writeFileSync(join(first, process.platform === 'win32' ? 'dsh.cmd' : 'dsh'), '', { mode: 0o755 });
  for (const studio of [false, true]) {
    const pathEnv = [first, opts.pathEnv].join(delimiter);
    assert.equal(checkLaunch({ ...opts, studio, pathEnv }).block?.kind, 'dsh-version-unconfirmed');
  }
  version('0.1.8');
  assert.deepEqual(checkLaunch(opts).block, { kind: 'version-unsupported', version: '0.1.8' });
  version('unknown');
  assert.equal(checkLaunch(opts).block?.kind, 'dsh-version-unconfirmed');
  assert.equal(checkLaunch({ ...opts, studio: true }).block?.kind, 'dsh-version-unconfirmed');
  version('0.2.2-rc.2');
  assert.equal(checkLaunch(opts).block, undefined);
  assert.deepEqual(checkLaunch(opts).warnings, ['credentials-unconfirmed']);
  assert.ok(!existsSync(join(opts.dshHome, '.credentials.yaml')));
  // 空占位文件即可消除缺席提示，检查不验证内容。
  writeFileSync(join(opts.dshHome, '.credentials.yaml'), '');
  assert.deepEqual(checkLaunch(opts).warnings, []);
});

test('mixed launch blocks an affected dsh node and ignores an unused dsh default', t => {
  const { opts, version } = fixture(t);
  version('0.2.2-rc.1');
  writeFileSync(join(opts.pathEnv, 'codex'), '');
  setCodexVersionOverride({ version: '0.179.0' });
  setCodexAuthOverride(true);
  t.after(() => {
    setCodexVersionOverride(undefined);
    setCodexAuthOverride(undefined);
  });
  const graph = 'code-loop';
  const mixed = checkLaunch({ ...opts, graph, runtime: 'codex', params: { nodeRuntimes: { dev: 'dsh' } } });
  assert.equal(mixed.block?.kind, 'version-unsupported');
  assert.deepEqual(mixed.runtimeChecks?.dsh?.nodes, ['dev']);
  const allCodex = checkLaunch({ ...opts, graph, runtime: 'dsh',
    params: { nodeRuntimes: { requirement: 'codex', dev: 'codex', verify: 'codex' } } });
  assert.equal(allCodex.block, undefined);
  assert.equal(allCodex.runtimeChecks?.dsh, undefined);
});

test('web 预检：自动只查第一跳，显式图查自身，区分注册表、版本与装配文件；空 home 由随包供给（ADR-036）', t => {
  const { opts, composer, install, home } = fixture(t);
  // 从未跑过 presets install：随包直接供给 composer，不拦、不劝装
  assert.equal(checkLaunch(opts).block, undefined, '空 home：随包模板直接可用');
  assert.equal(checkLaunch({ ...opts, studio: true }).block, undefined);
  // 用户层空目录 = 坏形（有目录无 node-spec）→ registry-unreadable
  mkdirSync(composer, { recursive: true });
  assert.equal(checkLaunch(opts).block?.kind, 'registry-unreadable');
  const spec = readFileSync(join(repoPresetsDir(), 'composer', 'node-spec.yml'), 'utf8');
  writeFileSync(join(composer, 'node-spec.yml'), spec);
  // 定制副本（无清单、与随包不同）缺 node.patch.yml → patch-missing，bundled:false（不是随包坏了）
  assert.equal(checkLaunch(opts).block?.kind, 'patch-missing');
  assert.equal(checkLaunch(opts).block?.bundled, false);
  assert.equal(checkLaunch({ ...opts, studio: true }).block?.kind, 'patch-missing');
  install();
  assert.equal(checkLaunch(opts).block, undefined);
  assert.equal(checkLaunch({ ...opts, studio: true }).block, undefined);
  // 显式图查自身：图引用的随包 preset 全部在场 → 不拦；图引用随包没有的 id → preset-missing（bundled:false）
  assert.equal(checkLaunch({ ...opts, graph: 'code-loop' }).block, undefined);
  const ghost = join(opts.home, 'ghost.yml');
  writeFileSync(ghost, 'graph: ghost@1.0.0\nnodes:\n  n: { preset: ghost@1.x, produces: [spec] }\nedges: []\n');
  assert.deepEqual(checkLaunch({ ...opts, graph: ghost, allowFile: true }).block, { kind: 'preset-missing', preset: 'ghost@1.x', bundled: false });
  assert.equal(checkLaunch({ ...opts, graph: 'unknown-graph' }).block?.kind, 'graph-unavailable');
  // 定制副本版本不符 → preset-version（用户目录优先，随包版本被它挡住）
  writeFileSync(join(composer, 'node-spec.yml'), spec.replace(/^version: .+$/m, 'version: 999.0.0'));
  assert.deepEqual(checkLaunch(opts).block, { kind: 'preset-version', preset: 'composer@1.x', bundled: false });
  assert.equal(checkLaunch({ ...opts, presetsDir: repoPresetsDir() }).block, undefined);
});

test('web 预检：studio 的 composer 在注册表缺席时返回阻断结果，不向请求抛异常', t => {
  const { opts } = fixture(t);
  const bundled = join(opts.home, 'empty-bundled');
  mkdirSync(bundled, { recursive: true });
  const result = checkLaunch({ ...opts, studio: true, bundledDir: bundled });
  assert.deepEqual(result.block, { kind: 'preset-missing', preset: 'composer', bundled: false });
});

test('web 预检：配置分歧只提示，不回传其他 profile 的内容、名称和凭据路径', t => {
  const { opts, install } = fixture(t);
  install();
  const dir = join(opts.dshHome, 'profiles', 'private-profile');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'cordis.patch.yml'), '- id: llm-pi-ai\n  config: {providers: {private-name: {}}}\n');
  writeFileSync(join(opts.dshHome, 'settings.yaml'), '');
  const result = checkLaunch(opts);
  assert.equal(result.block, undefined);
  assert.deepEqual(result.warnings, ['legacy-settings', 'config-elsewhere', 'credentials-unconfirmed']);
  assert.doesNotMatch(JSON.stringify(result), /private-|\.credentials\.yaml|cordis\.patch|settings\.yaml/);
  assert.deepEqual(checkLaunch({ ...opts, studio: true }).warnings, ['credentials-unconfirmed']);
});

test('web 预检：GET 限命名图，POST 不信旧结果或客户端结论，阻断时未创建任务或构图会话', async t => {
  const { opts, version, install } = fixture(t);
  const oldPath = process.env.PATH;
  process.env.PATH = opts.pathEnv;
  t.after(() => { process.env.PATH = oldPath; });
  const project = join(opts.home, 'projects', 'demo');
  mkdirSync(join(project, 'repo.git'), { recursive: true });
  const { port, close } = await startWebServer({ home: opts.home, dshHome: opts.dshHome, port: 0 });
  t.after(() => close());
  const url = `http://127.0.0.1:${port}/api`;
  const read = () => getJson<LaunchCheck>(url + '/launch-check');
  assert.equal((await fetch(url + '/launch-check?graph=..%2Ffile')).status, 400);
  // ADR-036：从未 presets install 的空 home 也能过预检（随包供给）；装上用户层副本同样不拦
  assert.equal((await read()).block, undefined);
  install();
  assert.equal((await read()).block, undefined);
  version('0.2.2-rc.1');
  for (const route of ['/projects/demo/runs', '/studio/sessions']) {
    const response = await fetch(url + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'test', message: 'test', check: { warnings: [] } }),
    });
    assert.equal(response.status, 400);
    const body = await response.json() as { check: LaunchCheck; pid?: number };
    assert.equal(body.check.block?.kind, 'version-unsupported');
    assert.equal(body.pid, undefined);
  }
  assert.ok(!existsSync(join(project, 'events')));
  assert.ok(!existsSync(join(opts.home, 'studio')));
});

test('web 预检：Windows 实际权限策略不变，但预检不再产生权限提示（ADR-031 修订二）', t => {
  const { opts, version } = fixture(t);
  const oldMode = process.env.DSH_PERMISSION_MODE;
  t.after(() => {
    if (oldMode === undefined) delete process.env.DSH_PERMISSION_MODE;
    else process.env.DSH_PERMISSION_MODE = oldMode;
  });
  writeFileSync(join(opts.dshHome, '.credentials.yaml'), '');
  const check = (graph?: string) => checkLaunch({ ...opts, graph, presetsDir: repoPresetsDir() });
  setPlatformDialectOverride('win32');
  for (const v of ['0.2.2-rc.2', '0.3.0-rc.4']) {
    version(v);
    for (const graph of [undefined, 'code-single', 'verify-single', 'code-loop']) {
      const result = check(graph);
      assert.equal(result.block, undefined);
      assert.deepEqual(result.warnings, []);
    }
  }
  process.env.DSH_PERMISSION_MODE = 'read-only';
  assert.deepEqual(check().warnings, []);
  assert.deepEqual(checkLaunch({ ...opts, studio: true, presetsDir: repoPresetsDir() }).warnings, []);
  version('unknown');
  assert.equal(check().block?.kind, 'dsh-version-unconfirmed');
  version('0.3.0-rc.4');
  for (const platform of ['linux', 'darwin'] as const) {
    setPlatformDialectOverride(platform);
    assert.deepEqual(check().warnings, []);
    assert.deepEqual(check('code-single').warnings, []);
  }
});

test('web 续跑：恢复和放行按当前宿主提示权限，旧日志按真实任务处理，模拟任务除外', async t => {
  const { opts } = fixture(t);
  const project = join(opts.home, 'projects', 'demo');
  mkdirSync(join(project, 'repo.git'), { recursive: true });
  mkdirSync(join(project, 'events'));
  const { port, close } = await startWebServer({ home: opts.home, dshHome: opts.dshHome, port: 0 });
  t.after(() => close());
  for (const fake of [true, false, undefined]) {
    const run = 'r' + String(fake);
    const log = new EventLog(join(project, 'events', run + '.jsonl'));
    log.append({ type: 'run_started', run, graph: 'g@1', base: 'base', fake });
    for (const gate of [false, true]) {
      if (gate) log.append({ type: 'interrupt_fired', edge: { from: 'test', to: 'deploy' }, on: 'manual-confirm' });
      for (const platform of ['win32', 'linux', 'darwin'] as const) {
        setPlatformDialectOverride(platform);
        const detail = await getJson<RunDetail>(`http://127.0.0.1:${port}/api/projects/demo/runs/${run}`);
        assert.equal(detail.summary.awaitingGate, gate);
        assert.equal(detail.resumePermissionMode, !fake && platform === 'win32' ? 'danger-full-access' : undefined);
      }
    }
  }
});

test('web 预检（ADR-032）：Codex 运行时——命令缺席阻断、安装后不阻断、登录未确认只提示、studio 恒 dsh', t => {
  const { opts, install } = fixture(t);
  install();
  const bin = join(opts.home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'codex'), '');
  writeFileSync(join(bin, 'codex.cmd'), '');
  setCodexVersionOverride({ version: '0.179.0' });
  t.after(() => { setCodexVersionOverride(undefined); setCodexAuthOverride(undefined); });
  const run = (extra: Record<string, unknown> = {}) => checkLaunch({ ...opts, runtime: 'codex', pathEnv: '', ...extra });
  assert.deepEqual(run().block, { kind: 'runtime-missing', runtime: 'codex' }, 'codex 不在 PATH = 阻断，不回落去查 dsh');
  assert.equal(run().runtime, 'codex');
  // dsh 缺席不影响 codex 运行时
  assert.equal(run({ pathEnv: bin }).block, undefined);
  setCodexAuthOverride(true);
  assert.deepEqual(run({ pathEnv: bin }).warnings, [], '已登录 + linux 平台 = 无提示');
  setCodexVersionOverride(null);
  assert.deepEqual(run({ pathEnv: bin }).warnings, ['version-unknown'], '版本不可读与 CLI checkRealAssets 同口径告警');
  setCodexVersionOverride({ version: '0.179.0' });
  setCodexAuthOverride(false);
  assert.deepEqual(run({ pathEnv: bin }).warnings, ['codex-auth-unconfirmed']);
  const broken = join(opts.home, 'broken-presets');
  mkdirSync(join(broken, 'composer'), { recursive: true });
  assert.deepEqual(run({ pathEnv: bin, presetsDir: broken }).block, { kind: 'registry-unreadable' }, '模板检查与运行时无关、照常');
  setPlatformDialectOverride('win32');
  assert.deepEqual(run({ pathEnv: bin }).warnings, ['codex-auth-unconfirmed']);
  setPlatformDialectOverride('linux');
  assert.equal(run({ pathEnv: bin, studio: true }).runtime, 'dsh', 'studio 是 dsh 专属会话机制');
  assert.equal(run({ pathEnv: bin, studio: true }).block?.kind, 'dsh-missing', 'studio 不因 codex 在场而放行 dsh 缺席');
});

test('web API（ADR-032）：launch-check/models 带 runtime；未知运行时 400；POST run 缺 codex 阻断；run 读面带 runtime、会话诚实降级', async t => {
  const { opts, version, install } = fixture(t);
  install();
  version('0.2.2-rc.2');
  const bin = join(opts.home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'codex'), '');
  writeFileSync(join(bin, 'codex.cmd'), '');
  const oldPath = process.env.PATH;
  process.env.PATH = bin;
  setCodexVersionOverride({ version: '0.179.0' });
  setCodexAuthOverride(true);
  setCodexModelCatalogOverride({
    groups: [{ provider: 'codex', models: [{ id: 'gpt-x', inputModalities: ['text'], reasoningEfforts: ['low', 'ultra'], isDefault: true }] }],
  });
  t.after(() => {
    process.env.PATH = oldPath;
    setCodexVersionOverride(undefined);
    setCodexAuthOverride(undefined);
    setCodexModelCatalogOverride(null);
  });
  const project = join(opts.home, 'projects', 'demo');
  mkdirSync(join(project, 'repo.git'), { recursive: true });
  mkdirSync(join(project, 'events'));
  const { port, close } = await startWebServer({ home: opts.home, dshHome: opts.dshHome, port: 0 });
  t.after(() => close());
  const url = `http://127.0.0.1:${port}/api`;

  // GET launch-check：runtime 参数决定运行时；未知值 400；studio 忽略 runtime
  const codexCheck = await getJson<LaunchCheck>(url + '/launch-check?runtime=codex');
  assert.equal(codexCheck.runtime, 'codex');
  assert.equal(codexCheck.block, undefined);
  assert.deepEqual(codexCheck.warnings, []);
  assert.equal((await fetch(url + '/launch-check?runtime=claude')).status, 400);
  const studio = await getJson<LaunchCheck>(url + '/launch-check?studio=1&runtime=codex');
  assert.equal(studio.runtime, 'dsh');

  // GET models：按运行时给目录 + 深度词表（UI 下拉同源）
  const codexModels = await getJson<{ runtime: string; default?: string; efforts: string[]; groups: { provider: string; models: { id: string }[] }[] }>(url + '/models?runtime=codex');
  assert.equal(codexModels.runtime, 'codex');
  assert.equal(codexModels.default, 'gpt-x');
  assert.deepEqual(codexModels.groups.map((g) => g.provider), ['codex']);
  assert.deepEqual(codexModels.efforts.slice(-1), ['ultra'], '基线词表 ∪ 目录声明');
  assert.ok(codexModels.efforts.includes('high'));
  const dshModels = await getJson<{ runtime: string; efforts: string[]; groups: { provider: string }[] }>(url + '/models?runtime=dsh');
  assert.equal(dshModels.runtime, 'dsh');
  assert.deepEqual(dshModels.efforts, ['off', 'high', 'max']);
  assert.ok(dshModels.groups.some((g) => g.provider !== 'codex'), 'dsh 目录不含 codex 分组');

  // POST runs：codex 缺席 → 400 + check.block（不创建任务）；未知运行时 → 400
  process.env.PATH = '';
  for (const body of [{ runtime: 'codex' }, { runtime: 'claude' }]) {
    const response = await fetch(url + '/projects/demo/runs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'test', ...body }),
    });
    assert.equal(response.status, 400);
    const got = await response.json() as { error?: string; check?: LaunchCheck; pid?: number };
    assert.equal(got.pid, undefined);
    if (body.runtime === 'codex') assert.deepEqual(got.check?.block, { kind: 'runtime-missing', runtime: 'codex' });
    else assert.match(got.error ?? '', /unknown runtime 'claude'/);
  }
  assert.ok(!existsSync(join(project, 'events', 'r-codex.jsonl')));

  // run 读面：run_started.runtime 透出；codex 节点会话诚实降级（unsupported-runtime）
  const log = new EventLog(join(project, 'events', 'r-codex.jsonl'));
  log.append({ type: 'run_started', run: 'r-codex', graph: 'g@1', base: 'base', runtime: 'codex' });
  log.append({ type: 'node_ready', node: 'requirement', inst: 'requirement-1', attempt: 1 });
  log.append({ type: 'worktree_added', inst: 'requirement-1', path: join(project, 'worktrees', 'requirement-1'), branch: 'run/r-codex/requirement' });
  const detail = await getJson<RunDetail>(url + '/projects/demo/runs/r-codex');
  assert.equal(detail.run?.runtime, 'codex');
  const session = await getJson<{ available: boolean; reason?: string }>(url + '/projects/demo/runs/r-codex/insts/requirement-1/session');
  assert.equal(session.available, false);
  assert.match(session.reason ?? '', /^unsupported-runtime：.*Codex/);
  // 旧日志（无 runtime）读面 = dsh，会话按 dsh 路径处理（此处无档 = session-not-found）
  const old = new EventLog(join(project, 'events', 'r-old.jsonl'));
  old.append({ type: 'run_started', run: 'r-old', graph: 'g@1', base: 'base' });
  old.append({ type: 'node_ready', node: 'requirement', inst: 'requirement-1', attempt: 1 });
  old.append({ type: 'worktree_added', inst: 'requirement-1', path: join(project, 'worktrees', 'old'), branch: 'run/r-old/requirement' });
  const oldDetail = await getJson<RunDetail>(url + '/projects/demo/runs/r-old');
  assert.equal(oldDetail.run?.runtime, undefined, '旧日志不造假');
  // run 列表读面推导旧日志的默认底座，run_started 原文仍缺席
  const list = await getJson<{ runs: { run: string; runtime?: string }[] }>(url + '/projects/demo/runs');
  assert.equal(list.runs.find((r) => r.run === 'r-codex')?.runtime, 'codex');
  assert.equal(list.runs.find((r) => r.run === 'r-old')?.runtime, 'dsh', '旧日志按默认底座呈现');
  const oldSession = await getJson<{ available: boolean; reason?: string }>(url + '/projects/demo/runs/r-old/insts/requirement-1/session');
  assert.match(oldSession.reason ?? '', /^session-not-found：/);
});

test('ADR-041 GET/POST share explicit node overrides and skip an unused default runtime', async t => {
  const { opts } = fixture(t);
  const path = process.env.PATH;
  process.env.PATH = opts.pathEnv;
  t.after(() => { process.env.PATH = path; });
  const project = join(opts.home, 'projects', 'demo');
  mkdirSync(join(project, 'repo.git'), { recursive: true });
  const { port, close } = await startWebServer({ home: opts.home, dshHome: opts.dshHome, port: 0 });
  t.after(() => close());
  const url = `http://127.0.0.1:${port}/api`;
  const graph = 'code-loop';
  const nodeRuntimes = { requirement: 'dsh', dev: 'dsh', verify: 'dsh' };
  const nodeModels = { dev: 'deepseek-official/deepseek-v4-pro' };
  const query = `runtime=agy&graph=${graph}&nodeRuntimes=requirement=dsh,dev=dsh,verify=dsh&nodeModels=dev=${nodeModels.dev}`;
  const checked = await getJson<LaunchCheck>(`${url}/launch-check?${query}`);
  assert.deepEqual(checked.runtimes, ['dsh']);
  assert.equal(checked.block, undefined);
  assert.equal(checked.runtimeChecks?.agy, undefined);
  assert.deepEqual(checked.runtimeChecks?.dsh?.nodes, ['requirement', 'dev', 'verify']);
  const restored = await getJson<LaunchCheck>(`${url}/launch-check?runtime=agy&graph=${graph}&nodeRuntimes=requirement=dsh,dev=dsh`);
  assert.deepEqual(restored.runtimeChecks?.agy?.nodes, ['verify']);
  assert.deepEqual(restored.block, { kind: 'runtime-missing', runtime: 'agy' });

  for (const [params, body, pattern] of [
    [`graph=${graph}&nodeRuntimes=dev=other`, { graph, nodeRuntimes: { dev: 'other' } }, /unknown runtime/],
    [`graph=${graph}&nodeRuntimes=missing=dsh`, { graph, nodeRuntimes: { missing: 'dsh' } }, /不存在的节点/],
    ['nodeRuntimes=dev=dsh', { nodeRuntimes }, /显式 graph/],
    [`graph=${graph}&nodeModels=dev=other/model`, { graph, nodeModels: { dev: 'other/model' } }, /未知模型/],
  ] as const) {
    const get = await fetch(`${url}/launch-check?${params}`);
    const post = await fetch(`${url}/projects/demo/runs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: 'fixture', ...body }),
    });
    for (const res of [get, post]) {
      assert.equal(res.status, 400);
      const error = await res.json() as { error: string; pid?: number };
      assert.match(error.error, pattern);
      assert.equal(error.pid, undefined);
    }
    assert.equal(existsSync(join(project, 'events')), false);
  }
});
