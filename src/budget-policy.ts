/**
 * 节点预算策略（ADR-035）：纯常量与解析函数，零运行时依赖——supervisor（执行）与 web 读面
 * （呈现默认值）共用同一事实源。preset 的 budget.wall_clock_s / max_tokens 是退役的角色档位，
 * 不执法；只有 run 级 --node-time / --node-budget 是用户显式约束，未指定的项走异常兜底。
 * 执法机制（BudgetGuard / launchNode 定时器）在 src/scheduler/budget.ts、process.ts。
 */

/** 异常兜底（ADR-035 修订一）：只接住失控消耗与长期不退出的进程，不是角色档位，不随 preset 变 */
export const SAFETY_WALL_CLOCK_S = 86_400;
/** token 口径 = 未命中输入 + 输出 + 缓存写 + 缓存读四桶原样相加（ADR-017 修订一） */
export const SAFETY_MAX_TOKENS = 100_000_000;

/** 墙钟软目标（ADR-009 决策 10）：S = H − min(max(900, 0.25·H), 0.5·H)。
 *  余量下限 900 秒、上限半墙钟——H ≤ 1800 时 S = H/2，H = 3600 时 S = 2700。 */
export function softTargetOf(wallClockS: number): number {
  const margin = Math.min(Math.max(900, 0.25 * wallClockS), 0.5 * wallClockS);
  return wallClockS - margin;
}

/** run 发起的节点级覆盖（ADR-016）：键 = 节点名；fanout 节点的覆盖对全部实例轨生效 */
export interface NodeBudgetOverrides {
  /** 墙钟覆盖（修订三）：节点名 → 秒 */
  nodeTimes?: Record<string, number>;
  /** token 上限覆盖：节点名 → tokens */
  nodeBudgets?: Record<string, number>;
}

export interface NodeBudget {
  /** 墙钟 H（秒）：到点终止 */
  wallClockS: number;
  /** 软目标 S（秒）：只在墙钟来自显式 --node-time 时存在（ADR-009 决策 10 的收尾段）；兜底时限不定时收尾 */
  softTargetS?: number;
  /** token 上限：增强模式 80% 收尾 / 100% 取消 */
  maxTokens: number;
  /** 溯源：run 覆盖（override）或异常兜底（safety） */
  timeSource: 'override' | 'safety';
  tokenSource: 'override' | 'safety';
}

/** 时间与 token 两项各自独立解析：只指定一项时另一项仍走兜底；自动构图与显式选图同一策略 */
export function resolveNodeBudget(node: string, overrides: NodeBudgetOverrides): NodeBudget {
  const time = overrides.nodeTimes?.[node];
  const tokens = overrides.nodeBudgets?.[node];
  return {
    wallClockS: time ?? SAFETY_WALL_CLOCK_S,
    ...(time !== undefined ? { softTargetS: softTargetOf(time) } : {}),
    maxTokens: tokens ?? SAFETY_MAX_TOKENS,
    timeSource: time !== undefined ? 'override' : 'safety',
    tokenSource: tokens !== undefined ? 'override' : 'safety',
  };
}