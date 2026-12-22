/**
 * ADR-034 失败 run 续命的目标选择——纯函数，只读 fold 态。写侧 `resume --retry` 据此追加
 * `run_reopened`，读侧 reconcile / report 据此呈现「继续执行」与续命建议：同一咽喉，读写不分叉。
 *
 * 规则：
 * 1. 每（节点, 轨）取最新实例；最新实例为 failed 的轨各追加一次尝试。fanout 多轨同失败 = 全部
 *    重臂——只重臂一轨，另一轨仍无终局，run 会落入死锁判定而非诚实终态。
 * 2. 没有失败轨时回退最后一条 routed 的 goto 节点（反馈环 / 升级预算耗尽后再给一轮），只接受
 *    已派发过的非 fanout 单轨。
 * 3. 都没有 = 无可续目标（规划拒绝、fanout goto 多轨、合并冲突无路由等）→ 空数组，调用方拒绝续命。
 */
import type { FoldState, InstState } from '../events/fold.ts';

export interface ReopenTarget {
  inst: string;
  node: string;
  attempt: number;
  slot?: number;
}

/** 与 node_ready / failAttemptNow 同一命名规则：fanout 轨 `<node>-i<slot>a<attempt>`，否则 `<node>-<attempt>` */
export function reopenInstName(node: string, attempt: number, slot: number | undefined): string {
  return slot !== undefined ? `${node}-i${slot}a${attempt}` : `${node}-${attempt}`;
}

const trackKey = (s: InstState): string => `${s.node}#${s.slot ?? 0}`;

export function reopenTargets(state: FoldState): ReopenTarget[] {
  const latest = new Map<string, InstState>();
  for (const s of state.insts.values()) {
    const cur = latest.get(trackKey(s));
    if (cur === undefined || s.attempt > cur.attempt) latest.set(trackKey(s), s);
  }
  const failed = [...latest.values()].filter((s) => s.phase === 'failed');
  if (failed.length > 0) {
    return failed
      .sort((a, b) => a.node.localeCompare(b.node) || (a.slot ?? 0) - (b.slot ?? 0))
      .map((s) => ({
        node: s.node,
        attempt: s.attempt + 1,
        ...(s.slot !== undefined ? { slot: s.slot } : {}),
        inst: reopenInstName(s.node, s.attempt + 1, s.slot),
      }));
  }
  const lastRouted = state.routes[state.routes.length - 1];
  if (lastRouted === undefined) return [];
  const tracks = [...latest.values()].filter((s) => s.node === lastRouted.to);
  if (tracks.length !== 1 || tracks[0]!.slot !== undefined) return [];
  return [
    {
      node: lastRouted.to,
      attempt: tracks[0]!.attempt + 1,
      inst: reopenInstName(lastRouted.to, tracks[0]!.attempt + 1, undefined),
    },
  ];
}