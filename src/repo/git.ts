import { execFile } from 'node:child_process';
import type { ExecFileError, ExecFileOptions } from 'node:child_process';

export interface GitOptions {
  cwd?: string;
  /** bare 仓库路径，前置为 --git-dir= 全局参数 */
  gitDir?: string;
  env?: Record<string, string | undefined>;
  /** 进程超时 ms（超时即杀）——网络类只读查询（ls-remote 等）防挂死；缺省不限 */
  timeoutMs?: number;
  /** 内部使用：stdout 解码方式 */
  encoding?: 'utf8' | 'buffer';
  /** 单次输出上限；附件读取显式提高，普通 Git 调用保持 16 MiB */
  maxBufferBytes?: number;
}

export interface GitRawResult {
  stdout: string | Uint8Array;
  stderr: string | Uint8Array;
}

/** 提交身份兜底：运行时不依赖全局 git 配置 */
export const DEFAULT_IDENTITY: Readonly<Record<string, string>> = {
  'user.name': 'lura',
  'user.email': 'lura@local',
};

export function identityArgs(identity: Record<string, string> = {}): string[] {
  const id = { ...DEFAULT_IDENTITY, ...identity };
  return Object.entries(id).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
}

export class GitError extends Error {
  readonly args: readonly string[];
  readonly code: number | string | undefined;
  readonly killed: boolean;
  readonly stdout: string;
  readonly stderr: string;

  constructor(
    args: readonly string[],
    err: ExecFileError,
    stdout: string,
    stderr: string,
  ) {
    const tail = (s: string): string => {
      const t = s.trim();
      return t.length > 400 ? `…${t.slice(-400)}` : t;
    };
    const reason =
      err.code === 'ENOENT' ? 'git executable not found' : `exit ${String(err.code)}`;
    super(`git ${args.join(' ')} failed (${reason})${stderr ? `: ${tail(stderr)}` : ''}`);
    this.name = 'GitError';
    this.args = args;
    this.code = err.code;
    this.killed = err.killed === true;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

/** 本模块是全部 git 调用的唯一出口：execFile、无 shell（AGENTS.md 编码约定）。 */
export function gitRaw(
  args: readonly string[],
  opts: GitOptions = {},
): Promise<GitRawResult> {
  const full = opts.gitDir ? ['--git-dir=' + opts.gitDir, ...args] : [...args];
  const execOpts: ExecFileOptions = {
    cwd: opts.cwd,
    env: opts.env ? { ...process.env, ...opts.env } : undefined,
    maxBuffer: opts.maxBufferBytes ?? 16 * 1024 * 1024,
    encoding: opts.encoding ?? 'utf8',
    // git.exe 是控制台程序：无控制台父（detached CLI / FAKE 节点）spawn 它时 conhost
    // 分配税实测 ~10s/次（§8.61）；windowsHide = CREATE_NO_WINDOW 消除，POSIX 忽略
    windowsHide: true,
    ...(opts.timeoutMs !== undefined ? { timeout: opts.timeoutMs, killedSignal: 'SIGTERM' as const } : {}),
  };
  return new Promise((resolve, reject) => {
    execFile('git', full, execOpts, (err, stdout, stderr) => {
      if (err) {
        const so = typeof stdout === 'string' ? stdout : '';
        const se = typeof stderr === 'string' ? stderr : '';
        reject(new GitError(full, err, so, se));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

/** stdout 以 utf8 解码并 trim */
export async function git(args: readonly string[], opts?: GitOptions): Promise<string> {
  const r = await gitRaw(args, { ...opts, encoding: 'utf8' });
  return typeof r.stdout === 'string' ? r.stdout.trim() : '';
}

/** stdout 以二进制返回（cat-file blob 等非文本内容） */
export async function gitBuffer(
  args: readonly string[],
  opts?: GitOptions,
): Promise<Uint8Array> {
  const r = await gitRaw(args, { ...opts, encoding: 'buffer' });
  return typeof r.stdout === 'string'
    ? new TextEncoder().encode(r.stdout)
    : r.stdout;
}

/** 探测类调用：失败返回 false 而非抛错 */
export async function gitOk(args: readonly string[], opts?: GitOptions): Promise<boolean> {
  try {
    await gitRaw(args, opts);
    return true;
  } catch {
    return false;
  }
}

/** 'git version 2.34.1' → '2.34.1' */
export async function gitVersion(): Promise<string> {
  const out = await git(['--version']);
  return out.replace(/^git version\s+/, '');
}
