/**
 * 读面状态词表（ADR-019）：reconcile 输出的唯一状态词汇，CLI/web 全消费面与载荷闭集断言共用。
 * 零依赖叶模块（浏览器 bundle 可引）。单调性：终态吸收（delivered/failed/aborted、
 * succeeded/failed）、死组不复活（orphan）——正常生命周期内词间无翻覆。
 * 加状态维度 = 此处加词 + reconcile 映射 + 呈现矩阵加一行测试，不再人肉盘点消费面。
 */

/** run 级词（RunView.status）：stopped-unknown = 探活证据不可读的诚实降级，与 stopped 同指引 */
export const RUN_WORDS = [
  'delivered',
  'failed',
  'aborted',
  'interrupted',
  'running',
  'stopped',
  'stopped-unknown',
] as const;
export type RunStatusWord = (typeof RUN_WORDS)[number];

/** 实例级词（RunView.insts[].phase）：orphan = 呈现对账相位（fold running ∧ 组确死）；cancelled 为 M2+ 占位 */
export const INST_WORDS = ['ready', 'running', 'orphan', 'succeeded', 'failed', 'cancelled'] as const;
export type InstPhaseWord = (typeof INST_WORDS)[number];

/** 节点级聚合优先级（多实例相位 → 节点呈现相位；数组序 = 优先序，前胜） */
export const INST_AGGREGATION: readonly InstPhaseWord[] = [
  'failed',
  'running',
  'orphan',
  'ready',
  'succeeded',
  'cancelled',
];

/** 聚合：实例相位集合 → 节点相位（按 INST_AGGREGATION 优先序取首个命中的已知词；无 → undefined） */
export function aggregatePhase(phases: readonly string[]): InstPhaseWord | undefined {
  return INST_AGGREGATION.find((w) => phases.includes(w));
}
