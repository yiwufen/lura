/**
 * 评估器的 git 调用。评估器禁止 import 产品代码（ADR-028），这里是独立的一份；
 * 纪律与运行时相同：execFile + argv，无 shell。
 */
import { execFile } from 'node:child_process';

export interface GitOptions {
  cwd?: string;
  gitDir?: string;
  env?: NodeJS.ProcessEnv;
}

/** 夹具提交的确定性身份：作者与时间固定，base sha 才逐位可复现 */
export const FIXTURE_DATE = '2026-01-01T00:00:00Z';
export const FIXTURE_NAME = 'dsh-orchestra-eval';
export const FIXTURE_EMAIL = 'eval@local';

/** 夹具提交用的环境：固定作者与提交时间；全局 autocrlf 不得改写字节 */
export function fixtureEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: FIXTURE_NAME,
    GIT_AUTHOR_EMAIL: FIXTURE_EMAIL,
    GIT_COMMITTER_NAME: FIXTURE_NAME,
    GIT_COMMITTER_EMAIL: FIXTURE_EMAIL,
    GIT_AUTHOR_DATE: FIXTURE_DATE,
    GIT_COMMITTER_DATE: FIXTURE_DATE,
    ...extra,
  };
}

/** 自动换行会污染夹具字节与 sha，任何检出与提交前都关掉 */
export const NO_AUTOCRLF: readonly string[] = ['-c', 'core.autocrlf=false'];

export function git(args: readonly string[], opts: GitOptions = {}): Promise<string> {
  const full = [...(opts.gitDir ? ['--git-dir', opts.gitDir] : []), ...args];
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      full,
      { cwd: opts.cwd, env: opts.env, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`git ${args.join(' ')} failed (exit ${err.code ?? '?'}): ${stderr.trim().slice(0, 300)}`));
        else resolve(stdout);
      },
    );
  });
}

/** 失败返回 null 的变体：探测 ref 是否存在、源仓是否可达这类只读问询 */
export async function gitTry(args: readonly string[], opts: GitOptions = {}): Promise<string | null> {
  try {
    return await git(args, opts);
  } catch {
    return null;
  }
}

/** 解析一个 ref 到 commit sha；不存在或不是 commit 返回 null */
export async function revParse(gitDirOrCwd: { gitDir?: string; cwd?: string }, ref: string): Promise<string | null> {
  const out = await gitTry(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], gitDirOrCwd);
  return out === null ? null : out.trim();
}
