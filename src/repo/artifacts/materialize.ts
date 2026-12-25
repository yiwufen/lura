import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git, gitBuffer } from '../git.ts';
import { assertTreePath } from './registry.ts';

export interface ArtifactItem {
  mode: string;
  type: string;
  sha: string;
  path: string;
}

/** 列出制品树全部条目（implementation §6.3：文件物化用 show/ls-tree） */
export async function lsArtifacts(
  repoDir: string,
  ref: string,
): Promise<ArtifactItem[]> {
  // core.quotepath=false：非 ASCII 制品名否则带引号八进制转义返回，与前端解码路径永不匹配
  const out = await git(['-c', 'core.quotepath=false', 'ls-tree', '-r', '--full-name', ref], { gitDir: repoDir });
  return out
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode, type, sha] = line.slice(0, tab).split(' ');
      return { mode, type, sha, path: line.slice(tab + 1) };
    });
}

/**
 * 读面排序：`ls-tree` 恒按路径字母序返回，用户要按实际流程顺序（事件日志 node_ready 派发序）看。
 * instOrder 给实例派发序；不在序内的实例（日志外制品）保持原序殿后，组内相对顺序不变。
 */
export function sortArtifactsByInst<T extends { path: string }>(
  items: readonly T[],
  instOrder: Iterable<string>,
): T[] {
  const rank = new Map<string, number>();
  for (const inst of instOrder) if (!rank.has(inst)) rank.set(inst, rank.size);
  const unknown = rank.size;
  return items
    .map((item, i) => ({ item, i, rank: rank.get(item.path.split('/')[0] ?? '') ?? unknown }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.item);
}

/**
 * 把制品树内容物化到消费者工作区（如 <worktree>/inputs/）。
 * paths 省略 = 全部 blob。返回写入清单（供事件记录）。
 */
export async function materialize(
  repoDir: string,
  ref: string,
  destDir: string,
  opts: { paths?: string[]; maxBufferBytes?: number } = {},
): Promise<{ p: string; sha: string }[]> {
  const all = await lsArtifacts(repoDir, ref);
  const blobs = all.filter((i) => i.type === 'blob');
  const wanted = opts.paths
    ? blobs.filter((b) => opts.paths?.includes(b.path))
    : blobs;
  const written: { p: string; sha: string }[] = [];
  for (const item of wanted) {
    // 双侧校验：树内容也可能携带越界路径
    assertTreePath(item.path);
    const content = await gitBuffer(['cat-file', 'blob', `${item.sha}`], {
      gitDir: repoDir,
      ...(opts.maxBufferBytes !== undefined ? { maxBufferBytes: opts.maxBufferBytes } : {}),
    });
    const target = join(destDir, item.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    written.push({ p: item.path, sha: item.sha });
  }
  return written;
}
