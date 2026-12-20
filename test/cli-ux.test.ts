/**
 * CLI 读面补全（新用户走查 G/B/L 项）：未注册项目 status 给方向、doctor 对账注册表副本、
 * report 头带运行时、models --runtime codex 未登录提示、web 端口占用人话、pnpm 失败原因、
 * gc 缓存路径。断言落在「给人看的那一句及其方向」这一契约层；doctor 退出码受 dsh 在场与否
 * 影响不钉（doctor-delegate.test.ts 同型）。
 * 子进程与进程内写入一律隔离 home / DSH_HOME——不碰本机 ~/.dsh 与 ~/.dsh-orchestra。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeBin, makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { MANIFEST_FILE, registryStaleness, writeManifest, type PresetManifest } from '../src/nodespec/manifest.ts';
import { installPresets, repoPresetsDir } from '../src/nodespec/install.ts';
import { setupOrchestraProfile } from '../src/nodespec/profile.ts';
import { buildRunReport } from '../src/report/run.ts';
import { EventLog } from '../src/events/log.ts';
import { startWebServer } from '../src/web/server.ts';
import { initProject } from '../src/repo/project.ts';

stubDshOnPath();

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const FAKE_CODEX = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');

function sh(args: readonly string[], env: Record<string, string | undefined>): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { env: { ...process.env, ...env }, timeout: 180_000 },
      (err, stdout, stderr) =>
        resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
}

/** 隔离 home + 隔离 DSH_HOME（doctor 读 profile patch / codex 登录态；presets 相关写入都落夹具） */
function isolated(t: TestContext): { root: string; home: string; dshHome: string; env: Record<string, string | undefined> } {
  const root = tmpRoot(t);
  const dshHome = join(root, 'dshhome');
  mkdirSync(dshHome);
  return { root, home: join(root, 'home'), dshHome, env: { DSH_HOME: dshHome } };
}

/** PATH 前插假 codex（在场 / 版本 / 登录态三条探测都落到夹具；FAKE_CODEX_LOGGED_OUT 切未登录） */
function fakeCodexPath(t: TestContext): string {
  const dir = join(tmpRoot(t), 'bin');
  makeFakeBin(
    dir,
    'codex',
    `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [${JSON.stringify(FAKE_CODEX)}, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
`,
  );
  return `${dir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`;
}

/** 隔离 home 上用产品安装器落注册表（进程内，零 pnpm）；profilePatch / dshHomeDir 一并隔离 */
function installRegistry(home: string, dshHome: string): string {
  const patch = join(dshHome, 'profiles', 'orchestra-node', 'cordis.patch.yml');
  const r = installPresets({ home, presetsDir: repoPresetsDir(), profilePatch: patch, dshHomeDir: dshHome });
  assert.deepEqual([...r.installed].sort(), readdirSync(repoPresetsDir()).sort(), '随包 preset 全部落盘');
  return join(home, 'presets');
}

// ---------- registryStaleness（纯读侧对账） ----------

function makeBundled(t: TestContext): string {
  const bundled = join(tmpRoot(t), 'bundled');
  for (const id of ['alpha', 'beta']) {
    const dir = join(bundled, id);
    mkdirSync(join(dir, 'skills'), { recursive: true });
    writeFileSync(join(dir, 'node-spec.yml'), `id: ${id}\nversion: 1.0.0\n`);
    writeFileSync(join(dir, 'node.patch.yml'), '- id: system-prompt\n');
    writeFileSync(join(dir, 'skills', 'craft.md'), '# craft\n');
  }
  return bundled;
}

function installCopy(bundled: string, presetsDir: string, id: string, from = '1.2.3'): void {
  cpSync(join(bundled, id), join(presetsDir, id), { recursive: true });
  writeManifest(join(presetsDir, id), from);
}

test('registryStaleness: 未安装 = installed:false 且零 stale；目录不可读 = 诚实零 stale', (t) => {
  const bundled = makeBundled(t);
  const absent = join(tmpRoot(t), 'nope');
  assert.deepEqual(registryStaleness(absent, bundled), { dir: absent, installed: false, stale: [] });
  const installed = join(tmpRoot(t), 'presets');
  mkdirSync(installed);
  assert.deepEqual(registryStaleness(installed, join(tmpRoot(t), 'bundled-missing')), { dir: installed, installed: true, stale: [] });
});

test('registryStaleness: 副本与随包逐文件比对——改副本 / 副本缺文件 / 缺目录 / 缺清单 / 随包升级各报一句事实；sidecar 与清单多条目不算', (t) => {
  const bundled = makeBundled(t);
  const presetsDir = join(tmpRoot(t), 'presets');
  installCopy(bundled, presetsDir, 'alpha');
  installCopy(bundled, presetsDir, 'beta');
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, []);

  // 手改副本：内容不同 + 安装来源线索
  writeFileSync(join(presetsDir, 'alpha', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  const tampered = registryStaleness(presetsDir, bundled).stale;
  assert.deepEqual(tampered, [{ presetId: 'alpha', installedFrom: '1.2.3', why: 'node.patch.yml（内容不同）' }]);

  // 副本缺文件
  installCopy(bundled, presetsDir, 'alpha');
  rmSync(join(presetsDir, 'alpha', 'skills', 'craft.md'));
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'alpha', installedFrom: '1.2.3', why: 'skills/craft.md（副本缺失）' }]);

  // 升级：随包改了、副本没跟上（B1 场景——清单记录的是旧版内容）
  installCopy(bundled, presetsDir, 'alpha');
  writeFileSync(join(bundled, 'beta', 'node-spec.yml'), 'id: beta\nversion: 1.1.0\n');
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'beta', installedFrom: '1.2.3', why: 'node-spec.yml（内容不同）' }]);
  writeFileSync(join(bundled, 'beta', 'node-spec.yml'), 'id: beta\nversion: 1.0.0\n');

  // sidecar 与清单多条目：副本多了文件、清单多了条目，都不算「副本 ≠ 随包」
  writeFileSync(join(presetsDir, 'beta', 'notes.md'), '# 我的备注\n');
  const m = JSON.parse(readFileSync(join(presetsDir, 'beta', MANIFEST_FILE), 'utf8')) as PresetManifest;
  m.files['legacy.yml'] = '0'.repeat(64);
  writeFileSync(join(presetsDir, 'beta', MANIFEST_FILE), JSON.stringify(m));
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, []);

  // 缺清单（内容一致）= 降级信号；缺目录 = 注册表缺此 preset
  rmSync(join(presetsDir, 'beta', MANIFEST_FILE));
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'beta', installedFrom: null, why: '无安装清单（旧版安装或手改）' }]);
  rmSync(join(presetsDir, 'beta'), { recursive: true, force: true });
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'beta', installedFrom: null, why: '注册表缺此 preset' }]);
});
test('registryStaleness: 随包 preset 经产品安装器落盘后对自身零 stale（清单与复制口径一致）', (t) => {
  const { home, dshHome } = isolated(t);
  const presetsDir = installRegistry(home, dshHome);
  const r = registryStaleness(presetsDir, repoPresetsDir());
  assert.equal(r.installed, true);
  assert.deepEqual(r.stale, [], JSON.stringify(r.stale));
});

// ---------- doctor：注册表对账读面 ----------

test('doctor: 注册表未安装给首次方向；干净副本不报；手改副本报「与随包版本不一致 + 重跑 presets install + 安装来源」', async (t) => {
  const { home, dshHome, env } = isolated(t);
  const fresh = await sh(['doctor', '--home', home], env);
  assert.match(fresh.stdout, /- preset 注册表未安装（.*presets）——首次使用先跑 dsh-orchestra presets install/);

  installRegistry(home, dshHome);
  const clean = await sh(['doctor', '--home', home], env);
  assert.ok(!/! preset '/.test(clean.stdout), clean.stdout);

  writeFileSync(join(home, 'presets', 'coder', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  const drifted = await sh(['doctor', '--home', home], env);
  assert.match(drifted.stdout, /! preset 'coder' 注册表副本与随包版本不一致（node\.patch\.yml（内容不同），由 \d+\.\d+\.\d+ 安装）——重跑 dsh-orchestra presets install/);
  assert.ok(!/! preset '(?!coder)/.test(drifted.stdout), drifted.stdout);
});

// ---------- status：未注册项目 ----------

test('status: 未注册项目报错给方向（init / --source）而非冒充空列表；已注册无 run 才是 no runs', async (t) => {
  const { home, env } = isolated(t);
  const unregistered = await sh(['status', '--project', 'ghost', '--home', home], env);
  assert.equal(unregistered.code, 1);
  assert.match(unregistered.stdout + unregistered.stderr, /error: project 'ghost' not initialized .*; run init first or pass --source/);

  mkdirSync(join(home, 'projects', 'quiet', 'repo.git'), { recursive: true });
  const quiet = await sh(['status', '--project', 'quiet', '--home', home], env);
  assert.equal(quiet.code, 0, quiet.stdout + quiet.stderr);
  assert.match(quiet.stdout, /no runs for project 'quiet'/);
});

// ---------- report：头行运行时 ----------

test('report: 头行带运行时——run_started 记 codex 则 codex，旧账本无 runtime 回落 dsh', async (t) => {
  const root = tmpRoot(t);
  const src = await makeSrcRepo(join(root, 'src'), { 'README.md': '# r\n' });
  const eventsDir = join(root, 'events');
  mkdirSync(eventsDir);
  const mk = (runId: string, runtime?: 'dsh' | 'codex') => {
    const log = new EventLog(join(eventsDir, `${runId}.jsonl`));
    log.append({ type: 'run_started', run: runId, graph: 'code-single@1.0.0', base: 'deadbeef', ...(runtime ? { runtime } : {}) });
    return log.readAll();
  };
  const codex = await buildRunReport({ repoDir: src.path, runId: 'rcodex00001', events: mk('rcodex00001', 'codex') });
  assert.match(codex, /^图：code-single@1\.0\.0\s+运行时：codex\s+状态：/m);
  const legacy = await buildRunReport({ repoDir: src.path, runId: 'rlegacy0001', events: mk('rlegacy0001') });
  assert.match(legacy, /^图：code-single@1\.0\.0\s+运行时：dsh\s+状态：/m);
});

// ---------- models / doctor：codex 未登录 ----------

test('models --runtime codex 未登录：目录照列 + 单独一行提示；doctor 给「! 未登录」，已登录给「✓ 已登录」', async (t) => {
  const { home, env } = isolated(t);
  const loggedOut = { ...env, PATH: fakeCodexPath(t), ORCH_CODEX_CMD_JSON: JSON.stringify([process.execPath, FAKE_CODEX]), FAKE_CODEX_LOGGED_OUT: '1' };
  const models = await sh(['models', '--runtime', 'codex', '--home', home], loggedOut);
  assert.equal(models.code, 0, models.stderr + models.stdout);
  assert.match(models.stdout, /^codex\n {2}codex\//m);
  assert.match(models.stdout, /提示: codex 未登录（codex login）——目录可列，发起前需登录\n$/);
  const doctor = await sh(['doctor', '--home', home], loggedOut);
  assert.match(doctor.stdout, /^! codex 未登录/m);
  assert.ok(!doctor.stdout.includes('✓ codex 已登录'), doctor.stdout);

  const loggedIn = { ...loggedOut, FAKE_CODEX_LOGGED_OUT: undefined };
  const modelsIn = await sh(['models', '--runtime', 'codex', '--home', home], loggedIn);
  assert.ok(!modelsIn.stdout.includes('codex 未登录'), modelsIn.stdout);
  const doctorIn = await sh(['doctor', '--home', home], loggedIn);
  assert.match(doctorIn.stdout, /^✓ codex 已登录/m);
});

// ---------- web：端口占用 ----------

test('web: 端口被占 = reject 一句人话（换 --port），不是 Node 栈', async (t) => {
  const { home, dshHome } = isolated(t);
  const first = await startWebServer({ home, dshHome, port: 0 });
  t.after(() => first.close());
  await assert.rejects(
    () => startWebServer({ home, dshHome, port: first.port }),
    (e: Error) => /^端口 \d+ 已被占用——换一个：--port <n>$/.test(e.message),
  );
});

// ---------- presets install：pnpm 失败原因 ----------

test('profile 装配失败：报 pnpm 错误码与末尾错误行，不被命令行占满；win32 点名符号链接权限', async (t) => {
  const { dshHome } = isolated(t);
  const bin = join(tmpRoot(t), 'bin');
  const longDir = join(dshHome, 'profiles', 'orchestra-node');
  makeFakeBin(
    bin,
    'pnpm',
    `process.stderr.write(${JSON.stringify(`Command failed: pnpm install --dir ${longDir} --reporter silent\n`)} + ${JSON.stringify('x'.repeat(600))} + '\\nERR_PNPM_LINK_FAILED  EPERM: symlink refused\\n');
process.exit(1);`,
  );
  const prevHome = process.env.DSH_HOME;
  const prevPath = process.env.PATH;
  process.env.DSH_HOME = dshHome;
  process.env.PATH = `${bin}${process.platform === 'win32' ? ';' : ':'}${prevPath ?? ''}`;
  t.after(() => {
    process.env.DSH_HOME = prevHome;
    process.env.PATH = prevPath;
  });
  const r = setupOrchestraProfile();
  assert.equal(r.ok, false);
  assert.match(r.message, /^profile 装配失败（pnpm：ERR_PNPM_LINK_FAILED/);
  assert.match(r.message, /EPERM: symlink refused/);
  assert.ok(!r.message.includes('x'.repeat(50)), '命令行噪声不进文案');
  assert.ok(r.message.length < 600, r.message);
  assert.equal(r.message.includes('开发者模式'), process.platform === 'win32');
  assert.ok(r.message.endsWith('）；保持黑盒模式'));
});

// ---------- gc：缓存路径用实际 home ----------

test('gc: 缓存目录未使用提示带实际 home（--home 隔离时不再写死 ~/.dsh-orchestra）', async (t) => {
  const { home, env, root } = isolated(t);
  const src = await makeSrcRepo(join(root, 'gcsample'), { 'README.md': '# gc\n' });
  const proj = await initProject({ home, source: { kind: 'local', path: src.path } });
  const slug = proj.root.split(/[\\/]/).pop()!;
  const r = await sh(['gc', '--project', slug, '--home', home], env);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(`缓存目录未使用（${join(home, 'caches')} 不存在）`), r.stdout);
});
