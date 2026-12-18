import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpRoot } from './helpers.ts';
import { EventLog } from '../src/events/log.ts';
import type { RunDetail } from '../src/web/ui/api.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { setPlatformDialectOverride } from '../src/scheduler/process.ts';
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
  const home = join(root, 'orchestra');
  const dshHome = join(root, 'dsh-home');
  const pathEnv = join(root, 'bin');
  mkdirSync(pathEnv);
  mkdirSync(dshHome);
  writeFileSync(join(pathEnv, 'dsh'), '');
  const version = (v: string) => writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: v }));
  version('0.2.2-rc.1');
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
  version('0.1.8');
  assert.deepEqual(checkLaunch(opts).block, { kind: 'version-unsupported', version: '0.1.8' });
  version('unknown');
  assert.equal(checkLaunch(opts).block, undefined);
  assert.ok(checkLaunch(opts).warnings.includes('version-unknown'));
  version('0.2.0');
  assert.equal(checkLaunch(opts).block, undefined);
  assert.deepEqual(checkLaunch(opts).warnings, ['credentials-unconfirmed']);
  assert.ok(!existsSync(join(opts.dshHome, '.credentials.yaml')));
  // 空占位文件即可消除缺席提示，检查不验证内容。
  writeFileSync(join(opts.dshHome, '.credentials.yaml'), '');
  assert.deepEqual(checkLaunch(opts).warnings, []);
});

test('web 预检：自动只查第一跳，显式图查自身，区分注册表、版本与装配文件', t => {
  const { opts, composer, install } = fixture(t);
  assert.equal(checkLaunch(opts).block?.kind, 'preset-missing');
  mkdirSync(composer, { recursive: true });
  assert.equal(checkLaunch(opts).block?.kind, 'registry-unreadable');
  const spec = readFileSync(join(repoPresetsDir(), 'composer', 'node-spec.yml'), 'utf8');
  writeFileSync(join(composer, 'node-spec.yml'), spec);
  assert.equal(checkLaunch(opts).block?.kind, 'patch-missing');
  assert.equal(checkLaunch({ ...opts, studio: true }).block?.kind, 'patch-missing');
  install();
  assert.equal(checkLaunch(opts).block, undefined);
  assert.equal(checkLaunch({ ...opts, studio: true }).block, undefined);
  assert.equal(checkLaunch({ ...opts, graph: 'code-loop' }).block?.kind, 'preset-missing');
  assert.equal(checkLaunch({ ...opts, graph: 'unknown-graph' }).block?.kind, 'graph-unavailable');
  writeFileSync(join(composer, 'node-spec.yml'), spec.replace(/^version: .+$/m, 'version: 999.0.0'));
  assert.equal(checkLaunch(opts).block?.kind, 'preset-version');
  assert.equal(checkLaunch({ ...opts, presetsDir: repoPresetsDir() }).block, undefined);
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
  assert.equal((await read()).block?.kind, 'preset-missing');
  install();
  assert.equal((await read()).block, undefined);
  version('0.1.9');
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

test('web 预检：Windows 所有真实图都提示全权限，独立图工坊和其他平台沿用默认策略', t => {
  const { opts, version } = fixture(t);
  const oldMode = process.env.DSH_PERMISSION_MODE;
  t.after(() => {
    if (oldMode === undefined) delete process.env.DSH_PERMISSION_MODE;
    else process.env.DSH_PERMISSION_MODE = oldMode;
  });
  writeFileSync(join(opts.dshHome, '.credentials.yaml'), '');
  const check = (graph?: string) => checkLaunch({ ...opts, graph, presetsDir: repoPresetsDir() });
  setPlatformDialectOverride('win32');
  for (const v of ['0.2.2-rc.1', '0.3.0-rc.4']) {
    version(v);
    for (const graph of [undefined, 'code-single', 'verify-single', 'code-loop']) {
      const result = check(graph);
      assert.equal(result.block, undefined);
      assert.deepEqual(result.warnings, ['windows-full-access']);
    }
  }
  process.env.DSH_PERMISSION_MODE = 'read-only';
  assert.deepEqual(check().warnings, ['windows-full-access']);
  assert.deepEqual(checkLaunch({ ...opts, studio: true, presetsDir: repoPresetsDir() }).warnings, []);
  version('unknown');
  assert.deepEqual(check().warnings, ['windows-full-access', 'version-unknown']);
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
