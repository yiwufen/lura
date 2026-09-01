/**
 * FAKE_NODE 桩的类型声明（implementation §6.7）。
 * 独立成文件：运行时（loop）只引类型，不触发桩脚本入口的副作用。
 */

export type FakeMode = 'ok' | 'crash' | 'crash-first' | 'timeout' | 'contract-missing' | 'red-first';

/**
 * 节点代理协议参考实现行为（docs/node-protocol.md）：桩按协议写上行行，不写 = 黑盒节点。
 * 与真插件是同一协议的两个实现——理解漂移靠真模型冒烟的实握手对账（roadmap T5.5）。
 */
export interface FakePluginPlan {
  /** 依次的 turn 结束 reason（生产方词汇原样透传，如 completed / max-tokens / error） */
  reasons: string[];
  /** 与 reasons 对齐的用量行（累计口径数字字典）；省略则不发 usage */
  usage?: Array<Record<string, number>>;
  /** 是否发 hello（默认 true）——false 模拟"插件缺陷 = 无握手"的黑盒降级 */
  hello?: boolean;
}

export interface FakePlan {
  preset: string;
  node: string;
  attempt: number;
  outputs: Record<string, { channel: 'git' | 'file'; path?: string }>;
  mode: FakeMode;
  /** 被 on:fail 路由指向的节点必填：verdict 类输出的名字（如 test-report） */
  verdictOutput?: string;
  /** timeout 模式挂死秒数（默认远超墙钟，等运行时杀） */
  hangS?: number;
  /** v1.5 协议上行行为（省略 = 黑盒节点，v1 语义） */
  plugin?: FakePluginPlan;
}
