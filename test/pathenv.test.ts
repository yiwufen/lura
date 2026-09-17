import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { commandEntryCandidates, resolveExecutable, spawnPlan } from '../src/pathenv.ts';
import { launchNode } from '../src/scheduler/process.ts';
import { tmpRoot } from './helpers.ts';

/**
 * spawn 词汇（implementation §6.15 刀 C C1）：spawnPlan 包装形态纯字符串断言（显式路径，
 * 零文件系统依赖）任意宿主同测；PATH/PATHEXT 解析用例路径形态依赖宿主文件系统（异宿模拟
 * 撞盘符冒号），按宿主早退守卫——Linux CI 锚 POSIX 分支、本机锚 win32 分支。
 */

test('resolveExecutable POSIX 语义（Linux 宿主全真；路径形态不可异宿模拟）', (t: TestContext) => {
  if (process.platform !== 'linux') return;
  const root = tmpRoot(t);
  mkdirSync(join(root, 'bin'), { recursive: true });
  writeFileSync(join(root, 'bin', 'dsh'), '');
  strictEqual(resolveExecutable('dsh', { platform: 'linux', pathEnv: `${join(root, 'bin')}:/x:/y` }), join(root, 'bin', 'dsh'));
  strictEqual(resolveExecutable('nope', { platform: 'linux', pathEnv: `${join(root, 'bin')}:/x` }), null);
  // 显式路径自负：存在原样返回、不存在 null（不静默换语义）
  strictEqual(resolveExecutable(join(root, 'bin', 'dsh'), { platform: 'linux' }), join(root, 'bin', 'dsh'));
  strictEqual(resolveExecutable(join(root, 'no-such'), { platform: 'linux' }), null);
});

test('resolveExecutable win32 PATHEXT 展开与优先序（win32 宿主全真；pathExt 注入改序）', (t: TestContext) => {
  if (process.platform !== 'win32') return;
  const root = tmpRoot(t);
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'dsh.cmd'), '');
  writeFileSync(join(bin, 'dsh.bat'), '');
  writeFileSync(join(bin, 'gh.exe'), '');
  const ci = (s: string): string => s.toLowerCase();
  // 无后缀名按 PATHEXT 序列展开（默认序 .BAT 先于 .CMD；ext 保留 pathExt 原始大小写）
  strictEqual(ci(resolveExecutable('dsh', { platform: 'win32', pathEnv: bin, pathExt: '.COM;.EXE;.BAT;.CMD' })!), ci(join(bin, 'dsh.bat')));
  // pathExt 注入改变优先序：.CMD 提前则命中 .cmd
  strictEqual(ci(resolveExecutable('dsh', { platform: 'win32', pathEnv: bin, pathExt: '.COM;.EXE;.CMD;.BAT' })!), ci(join(bin, 'dsh.cmd')));
  // 自带可执行后缀单名查找
  strictEqual(ci(resolveExecutable('gh.exe', { platform: 'win32', pathEnv: bin })!), ci(join(bin, 'gh.exe')));
  strictEqual(resolveExecutable('nope', { platform: 'win32', pathEnv: bin }), null);
  // 显式路径自负
  strictEqual(resolveExecutable(join(bin, 'dsh.cmd'), { platform: 'win32' }), join(bin, 'dsh.cmd'));
  strictEqual(resolveExecutable(join(bin, 'no-such.exe'), { platform: 'win32' }), null);
});

test('spawnPlan 包装形态：win32 .cmd → cmd.exe /d /c verbatim 单参整行（显式路径零文件系统依赖）', () => {
  // 引号化规则实测定稿：外层引号供 cmd 规则 2 剥离，内层空格/cmd 元字符引号化
  const p1 = spawnPlan('C:/Tools/dsh.cmd', ['--profile', 'headless', 'pa th/x.yml', 'a&b'], { platform: 'win32' });
  strictEqual(p1.file, 'cmd.exe');
  strictEqual(p1.windowsVerbatimArguments, true);
  deepStrictEqual(p1.args.slice(0, 2), ['/d', '/c']);
  strictEqual(p1.args.length, 3);
  const line = p1.args[2]!;
  ok(line.startsWith('"') && line.endsWith('"'), '外层整包引号');
  ok(line.includes('"pa th/x.yml"'), '含空格参数引号化');
  ok(line.includes('"a&b"'), 'cmd 元字符参数引号化');
  ok(line.toLowerCase().includes('dsh.cmd'), '目标 shim 路径在行内');
  // .bat 同型
  strictEqual(spawnPlan('C:/x/t.bat', [], { platform: 'win32' }).file, 'cmd.exe');
  // .exe / 解析不到 / POSIX 恒原样透传
  const p2 = spawnPlan('C:/Tools/gh.exe', ['--version'], { platform: 'win32' });
  strictEqual(p2.file, 'C:/Tools/gh.exe');
  deepStrictEqual(p2.args, ['--version']);
  strictEqual(p2.windowsVerbatimArguments, undefined);
  const p3 = spawnPlan('dsh', ['x'], { platform: 'win32', pathEnv: '' });
  strictEqual(p3.file, 'dsh', '空 PATH 解析不到保持原样——诚实失败面');
  const p4 = spawnPlan('dsh', ['x'], { platform: 'linux', pathEnv: '' });
  strictEqual(p4.file, 'dsh');
  strictEqual(p4.windowsVerbatimArguments, undefined);
});

test('launchNode spawn 失败诚实收敛：done resolve 带 spawnError（run 挂死根修）', async () => {
  const launched = launchNode(
    { file: 'dsh-orchestra-definitely-missing-exe', args: [] },
    { cwd: tmpdir(), wallClockS: 30 },
  );
  const res = await launched.done;
  ok(res.spawnError !== undefined, 'spawn 失败必有 spawnError');
  strictEqual(res.code, null);
  strictEqual(res.timedOut, false);
});

test('launchNode 经 spawnPlan 消费 shim：真 cmd→node 转发 argv 还原（Windows 实锚）', async (t: TestContext) => {
  if (process.platform !== 'win32') return; // win32 方言实形态；POSIX 语义由参数化用例锚
  const root = tmpRoot(t);
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const out = join(root, 'argv.got');
  writeFileSync(
    join(bin, 'shim-target.cjs'),
    `require('fs').writeFileSync(process.env.SHIM_OUT, 'ARGV:' + JSON.stringify(process.argv.slice(2)));`,
  );
  writeFileSync(join(bin, 'fakshim.cmd'), `@echo off\r\nnode "%~dp0shim-target.cjs" %*\r\n`);
  const launched = launchNode(
    { file: 'fakshim', args: ['--profile', 'headless', 'pa th/x.yml', 'a&b'] },
    { cwd: tmpdir(), wallClockS: 30, env: { PATH: `${bin};${process.env.PATH ?? ''}`, SHIM_OUT: out } },
  );
  const res = await launched.done;
  strictEqual(res.spawnError, undefined);
  strictEqual(res.code, 0);
  const raw = readFileSync(out, 'utf8').replace(/^ARGV:/, '');
  const got: string[] = JSON.parse(raw);
  ok(
    JSON.stringify(got) === JSON.stringify(['--profile', 'headless', 'pa th/x.yml', 'a&b']),
    `argv 还原：${JSON.stringify(got)}`,
  );
});

test('spawnPlan npm shim 直启：.cmd 文本抽出 bin.js → node 直启（零 cmd 中间层）；非 npm 形态回落 cmd 包装', (t: TestContext) => {
  if (process.platform !== 'win32') return;
  const root = tmpRoot(t);
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const target = join(bin, 'lib', 'bin.js');
  mkdirSync(join(bin, 'lib'), { recursive: true });
  writeFileSync(target, '// entry\n');
  // npm 同构 shim：%~dp0 引用目标 js
  writeFileSync(join(bin, 'pkgshim.cmd'), `@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\lib\\bin.js" %*\r\n`);
  const direct = spawnPlan('pkgshim', ['--profile', 'headless', 'x y'], { platform: 'win32', pathEnv: bin });
  strictEqual(direct.file, process.execPath, 'node 直启（消除 cmd 中间层——WT handoff 弹窗残余面）');
  deepStrictEqual(direct.args, [target, '--profile', 'headless', 'x y']);
  strictEqual(direct.windowsVerbatimArguments, undefined, '直启无 verbatim 语义');
  // 非 npm 形态（无 .js 引用）→ cmd 包装回落
  writeFileSync(join(bin, 'plain.cmd'), `@echo off\r\necho hello %*\r\n`);
  const fallback = spawnPlan('plain', ['a'], { platform: 'win32', pathEnv: bin });
  strictEqual(fallback.file, 'cmd.exe');
  strictEqual(fallback.windowsVerbatimArguments, true);
});

test('commandEntryCandidates：候选列表契约——真身优先 + 脚本本体回落 + 逐目录不短路（platform 注入）', (t: TestContext) => {
  const root = tmpRoot(t);
  const d1 = join(root, 'd1');
  const d2 = join(root, 'd2');
  mkdirSync(d1, { recursive: true });
  mkdirSync(join(d2, 'lib'), { recursive: true });
  writeFileSync(join(d2, 'lib', 'bin.js'), '// entry\n');
  // 夹具文件名大小写须与注入的 pathExt 同形（此处均大写）：existsSync 问的是真实文件系统，
  // 而宿主大小写敏感（win32 不敏感——文件名大小写在该平台不是语义轴）。「小写名 + 大写 PATHEXT」
  // 的组合在大小写敏感宿主上不可复现，该组合锚在真 win32 实测（implementation §8.63-3）。
  writeFileSync(join(d1, 'pkgshim.CMD'), '@echo off\r\necho hello %*\r\n');
  // npm 同构 shim：%dp0% 变量形态 + 反斜杠目标（与实机 C:\Program Files\nodejs\dsh.cmd 同款）
  writeFileSync(join(d2, 'pkgshim.CMD'), `@ECHO off\r\nSET dp0=%~dp0\r\n"%dp0%\\node.exe"  "%dp0%\\lib\\bin.js" %*\r\n`);
  const pathEnv = [d1, d2].join(';');
  const ci = (s: string): string => s.toLowerCase();
  const got = commandEntryCandidates('pkgshim', { platform: 'win32', pathEnv, pathExt: '.CMD' });
  // 真身抽取与非 npm 回落本身由上文 spawnPlan 用例锚；此处锚候选列表契约（顺序 + 逐目录不短路）
  strictEqual(got.length, 3, '两个目录各贡献候选——短路实现只给 1 个（后续目录须能补命中包根）');
  strictEqual(ci(got[0]!), ci(realpathSync(join(d1, 'pkgshim.CMD'))), '非 npm 形态：仅脚本本体回落');
  strictEqual(got[1], join(d2, 'lib', 'bin.js'), 'npm shim 真身排在同目录本体之前（本体是全局 bin 里的副本，上溯不到所属包）');
  strictEqual(ci(got[2]!), ci(realpathSync(join(d2, 'pkgshim.CMD'))), '本体 realpath 回落在后（win32 realpath 不归一大小写）');
  deepStrictEqual(
    commandEntryCandidates('nope', { platform: 'win32', pathEnv, pathExt: '.CMD' }),
    [],
    '全 PATH 未命中 = 空数组（诚实面，不造假候选）',
  );
});
