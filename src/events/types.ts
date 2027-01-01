import type { RuntimeId } from '../nodespec/runtime.ts';
/**
 * 事件 schema（implementation §6.5 v1 草案）。
 * 字段保持文档原样；fold 需要的 node/attempt 通过 inst 关联推导，
 * 不在事件里冗余——状态是推导的（design §10.1）。
 */

export type EventKind = 'control' | 'observe';

export interface RunStartedEvent {
  type: 'run_started';
  run: string;
  graph: string;
  base: string;
  /** run 任务原文：resume 时 re-compose job 文本需要（M2 增补，implementation §6.5） */
  task?: string;
  /** 用户输入快照 commit（ADR-039）：项目 bare 仓对象，refs/run/<id>/input；旧日志无此字段。 */
  input?: string;
  /** run 以 --fake 启动（v5 T18.5）：resume/confirm 缺省跟随的依据；
   * 缺省（旧版本日志）= 身份未记录，CLI 按真跑处理并提示 */
  fake?: boolean;
  /** 初始运行时覆盖，仅显式选图时可用（ADR-041）。 */
  node_runtimes?: Record<string, RuntimeId>;
  /** run 发起的节点级模型覆盖（v6 ADR-016 修订二）：节点名 → <provider>/<型号> 复合 id；
   * 仅显式 --graph 的 run 可有值。只记发起时的覆盖——运行中的修订由 node_params_revised 叠加（ADR-038），
   * fold 推导有效参数，resume/confirm 从事件回放（CLI 不重传） */
  node_models?: Record<string, string>;
  /** run 发起的节点级思考深度覆盖（v6 ADR-016 修订）：节点名 → off|high|max（dsh reasoningEffort） */
  node_efforts?: Record<string, string>;
  /** run 发起的节点级 token 上限覆盖（v6 ADR-016）：节点名 → max_tokens（正整数） */
  node_budgets?: Record<string, number>;
  /** run 发起的节点级墙钟覆盖（v6 ADR-016 修订三）：节点名 → wall_clock_s（正整数秒） */
  node_times?: Record<string, number>;
  /** run 默认运行时（ADR-041），resume/confirm 回放。缺省（旧版本日志）= dsh */
  runtime?: RuntimeId;
}
export interface NodeReadyEvent {
  type: 'node_ready';
  node: string;
  inst: string;
  attempt: number;
  /** fanout 实例轨身份（v3，ADR-008）：1..N；非 fanout 节点缺省 */
  slot?: number;
}
export interface WorktreeAddedEvent {
  type: 'worktree_added';
  inst: string;
  path: string;
  branch: string;
}
export interface SpawnedEvent {
  type: 'spawned';
  model?: string;
  inst: string;
  pid: number;
  job_sha: string;
}
export interface ExitedEvent {
  type: 'exited';
  inst: string;
  code: number;
  wall_s: number;
  /** 节点代理协议归因（增强模式）：实现 id、最后 turn 的 reason（生产方词汇，原样透传）与可选宿主错误文本 */
  detail?: { impl?: string; reason?: string; message?: string };
}
export interface ContractCheckedEvent {
  type: 'contract_checked';
  inst: string;
  ok: boolean;
  missing: string[];
  /** verdict 类输出的结论（v2，ADR-007）：when 出口谓词与路由求值的推导源 */
  verdict?: 'green' | 'red';
}
export interface RegisteredEvent {
  type: 'registered';
  inst: string;
  commit: string;
  blobs: { p: string; sha: string }[];
}
export interface RoutedEvent {
  type: 'routed';
  from: string;
  to: string;
  on: string;
  with: string[];
}
export interface AttemptFailedEvent {
  type: 'attempt_failed';
  inst: string;
  /** budget-exhausted：内环预算耗尽（节点代理协议 reason=max-tokens 细化；design §10.5 独立失败种类） */
  kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted';
  retry: boolean;
  /** 失败详情原文（ADR-010 决策 12）：重试反馈的求值源；旧日志缺席 = 无反馈行 */
  detail?: string;
}
export interface RunTerminalEvent {
  type: 'run_terminal';
  /** aborted（v4，ADR-009 决策 4）= confirm --abort 显式放弃——主动放弃 ≠ 失败，无失败归因 */
  status: 'delivered' | 'failed' | 'aborted';
  mainline?: string;
  why: string;
}
/** 失败 run 续命（ADR-034）：`resume --retry` 对 failed run 追加一次尝试——
 * 清除终态、run 回 running，并按 inst/attempt 生成 ready 实例。一个事件原子完成
 * 「重开 + 派发」，避免两事件之间断电留下"终态已清、就绪未落"的悬置窗口。
 * by 是触发者词（v1 仅 user = CLI/Web 显式动作）；调度事实以随后的 ready 实例为准。 */
export interface RunReopenedEvent {
  type: 'run_reopened';
  by: 'user';
  inst: string;
  node: string;
  attempt: number;
  /** fanout 轨（ADR-008）；非 fanout 缺省 */
  slot?: number;
}
/** 人工门禁触发（v4，ADR-009 决策 3）：消费者派发时命中 interrupts——在跑自然收尾后 run 暂停；
 * 事件既存 = 该边 run 内已确认（一次性门禁），重臂后再次通过不再拦 */
export interface InterruptFiredEvent {
  type: 'interrupt_fired';
  edge: { from: string; to: string };
  /** 触发词原文（manual-confirm；env-changed 预留运行时永假，不产生本事件） */
  on: string;
}
/** 停止请求（2026-09-10，stop 语义）：supervisor 优雅关闭时自落——"为什么停"从猜测变为日志事实
 * （stop 命令与 Ctrl+C 同路径同受益）；纯记录，fold 不推导状态 */
export interface StopRequestedEvent {
  type: 'stop_requested';
  /** 触发信号（stop 命令 = SIGINT；库层无 rig 名时缺省——仅记录，不参与推导） */
  signal?: 'SIGINT' | 'SIGTERM';
}
/** 图修订（ADR-037）：无在途实例的安全边界切换当前执行图；历史版本永久不可变。
 * node_hashes / prev_node_hashes 决定旧成功结果能否复用；reopen=true 只用于 failed run 同时续命。 */
export interface GraphRevisedEvent {
  type: 'graph_revised';
  rev: number;
  parent: number;
  graph: string;
  /** graphs ref 内相对路径：r<rev>/graph.yml */
  path: string;
  by: 'user';
  source: string;
  node_hashes: Record<string, string>;
  prev_node_hashes: Record<string, string>;
  reopen?: true;
}
/** 节点参数修订（ADR-038）：模型/深度/token 上限/墙钟是派发事实，不是图结构——在途 attempt 不变，
 * 下一次派发用新参数；已成功节点不重跑。只记本次增量，有效值由 fold 按 run_started 初始覆盖叠加推导。
 * 增量值 null = 清除该节点该项覆盖（回到节点默认 / 全局基线）——预算与时限不是设过就回不去的单向门。
 * request_id 对应 run 级 mailbox 的请求（崩溃幂等键；无 mailbox 的 CLI 直写路径可缺省）；
 * source 记入口（web / revise / resume），by 是触发者词。 */
export interface NodeParamsRevisedEvent {
  type: 'node_params_revised';
  node_runtimes?: Record<string, RuntimeId | null>;
  node_models?: Record<string, string | null>;
  node_efforts?: Record<string, string | null>;
  node_budgets?: Record<string, number | null>;
  node_times?: Record<string, number | null>;
  request_id?: string;
  by: 'user';
  source?: 'web' | 'revise' | 'resume';
}
/** 图采纳（v5，ADR-010 决策 6）：compose 阶段的 graph 制品过静态验证后冻结为执行图——
 * 两段式各是冻结图，切换发生在段间；adopted 既存 = 后续节点/终态都以采纳图为执行对象 */
export interface GraphAdoptedEvent {
  type: 'graph_adopted';
  graph: string;
  /** 产出该图制品的 composer 登记实例 */
  inst: string;
  /** 图制品在登记树内的路径（<inst>/<basename>）——resume 重载采纳图的来源 */
  path: string;
}

export interface NodeHelloEvent {
  type: 'node_hello';
  inst: string;
  proto: number;
  impl: string;
  dsh?: string;
}
export interface NodeUsageEvent {
  type: 'node_usage';
  inst: string;
  turn: number;
  /** 协议透传的用量数字字典（口径由生产方定义，未知字段容忍） */
  tokens: Record<string, number>;
}
export interface NodeInjectedEvent {
  type: 'node_injected';
  inst: string;
  /** soft = 软线收尾注入（inject，轮次边界生效）；hard = 硬限优雅中止（cancel） */
  level: 'soft' | 'hard';
  /** 注入来源（加法字段，ADR-009 决策 10）：缺省/旧日志 = tokens；wall-clock = 墙钟软目标
   *  收尾，此时 used/max 单位为秒 */
  scope?: 'tokens' | 'wall-clock';
  used: number;
  max: number;
  /** 协议下行投递事实（§6.14 刀 A）：false = sendCommand 未送达（下行缺席/超时/黑盒降级）。
   *  旧日志无此字段按未知容忍——不伪称已投递也不武断判失败 */
  delivered?: boolean;
}
/** 执法缺口（§6.14 刀 A）：执法动作因平台能力缺席而未发生的审计事实（observe 纯审计，fold 无 case） */
export interface EnforcementGapEvent {
  type: 'enforcement_gap';
  inst: string;
  /** wallclock-kill = 墙钟超时组杀；graceful-close = 优雅关闭 terminate；orphan-convergence = resume 孤儿歼灭 */
  op: 'wallclock-kill' | 'graceful-close' | 'orphan-convergence';
  pid: number;
}
/** fan-in 试合并（v3，ADR-008）：消费者派发时依序合并 git 信道生产分支的观测事实 */
export interface MergeCheckedEvent {
  type: 'merge_checked';
  inst: string;
  /** 依序被合并（或待合并）的生产分支 */
  branches: string[];
  ok: boolean;
  /** 冲突的生产分支（ok=false 时存在） */
  conflictWith?: string;
}

export type Event =
  | RunStartedEvent
  | NodeReadyEvent
  | WorktreeAddedEvent
  | SpawnedEvent
  | ExitedEvent
  | ContractCheckedEvent
  | RegisteredEvent
  | RoutedEvent
  | AttemptFailedEvent
  | InterruptFiredEvent
  | StopRequestedEvent
  | GraphAdoptedEvent
  | GraphRevisedEvent
  | NodeParamsRevisedEvent
  | RunTerminalEvent
  | RunReopenedEvent
  | NodeHelloEvent
  | NodeUsageEvent
  | NodeInjectedEvent
  | EnforcementGapEvent
  | MergeCheckedEvent;

/**
 * 控制/观测分离（T0.5 实现级决定）：
 * control = 运行时决策（调度、路由、登记、终态判定）；
 * observe = 观测到的外部事实（进程/工作区/验证结果）。
 * fold 消费全部事件；kind 供 status 过滤与审计。
 */
export const EVENT_KIND: Record<Event['type'], EventKind> = {
  run_started: 'control',
  node_ready: 'control',
  routed: 'control',
  interrupt_fired: 'control',
  stop_requested: 'control',
  graph_adopted: 'control',
  graph_revised: 'control',
  node_params_revised: 'control',
  registered: 'control',
  attempt_failed: 'control',
  run_terminal: 'control',
  run_reopened: 'control',
  worktree_added: 'observe',
  spawned: 'observe',
  exited: 'observe',
  contract_checked: 'observe',
  node_hello: 'observe',
  node_usage: 'observe',
  node_injected: 'observe',
  enforcement_gap: 'observe',
  merge_checked: 'observe',
};

/** JSONL 行：事件负载 + 信封字段（seq 单调递增、t ISO 时间戳） */
export type Envelope = Event & { seq: number; t: string };
