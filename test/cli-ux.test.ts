/**
 * CLI 读面补全（新用户走查 G/B/L 项）：未注册项目 status 给方向、doctor 对账注册表副本、
 * report 头带运行时、models --runtime codex 未登录提示、web 端口占用人话、pnpm 失败原因、
 * gc 缓存路径；审阅后补：doctor 无 dsh 有 codex（桥接缺席也只黄不红，ADR-032）、注册表对账按
 * 「缺副本 / 旧版装 / 同版自定义源 / 比不了」分方向、models 空目录点名未登录、status 方向不含 status 不认的旗标。
 * 断言落在「给人看的那一句及其方向」这一契约层；doctor 退出码只在「两者都无 = 红」「有 codex = 绿」两处钉。
 * 子进程与进程内写入一律隔离 home / DSH_HOME——不碰本机 ~/.dsh 与 ~/.dsh-orchestra。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeFakeBin, makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { MANIFEST_FILE, registryStaleness, writeManifest, type PresetManifest } from '../src/nodespec/manifest.ts';
import { installPresets, repoPresetsDir } from '../src/nodespec/install.ts';
import { setupOrchestraProfile } from '../src/nodespec/profile.ts';
import { buildRunReport } from '../src/report/run.ts';
import { EventLog } from '../src/events/log.ts';
import { startWebServer } from '../src/web/server.ts';
import { initProject } from '../src/repo/project.ts';

stubDshOnPath();

const REPO = join(import.meta.dirname, '..');
const CLI = join(REPO, 'src', 'cli.ts');
const DIST_CLI = join(REPO, 'dist', 'cli.js');
const FAKE_CODEX = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
const PATH_SEP = process.platform === 'win32' ? ';' : ':';
/** 只含 node 的 PATH：win32 全局 npm bin 与 node 同目录（dsh / codex 都在那儿），要排除 dsh 就不能带上；
 *  假 codex 的 npm 同形入口让 spawnPlan 直启 node（pathenv.ts），不需要 node 在 PATH。POSIX 的 sh shim 要 exec node，须带上 */
const NO_DSH_PATH = process.platform === 'win32' ? '' : dirname(process.execPath);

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
function sh(args: readonly string[], env: Record<string, string | undefined>): ReturnType<typeof shAt> {
  return shAt(CLI, args, env);
}

/** 隔离 home + 隔离 DSH_HOME（doctor 读 profile patch / codex 登录态；presets 相关写入都落夹具） */
function isolated(t: TestContext): { root: string; home: string; dshHome: string; env: Record<string, string | undefined> } {
  const root = tmpRoot(t);
  const dshHome = join(root, 'dshhome');
  mkdirSync(dshHome);
  return { root, home: join(root, 'home'), dshHome, env: { DSH_HOME: dshHome } };
}

/** PATH 去掉含 dsh / codex 入口的目录（git 等其余工具保留）：doctor 退出码只看「有 codex = 绿」，
 *  不随本机 dsh 在不在、版本可不可读漂移（CI 的 dsh 桩能被找到但读不到版本 = 红；开发机真 dsh = 绿） */
function pathWithoutRuntimes(): string {
  const exts = process.platform === 'win32' ? ['', '.cmd', '.bat', '.exe'] : [''];
  return (process.env.PATH ?? '')
    .split(PATH_SEP)
    .filter((d) => d.length > 0 && !['dsh', 'codex'].some((n) => exts.some((e) => existsSync(join(d, n + e)))))
    .join(PATH_SEP);
}

/** PATH 前插假 codex（在场 / 版本 / 登录态三条探测都落到夹具；FAKE_CODEX_LOGGED_OUT 切未登录）；base 缺省为原 PATH */
function fakeCodexPath(t: TestContext, base: string = process.env.PATH ?? ''): string {
  const dir = join(tmpRoot(t), 'bin');
  makeFakeBin(
    dir,
    'codex',
    `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [${JSON.stringify(FAKE_CODEX)}, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
`,
  );
  return `${dir}${PATH_SEP}${base}`;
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

test('registryStaleness: 未安装 = installed:false 且零 stale；随包目录缺席 = 诚实零 stale', (t) => {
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
  assert.deepEqual(tampered, [{ presetId: 'alpha', installedFrom: '1.2.3', kind: 'differs', why: 'node.patch.yml（内容不同）' }]);

  // 副本缺文件
  installCopy(bundled, presetsDir, 'alpha');
  rmSync(join(presetsDir, 'alpha', 'skills', 'craft.md'));
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'alpha', installedFrom: '1.2.3', kind: 'differs', why: 'skills/craft.md（副本缺失）' }]);

  // 升级：随包改了、副本没跟上（B1 场景——清单记录的是旧版内容）
  installCopy(bundled, presetsDir, 'alpha');
  writeFileSync(join(bundled, 'beta', 'node-spec.yml'), 'id: beta\nversion: 1.1.0\n');
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'beta', installedFrom: '1.2.3', kind: 'differs', why: 'node-spec.yml（内容不同）' }]);
  writeFileSync(join(bundled, 'beta', 'node-spec.yml'), 'id: beta\nversion: 1.0.0\n');

  // sidecar 与清单多条目：副本多了文件、清单多了条目，都不算「副本 ≠ 随包」
  writeFileSync(join(presetsDir, 'beta', 'notes.md'), '# 我的备注\n');
  const m = JSON.parse(readFileSync(join(presetsDir, 'beta', MANIFEST_FILE), 'utf8')) as PresetManifest;
  m.files['legacy.yml'] = '0'.repeat(64);
  writeFileSync(join(presetsDir, 'beta', MANIFEST_FILE), JSON.stringify(m));
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, []);

  // 缺清单（内容一致）= 降级信号；缺目录 = 注册表缺此 preset
  rmSync(join(presetsDir, 'beta', MANIFEST_FILE));
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'beta', installedFrom: null, kind: 'no-manifest', why: '无安装清单（旧版安装或手改）' }]);
  rmSync(join(presetsDir, 'beta'), { recursive: true, force: true });
  assert.deepEqual(registryStaleness(presetsDir, bundled).stale, [{ presetId: 'beta', installedFrom: null, kind: 'missing', why: '注册表缺此 preset' }]);

  // 比不了（副本文件被目录顶替 → 读文件抛错）= unreadable，不冒充「不一致」也不拖垮 doctor
  installCopy(bundled, presetsDir, 'beta');
  rmSync(join(presetsDir, 'beta', 'node-spec.yml'));
  mkdirSync(join(presetsDir, 'beta', 'node-spec.yml'));
  const unreadable = registryStaleness(presetsDir, bundled).stale;
  assert.equal(unreadable.length, 1);
  assert.equal(unreadable[0]!.presetId, 'beta');
  assert.equal(unreadable[0]!.kind, 'unreadable');
  assert.equal(unreadable[0]!.installedFrom, null);
  assert.ok(unreadable[0]!.why.length > 0);
});
test('registryStaleness: 随包 preset 经产品安装器落盘后对自身零 stale（清单与复制口径一致）', (t) => {
  const { home, dshHome } = isolated(t);
  const presetsDir = installRegistry(home, dshHome);
  const r = registryStaleness(presetsDir, repoPresetsDir());
  assert.equal(r.installed, true);
  assert.deepEqual(r.stale, [], JSON.stringify(r.stale));
});

// ---------- doctor：注册表对账读面 ----------

test('doctor: 注册表未安装给首次方向；干净副本不报；同版手改 = 中性 + 写明重装会覆盖；旧版装 = 黄 + 升级后重装；缺副本 = 补齐', async (t) => {
  const { home, dshHome, env } = isolated(t);
  const fresh = await sh(['doctor', '--home', home], env);
  assert.match(fresh.stdout, /- preset 注册表未安装（.*presets）——首次使用先跑 dsh-orchestra presets install/);

  installRegistry(home, dshHome);
  const clean = await sh(['doctor', '--home', home], env);
  assert.ok(!/! preset '/.test(clean.stdout), clean.stdout);

  // 同版本安装后手改（或来自 --presets 自定义源）：不是升级问题——中性一行，方向里写明重装会覆盖，不替用户决定
  writeFileSync(join(home, 'presets', 'coder', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  // 退出码断言要在确定的环境里钉：PATH 只留假 codex（dsh 剔除）——「有 codex = 绿」与机器上有没有真 dsh 无关
  const sameVersion = await sh(['doctor', '--home', home], { ...env, PATH: fakeCodexPath(t, pathWithoutRuntimes()) });
  assert.equal(sameVersion.code, 0, sameVersion.stdout + sameVersion.stderr);
  assert.match(sameVersion.stdout, /- preset 'coder' 与随包版本不一致（node\.patch\.yml（内容不同），由 \d+\.\d+\.\d+(?:-[\w.-]+)? 安装）——来自 --presets 自定义源或手改则属预期；要恢复随包版本重跑 dsh-orchestra presets install（会覆盖该副本）/);
  assert.ok(!/! preset '/.test(sameVersion.stdout), sameVersion.stdout);

  // 旧版安装（清单 installed_from 落后于当前版本）：升级信号 = 黄，方向「升级后重跑 presets install」
  const mf = join(home, 'presets', 'coder', MANIFEST_FILE);
  const m = JSON.parse(readFileSync(mf, 'utf8')) as PresetManifest;
  writeFileSync(mf, JSON.stringify({ ...m, installed_from: '0.7.0' }));
  const oldVersion = await sh(['doctor', '--home', home], env);
  assert.match(oldVersion.stdout, /! preset 'coder' 由 0\.7\.0 安装，与当前 \d+\.\d+\.\d+(?:-[\w.-]+)? 随包版本不一致（node\.patch\.yml（内容不同））——升级后重跑 dsh-orchestra presets install/);

  // 注册表缺整个 preset 目录：补齐（没有覆盖风险）
  rmSync(join(home, 'presets', 'tester'), { recursive: true, force: true });
  const missing = await sh(['doctor', '--home', home], env);
  assert.match(missing.stdout, /- preset 'tester' 注册表缺此副本——重跑 dsh-orchestra presets install 补齐/);
});

// ---------- status：未注册项目 ----------

test('status: 未注册项目报错给方向（init 命令行 / run --source），不指向 status 不认的旗标；已注册无 run 才是 no runs', async (t) => {
  const { home, env } = isolated(t);
  const unregistered = await sh(['status', '--project', 'ghost', '--home', home], env);
  assert.equal(unregistered.code, 1);
  assert.match(unregistered.stdout + unregistered.stderr, /error: project 'ghost' not initialized .*; run: dsh-orchestra init <source> --name 'ghost', or start it via run --source <git-url\|path>/);
  assert.ok(!/pass --source/.test(unregistered.stdout + unregistered.stderr));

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

test('models --runtime codex 空目录：未登录点名未登录（codex login）；已登录只说 app-server 不可达', async (t) => {
  const { home, env } = isolated(t);
  const base = { ...env, PATH: fakeCodexPath(t), ORCH_CODEX_CMD_JSON: JSON.stringify([process.execPath, FAKE_CODEX]), FAKE_CODEX_MODE: 'handshake-fail' };
  const out = await sh(['models', '--runtime', 'codex', '--home', home], { ...base, FAKE_CODEX_LOGGED_OUT: '1' });
  assert.equal(out.code, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /^模型目录: （空）——codex 未登录（codex login）或 app-server 不可达；本运行时不提供型号覆盖值域\n$/m);
  const signedIn = await sh(['models', '--runtime', 'codex', '--home', home], { ...base, FAKE_CODEX_LOGGED_OUT: undefined });
  assert.match(signedIn.stdout, /^模型目录: （空）——codex app-server 不可达或未安装；本运行时不提供型号覆盖值域\n$/m);
  assert.ok(!signedIn.stdout.includes('未登录'), signedIn.stdout);
});

// ---------- doctor：无 dsh 时的运行时判定（dist 形态，桥接可缺席） ----------

test('doctor（dist 形态）: 无 dsh 有 codex 而桥接缺席 = 黄项 + 黑盒回退、退出 0（ADR-032：桥接是增强件不是可用前提）；两者都无才红', { skip: !existsSync(DIST_CLI) && 'dist 未构建（npm run build 后可测安装形态）' }, async (t) => {
  // 发布物最小副本，故意不带 dist/codex-node-runner：src 态下桥接文件恒在场，探不到这条分支
  const pkg = join(tmpRoot(t), 'pkg');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  cpSync(DIST_CLI, join(pkg, 'dist', 'cli.js'));
  cpSync(join(REPO, 'presets'), join(pkg, 'presets'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), readFileSync(join(REPO, 'package.json')));
  assert.equal(existsSync(join(pkg, 'dist', 'codex-node-runner')), false);
  const distCli = join(pkg, 'dist', 'cli.js');
  const { home, env } = isolated(t);
  const fakeBin = fakeCodexPath(t).split(PATH_SEP)[0]!;
  // PATH 只留假 codex（POSIX 再加 node 目录）：dsh 桩与真 dsh 都不在场 → 「未定位到 dsh」分支
  const withCodex = await shAt(distCli, ['doctor', '--home', home], { ...env, PATH: [fakeBin, NO_DSH_PATH].filter((p) => p.length > 0).join(PATH_SEP) });
  assert.equal(withCodex.code, 0, withCodex.stdout + withCodex.stderr);
  assert.match(withCodex.stdout, /^! 未定位到 dsh 命令——dsh 运行时不可用；codex 运行时可用（[^，\n]*· 黑盒回退，发起时加 --runtime codex）$/m);
  assert.match(withCodex.stdout, /^! codex 桥接未构建——codex 运行时将回退 codex exec 黑盒$/m);
  assert.ok(!/✗ 未定位到 dsh 命令，codex 运行时也不可用/.test(withCodex.stdout), withCodex.stdout);

  // 两者都无：红项退出 1；codex 行不再说「dsh 运行时不受影响」（dsh 也不在场）
  const neither = await shAt(distCli, ['doctor', '--home', home], { ...env, PATH: [join(tmpRoot(t), 'empty-bin')].concat(NO_DSH_PATH.length > 0 ? [NO_DSH_PATH] : []).join(PATH_SEP) });
  assert.equal(neither.code, 1, neither.stdout);
  assert.match(neither.stdout, /^✗ 未定位到 dsh 命令，codex 运行时也不可用——真节点无法启动（dsh 与 Codex 至少装一个）。$/m);
  assert.match(neither.stdout, /^codex: 未定位到 codex 命令（可选运行时）$/m);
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
