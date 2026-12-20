/**
 * 子进程执行：execFile / spawn + argv，无 shell（与运行时同一纪律）。
 * 超时按进程组终止——`node --test` 会再派生文件级子进程，只杀直接子进程会留孤儿。
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBuffer?: number;
  /** 超时后先 SIGTERM 让子进程优雅收场，等这么久才 SIGKILL；缺省 30s */
  graceMs?: number;
}

/**
 * 评估器派生的子进程不继承外层测试运行器的上下文：`NODE_TEST_CONTEXT` 一旦被嵌套的 `node --test`
 * 继承，内层会把自己当成测试子进程——零用例执行也退出 0（ADR-027 认出的「嵌套测试运行器空转」）。
 */
export function childEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...(env ?? process.env) };
  for (const key of Object.keys(out)) if (key.startsWith('NODE_TEST_')) delete out[key];
  return out;
}

export interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError: string | null;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

/** 在跑的子进程：评估器被打断时要逐个收场（产品 CLI 是独立进程组，收不到终端的 Ctrl+C） */
const ACTIVE = new Set<ReturnType<typeof spawn>>();

/** 评估器被打断后落盘的行一律作废：被打断的那次尝试不是产品的失败 */
export const interruptState = { flag: false };

function signalGroup(child: ReturnType<typeof spawn>, sig: NodeJS.Signals): void {
  try {
    if (child.pid === undefined) return;
    if (process.platform !== 'win32') process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch {
    // 组已不在
  }
}

/** 逐个 SIGTERM 让在跑的产品 CLI 优雅收场（它会终止自己 spawn 的节点会话），宽限后仍没退的 SIGKILL */
export async function terminateAll(graceMs = 30_000): Promise<void> {
  const kids = [...ACTIVE];
  for (const child of kids) signalGroup(child, 'SIGTERM');
  if (kids.length === 0) return;
  await Promise.race([
    new Promise<void>((resolve) => {
      let left = kids.length;
      for (const child of kids) child.once('close', () => {
        left -= 1;
        if (left === 0) resolve();
      });
    }),
    new Promise<void>((resolve) => setTimeout(resolve, graceMs)),
  ]);
  for (const child of kids) signalGroup(child, 'SIGKILL');
}

/** 进程管理器（npm / pnpm）在当前平台的可执行形态：file + 前置参数；解析不到就原样返回，spawnError 如实报缺 */
export function pmCommand(tool: string, env: NodeJS.ProcessEnv = process.env): { file: string; preArgs: string[] } {
  if (process.platform !== 'win32') return { file: tool, preArgs: [] };
  if (tool === 'npm') {
    // Windows 的 npm 是 npm.cmd，无 shell 起不了；npm 随 node 分发，cli 就在 node 旁边
    const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return existsSync(cli) ? { file: process.execPath, preArgs: [cli] } : { file: tool, preArgs: [] };
  }
  if (tool === 'pnpm') {
    const shim = findOnPath('pnpm', env);
    // PATH 上直接是 pnpm.exe（独立安装的 @pnpm/exe）就起它；npm 装的是 pnpm.CMD shim，须解析到入口
    const target = shim === null ? null : shim.toLowerCase().endsWith('.exe') ? shim : shimTarget(shim);
    if (target === null) return { file: tool, preArgs: [] };
    // 入口是 .exe 直接起，是 pnpm.cjs / pnpm.mjs 用 node 起
    return target.toLowerCase().endsWith('.exe') ? { file: target, preArgs: [] } : { file: process.execPath, preArgs: [target] };
  }
  return { file: tool, preArgs: [] };
}

/** 按 PATHEXT 在 PATH 上找 shim（Windows 的 pnpm 是 pnpm.CMD；无扩展名的 sh 脚本无 shell 起不了，不认） */
function findOnPath(name: string, env: NodeJS.ProcessEnv): string | null {
  const pathValue = env.PATH ?? env.Path ?? '';
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((s) => s.trim()).filter((s) => s !== '');
  for (const dir of pathValue.split(';')) {
    if (dir === '') continue;
    for (const ext of exts) {
      const full = join(dir, `${name}${ext}`);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

/** 读 shim 文本定位它引用的入口（pnpm.cjs / .js / .mjs / .exe），解析成绝对路径 */
function shimTarget(shim: string): string | null {
  let text: string;
  try {
    text = readFileSync(shim, 'utf8');
  } catch {
    return null;
  }
  const m = /"([^"]*[\\/]pnpm\.(?:cjs|js|mjs|exe))"/i.exec(text);
  if (m === null) return null;
  // %dp0% / %~dp0 是 shim 所在目录（带尾分隔符）
  const here = `${dirname(shim)}\\`;
  const expanded = m[1]!.replace(/%dp0%/i, here).replace(/%~dp0/i, here).replaceAll('/', '\\');
  const full = resolve(expanded);
  return existsSync(full) ? full : null;
}

export async function runProcess(argv: readonly string[], opts: RunOptions): Promise<RunResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = opts.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const group = process.platform !== 'win32';
  return new Promise((resolve) => {
    const pm = pmCommand(argv[0]!, opts.env);
    const child = spawn(pm.file, [...pm.preArgs, ...argv.slice(1)], {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      detached: group,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError: string | null = null;
    let overflow: string | null = null;
    let done = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const signal = (sig: NodeJS.Signals): void => signalGroup(child, sig);
    ACTIVE.add(child);
    const finish = (exitCode: number | null): void => {
      ACTIVE.delete(child);
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({
        exitCode,
        stdout: overflow ?? stdout,
        stderr,
        timedOut,
        spawnError,
      });
    };
    const collect = (which: 'stdout' | 'stderr'): ((chunk: Buffer) => void) => (chunk) => {
      const text = chunk.toString();
      if (which === 'stdout') stdout += text;
      else stderr += text;
      if (stdout.length + stderr.length > maxBuffer) overflow = `${stdout.slice(0, maxBuffer)}\n[output truncated]`;
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    // 先 SIGTERM：产品 CLI 收到后停派发并终止自己 spawn 的节点会话（那些会话自成进程组，不随本组死）；
    // 宽限内没退再 SIGKILL 整组
    const timer = setTimeout(() => {
      timedOut = true;
      signal('SIGTERM');
      grace = setTimeout(() => signal('SIGKILL'), opts.graceMs ?? 30_000);
    }, timeoutMs);
    child.on('error', (err) => {
      spawnError = err.message;
    });
    child.on('close', (code) => {
      clearTimeout(grace);
      finish(code);
    });
  });
}

/** 按生活环境变量找进程并杀掉：被强行终止的 CLI 留下的孤儿会话会脱账续烧。
 *  只认 Linux 的 /proc，值按整段精确匹配——扫不到别的 dsh home 的会话；其余平台如实返回 null */
export function killByEnv(key: string, value: string): number | null {
  if (process.platform !== 'linux') return null;
  const needle = `${key}=${value}\0`;
  let killed = 0;
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      if (!readFileSync(`/proc/${name}/environ`, 'utf8').includes(needle)) continue;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // 别的用户的进程读不了、进程刚好退出：都不是要找的孤儿；别的错误照常抛
      if (code === 'EACCES' || code === 'EPERM' || code === 'ESRCH' || code === 'ENOENT') continue;
      throw err;
    }
    try {
      process.kill(Number(name), 'SIGKILL');
      killed += 1;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    }
  }
  return killed;
}

/** 输出尾部：日志与报错只留最后若干字符 */
export function tail(text: string, max = 600): string {
  return text.length > max ? text.slice(-max) : text;
}
