/**
 * Codex-only 路径（Codex 运行时审计 A1/A2/B3–B6/B12/B13）：本机只装 Codex、没有 dsh 的用户，从
 * 缺省 run / presets install / doctor / web 预检一路走得通——缺省 run 发车前拦住并指路 --runtime codex，
 * presets install 不往 DSH_HOME 装用不上的 dsh profile，doctor 把 dsh 侧体检整段跳过而不是逐条报「缺席」，
 * web 预检每次重新探测（装好 / 登录后不必重启网页服务），codex --version 只认形如版本号的输出。
 * 断言落在「给人看的那一句及其方向」这一契约层；退出码只在「缺省 run 拦截 = 1」「doctor = 0」两处钉。
 * 子进程与进程内写入一律隔离 home / DSH_HOME；PATH 去掉 dsh / codex 所在目录后只前插假 codex
 * （win32 全局 npm bin 与 node 同目录，spawnPlan 对 npm 同形 shim 直启 node，不需要 node 在 PATH）。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeFakeBin, makeSrcRepo, tmpRoot } from './helpers.ts';
import { installPresets } from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import {
  codexVersionInfo,
  resetCodexAuthCache,
  resetCodexModelCatalogCache,
  resetCodexVersionCache,
} from '../src/nodespec/codexmodels.ts';
import { setPlatformDialectOverride } from '../src/scheduler/process.ts';
import { launchGuide } from '../src/web/ui/launchCheck.ts';
import type { LaunchCheck } from '../src/web/launch-check.ts';
import { startWebServer } from '../src/web/server.ts';

const REPO = join(import.meta.dirname, '..');
const CLI = join(REPO, 'src', 'cli.ts');
const FAKE_CODEX = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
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

/** PATH 去掉含 dsh / codex 可执行入口的目录（git 等其余工具保留）——本机装了 dsh 或真 codex 也不串场 */
function pathWithout(names: readonly string[]): string {
  const exts = WIN ? ['', '.cmd', '.bat', '.exe'] : [''];
  const dirs = (process.env.PATH ?? '').split(PATH_SEP).filter((d) => d.length > 0);
  return dirs.filter((d) => !names.some((n) => exts.some((e) => existsSync(join(d, n + e))))).join(PATH_SEP);
}

/** 假 codex（在场 / 版本 / 登录态三条探测都落到夹具）；POSIX shim 用绝对 node 路径，不依赖 node 在 PATH */
function fakeCodexBin(t: TestContext): string {
  const dir = join(tmpRoot(t), 'bin');
  const script = `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [${JSON.stringify(FAKE_CODEX)}, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
`;
  if (WIN) {
    makeFakeBin(dir, 'codex', script);
    return dir;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'codex.cjs'), script);
  writeFileSync(join(dir, 'codex'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'codex.cjs')}" "$@"\n`, { mode: 0o755 });
  return dir;
}

/** 只有假 codex 的 PATH：win32 不带 node 目录（全局 npm bin 与 node 同目录），POSIX 的 shim 已写绝对 node 路径 */
function codexOnlyPath(t: TestContext, extra: readonly string[] = []): string {
  return [...extra, fakeCodexBin(t), pathWithout(['dsh', 'codex', 'agy'])].join(PATH_SEP);
}

/** 隔离 home 上跑产品安装器（进程内，零 pnpm）；profilePatch / dshHomeDir 一并隔离。
 *  ADR-036：随包直接供给、不复制——用户层目录建立即可解析到 composer */
function installRegistry(home: string, dshHome: string): void {
  installPresets({ home, profilePatch: join(dshHome, 'profiles', 'orchestra-node', 'cordis.patch.yml'), dshHomeDir: dshHome });
  assert.ok(existsSync(join(home, 'presets')), '用户层目录建立');
  assert.equal(loadRegistry(join(home, 'presets')).sources.get('composer'), 'bundled', 'composer 由随包供给');
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  assert.equal(res.status, 200);
  return await res.json() as T;
}

type Guide = ReturnType<typeof launchGuide>;
const texts = (g: Guide): string[] => (g === null ? [] : g.steps.map((s) => (typeof s === 'string' ? s : s.command)));

// ---------- run：缺省运行时（dsh）缺席 ----------

test('run（缺省 dsh 运行时）: dsh 缺席、codex 在场 = 发车前拦住并指路 --runtime codex，不落 run 事件', async (t) => {
  const { root, home, dshHome, env } = isolated(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# codex-only\n' });
  installRegistry(home, dshHome);
  const pathEnv = codexOnlyPath(t);
  const r = await shAt(CLI, ['run', '--project', 'co', '--task', 'x', '--source', src, '--graph', 'dev-flow', '--home', home], { ...env, PATH: pathEnv });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /^error: dsh 环境检查未过：未定位到 dsh 命令，缺省运行时（dsh）不可用——已检测到 codex（0\.0\.0-fake）：加 --runtime codex 发起，或安装 dsh（≥0\.2）$/m,
  );
  const events = join(home, 'projects', 'co', 'events');
  assert.deepEqual(existsSync(events) ? readdirSync(events).filter((f) => f.endsWith('.jsonl')) : [], [], '拦在 run_started 之前');
});

test('run --runtime dsh 显式: 均未安装 = 至少装一个，不误指 --runtime codex', async (t) => {
  const { root, home, dshHome, env } = isolated(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# neither\n' });
  installRegistry(home, dshHome);
  const emptyBin = join(root, 'empty-bin');
  mkdirSync(emptyBin);
  const r = await shAt(CLI, ['run', '--project', 'nn', '--task', 'x', '--source', src, '--graph', 'dev-flow', '--runtime', 'dsh', '--home', home], {
    ...env,
    PATH: [emptyBin, pathWithout(['dsh', 'codex', 'agy'])].join(PATH_SEP),
  });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^error: dsh 环境检查未过：未定位到 dsh 命令，codex 与 agy 也不在 PATH——节点运行时至少装一个（dsh ≥0\.2、Codex CLI 或 Antigravity CLI）$/m);
  assert.ok(!r.stdout.includes('加 --runtime codex'), r.stdout);
});

// ---------- presets install / doctor：dsh 不在场 ----------

test('presets install: dsh 不在场 = 随包注册表照常可用（不复制模板）、跳过 orchestra-node profile 装配（不写 DSH_HOME、不跑 pnpm）', async (t) => {
  const { home, dshHome, env } = isolated(t);
  const r = await shAt(CLI, ['presets', 'install', '--home', home], { ...env, PATH: codexOnlyPath(t) });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^bundled: .+\bcomposer\b/m);
  assert.match(r.stdout, /^node profile: 已跳过（dsh 不在场；codex \/ agy 运行时不依赖 dsh profile）$/m);
  assert.match(r.stdout, /^codex runtime: 0\.0\.0-fake · 桥接随包$/m);
  assert.match(r.stdout, /^agy runtime: 未安装（可选运行时）$/m);
  assert.ok(existsSync(join(home, 'presets')), '用户层目录建立');
  assert.ok(!existsSync(join(home, 'presets', 'composer')), '不复制随包模板进用户目录');
  assert.ok(!existsSync(join(dshHome, 'profiles', 'orchestra-node', 'package.json')), '不装配 dsh profile');
});

test('doctor: dsh 不在场、codex 在场 = 黄项指路 + dsh 侧体检整段跳过（凭据 / 模型目录 / pi-ai 不逐条报缺席），退出 0', async (t) => {
  const { home, env } = isolated(t);
  const pathEnv = codexOnlyPath(t);
  const r = await shAt(CLI, ['doctor', '--home', home], { ...env, PATH: pathEnv });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^! 未定位到 dsh 命令——dsh 运行时不可用；codex 运行时可用（0\.0\.0-fake · 桥接随包，发起时加 --runtime codex）$/m);
  assert.match(r.stdout, /^codex: 0\.0\.0-fake · 桥接随包就绪$/m);
  assert.match(r.stdout, /^✓ codex 已登录$/m);
  assert.match(
    r.stdout,
    /^- dsh 侧检查已跳过（profile patch \/ 全局档 \/ 模型目录 \/ 凭据 \/ pi-ai 数据源）：dsh 不在场；codex \/ agy 运行时不依赖这些$/m,
  );
  for (const noise of [/^- 凭据文件缺席/m, /^模型目录:/m, /pi-ai 数据目录/m, /无可读 entry/, /^! .*credentials-unconfirmed/]) {
    assert.ok(!noise.test(r.stdout), `dsh 侧噪声 ${noise}: ${r.stdout}`);
  }
  // --fix / --verify 同属 dsh 侧：跳过行点名，且不真的同步 / 核验
  const flags = await shAt(CLI, ['doctor', '--home', home, '--fix', '--verify'], { ...env, PATH: pathEnv });
  assert.equal(flags.code, 0, flags.stdout + flags.stderr);
  assert.match(flags.stdout, /^- dsh 侧检查已跳过（.*pi-ai 数据源 \/ --fix 同步 \/ --verify 核验）：dsh 不在场；codex \/ agy 运行时不依赖这些$/m);
  assert.ok(!/已同步|源无变化|spawn patch/.test(flags.stdout), flags.stdout);
});

// ---------- codex --version 判读 ----------

test('codexVersionInfo: 只认「codex-cli X」或裸版本号——警告行 / 空输出不算版本（probe 如实报 supported:false）', (t) => {
  const savedPath = process.env.PATH;
  const savedText = process.env.FAKE_CODEX_VERSION_TEXT;
  process.env.PATH = codexOnlyPath(t);
  t.after(() => {
    process.env.PATH = savedPath;
    if (savedText === undefined) delete process.env.FAKE_CODEX_VERSION_TEXT;
    else process.env.FAKE_CODEX_VERSION_TEXT = savedText;
    resetCodexVersionCache();
  });
  const probe = (text: string) => {
    process.env.FAKE_CODEX_VERSION_TEXT = text;
    resetCodexVersionCache();
    return codexVersionInfo();
  };
  assert.deepEqual(probe('codex-cli 1.2.3\n'), { version: '1.2.3' });
  assert.deepEqual(probe('codex-cli 0.0.0-fake\n'), { version: '0.0.0-fake' });
  assert.deepEqual(probe('1.2.3\n'), { version: '1.2.3' });
  assert.deepEqual(probe('WARNING: no version here\n'), null, '警告行不是版本');
  assert.deepEqual(probe(''), null, '空输出（占位脚本 / 静默 shim）不是版本');
});

// ---------- web 预检文案 ----------

test('launchGuide: 文案按运行时分——codex 版本未知不劝装 dsh 0.2；dsh-missing 指出可切 Codex；codex 缺席不默认本机有 dsh', () => {
  const unknown = launchGuide({ runtime: 'codex', warnings: ['version-unknown', 'codex-auth-unconfirmed'] })!;
  // 首条建议被 launchGuide 提为 title：断言覆盖 title + steps 全文
  const unknownTexts = [unknown.title, ...texts(unknown)].join('\n');
  assert.match(unknownTexts, /找到了 Codex 命令行工具，但无法确认版本/);
  assert.ok(!/dsh 0\.2|@deepseek-ai\/dsh/.test(unknownTexts), unknownTexts);
  assert.match(unknownTexts, /codex login/);

  const dshMissing = launchGuide({ runtime: 'dsh', block: { kind: 'dsh-missing' }, warnings: [] })!;
  assert.match(dshMissing.title, /找不到 dsh/);
  assert.match(texts(dshMissing).join('\n'), /已安装 Codex CLI，也可以把运行时切到 Codex/);
  assert.doesNotMatch(JSON.stringify(dshMissing), /@openai\/codex|codex login/, '不劝 Codex-only 用户去装 Codex——只指出可切运行时');

  const codexMissing = launchGuide({ runtime: 'codex', block: { kind: 'runtime-missing', runtime: 'codex' }, warnings: [] })!;
  assert.match(texts(codexMissing).join('\n'), /如果本机装有 dsh，也可以把运行时切回 dsh/);
});

// ---------- web 预检：进程级缓存随「重新检查」重置 ----------

test('web 预检（codex）: 每次 /api/launch-check 重新探测——登录 / 换版本后不必重启网页服务；dsh 不在场不报 dsh 侧警告', async (t) => {
  setPlatformDialectOverride('linux');
  const savedPath = process.env.PATH;
  const savedOut = process.env.FAKE_CODEX_LOGGED_OUT;
  const savedText = process.env.FAKE_CODEX_VERSION_TEXT;
  t.after(() => {
    setPlatformDialectOverride(undefined);
    process.env.PATH = savedPath;
    if (savedOut === undefined) delete process.env.FAKE_CODEX_LOGGED_OUT;
    else process.env.FAKE_CODEX_LOGGED_OUT = savedOut;
    if (savedText === undefined) delete process.env.FAKE_CODEX_VERSION_TEXT;
    else process.env.FAKE_CODEX_VERSION_TEXT = savedText;
    resetCodexVersionCache();
    resetCodexAuthCache();
    resetCodexModelCatalogCache();
  });
  process.env.PATH = codexOnlyPath(t);
  process.env.FAKE_CODEX_LOGGED_OUT = '1';
  process.env.FAKE_CODEX_VERSION_TEXT = 'WARNING: no version here\n';
  const { home, dshHome } = isolated(t);
  installRegistry(home, dshHome);
  const web = await startWebServer({ home, dshHome, port: 0 });
  t.after(() => web.close());
  const url = `http://127.0.0.1:${web.port}/api/launch-check?runtime=codex`;

  const before = await getJson<LaunchCheck>(url);
  assert.equal(before.runtime, 'codex');
  assert.equal(before.block, undefined, JSON.stringify(before));
  assert.deepEqual(before.warnings, ['version-unknown', 'codex-auth-unconfirmed']);

  // 用户在终端登录 / 换成正常版本 → 网页上再点「重新检查」：进程级缓存不压住新事实
  delete process.env.FAKE_CODEX_LOGGED_OUT;
  process.env.FAKE_CODEX_VERSION_TEXT = 'codex-cli 1.2.3\n';
  const after = await getJson<LaunchCheck>(url);
  assert.equal(after.block, undefined, JSON.stringify(after));
  assert.deepEqual(after.warnings, []);

  // 同一进程的 dsh 预检照旧被拦（codex 分支不改写 dsh 结论）
  const dsh = await getJson<LaunchCheck>(`http://127.0.0.1:${web.port}/api/launch-check`);
  assert.deepEqual(dsh.block, { kind: 'dsh-missing' });
  assert.equal(dsh.runtime, 'dsh');
});
