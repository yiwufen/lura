import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { git, gitOk, identityArgs } from './git.ts';

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  head: string;
  bare: boolean;
}

/**
 * 协议上行目录进 git exclude（v1.5）：bare 仓库的 info/exclude 对全部 worktree 生效，
 * 幂等写入一次——`.node-agent/` 是运行时与插件的私有信令，永不进实例分支（交付纯度）。
 */
function ensureProtocolExcluded(repoDir: string): void {
  const excludePath = join(repoDir, 'info', 'exclude');
  try {
    let cur = '';
    if (existsSync(excludePath)) cur = readFileSync(excludePath, 'utf8');
    if (!cur.split('\n').some((l) => l.trim() === '.node-agent/')) {
      mkdirSync(dirname(excludePath), { recursive: true });
      appendFileSync(excludePath, `${cur.endsWith('\n') || cur === '' ? '' : '\n'}.node-agent/\n`);
    }
  } catch {
    // exclude 写失败不阻断派发：交付纯度另有 completion 措辞兜底
  }
}

/**
 * 出芽：从 base（commit 或 ref）创建实例分支并物化工作区。
 * 重试必须新分支名（design §10.5：attempt 之间零共享状态），
 * 分支已存在时 git 报错——这是有意的不变量，不做 -B 重置。
 */
export async function addWorktree(
  repoDir: string,
  opts: { path: string; branch: string; base: string },
): Promise<void> {
  ensureProtocolExcluded(repoDir);
  await git(['worktree', 'add', '-b', opts.branch, opts.path, opts.base], {
    gitDir: repoDir,
  });
}

/** 回收工作区；分支 ref 保留（失败 attempt 的分支留给回收策略处置） */
export async function removeWorktree(
  repoDir: string,
  path: string,
  opts: { force?: boolean } = {},
): Promise<void> {
  const args = ['worktree', 'remove'];
  if (opts.force) args.push('--force');
  args.push(path);
  await git(args, { gitDir: repoDir });
  await git(['worktree', 'prune'], { gitDir: repoDir });
}

export async function listWorktrees(repoDir: string): Promise<WorktreeInfo[]> {
  const out = await git(['worktree', 'list', '--porcelain'], { gitDir: repoDir });
  const result: WorktreeInfo[] = [];
  let cur: WorktreeInfo | null = null;
  for (const line of out.split('\n')) {
    if (line === '') {
      if (cur) result.push(cur);
      cur = null;
      continue;
    }
    if (line.startsWith('worktree ')) {
      // git porcelain 恒输出正斜杠路径——归一为 OS 形态（与 worktree_added 事件、join 产物对账一致）
      cur = { path: normalize(line.slice('worktree '.length)), branch: null, head: '', bare: false };
    } else if (cur) {
      if (line.startsWith('HEAD ')) cur.head = line.slice(5);
      else if (line.startsWith('branch ')) cur.branch = line.slice(7);
      else if (line === 'bare') cur.bare = true;
    }
  }
  if (cur) result.push(cur);
  return result;
}

/** 在 worktree 内提交全部变更；无 staged 变更视为错误（空产出属于契约失败） */
export async function commitAll(
  wtPath: string,
  message: string,
  opts: { identity?: Record<string, string> } = {},
): Promise<string> {
  const identity = opts.identity ?? {};
  const idArgs = identityArgs(identity);
  await git([...idArgs, 'add', '-A'], { cwd: wtPath });
  const hasStaged = !(await gitOk(['diff', '--cached', '--quiet'], { cwd: wtPath }));
  if (!hasStaged) {
    throw new Error(`no changes to commit in ${wtPath}`);
  }
  await git([...idArgs, 'commit', '-m', message], { cwd: wtPath });
  return git(['rev-parse', 'HEAD'], { cwd: wtPath });
}
