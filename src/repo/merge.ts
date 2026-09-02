import { git } from './git.ts';
import { identityArgs } from './git.ts';

/**
 * fan-in 试合并（v3，ADR-008 决策 3/5）：合并的物理动作发生在消费者检出里，全部 git 原生。
 * - clean 模式（普通消费者）：依序 merge 自动提交（合并提交即集成线），任一冲突 → abort 回滚，
 *   由派发层落 merge_checked + 触发 conflict 路由（消费者不 spawn、不消耗 attempt）；
 * - scene 模式（冲突解决节点）：冲突不 abort——冲突标记与合并现场留在 worktree，节点就地解决后提交。
 * 单 git 生产者不进本模块（直接从其分支出芽，v1/v2 退化路径）。
 */
export interface MergeOutcome {
  ok: boolean;
  /** 已干净合并的分支（依序） */
  merged: string[];
  /** 冲突的分支（ok=false 时存在） */
  conflictWith?: string;
}

export async function mergeBranches(
  wtPath: string,
  branches: readonly string[],
  opts: { scene?: boolean } = {},
): Promise<MergeOutcome> {
  const merged: string[] = [];
  for (const b of branches) {
    try {
      // --no-ff：base 出芽后首分支也留显式合并提交，集成线可审计；
      // 已是祖先时 git 报 already up to date（exit 0）——幂等无害
      await git([...identityArgs(), 'merge', '--no-ff', '-m', `orchestra: merge ${b}`, b], { cwd: wtPath });
      merged.push(b);
    } catch {
      if (!opts.scene) {
        await git(['merge', '--abort'], { cwd: wtPath }).catch(() => undefined);
      }
      return { ok: false, merged, conflictWith: b };
    }
  }
  return { ok: true, merged };
}
