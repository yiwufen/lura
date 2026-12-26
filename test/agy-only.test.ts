/**
 * Antigravity-only 路径（ADR-040）：本机只装 agy、没有 dsh / codex 的用户，从
 * 缺省 run / presets install / doctor / models / report / web 预检与会话降级一路走通。
 * 全部走假 agy 夹具，零模型调用。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeBin, makeSrcRepo, tmpRoot } from './helpers.ts';
import { installPresets } from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import {
  agyVersionInfo,
  resetAgyAuthCache,
  resetAgyModelCatalogCache,
  resetAgyVersionCache,
} from '../src/nodespec/agymodels.ts';
import { setPlatformDialectOverride } from '../src/scheduler/process.ts';
import { launchGuide } from '../src/web/ui/launchCheck.ts';
import { unavailableSession } from '../src/web/ui/failure.ts';
import { runtimeLabel, runtimeTag } from '../src/web/ui/util.ts';
import { parseLaunchDraft } from '../src/web/ui/launchDraft.ts';
import type { LaunchCheck } from '../src/web/launch-check.ts';
import { startWebServer } from '../src/web/server.ts';

const REPO = join(import.meta.dirname, '..');
const CLI = join(REPO, 'src', 'cli.ts');
const FAKE_AGY = join(import.meta.dirname, 'fixtures', 'fake-agy.mjs');
const PATH_SEP = process.platform === 'win32' ? ';' : ':';
const WIN = process.platform === 'win32';

function shAt(cli: string, args: readonly string[], env: Record<string, string | undefined>): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [cli, ...args],
      { env: { ...process.env, ...env }, timeout: 180_000 },
      (err, stdout, stderr) =>
        resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
}

function isolated(t: TestContext): { root: string; home: string; dshHome: string; env: Record<string, string | undefined> } {
  const root = tmpRoot(t);
  const dshHome = join(root, 'dshhome');
  mkdirSync(dshHome);
  return { root, home: join(root, 'home'), dshHome, env: { DSH_HOME: dshHome } };
}

function pathWithout(names: readonly string[]): string {
  const exts = WIN ? ['', '.cmd', '.bat', '.exe'] : [''];
  const dirs = (process.env.PATH ?? '').split(PATH_SEP).filter((d) => d.length > 0);
  return dirs.filter((d) => !names.some((n) => exts.some((e) => existsSync(join(d, n + e))))).join(PATH_SEP);
}

function fakeAgyBin(t: TestContext): string {
  const dir = join(tmpRoot(t), 'bin');
  const script = `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [${JSON.stringify(FAKE_AGY)}, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
`;
  if (WIN) {
    makeFakeBin(dir, 'agy', script);
    return dir;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'agy.cjs'), script);
  writeFileSync(join(dir, 'agy'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'agy.cjs')}" "$@"\n`, { mode: 0o755 });
  return dir;
}

function agyOnlyPath(t: TestContext, extra: readonly string[] = []): string {
  return [...extra, fakeAgyBin(t), pathWithout(['dsh', 'codex', 'agy'])].join(PATH_SEP);
}

function installRegistry(home: string, dshHome: string): void {
  installPresets({ home, profilePatch: join(dshHome, 'profiles', 'orchestra-node', 'cordis.patch.yml'), dshHomeDir: dshHome });
  assert.equal(loadRegistry(join(home, 'presets')).sources.get('composer'), 'bundled');
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  assert.equal(res.status, 200);
  return await res.json() as T;
}

type Guide = ReturnType<typeof launchGuide>;
const texts = (g: Guide): string[] => (g === null ? [] : g.steps.map((s) => (typeof s === 'string' ? s : s.command)));

test('run（缺省 dsh 运行时）: dsh 缺席、agy 在场 = 发车前拦住并指路 --runtime agy，不落 run 事件', async (t) => {
  const { root, home, dshHome, env } = isolated(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# agy-only\n' });
  installRegistry(home, dshHome);
  const r = await shAt(CLI, ['run', '--project', 'ao', '--task', 'x', '--source', src, '--graph', 'dev-flow', '--home', home], {
    ...env,
    PATH: agyOnlyPath(t),
  });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /^error: dsh 环境检查未过：未定位到 dsh 命令，缺省运行时（dsh）不可用——已检测到 agy（0\.0\.0-fake）：加 --runtime agy 发起，或安装 dsh（≥0\.2）$/m,
  );
  const events = join(home, 'projects', 'ao', 'events');
  assert.deepEqual(existsSync(events) ? readdirSync(events).filter((f) => f.endsWith('.jsonl')) : [], []);
});

test('presets install / doctor / models: agy-only 整链通过，dsh 侧体检整段跳过，退出 0', async (t) => {
  const { home, dshHome, env } = isolated(t);
  const pathEnv = agyOnlyPath(t);

  const inst = await shAt(CLI, ['presets', 'install', '--home', home], { ...env, PATH: pathEnv });
  assert.equal(inst.code, 0, inst.stdout + inst.stderr);
  assert.match(inst.stdout, /^node profile: 已跳过（dsh 不在场；codex \/ agy 运行时不依赖 dsh profile）$/m);
  assert.match(inst.stdout, /^codex runtime: 未安装（可选运行时）$/m);
  assert.match(inst.stdout, /^agy runtime: 0\.0\.0-fake · 桥接随包$/m);
  assert.ok(!existsSync(join(dshHome, 'profiles', 'orchestra-node', 'package.json')));

  const doc = await shAt(CLI, ['doctor', '--home', home], { ...env, PATH: pathEnv });
  assert.equal(doc.code, 0, doc.stdout + doc.stderr);
  assert.match(doc.stdout, /^! 未定位到 dsh 命令——dsh 运行时不可用；agy 运行时可用（0\.0\.0-fake · 桥接随包，发起时加 --runtime agy）$/m);
  assert.match(doc.stdout, /^agy: 0\.0\.0-fake · 桥接随包就绪$/m);
  assert.match(doc.stdout, /^✓ agy 已登录$/m);
  assert.match(doc.stdout, /^- dsh 侧检查已跳过（profile patch \/ 全局档 \/ 模型目录 \/ 凭据 \/ pi-ai 数据源）：dsh 不在场；codex \/ agy 运行时不依赖这些$/m);

  const models = await shAt(CLI, ['models', '--runtime', 'agy', '--home', home], {
    ...env,
    PATH: pathEnv,
    ORCH_AGY_CMD_JSON: JSON.stringify([process.execPath, FAKE_AGY]),
    FAKE_AGY_LOGGED_OUT: '1',
  });
  assert.equal(models.code, 0, models.stdout + models.stderr);
  assert.match(models.stdout, /^agy$/m);
  assert.match(models.stdout, /agy\/gemini-3\.1-pro-high\s+· vision\s+（全局缺省档）/);
  assert.match(models.stdout, /^提示: agy 未登录（agy login）——目录可列，发起前需登录$/m);
});

test('run / resume --runtime agy --no-plugin 含图片附件: 黑盒拦截并提示使用桥接或移除图片', async (t) => {
  const { root, home, dshHome, env } = isolated(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# agy-img\n' });
  installRegistry(home, dshHome);
  const img = join(root, 'a.png');
  writeFileSync(img, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const baseEnv = { ...env, PATH: agyOnlyPath(t), ORCH_AGY_CMD_JSON: JSON.stringify([process.execPath, FAKE_AGY]) };
  const r = await shAt(
    CLI,
    ['run', '--project', 'ai', '--task', '看图', '--attach', img, '--source', src, '--graph', 'dev-flow', '--runtime', 'agy', '--no-plugin', '--home', home],
    baseEnv,
  );
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /agy 黑盒模式无法确认图片已送达模型/);

  // 增强模式落盘一个含图失败 run，随后 resume --no-plugin 必须在发车前即拦截，绝不切进无图黑盒
  const failed = await shAt(
    CLI,
    ['run', '--project', 'ai', '--task', '看图', '--attach', img, '--source', src, '--graph', 'code-single', '--runtime', 'agy', '--home', home],
    { ...baseEnv, FAKE_AGY_MODE: 'failed' },
  );
  assert.notEqual(failed.code, 0);
  const runId = readdirSync(join(home, 'projects', 'ai', 'events')).find((f) => f.endsWith('.jsonl'))?.replace(/\.jsonl$/, '');
  assert.ok(runId, '应已落盘 run 事件日志');
  const resumed = await shAt(
    CLI,
    ['resume', '--project', 'ai', '--run', runId, '--no-plugin', '--retry', '--home', home],
    baseEnv,
  );
  assert.equal(resumed.code, 1, resumed.stdout + resumed.stderr);
  assert.match(resumed.stdout, /agy 黑盒模式无法确认图片已送达模型/);
});

test('agyVersionInfo: 只认含版本号输出，警告行或空输出返回 null', (t) => {
  const savedPath = process.env.PATH;
  const savedText = process.env.FAKE_AGY_VERSION_TEXT;
  process.env.PATH = agyOnlyPath(t);
  t.after(() => {
    process.env.PATH = savedPath;
    if (savedText === undefined) delete process.env.FAKE_AGY_VERSION_TEXT;
    else process.env.FAKE_AGY_VERSION_TEXT = savedText;
    resetAgyVersionCache();
  });
  const probe = (text: string) => {
    process.env.FAKE_AGY_VERSION_TEXT = text;
    resetAgyVersionCache();
    return agyVersionInfo();
  };
  assert.deepEqual(probe('agy 1.4.2\n'), { version: '1.4.2' });
  assert.deepEqual(probe('v2.0.0-beta.1\n'), { version: '2.0.0-beta.1' });
  assert.deepEqual(probe('WARNING: no version\n'), null);
  assert.deepEqual(probe(''), null);
});

test('web UI 纯函数与预检文案：runtimeLabel/Tag、launchDraft、launchGuide、unavailableSession', () => {
  assert.equal(runtimeLabel('agy'), 'Antigravity');
  assert.equal(runtimeTag('agy'), 'Antigravity');
  assert.equal(
    parseLaunchDraft(JSON.stringify({ task: 't', slug: 'p', graph: '', base: 'main', budget: '', runtime: 'agy' }))?.runtime,
    'agy',
  );

  const unknown = launchGuide({ runtime: 'agy', warnings: ['version-unknown', 'agy-auth-unconfirmed'] })!;
  const unknownTexts = [unknown.title, ...texts(unknown)].join('\n');
  assert.match(unknownTexts, /找到了 Antigravity 命令行工具，但无法确认版本/);
  assert.match(unknownTexts, /agy login/);
  assert.ok(!/dsh 0\.2|codex login/.test(unknownTexts));

  const missing = launchGuide({ runtime: 'agy', block: { kind: 'runtime-missing', runtime: 'agy' }, warnings: [] })!;
  assert.match(missing.title, /找不到 Antigravity 命令行工具/);
  assert.match(texts(missing).join('\n'), /antigravity\.google\/install\.sh/);

  assert.match(
    unavailableSession('unsupported-runtime：Lura 读面不解析 Antigravity 会话档'),
    /Antigravity 运行时执行.*agy conversations list/,
  );
});

test('web 预检与模型接口（agy）: /api/launch-check 重置缓存、/api/models 返回 agy 目录、report 建议保留 --runtime agy', async (t) => {
  setPlatformDialectOverride('linux');
  const savedPath = process.env.PATH;
  const savedOut = process.env.FAKE_AGY_LOGGED_OUT;
  const savedText = process.env.FAKE_AGY_VERSION_TEXT;
  const savedCmd = process.env.ORCH_AGY_CMD_JSON;
  t.after(() => {
    setPlatformDialectOverride(undefined);
    process.env.PATH = savedPath;
    if (savedOut === undefined) delete process.env.FAKE_AGY_LOGGED_OUT;
    else process.env.FAKE_AGY_LOGGED_OUT = savedOut;
    if (savedText === undefined) delete process.env.FAKE_AGY_VERSION_TEXT;
    else process.env.FAKE_AGY_VERSION_TEXT = savedText;
    if (savedCmd === undefined) delete process.env.ORCH_AGY_CMD_JSON;
    else process.env.ORCH_AGY_CMD_JSON = savedCmd;
    resetAgyVersionCache();
    resetAgyAuthCache();
    resetAgyModelCatalogCache();
  });
  process.env.PATH = agyOnlyPath(t);
  process.env.ORCH_AGY_CMD_JSON = JSON.stringify([process.execPath, FAKE_AGY]);
  process.env.FAKE_AGY_LOGGED_OUT = '1';
  process.env.FAKE_AGY_VERSION_TEXT = 'WARNING: no version\n';
  const { home, dshHome } = isolated(t);
  installRegistry(home, dshHome);
  const web = await startWebServer({ home, dshHome, port: 0 });
  t.after(() => web.close());

  const before = await getJson<LaunchCheck>(`http://127.0.0.1:${web.port}/api/launch-check?runtime=agy`);
  assert.equal(before.runtime, 'agy');
  assert.equal(before.block, undefined);
  assert.deepEqual(before.warnings, ['version-unknown', 'agy-auth-unconfirmed']);

  delete process.env.FAKE_AGY_LOGGED_OUT;
  process.env.FAKE_AGY_VERSION_TEXT = 'agy 1.2.3\n';
  const after = await getJson<LaunchCheck>(`http://127.0.0.1:${web.port}/api/launch-check?runtime=agy`);
  assert.equal(after.block, undefined);
  assert.deepEqual(after.warnings, []);

  const models = await getJson<{ runtime: string; default?: string; efforts: string[]; groups: { provider: string; models: { id: string }[] }[] }>(
    `http://127.0.0.1:${web.port}/api/models?runtime=agy`,
  );
  assert.equal(models.runtime, 'agy');
  assert.equal(models.default, 'gemini-3.1-pro-high');
  assert.ok(models.efforts.includes('max'));
  assert.equal(models.groups[0]?.provider, 'agy');

  // Web 会话只读读面对 agy run 诚实降级为 unsupported-runtime
  const projRoot = join(home, 'projects', 'demo');
  mkdirSync(join(projRoot, 'repo.git'), { recursive: true });
  mkdirSync(join(projRoot, 'events'), { recursive: true });
  writeFileSync(
    join(projRoot, 'events', 'r-agy.jsonl'),
    [
      { seq: 1, t: '2026-01-01T00:00:00Z', type: 'run_started', run: 'r-agy', graph: 'dev-flow@1.0.0', base: 'abc', task: 't', runtime: 'agy' },
      { seq: 2, t: '2026-01-01T00:00:01Z', type: 'node_ready', inst: 'coder-1', node: 'coder', attempt: 1, rev: 1 },
      { seq: 3, t: '2026-01-01T00:00:01Z', type: 'worktree_added', inst: 'coder-1', path: join(projRoot, 'worktrees', 'r-agy-coder-1'), branch: 'run/r-agy/coder-1' },
      { seq: 4, t: '2026-01-01T00:00:02Z', type: 'run_terminal', status: 'delivered', why: 'ok' },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n') + '\n',
  );
  const sess = await getJson<{ available: boolean; reason: string }>(
    `http://127.0.0.1:${web.port}/api/projects/demo/runs/r-agy/insts/coder-1/session`,
  );
  assert.equal(sess.available, false);
  assert.match(sess.reason, /^unsupported-runtime：.*Antigravity.*agy conversations list/);
});
