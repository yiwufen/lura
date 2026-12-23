import type { FoldState, InstState } from '../events/fold.ts';

/** ADR-037 修订感知的纯查询：所有判断仍由 fold 事实推导，不新增持久状态。 */

export function currentRevision(state: FoldState): number {
  return state.graphRev ?? 1;
}

export function instanceRevision(s: InstState): number {
  return s.rev ?? 1;
}

export function revisionHashes(state: FoldState, rev: number): Record<string, string> | undefined {
  for (const r of state.graphRevisions ?? []) {
    if (r.rev === rev) return r.nodeHashes;
  }
  for (const r of state.graphRevisions ?? []) {
    if (r.parent === rev) return r.prevNodeHashes;
  }
  return undefined;
}

/**
 * 实例是否仍适配当前图定义。
 * - 同修订：当前图中的节点天然同义；
 * - 旧修订：按节点执行语义哈希（含直接上游）比较；旧日志缺哈希时按不可复用处理。
 */
export function instanceCompatible(state: FoldState, s: InstState, currentHashes: Readonly<Record<string, string>>): boolean {
  const cur = currentRevision(state);
  if (instanceRevision(s) === cur) return true;
  const old = revisionHashes(state, instanceRevision(s))?.[s.node];
  const now = currentHashes[s.node];
  return old !== undefined && now !== undefined && old === now;
}

export function reusableSuccess(
  state: FoldState,
  node: string,
  currentHashes: Readonly<Record<string, string>>,
): { inst: string; branch: string; regSeq: number; attempt: number } | null {
  let best: { inst: string; branch: string; regSeq: number; attempt: number; seq: number } | null = null;
  for (const [name, s] of state.insts) {
    if (s.node !== node || s.phase !== 'succeeded' || !s.worktree) continue;
    if (!instanceCompatible(state, s, currentHashes)) continue;
    const seq = s.regSeq ?? 0;
    // 最新 attempt 胜出；修订切换后 attempt 号仍全局递增，避免实例名碰撞
    if (!best || s.attempt > best.attempt || (s.attempt === best.attempt && seq > best.seq)) {
      best = { inst: name, branch: s.worktree.branch, regSeq: seq, attempt: s.attempt, seq };
    }
  }
  return best === null ? null : { inst: best.inst, branch: best.branch, regSeq: best.regSeq, attempt: best.attempt };
}

export function currentRevisionRoutes(state: FoldState): FoldState['routes'] {
  const rev = currentRevision(state);
  return state.routes.filter((_, i) => (state.routeRevs?.[i] ?? 1) === rev);
}

export function currentRevisionGates(state: FoldState): FoldState['gates'] {
  const rev = currentRevision(state);
  return state.gates.filter((_, i) => (state.gateRevs?.[i] ?? 1) === rev);
}

/** 与当前修订调度相关的实例：当前修订全部实例 + 旧修订中仍兼容的成功/失败事实。 */
export function revisionRelevant(
  state: FoldState,
  s: InstState,
  currentHashes: Readonly<Record<string, string>>,
): boolean {
  if (instanceRevision(s) === currentRevision(state)) return true;
  return (s.phase === 'succeeded' || s.phase === 'failed') && instanceCompatible(state, s, currentHashes);
}

/** 下一 attempt 与实例名：避开该 run 全部历史实例名（含已移除节点的旧实例）。 */
export function nextAttempt(
  state: FoldState,
  node: string,
  slot?: number,
): { attempt: number; inst: string } {
  let max = 0;
  for (const s of state.insts.values()) {
    if (s.node !== node || (slot === undefined ? s.slot !== undefined : s.slot !== slot)) continue;
    max = Math.max(max, s.attempt);
  }
  let attempt = Math.max(1, max + 1);
  const name = (): string => (slot !== undefined ? `${node}-i${slot}a${attempt}` : `${node}-${attempt}`);
  while ([...state.insts.keys()].includes(name())) attempt += 1;
  return { attempt, inst: name() };
}

/**
 * composer 的 r1 存档先于 graph_adopted 落盘；该窗口内读面与续跑都必须回到规划图完成采纳。
 * 判据：起始图 id 与存档不同，或 r1 已有成功实例不在存档图中（规划节点尚未退场，覆盖两图同名）。
 */
export function graphAdoptionPending(
  state: FoldState,
  archived: { rev: number; graphId: string; nodeNames: readonly string[] },
): boolean {
  if (state.adopted !== null || archived.rev !== 1) return false;
  if (archived.graphId !== state.run?.graph) return true;
  return [...state.insts.values()].some(
    (s) => s.phase === 'succeeded' && !archived.nodeNames.includes(s.node),
  );
}