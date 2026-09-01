/**
 * FAKE_NODE 桩的类型声明（implementation §6.7）。
 * 独立成文件：运行时（loop）只引类型，不触发桩脚本入口的副作用。
 */

export type FakeMode =
  | 'ok'
  | 'crash'
  | 'crash-first'
  | 'timeout'
  | 'contract-missing'
  | 'red-first'
  | 'red-always';

/** 行为串解析（v2）：'red-first@2' = red-first 红两轮再绿；其余原样透传 */
export function parseBehavior(raw: string): { mode: FakeMode; redRounds?: number } {
  const m = /^red-first@(\d+)$/.exec(raw);
  if (m) return { mode: 'red-first', redRounds: Number(m[1]) };
  return { mode: raw as FakeMode };
}

/**
 * 节点代理协议参考实现行为（docs/node-protocol.md）：桩按协议写上行行，不写 = 黑盒节点。
 * 与真插件是同一协议的两个实现——理解漂移靠真模型冒烟的实握手对账（roadmap T5.5/T6.0）。
 */
export interface FakePluginPlan {
  /** 依次的 turn 结束 reason（生产方词汇原样透传，如 completed / max-tokens / error） */
  reasons: string[];
  /** 与 reasons 对齐的用量行（累计口径数字字典）；省略则不发 usage */
  usage?: Array<Record<string, number>>;
  /** 是否发 hello（默认 true）——false 模拟"插件缺陷 = 无握手"的黑盒降级 */
  hello?: boolean;
  /** 下行行为（M6）：obey = 收到 inject 后收尾退出（软着陆成功样本）；defy = 回 ok 但无视注入（测 kill 兜底）。cancel 一律立即 exit 1（真节点 abort 语义） */
  sock?: 'obey' | 'defy';
  /** usage 行间隔 ms（默认 300，给 supervisor 轮询/注入留窗口）；obey 等 inject 的上限 waitMs 默认 8000 */
  usageIntervalMs?: number;
  waitMs?: number;
}

export interface FakePlan {
  preset: string;
  node: string;
  attempt: number;
  outputs: Record<string, { channel: 'git' | 'file'; path?: string }>;
  mode: FakeMode;
  /** red-first 红的轮数（默认 1）；red-always 恒红（测反馈预算耗尽路径，v2） */
  redRounds?: number;
  /** 被 verdict 路由指向的节点必填：verdict 类输出的名字（如 test-report） */
  verdictOutput?: string;
  /** timeout 模式挂死秒数（默认远超墙钟，等运行时杀） */
  hangS?: number;
  /** v1.5 协议上行行为（省略 = 黑盒节点，v1 语义） */
  plugin?: FakePluginPlan;
}
