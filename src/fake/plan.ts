import type { RuntimeId } from '../nodespec/runtime.ts';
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
  | 'red-always'
  /** v3（ADR-008）：git 输出按 slot 写互异文件——fanout 多轨干净合并路径 */
  | 'fanout-clean'
  /** v3：git 输出全轨写同文件异内容——fan-in 试合并冲突注入路径 */
  | 'fanout-conflict'
  /** v3：冲突解决节点——解冲突标记、add、提交合并（现场直送的消费者侧） */
  | 'resolve-conflict'
  /** v3：fanout source 桩——file 输出写结构化 work_packages 清单（N 的来源） */
  | 'arch-plan'
  /** v5（ADR-010）：composer 桩——产单节点图制品（generalist 一杆到底基线形态） */
  | 'compose-single'
  /** v5：composer 桩——产四节点线性流图制品（requirement→architecture→coder@2.x→testing，契约随发行版 presets/，§8.33） */
  | 'compose-flow'
  /** v5：composer 桩——产不合法图制品（静态验证必拒——打回重写路径） */
  | 'compose-invalid'
  /** v5：composer 桩——首轮不合法、第二轮起单节点图（打回后重写通过路径） */
  | 'compose-invalid-first'
  /** ADR-010 决策 11：composer 桩——只写拒绝记录、不产图（规划拒绝出口） */
  | 'compose-reject'
  /** ADR-010 决策 11：composer 桩——写合法决策记录但不产图（可选输出缺席 = 契约失败路径） */
  | 'compose-no-graph'
  /** ADR-010 决策 12：composer 桩——首轮决策缺「交付充分性」维度，次轮起四维理由取 job 文本的上次失败行 */
  | 'compose-echo-job'
  /** v6（ux-loop）：视觉环稳态——传递面 git 生产者零自有提交（契约对照 run 起点的回归用例） */
  | 'ux-quiet'
  /** v6：视觉环沉淀轮——.dsh/skills/ 落一条技能并提交（经验执笔路径） */
  | 'ux-precip';

/** 行为串解析（v2/v3）：'red-first@2' = 红两轮再绿；'arch-plan@3' = 写 3 项工作包；其余原样透传 */
export function parseBehavior(raw: string): { mode: FakeMode; redRounds?: number; pkgCount?: number } {
  const m = /^red-first@(\d+)$/.exec(raw);
  if (m) return { mode: 'red-first', redRounds: Number(m[1]) };
  const a = /^arch-plan@(\d+)$/.exec(raw);
  if (a) return { mode: 'arch-plan', pkgCount: Number(a[1]) };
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
  outputs: Record<string, { channel: 'git' | 'file'; path?: string; multiple?: boolean }>;
  mode: FakeMode;
  /** red-first 红的轮数（默认 1）；red-always 恒红（测反馈预算耗尽路径，v2） */
  redRounds?: number;
  /** 被 verdict 路由指向的节点必填：verdict 类输出的名字（如 test-report） */
  verdictOutput?: string;
  /** fanout 实例轨身份（v3，ADR-008）：1 起；fanout-* 模式与 ORCH_* 注入的桩侧等价物 */
  slot?: number;
  fanoutTotal?: number;
  /** arch-plan 模式：work_packages 项数（fanout N 的桩侧来源） */
  pkgCount?: number;
  /** resolve-conflict 模式：现场之后的剩余待合并分支（完成全部合并，集成线才含全部轨） */
  mergeQueue?: string[];
  /** compose-echo-job：运行时组装的 job 文本（上次失败行的桩侧提取源，其余模式不注入） */
  jobText?: string;
  /** timeout 模式挂死秒数（默认远超墙钟，等运行时杀） */
  hangS?: number;
  /** ADR-038：本次派发实际使用的节点参数覆盖快照（supervisor 注入；桩原样写进产物，回归据此断言哪次 attempt 用了什么） */
  runtime?: RuntimeId;
  params?: { runtime?: RuntimeId; model?: string; effort?: string; budget?: number; time?: number };
  /** v1.5 协议上行行为（省略 = 黑盒节点，v1 语义） */
  plugin?: FakePluginPlan;
}
