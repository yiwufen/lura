/**
 * FAKE_NODE 桩的类型声明（implementation §6.7）。
 * 独立成文件：运行时（loop）只引类型，不触发桩脚本入口的副作用。
 */

export type FakeMode = 'ok' | 'crash' | 'crash-first' | 'timeout' | 'contract-missing' | 'red-first';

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
}
