import { git, gitOk } from './git.ts';

/**
 * ref 布局（design §7.2）：
 * - 代码信道分支（refs/heads/ 下，worktree add -b / rev-parse 用短名）：
 *   run/<id>/mainline、run/<id>/<inst>
 * - 文件信道制品树（独立命名空间，update-ref 用全名）：
 *   refs/run/<id>/artifacts
 */

/** ref 名分量防注入：run id / inst 名来自图数据，拒绝歧义与遍历字符 */
export function assertRefComponent(name: string): void {
  if (
    name.length === 0 ||
    name.startsWith('.') ||
    name.startsWith('-') ||
    name.endsWith('.lock') ||
    /[\s~^:?*[\\\u0000-\u001f]/.test(name) ||
    name.split('/').some((seg) => seg.length === 0 || seg === '.' || seg === '..')
  ) {
    throw new Error(`invalid ref component: ${JSON.stringify(name)}`);
  }
}

export function mainlineBranch(run: string): string {
  assertRefComponent(run);
  return `run/${run}/mainline`;
}

export function instBranch(run: string, inst: string): string {
  assertRefComponent(run);
  assertRefComponent(inst);
  return `run/${run}/${inst}`;
}

export function artifactsRef(run: string): string {
  assertRefComponent(run);
  return `refs/run/${run}/artifacts`;
}

export async function refExists(repoDir: string, ref: string): Promise<boolean> {
  return gitOk(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { gitDir: repoDir });
}

/** 解析 ref → commit sha；不存在返回 null */
export async function revParse(repoDir: string, ref: string): Promise<string | null> {
  try {
    return await git(['rev-parse', '--verify', `${ref}^{commit}`], { gitDir: repoDir });
  } catch {
    return null;
  }
}
