/**
 * CLI 读面补全（新用户走查 G/B/L 项）：未注册项目 status 给方向、doctor 对账注册表副本、
 * report 头带运行时、models --runtime codex 未登录提示、web 端口占用人话、pnpm 失败原因、
 * gc 缓存路径；审阅后补：doctor 无 dsh 有 codex（桥接缺席也只黄不红，ADR-032）、注册表分层读面
 * （ADR-036：随包为底、用户副本按清单判托管/定制）、models 空目录点名未登录、status 方向不含 status 不认的旗标。
 * 断言落在「给人看的那一句及其方向」这一契约层；doctor 退出码只在「两者都无 = 红」「有 codex = 绿」两处钉。
 * 子进程与进程内写入一律隔离 home / DSH_HOME——不碰本机 ~/.dsh 与 ~/.dsh-orchestra。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeFakeBin, makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { MANIFEST_FILE, classifyOfficialCopy, writeManifest, type PresetManifest } from '../src/nodespec/manifest.ts';
import { installPresets, repoPresetsDir } from '../src/nodespec/install.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { readPresetPersona } from '../src/nodespec/persona.ts';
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

/** 隔离 home 上跑产品安装器（进程内，零 pnpm）：ADR-036 后不复制随包 preset，只建空用户层并自检随包；
 *  profilePatch / dshHomeDir 一并隔离 */
function installRegistry(home: string, dshHome: string): string {
  const patch = join(dshHome, 'profiles', 'orchestra-node', 'cordis.patch.yml');
  const r = installPresets({ home, profilePatch: patch, dshHomeDir: dshHome });
  assert.deepEqual(r.bundled, readdirSync(repoPresetsDir()).sort(), '随包 preset 全部自检通过');
  assert.deepEqual(r.installed, [], '默认安装不复制随包模板进用户目录');
  return join(home, 'presets');
}

// ---------- 副本身份与注册表分层（纯读侧，ADR-036 决策 1/2） ----------

/** 最小可加载的 node-spec（注册表要解析它；身份判定只看哈希） */
function specText(id: string, version = '1.0.0'): string {
  return `id: ${id}\nversion: ${version}\nproduces: [spec]\noutputs:\n  spec: { channel: file, path: .dsh-outputs/spec.md }\ncompletion: 做\nbudget: { wall_clock_s: 60 }\n`;
}

function makeBundled(t: TestContext): string {
  const bundled = join(tmpRoot(t), 'bundled');
  for (const id of ['alpha', 'beta']) {
    const dir = join(bundled, id);
    mkdirSync(join(dir, 'skills'), { recursive: true });
    writeFileSync(join(dir, 'node-spec.yml'), specText(id));
    writeFileSync(join(dir, 'node.patch.yml'), '- id: system-prompt\n');
    writeFileSync(join(dir, 'skills', 'craft.md'), '# craft\n');
  }
  return bundled;
}

/** 旧版安装器形态的官方副本：复制 + 清单（from = 安装它的包版本；source 缺席按 bundled） */
function installCopy(bundled: string, presetsDir: string, id: string, from = '1.2.3'): void {
  cpSync(join(bundled, id), join(presetsDir, id), { recursive: true });
  writeManifest(join(presetsDir, id), from);
}

test('classifyOfficialCopy: 清单完整 / 与随包整树相同 = 托管（随包接管，旧副本不卡升级）；改过 / 缺文件 / 无清单且不同 / source custom = 定制', (t) => {
  const bundled = makeBundled(t);
  const presetsDir = join(tmpRoot(t), 'presets');
  // 清单完整 = 安装后没动过：即便随包已升级（node-spec 变了、多出文件）也算托管——旧副本的 node-spec 不再有机会卡升级
  installCopy(bundled, presetsDir, 'alpha');
  assert.deepEqual(classifyOfficialCopy(join(presetsDir, 'alpha'), join(bundled, 'alpha')), { disposition: 'managed', identical: true, installedFrom: '1.2.3', why: '' });
  mkdirSync(join(bundled, 'alpha', 'v2'), { recursive: true });
  writeFileSync(join(bundled, 'alpha', 'node-spec.yml'), specText('alpha', '2.0.0'));
  writeFileSync(join(bundled, 'alpha', 'v2', 'extra.md'), '# 新版多出的文件\n');
  const upgraded = classifyOfficialCopy(join(presetsDir, 'alpha'), join(bundled, 'alpha'));
  assert.equal(upgraded.disposition, 'managed', '随包升级后清单仍完整 = 托管');
  assert.equal(upgraded.identical, false, '内容是旧版随包——包里已没有这份内容，显式重置时备份保留而不是删');
  // 无清单但与随包逐文件相同 = 托管（installedFrom 诚实为 null）
  cpSync(join(bundled, 'beta'), join(presetsDir, 'beta'), { recursive: true });
  assert.deepEqual(classifyOfficialCopy(join(presetsDir, 'beta'), join(bundled, 'beta')), { disposition: 'managed', identical: true, installedFrom: null, why: '' });
  // 无清单且副本多出文件 = 定制，不能冒充与随包完全一致（避免自动清理误删用户文件）
  writeFileSync(join(presetsDir, 'beta', 'notes.md'), '# 我的备注\n');
  const withExtra = classifyOfficialCopy(join(presetsDir, 'beta'), join(bundled, 'beta'));
  assert.equal(withExtra.disposition, 'custom');
  assert.equal(withExtra.identical, false);
  assert.equal(withExtra.why, 'notes.md（副本多出）');
  rmSync(join(presetsDir, 'beta', 'notes.md'));
  // 清单里的幽灵条目（文件不存在）：清单路判漂移，但内容与随包相同 → 仍托管
  installCopy(bundled, presetsDir, 'beta');
  const m = JSON.parse(readFileSync(join(presetsDir, 'beta', MANIFEST_FILE), 'utf8')) as PresetManifest;
  m.files['legacy.yml'] = '0'.repeat(64);
  writeFileSync(join(presetsDir, 'beta', MANIFEST_FILE), JSON.stringify(m));
  assert.equal(classifyOfficialCopy(join(presetsDir, 'beta'), join(bundled, 'beta')).disposition, 'managed', '清单幽灵条目不构成「改过」');
  // 清单完整但用户新增文件：身份仍可为托管（漂移口径容忍 sidecar），但 identical=false，绝不自动删除
  rmSync(join(presetsDir, 'beta', MANIFEST_FILE));
  installCopy(bundled, presetsDir, 'beta');
  writeFileSync(join(presetsDir, 'beta', 'notes.md'), '# 我的备注\n');
  const extraManaged = classifyOfficialCopy(join(presetsDir, 'beta'), join(bundled, 'beta'));
  assert.equal(extraManaged.disposition, 'managed');
  assert.equal(extraManaged.identical, false);
  rmSync(join(presetsDir, 'beta', 'notes.md'));
  // 改过副本（清单在场）= 定制，差异点名
  installCopy(bundled, presetsDir, 'alpha');
  writeFileSync(join(presetsDir, 'alpha', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  assert.deepEqual(classifyOfficialCopy(join(presetsDir, 'alpha'), join(bundled, 'alpha')), { disposition: 'custom', identical: false, installedFrom: '1.2.3', why: 'node.patch.yml（内容不同）' });
  // 副本缺文件 = 定制（点名副本缺失；随包新增文件不算——v2/extra.md 不在比对口径里）
  installCopy(bundled, presetsDir, 'alpha');
  rmSync(join(presetsDir, 'alpha', 'skills', 'craft.md'));
  assert.deepEqual(classifyOfficialCopy(join(presetsDir, 'alpha'), join(bundled, 'alpha')), { disposition: 'custom', identical: false, installedFrom: '1.2.3', why: 'skills/craft.md（副本缺失）' });
  // 无清单 + 内容不同 = 定制
  cpSync(join(bundled, 'alpha'), join(presetsDir, 'alpha'), { recursive: true });
  rmSync(join(presetsDir, 'alpha', MANIFEST_FILE));
  writeFileSync(join(presetsDir, 'alpha', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 无清单手改}\n');
  assert.deepEqual(classifyOfficialCopy(join(presetsDir, 'alpha'), join(bundled, 'alpha')), { disposition: 'custom', identical: false, installedFrom: null, why: 'node.patch.yml（内容不同）' });
  // source: custom（--presets <src> 装入）：即便内容与随包相同也是定制——用户显式选了来源
  cpSync(join(bundled, 'beta'), join(presetsDir, 'beta'), { recursive: true });
  rmSync(join(presetsDir, 'beta', 'notes.md'), { force: true });
  writeManifest(join(presetsDir, 'beta'), '1.2.3', 'custom');
  const fromSrc = classifyOfficialCopy(join(presetsDir, 'beta'), join(bundled, 'beta'));
  assert.equal(fromSrc.disposition, 'custom');
  assert.equal(fromSrc.identical, true, '与随包相同但清单标 custom');
  assert.match(fromSrc.why, /--presets/);
  // 比不了（副本文件被目录顶替 → 读文件抛错）= 定制 + 如实说明，不冒充「一致」也不拖垮读面
  installCopy(bundled, presetsDir, 'beta');
  rmSync(join(presetsDir, 'beta', 'node-spec.yml'));
  mkdirSync(join(presetsDir, 'beta', 'node-spec.yml'));
  const unreadable = classifyOfficialCopy(join(presetsDir, 'beta'), join(bundled, 'beta'));
  assert.equal(unreadable.disposition, 'custom');
  assert.equal(unreadable.installedFrom, '1.2.3');
  assert.ok(unreadable.why.length > 0);
});

test('loadRegistry: 随包为底、用户层覆盖——托管副本被接管（解析时不读它的 node-spec）、定制副本与自定义 id 优先、点开头目录不扫、用户层坏形整份拒载', (t) => {
  const bundled = makeBundled(t);
  const userDir = join(tmpRoot(t), 'presets');
  mkdirSync(userDir);
  // 只有随包：全部来自随包目录
  let registry = loadRegistry(userDir, bundled);
  assert.deepEqual([...registry.specs.keys()], ['alpha', 'beta']);
  assert.deepEqual([...registry.sources.values()], ['bundled', 'bundled']);
  assert.equal(registry.dirs.get('alpha'), join(bundled, 'alpha'));
  assert.deepEqual(registry.copies, []);
  // 托管副本：清单完整但 node-spec 是旧版（甚至声明了随包没有的 id 也不该被读到）——随包接管
  cpSync(join(bundled, 'alpha'), join(userDir, 'alpha'), { recursive: true });
  writeFileSync(join(userDir, 'alpha', 'node-spec.yml'), specText('alpha', '0.0.1'));
  writeManifest(join(userDir, 'alpha'), '0.0.1');
  registry = loadRegistry(userDir, bundled);
  assert.equal(registry.specs.get('alpha')?.version, '1.0.0', '托管副本被随包接管：解析的是随包 node-spec，不是旧副本');
  assert.equal(registry.dirs.get('alpha'), join(bundled, 'alpha'));
  assert.equal(registry.sources.get('alpha'), 'bundled');
  assert.deepEqual(registry.copies.map((c) => [c.id, c.disposition, c.installedFrom]), [['alpha', 'managed', '0.0.1']]);
  assert.equal(registry.presetDir('alpha'), join(bundled, 'alpha'));
  // 定制副本：用户目录优先（node.patch.yml / preset.yml 一律从这里取）
  writeFileSync(join(userDir, 'alpha', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  registry = loadRegistry(userDir, bundled);
  assert.equal(registry.sources.get('alpha'), 'user');
  assert.equal(registry.presetDir('alpha'), join(userDir, 'alpha'));
  // 自定义 id（随包没有）= 用户层
  mkdirSync(join(userDir, 'gamma'));
  writeFileSync(join(userDir, 'gamma', 'node-spec.yml'), specText('gamma', '0.1.0'));
  registry = loadRegistry(userDir, bundled);
  assert.deepEqual([...registry.specs.keys()].sort(), ['alpha', 'beta', 'gamma']);
  assert.equal(registry.sources.get('gamma'), 'user');
  // 点开头目录（.retired 让位件）不是 preset：哪怕坏形也不进注册表
  mkdirSync(join(userDir, '.retired', 'broken'), { recursive: true });
  writeFileSync(join(userDir, '.retired', 'broken', 'node-spec.yml'), 'not: [valid\n');
  assert.equal(loadRegistry(userDir, bundled).specs.has('broken'), false);
  // 用户层坏形 = 整份拒载（诚实报错，不静默择一）；不在注册表 = fail-loud
  mkdirSync(join(userDir, 'delta'));
  assert.throws(() => loadRegistry(userDir, bundled), /preset 'delta': missing node-spec\.yml/);
  assert.throws(() => registry.presetDir('nope'), /not in registry/);
});

// ---------- doctor / presets install：注册表读面与对齐动作 ----------

test('doctor: 空 home 直接报「随包 N + 用户 0」（不再要求先装）；托管副本中性一句；定制副本黄项不计 bad、指向显式重置；用户层坏形 = 红', async (t) => {
  const { home, dshHome, env } = isolated(t);
  // 从未跑过 presets install：随包直接供给，不再有「注册表未安装」的方向
  const fresh = await sh(['doctor', '--home', home], env);
  assert.match(fresh.stdout, /^preset 注册表: 随包 \d+ 个（.+）\+ 用户 0 个（.+）$/m);
  assert.ok(!/! preset '/.test(fresh.stdout), fresh.stdout);

  // 旧版安装器落下的托管副本（清单完整、安装后未改）：中性一句——随包已接管，显式重置可清理
  installCopy(repoPresetsDir(), join(home, 'presets'), 'coder', '0.7.0');
  const managed = await sh(['doctor', '--home', home], env);
  assert.match(managed.stdout, /^preset 注册表: 随包 \d+ 个（.+）\+ 用户 0 个（.+）$/m);
  assert.match(managed.stdout, /^- preset 'coder' 用户副本（由 0\.7\.0 安装，未修改）已由随包版本接管——lura presets install --reset-official 可清理$/m);
  assert.ok(!/! preset '/.test(managed.stdout), managed.stdout);

  // 安装后手改 = 定制副本：用户目录优先，黄项提醒不计 bad——退出码断言在确定环境里钉：
  // PATH 只留假 codex（dsh 剔除）——「有 codex = 绿」与机器上有没有真 dsh 无关
  writeFileSync(join(home, 'presets', 'coder', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  const custom = await sh(['doctor', '--home', home], { ...env, PATH: fakeCodexPath(t, pathWithoutRuntimes()) });
  assert.equal(custom.code, 0, custom.stdout + custom.stderr);
  assert.match(custom.stdout, /^! preset 'coder' 本地副本优先于随包版本（node\.patch\.yml（内容不同）；由 0\.7\.0 安装，与当前 \d+\.\d+\.\d+(?:-[\w.-]+)? 随包版本不一致）——要回到随包版本重跑 lura presets install --reset-official$/m);

  // 用户层坏形：整份拒载 = 红
  mkdirSync(join(home, 'presets', 'broken'));
  const broken = await sh(['doctor', '--home', home], env);
  assert.equal(broken.code, 1, broken.stdout + broken.stderr);
  assert.match(broken.stdout, /^✗ preset 注册表无法加载：preset 'broken': missing node-spec\.yml in .+——用户目录里的坏 preset 会让所有命令报错，按提示修好或删掉该目录$/m);
  // 同一坏形下默认 presets install：不死锁在清理上、也不移动用户副本，再如实报注册表错误、非零退出
  const inst = await sh(['presets', 'install', '--home', home], env);
  assert.equal(inst.code, 1, inst.stdout + inst.stderr);
  assert.match(inst.stdout, /^presets: 随包 \d+ 个（.+）$/m);
  assert.ok(!/^(cleaned|retired):/m.test(inst.stdout), inst.stdout);
  assert.match(readFileSync(join(home, 'presets', 'coder', 'node.patch.yml'), 'utf8'), /手改/, '默认安装保留定制副本');
  assert.match(inst.stdout, /^✗ preset 注册表无法加载：preset 'broken': missing node-spec\.yml in .+——用户目录里的坏 preset 会让所有命令报错，按提示修好或删掉该目录$/m);
  // 显式重置才备份官方 id 副本；坏的自定义 id 仍如实报红
  const reset = await sh(['presets', 'install', '--home', home, '--reset-official'], env);
  assert.equal(reset.code, 1, reset.stdout + reset.stderr);
  assert.match(reset.stdout, /^retired: coder（已备份至 .+[\\/]\.retired[\\/]coder，可拷回）$/m);
  assert.match(reset.stdout, /^✗ preset 注册表无法加载：preset 'broken'/m);
});

test('presets install: 默认零改动用户层；--reset-official 才清理整树一致副本并唯一备份其余副本；--presets <src> 重复安装不覆盖旧备份', async (t) => {
  const { root, home, dshHome, env } = isolated(t);
  installCopy(repoPresetsDir(), join(home, 'presets'), 'coder', '0.7.0');
  installCopy(repoPresetsDir(), join(home, 'presets'), 'tester', '0.7.0');
  writeFileSync(join(home, 'presets', 'tester', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 手改}\n');
  // 旧版安装器装的旧内容（清单完整、但与当前随包不同）：托管但包里没有这份内容 → 让位保留，不删
  installCopy(repoPresetsDir(), join(home, 'presets'), 'arch', '0.7.0');
  writeFileSync(join(home, 'presets', 'arch', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 旧版随包内容}\n');
  writeManifest(join(home, 'presets', 'arch'), '0.7.0');
  // 默认命令只做环境装配：即使副本完全一致也不删除，更不把定制副本移出活跃层
  const plain = await sh(['presets', 'install', '--home', home], env);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.ok(!/^(cleaned|retired):/m.test(plain.stdout), plain.stdout);
  assert.ok(existsSync(join(home, 'presets', 'coder')), '默认安装保留完全一致的旧副本');
  assert.ok(existsSync(join(home, 'presets', 'tester')), '默认安装保留定制副本');
  assert.ok(existsSync(join(home, 'presets', 'arch')), '默认安装保留旧版托管副本');
  assert.equal(loadRegistry(join(home, 'presets')).sources.get('tester'), 'user', '定制副本继续在活跃用户层生效');

  const r = await sh(['presets', 'install', '--home', home, '--reset-official'], env);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^presets: 随包 \d+ 个（.+）\+ 用户 0 个（.+）$/m);
  assert.match(r.stdout, /^bundled: .+\bcoder\b.+\btester\b/m);
  assert.match(r.stdout, /^cleaned: coder（与随包整树完全一致，已删；随包版本接管）$/m);
  assert.match(r.stdout, /^retired: arch（已备份至 .+[\\/]\.retired[\\/]arch，可拷回）$/m);
  assert.match(r.stdout, /^retired: tester（已备份至 .+[\\/]\.retired[\\/]tester，可拷回）$/m);
  assert.ok(!existsSync(join(home, 'presets', 'coder')), '整树完全一致的托管副本已删（内容可由包复现）');
  assert.match(readFileSync(join(home, 'presets', '.retired', 'tester', 'node.patch.yml'), 'utf8'), /手改/, '定制副本备份在场、内容原样');
  assert.ok(existsSync(join(home, 'presets', '.retired', 'arch', 'node.patch.yml')), '旧版内容的托管副本让位保留，不删');
  assert.deepEqual(readdirSync(join(home, 'presets')).filter((n) => !n.startsWith('.')), [], '用户层不再有随包副本');
  // 幂等：再跑显式重置无事可做，也不再制造备份
  const again = await sh(['presets', 'install', '--home', home, '--reset-official'], env);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.ok(!/^(cleaned|retired|installed):/m.test(again.stdout), again.stdout);
  assert.ok(existsSync(join(home, 'presets', '.retired', 'tester')), '幂等重跑不动让位件');

  // --presets <src>：src 的每个 preset 装成定制副本（清单 source: custom、用户目录优先），src 之外的 id 不动
  const src = join(root, 'src');
  cpSync(join(repoPresetsDir(), 'coder'), join(src, 'coder'), { recursive: true });
  writeFileSync(join(src, 'coder', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 自定义源}\n');
  mkdirSync(join(src, 'my-node'), { recursive: true });
  writeFileSync(join(src, 'my-node', 'node-spec.yml'), specText('my-node'));
  const custom = await sh(['presets', 'install', '--home', home, '--presets', src], env);
  assert.equal(custom.code, 0, custom.stdout + custom.stderr);
  assert.match(custom.stdout, /^installed: coder, my-node$/m);
  assert.match(custom.stdout, /^presets: 随包 \d+ 个（.+）\+ 用户 2 个（.+）$/m);
  const registry = loadRegistry(join(home, 'presets'));
  assert.equal(registry.sources.get('coder'), 'user');
  assert.equal(registry.sources.get('my-node'), 'user');
  assert.equal(registry.sources.get('tester'), 'bundled', '不在 src 里的官方 id 不动');
  assert.match(readPresetPersona(registry.presetDir('coder')) ?? '', /自定义源/);
  const m = JSON.parse(readFileSync(join(home, 'presets', 'coder', MANIFEST_FILE), 'utf8')) as PresetManifest;
  assert.equal(m.source, 'custom');
  // 二次 --presets 安装同 id：旧副本备份到 .retired/<id>
  const twice = await sh(['presets', 'install', '--home', home, '--presets', src], env);
  assert.equal(twice.code, 0, twice.stdout + twice.stderr);
  assert.match(twice.stdout, /^installed: coder, my-node$/m);
  assert.match(twice.stdout, /^retired: coder（已备份至 .+[\\/]\.retired[\\/]coder，可拷回）$/m);
  assert.match(twice.stdout, /^retired: my-node（已备份至 .+[\\/]\.retired[\\/]my-node，可拷回）$/m);
  assert.ok(existsSync(join(home, 'presets', '.retired', 'coder', MANIFEST_FILE)), '同 id 旧副本已备份');
  assert.ok(existsSync(join(home, 'presets', '.retired', 'my-node')), '自定义 id 同样先备份再装入');
  // 三次安装：已有 .retired/coder 绝不覆盖，新备份走唯一位次
  writeFileSync(join(home, 'presets', 'coder', 'marker.txt'), '第二次装入的内容');
  const third = await sh(['presets', 'install', '--home', home, '--presets', src], env);
  assert.equal(third.code, 0, third.stdout + third.stderr);
  assert.match(third.stdout, /^retired: coder（已备份至 .+[\\/]\.retired[\\/]coder-1，可拷回）$/m);
  assert.ok(existsSync(join(home, 'presets', '.retired', 'coder', 'node.patch.yml')), '第一份旧备份仍在');
  assert.match(readFileSync(join(home, 'presets', '.retired', 'coder-1', 'marker.txt'), 'utf8'), /第二次装入的内容/, '新备份保留前一份内容');
  // --reset-official 与 --presets 冲突时明确拒绝，不执行任何动作
  const conflict = await sh(['presets', 'install', '--home', home, '--presets', src, '--reset-official'], env);
  assert.equal(conflict.code, 2, conflict.stdout + conflict.stderr);
  assert.match(conflict.stdout, /--reset-official 不能与 --presets 同时使用/);
  // 让位件不进注册表：回退随包版本的官方 id 照常解析
  assert.equal(loadRegistry(join(home, 'presets')).specs.has('my-node'), true);
});

// ---------- status：未注册项目 ----------

test('status: 未注册项目报错给方向（init 命令行 / run --source），不指向 status 不认的旗标；已注册无 run 才是 no runs', async (t) => {
  const { home, env } = isolated(t);
  const unregistered = await sh(['status', '--project', 'ghost', '--home', home], env);
  assert.equal(unregistered.code, 1);
  assert.match(unregistered.stdout + unregistered.stderr, /error: project 'ghost' not initialized .*; run: lura init <source> --name 'ghost', or start it via run --source <git-url\|path>/);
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
  assert.match(codex, /^图：code-single@1\.0\.0\s+修订：r1\s+运行时：codex\s+状态：/m);
  const legacy = await buildRunReport({ repoDir: src.path, runId: 'rlegacy0001', events: mk('rlegacy0001') });
  assert.match(legacy, /^图：code-single@1\.0\.0\s+修订：r1\s+运行时：dsh\s+状态：/m);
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

  // 三者都无：红项退出 1；codex / agy 行不再说「dsh 运行时不受影响」（dsh 也不在场）
  const neither = await shAt(distCli, ['doctor', '--home', home], { ...env, PATH: [join(tmpRoot(t), 'empty-bin')].concat(NO_DSH_PATH.length > 0 ? [NO_DSH_PATH] : []).join(PATH_SEP) });
  assert.equal(neither.code, 1, neither.stdout);
  assert.match(neither.stdout, /^✗ 未定位到 dsh 命令，codex 与 agy 运行时也不可用——真节点无法启动（dsh、Codex 与 Antigravity 至少装一个）。$/m);
  assert.match(neither.stdout, /^codex: 未定位到 codex 命令（可选运行时）$/m);
  assert.match(neither.stdout, /^agy: 未定位到 agy 命令（可选运行时）$/m);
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
