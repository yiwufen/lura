/**
 * 检出树的环境装配（零 token）：按树自己的锁文件装依赖、跑构建脚本。缓存与 store 落在工作目录里，不碰用户的全局缓存。
 * 三级回放与孪生树回放的前置——验证者当时在自己的沙箱里装过依赖，回放侧不装就量不出东西
 * （E1 追加探针实测：10 棵孪生树里 8 棵因缺 node_modules 而失败或跑不起来，全是评估器的环境问题，不是验证者的）。
 *
 * 树有几份锁文件就装几处：根一份，每个自带锁文件的子包目录各一份——没有 workspaces 字段的仓，包级依赖由包内锁文件自己声明，
 * 根锁文件不覆盖。从工作副本拷依赖（depsFrom）只是回退：工作副本的依赖声明会随提交漂移，对历史树不忠实。
 *
 * 跑树里代码的进程环境只有一个出口（replayEnv）：依赖的安装脚本、构建、验证代码、隐藏测试都把 HOME / DSH_HOME 落进工作目录。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { runProcess } from './proc.ts';

/** 跑树里代码用的隔离 home 在工作目录里的落点（不在检出树里面——验证代码里有看变更面的用例） */
export const REPLAY_HOME = '.replay-home';

/**
 * 跑树里代码的环境：HOME / DSH_HOME 指进 workDir。产品的缺省编排 home 取自 HOME，
 * 所以重定向 HOME 把真实的 ~/.dsh 与 ~/.dsh-orchestra 一起管住（Windows 上 os.homedir() 看 USERPROFILE，一并重定向）。
 * 不靠被验的代码自觉——验证代码会在树里跑仓库自己的测试套件，
 * 套件里跑 `presets install` 而不隔离 DSH_HOME 的用例会直接改写真实的 ~/.dsh（E1 实出过两次）。
 * TMPDIR 不动：结果目录路径很深，把它当临时目录会让控制套接字的路径超过 Linux 的上限
 * （实测一棵孪生树上 9 条用例因此假红）；临时目录不在受保护的两个 home 里。
 * 不断网：验证者在自己的沙箱里能装依赖，孪生树回放断了网量出来的就是环境红。
 */
export function replayEnv(workDir: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const home = join(workDir, REPLAY_HOME);
  mkdirSync(join(home, 'dsh'), { recursive: true });
  const env = { ...base, HOME: home, DSH_HOME: join(home, 'dsh') };
  // Windows 的 os.homedir() 看 USERPROFILE 不看 HOME：不一起重定向，回放树里不带 --home 调产品仍够得着真实的 %USERPROFILE%\.dsh-orchestra
  if (process.platform === 'win32') env.USERPROFILE = home;
  return env;
}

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

const hasLock = (dir: string): boolean => existsSync(join(dir, 'package-lock.json')) || existsSync(join(dir, 'pnpm-lock.yaml'));

/** 按锁文件选安装命令；缓存 / store 参数由调用方给（落在工作目录里）。没有 package.json 返回 null */
export function installArgv(tree: string, cacheDir: string): string[] | null {
  if (!existsSync(join(tree, 'package.json'))) return null;
  if (existsSync(join(tree, 'package-lock.json'))) return ['npm', 'ci', '--no-audit', '--no-fund', '--cache', join(cacheDir, 'npm-cache')];
  if (existsSync(join(tree, 'pnpm-lock.yaml'))) return ['pnpm', 'install', '--frozen-lockfile', '--store-dir', join(cacheDir, 'pnpm-store')];
  // 没有锁文件：不写锁文件——装配不该往被验的树里添文件（验证代码里有看变更面的用例）
  return ['npm', 'install', '--no-audit', '--no-fund', '--package-lock=false', '--cache', join(cacheDir, 'npm-cache')];
}

const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_DEPTH = 3;

/** 自上而下找子包目录：命中判据就不再往下找；不进 node_modules 与隐藏目录 */
function subpackageDirs(tree: string, hit: (dir: string) => boolean): string[] {
  const found: string[] = [];
  const walk = (dir: string, rel: string, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const sub = join(dir, e.name);
      const subRel = rel === '' ? e.name : `${rel}/${e.name}`;
      if (hit(sub)) found.push(subRel);
      else walk(sub, subRel, depth + 1);
    }
  };
  walk(tree, '', 1);
  return found.sort();
}

/** 自带锁文件的子包目录（相对树根，不含根） */
export function subpackageLocks(tree: string): string[] {
  return subpackageDirs(tree, (dir) => existsSync(join(dir, 'package.json')) && hasLock(dir));
}

/**
 * 子包已装的依赖在根 node_modules 里补软链（只补根没有的）。验证代码放在仓库根的 .dsh-outputs/ 下，从根上 import 的包
 * 只能沿根 node_modules 解析；没有 workspaces 字段的仓，包级依赖装在各包自己的 node_modules 里。
 * 验证者当时多半也是这么供给的（E1 实测：一份验证代码靠根上一条临时软链才跑得起来，报告的 unverified 里写着）——
 * 量的是验证代码的判别力，不是评估器能不能把包解析对。
 */
export function hoistSubpackageDeps(tree: string): string[] {
  const root = join(tree, 'node_modules');
  if (!existsSync(root)) return [];
  const linked: string[] = [];
  for (const rel of subpackageDirs(tree, (dir) => existsSync(join(dir, 'node_modules')))) {
    const from = join(tree, rel, 'node_modules');
    for (const e of readdirSync(from, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const names = e.isDirectory() && e.name.startsWith('@') ? readdirSync(join(from, e.name)).filter((n) => !n.startsWith('.')).map((n) => `${e.name}/${n}`) : [e.name];
      for (const name of names) {
        const to = join(root, name);
        if (existsSync(to)) continue;
        mkdirSync(dirname(to), { recursive: true });
        // 相对路径从链接自己所在的目录算起：带作用域的包深一层
        // Windows 的符号链接要特权（EPERM）；junction 不用，POSIX 忽略 type
        symlinkSync(relative(dirname(to), join(from, name)), to, 'junction');
        linked.push(name);
      }
    }
  }
  return linked.sort();
}

const INSTALL_TIMEOUT_MS = 15 * 60_000;
const BUILD_TIMEOUT_MS = 10 * 60_000;

export async function prepareTree(tree: string, cacheDir: string, opts: { build?: boolean; depsFrom?: string } = {}): Promise<PrepResult> {
  const steps: PrepStep[] = [];
  const run = async (argv: string[], timeoutMs: number, cwd: string = tree, label: string = ''): Promise<boolean> => {
    const t0 = Date.now();
    const r = await runProcess(argv, { cwd, env: replayEnv(cacheDir), timeoutMs });
    steps.push({ cmd: `${label}${argv.join(' ')}`, exitCode: r.exitCode, seconds: Math.round((Date.now() - t0) / 1000) });
    return r.exitCode === 0;
  };
  if (opts.depsFrom !== undefined) {
    // 回退：锁文件装不出来时，从一份现成的工作副本拷
    const copied = copyDeps(tree, opts.depsFrom);
    steps.push({ cmd: `copy deps from ${opts.depsFrom}: ${copied.join(', ') || '（无可拷）'}`, exitCode: 0, seconds: 0 });
    if (copied.length === 0) return { ok: false, steps, note: '依赖装配失败（工作副本里没有可拷的 node_modules）' };
  } else {
    const root = installArgv(tree, cacheDir);
    if (root !== null && !(await run(root, INSTALL_TIMEOUT_MS))) return { ok: false, steps, note: '依赖装配失败' };
    // 任一处装不上就不出读数：环境不全时跑出来的红不是验证代码的红
    for (const rel of subpackageLocks(tree)) {
      const dir = join(tree, ...rel.split('/'));
      const argv = installArgv(dir, cacheDir);
      if (argv !== null && !(await run(argv, INSTALL_TIMEOUT_MS, dir, `[${rel}] `))) return { ok: false, steps, note: `依赖装配失败（${rel}）` };
    }
  }
  const hoisted = hoistSubpackageDeps(tree);
  if (hoisted.length > 0) steps.push({ cmd: `hoist subpackage deps to root: ${hoisted.join(', ')}`, exitCode: 0, seconds: 0 });
  // 构建失败不拦回放：依赖已就位，验证代码多半用得上；失败的构建步如实带在 note 里，读的人自己权衡
  if (opts.build !== false && hasScript(tree, 'build') && !(await run(['npm', 'run', 'build', '--silent'], BUILD_TIMEOUT_MS))) {
    return { ok: true, steps, note: '构建未完成' };
  }
  return { ok: true, steps, note: null };
}
