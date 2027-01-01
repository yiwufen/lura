import { existsSync, symlinkSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../src/repo/git.ts';
import { loadGraph, type FrozenGraph } from '../src/graph/loader.ts';
import type { Registry } from '../src/nodespec/registry.ts';
import type { TestContext } from 'node:test';

/** 提交身份兜底：测试与运行时都不依赖全局 git 配置 */
export const IDENTITY: readonly string[] = [
  '-c',
  'user.name=lura',
  '-c',
  'user.email=lura@local',
];

/** 每个测试独占的临时根目录，测试结束整树删除 */
export function tmpRoot(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-m0-'));
  // 子进程 cwd 占用（Windows 上 kill 异步、句柄随退出释放）→ 有界重试，不把时序噪声带进断言
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return dir;
}

export function writeDshHost(root: string, version = '0.2.2-rc.2', zod = '4.6.6'): void {
  const prefix = '@deepseek-ai/dsh-';
  const manifest = (name: string, deps: string[], extra = {}) => {
    const dir = name === '@deepseek-ai/dsh' ? root : join(root, 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    const dependencies = Object.fromEntries(deps.map(dep => [dep === 'zod' ? dep : prefix + dep, dep === 'zod' ? zod : version]));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, dependencies, ...extra }));
    writeFileSync(join(dir, 'index.js'), '');
  };
  manifest('@deepseek-ai/dsh', ['base', 'headless', 'session-projection', 'token-meter'], { bin: { dsh: 'lib/bin.js' } });
  manifest(prefix + 'headless', []);
  const components = ['agent', 'agent-loop', 'tool-todo', 'llm', 'token-meter', 'session-projection', 'user-approval'];
  manifest(prefix + 'base', components);
  for (const part of components) manifest(prefix + part, ['zod']);
  manifest('zod', [], { version: zod, exports: { '.': { import: './index.js', require: './index.cjs' } } });
  writeFileSync(join(root, 'node_modules', 'zod', 'index.cjs'), '');
  if (!existsSync(join(root, 'lib', 'bin.js'))) makeFakeBin(join(root, 'bin'), 'dsh', '');
}

/**
 * 发包 preset 声明 requires:[dsh]，loader 静态验证只查 PATH 存在性（pathEnvChecker，
 * design §6.2 第五条）；FAKE e2e 从不真调 dsh，而 CI runner 无 dsh——存在性桩进 PATH。
 * 测试文件顶部调用（node --test 每文件独立进程，PATH 突变不跨文件泄漏）。
 * 平台感知（C4）：win32 写 dsh.cmd（PATHEXT 解析与 pathEnvChecker 的命中形态），POSIX
 * 写 shebang 假体；PATH 前插分隔符按平台取。
 */
export function stubDshOnPath(): void {
  const pkg = mkdtempSync(join(tmpdir(), 'lura-fake-dsh-pkg-'));
  process.on('exit', () => rmSync(pkg, { recursive: true, force: true }));
  const dir = join(pkg, 'bin');
  mkdirSync(dir, { recursive: true });
  writeDshHost(pkg);
  process.env.PATH = `${dir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`;
}

/**
 * 隔离 DSH_HOME 并写入确定性的 orchestra-node profile patch：目录聚合（readModelCatalog）缺省读本机
 * ~/.dsh——真机目录因人而异、CI 只有 deepseek 缺省，测试一旦引用具体型号就与机器耦合。
 * 设 process.env.DSH_HOME（进程内调用与子进程继承同源）；name 区分目录，避免并行文件互相覆盖 patch。
 */
export function stubDshHome(name: string, patchYaml: string): string {
  const dir = join(tmpdir(), `lura-fake-dshhome-${name}`);
  mkdirSync(join(dir, 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(join(dir, 'profiles', 'orchestra-node', 'cordis.patch.yml'), patchYaml);
  process.env.DSH_HOME = dir;
  return dir;
}

/**
 * 跨平台可执行假体（C4，替代 #!/bin/sh + chmod 夹具）：写 node 脚本 + 启动 shim——
 * win32 生成同名 .cmd（`node <script> %*`），POSIX 写 shebang 直跑。返回可执行文件路径
 * （PATH 前插或直接传 --gh 等显式参数消费）。body 为完整 node 脚本文本（cjs 语义）。
 */
export function makeFakeBin(dir: string, name: string, body: string): string {
  mkdirSync(dir, { recursive: true });
  if (name === 'dsh') {
    const lib = join(dir, '..', 'lib');
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, 'bin.js'), '#!/usr/bin/env node\n' + body, { mode: 0o755 });
    if (process.platform === 'win32') {
      const shim = join(dir, 'dsh.cmd');
      writeFileSync(shim, '@echo off\r\nnode "%~dp0\\..\\lib\\bin.js" %*\r\n');
      return shim;
    }
    const link = join(dir, 'dsh');
    if (!existsSync(link)) symlinkSync('../lib/bin.js', link);
    return link;
  }
  const script = join(dir, `${name}.cjs`);
  writeFileSync(script, body);
  if (process.platform === 'win32') {
    const shim = join(dir, `${name}.cmd`);
    // npm 同形入口让 spawnPlan 直启 Node，避免 cmd 在换行处截断 job。
    writeFileSync(join(dir, `${name}.js`), `import(${JSON.stringify('./' + name + '.cjs')});\n`);
    writeFileSync(shim, `@echo off\r\nnode "%~dp0\\${name}.js" %*\r\n`);
    return shim;
  }
  const shim = join(dir, name);
  writeFileSync(shim, `#!/bin/sh\nexec node ${JSON.stringify(script)} "$@"\n`, { mode: 0o755 });
  return shim;
}

/** Prefix PATH with a controlled host executable for runtime discovery and dispatch. */
export function runtimeFixturePath(dir: string, runtime: 'codex' | 'agy', fixture: string): string {
  makeFakeBin(dir, runtime, `
    const { spawnSync } = require('node:child_process');
    const result = spawnSync(process.execPath, [${JSON.stringify(fixture)}, ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exit(result.status ?? 1);
  `);
  return [dir, process.env.PATH].join(process.platform === 'win32' ? ';' : ':');
}

export interface SrcRepo {
  path: string;
  head: string;
}

/** 建一个带 base commit 的普通源仓库；files 全部落入首个提交 */
export async function makeSrcRepo(
  path: string,
  files: Record<string, string>,
): Promise<SrcRepo> {
  mkdirSync(path, { recursive: true });
  await git(['init', '--initial-branch=main'], { cwd: path });
  // 字节确定性：Windows 全局 autocrlf 会在 checkout 时 smudge CRLF，污染制品字节对账
  await git(['config', 'core.autocrlf', 'false'], { cwd: path });
  for (const [rel, content] of Object.entries(files)) {
    const target = join(path, rel);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  }
  await git([...IDENTITY, 'add', '-A'], { cwd: path });
  await git([...IDENTITY, 'commit', '-m', 'base'], { cwd: path });
  const head = await git(['rev-parse', 'HEAD'], { cwd: path });
  return { path, head };
}

/**
 * v2 线性图回归夹具：graphs/ 发包只带最新图（升版移除旧版先例，T7.1/T12.1），
 * 被替换的 1.1.0 钉在测试夹具里保住 v2 回归语义。
 */
export function loadV2Graph(registry: Registry): FrozenGraph {
  const file = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml');
  return loadGraph(readFileSync(file, 'utf8'), registry, { ctx: file });
}
