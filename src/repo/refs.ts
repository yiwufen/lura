import { git, gitOk } from './git.ts';

/**
 * ref 布局（design §7.2）：
 * - 代码信道分支：refs/heads/run/<id>/mainline、refs/heads/run/<id>/<inst>
 * - 文件信道制品树（独立命名空间）：refs/run/<id>/artifacts
 * - 用户输入快照（ADR-039）：refs/run/<id>/input
 *
 * 不变量：喂给 update-ref 的名字必须带 refs/ 全名前缀——update-ref 按字面落盘，
 * 无前缀名字会写成 $GIT_DIR/<名字> 的游离伪引用，fetch/for-each-ref 不可见
 * （用户级实测发现）。worktree add -b / rev-parse 消费短名（按
 * refs/heads/ 解释），两种约定按调用点解析语义选用，禁止按函数形态类比混用。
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
  return `refs/heads/run/${run}/mainline`;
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

/** 图版本存档（ADR-037）：refs/run/<id>/graphs/r<rev>/graph.yml */
export function graphsRef(run: string): string {
  assertRefComponent(run);
  return `refs/run/${run}/graphs`;
}

/** 用户输入快照 commit（ADR-039）；与任务原文共同定位一次 run 的完整输入。 */
export function inputRef(run: string): string {
  assertRefComponent(run);
  return `refs/run/${run}/input`;
}
