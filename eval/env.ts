/**
 * 检出树的环境装配（零 token）：按锁文件装依赖、跑构建脚本。缓存与 store 落在工作目录里，不碰用户的全局缓存。
 * 三级回放与孪生树回放的前置——验证者当时在自己的沙箱里装过依赖，回放侧不装就量不出东西
 * （E1 追加探针实测：10 棵孪生树里 8 棵因缺 node_modules 而失败或跑不起来，全是评估器的环境问题，不是验证者的）。
 */
import { cpSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runProcess } from './proc.ts';

export interface PrepStep {
  cmd: string;
  exitCode: number | null;
  seconds: number;
}

/** 从一份现成的工作副本拷依赖（只读源）：根 node_modules 与两个包各自的 node_modules——M37 回放时的做法 */
export function copyDeps(tree: string, source: string): string[] {
  const copied: string[] = [];
  for (const dep of ['node_modules', 'packages/delegate/node_modules', 'packages/node-plugin/node_modules']) {
    const from = join(source, dep);
    const to = join(tree, dep);
    if (existsSync(from) && !existsSync(to) && existsSync(dirname(to))) {
      cpSync(from, to, { recursive: true });
      copied.push(dep);
    }
  }
  return copied;
}

export interface PrepResult {
  ok: boolean;
  steps: PrepStep[];
  /** 没装配或装配失败的说明；成功为 null */
  note: string | null;
}

const hasScript = (tree: string, name: string): boolean => {
  const file = join(tree, 'package.json');
  if (!existsSync(file)) return false;
  try {
    return typeof ((JSON.parse(readFileSync(file, 'utf8')) as { scripts?: Record<string, unknown> }).scripts ?? {})[name] === 'string';
  } catch {
    return false;
  }
};

/** 按锁文件选安装命令；缓存 / store 参数由调用方给（落在工作目录里）。没有 package.json 返回 null */
export function installArgv(tree: string, cacheDir: string): string[] | null {
  if (!existsSync(join(tree, 'package.json'))) return null;
  if (existsSync(join(tree, 'package-lock.json'))) return ['npm', 'ci', '--no-audit', '--no-fund', '--cache', join(cacheDir, 'npm-cache')];
  if (existsSync(join(tree, 'pnpm-lock.yaml'))) return ['pnpm', 'install', '--frozen-lockfile', '--store-dir', join(cacheDir, 'pnpm-store')];
  // 没有锁文件：不写锁文件——装配不该往被验的树里添文件（验证代码里有看变更面的用例）
  return ['npm', 'install', '--no-audit', '--no-fund', '--package-lock=false', '--cache', join(cacheDir, 'npm-cache')];
}

const INSTALL_TIMEOUT_MS = 15 * 60_000;
const BUILD_TIMEOUT_MS = 10 * 60_000;

export async function prepareTree(tree: string, cacheDir: string, opts: { build?: boolean; depsFrom?: string } = {}): Promise<PrepResult> {
  const steps: PrepStep[] = [];
  const run = async (argv: string[], timeoutMs: number): Promise<boolean> => {
    const t0 = Date.now();
    const r = await runProcess(argv, { cwd: tree, timeoutMs });
    steps.push({ cmd: argv.join(' '), exitCode: r.exitCode, seconds: Math.round((Date.now() - t0) / 1000) });
    return r.exitCode === 0;
  };
  // 给了现成的工作副本就从它拷（锁文件装不出来的包级依赖也在里面），否则按锁文件装
  const install = opts.depsFrom === undefined ? installArgv(tree, cacheDir) : null;
  if (opts.depsFrom !== undefined) {
    const copied = copyDeps(tree, opts.depsFrom);
    steps.push({ cmd: `copy deps from ${opts.depsFrom}: ${copied.join(', ') || '（无可拷）'}`, exitCode: 0, seconds: 0 });
    if (copied.length === 0) return { ok: false, steps, note: '依赖装配失败（工作副本里没有可拷的 node_modules）' };
  } else if (install === null) return { ok: true, steps, note: null };
  else if (!(await run(install, INSTALL_TIMEOUT_MS))) return { ok: false, steps, note: '依赖装配失败' };
  // 构建失败不拦回放：依赖已就位，验证代码多半用得上；失败的构建步如实带在 note 里，读的人自己权衡
  // （实测：本仓的 npm run build 在第三步打包 node-plugin 时要一份锁文件给不出的依赖，前两步的产物已经在了）
  if (opts.build !== false && hasScript(tree, 'build') && !(await run(['npm', 'run', 'build', '--silent'], BUILD_TIMEOUT_MS))) {
    return { ok: true, steps, note: '构建未完成' };
  }
  return { ok: true, steps, note: null };
}
