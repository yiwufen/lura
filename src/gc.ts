/**
 * gc 最小形态（T4.1，roadmap §4 v4 才做全量）：只回收 worktree 层——
 * 无事件日志引用的目录、已终态 run 的残留、非终态 run 中孤儿/已失败 attempt 的工作区；
 * ref 一律不动（design §16-2 回收细则未拍板）；活跃 run 的成功/就绪实例跳过，防与在跑 supervisor 竞争。
 */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fold } from './events/fold.ts';
import { EventLog } from './events/log.ts';
import { removeWorktree } from './repo/worktree.ts';
import { git } from './repo/git.ts';

export interface GcOptions {
  root: string;
  repoDir: string;
  dryRun?: boolean;
}

export interface GcResult {
  /** 已回收（dry-run 时为"将回收"）的 worktree 目录名 */
  removed: string[];
  /** 保留的目录名与原因 */
  kept: { name: string; why: string }[];
}

export async function gcWorktrees(opts: GcOptions): Promise<GcResult> {
  const worktreesDir = join(opts.root, 'worktrees');
  const result: GcResult = { removed: [], kept: [] };
  if (!existsSync(worktreesDir)) return result;

  for (const name of readdirSync(worktreesDir)) {
    const dir = join(worktreesDir, name);
    // 目录名 <run>-<inst>；run id 无 '-'（genRunId = r + base36）
    const dash = name.indexOf('-');
    if (dash <= 0) {
      result.kept.push({ name, why: '目录名不符合 <run>-<inst> 约定' });
      continue;
    }
    const run = name.slice(0, dash);
    const inst = name.slice(dash + 1);
    const eventsFile = join(opts.root, 'events', `${run}.jsonl`);

    if (!existsSync(eventsFile)) {
      await collect(result, opts, dir, name);
      continue;
    }
    const state = fold(new EventLog(eventsFile).readAll());
    if (state.terminal) {
      await collect(result, opts, dir, name);
      continue;
    }
    const s = state.insts.get(inst);
    if (!s) {
      await collect(result, opts, dir, name);
      continue;
    }
    const isOrphanOrFailed = state.orphans.includes(inst) || s.phase === 'failed';
    if (isOrphanOrFailed) {
      await collect(result, opts, dir, name);
    } else {
      result.kept.push({ name, why: `run 未终态，实例 ${s.phase}（可能 resume 中）` });
    }
  }

  if (!opts.dryRun) {
    await git(['worktree', 'prune'], { gitDir: opts.repoDir });
  }
  return result;
}

async function collect(result: GcResult, opts: GcOptions, dir: string, name: string): Promise<void> {
  if (!opts.dryRun) {
    // 先走 git worktree remove（清注册表）；目录已脱离注册（被 prune 过）时 rmSync 兜底——
    // 判定依据是事件日志，目录本身无保留价值
    await removeWorktree(opts.repoDir, dir, { force: true }).catch(() =>
      rmSync(dir, { recursive: true, force: true }),
    );
  }
  result.removed.push(name);
}
