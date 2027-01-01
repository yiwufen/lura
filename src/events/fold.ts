import { effectiveNodeRuntime, parseRuntimeId, type RuntimeId } from '../nodespec/runtime-id.ts';
import type { Envelope } from './types.ts';

/** design §10.2 状态机的推导相位；cancelled 留给 M2+ 的 run 级取消事件 */
export type InstPhase = 'ready' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface InstState {
  node: string;
  attempt: number;
  /** 实例所属图修订（ADR-037）；旧日志与手工夹具缺省 = r1 */
  rev?: number;
  /** fanout 实例轨（v3，ADR-008）：node_ready 推导；非 fanout 节点 undefined */
  slot?: number;
  phase: InstPhase;
  /** node_ready 的 seq：fanout 轨重臂判定（路由触发是否晚于该轨上次就绪） */
  readySeq: number;
  /** registered 的 seq：mainline 集成线候选排序（v3） */
  regSeq?: number;
  /** 进程退出码：undefined 且 phase=running ⇒ 孤儿 attempt */
  exitedCode?: number;
  /** spawned 的 pid：读路径孤儿甄别用（进程组存活探测），fold 自身不消费 */
  spawnPid?: number;
  worktree?: { path: string; branch: string };
  /** 节点代理协议（v1.5）：实现 id（node_hello 推导）与最后已知累计用量（node_usage 推导） */
  enhancedBy?: string;
  usage?: { turn: number; tokens: Record<string, number> };
  /** 退出归因细节（exited.detail 推导） */
  exitReason?: string;
  /** 本 attempt 的失败种类与时刻（attempt_failed 推导，v4 重试退避的求值源） */
  failedKind?: 'crash' | 'timeout' | 'contract' | 'budget-exhausted';
  failedAt?: string;
  /** 失败详情原文（attempt_failed.detail 推导，ADR-010 决策 12 重试反馈的求值源） */
  failedDetail?: string;
  /** 人工续命创建的 ready 实例（run_reopened 推导，ADR-034）：首个尝试不继承自动重试退避 */
  reopened?: boolean;
  /** 本实例的验证结论（contract_checked 推导，ADR-037）：旧修订的全局 verdict 不污染当前修订 */
  verdict?: 'green' | 'red';
  /** 本实例派发时实际使用的节点参数覆盖（spawned 推导，ADR-038）：修订不打断在途实例，
   *  读面据此回答「这次尝试用的什么」；无覆盖 = undefined */
  params?: InstParams;
  runtime?: RuntimeId;
  model?: string;
}

/** 节点级参数覆盖集（ADR-038 / ADR-041）：键 = 节点名，fanout 节点对全部轨生效 */
export interface NodeParamSet {
  nodeRuntimes?: Record<string, RuntimeId>;
  nodeModels?: Record<string, string>;
  nodeEfforts?: Record<string, string>;
  nodeBudgets?: Record<string, number>;
  nodeTimes?: Record<string, number>;
}

/** 修订增量（事件 / 请求形态，ADR-038）：值可为 null = 清除该节点该项覆盖（回到节点默认 / 全局基线） */
export interface NodeParamDelta {
  nodeRuntimes?: Record<string, RuntimeId | null>;
  nodeModels?: Record<string, string | null>;
  nodeEfforts?: Record<string, string | null>;
  nodeBudgets?: Record<string, number | null>;
  nodeTimes?: Record<string, number | null>;
}

/** 实例当次派发的覆盖快照：只记有值的项 */
export interface InstParams {
  runtime?: RuntimeId;
  model?: string;
  effort?: string;
  budget?: number;
  time?: number;
}

/** 参数修订历史（node_params_revised 推导，ADR-038）：只记本次增量（含 null = 清除） */
export interface ParamRevisionState extends NodeParamDelta {
  seq: number;
  requestId?: string;
  source?: string;
}

export function emptyNodeParams(): NodeParamSet {
  return {};
}

/** 有效参数 = 初始覆盖 ∘ 按序叠加的修订增量；返回新对象，不改入参。增量里的 null 删键（清除覆盖）；
 *  清空的表整表省略（规范形态：无覆盖 = 键缺席，与 run_started 不带覆盖同形） */
export function mergeNodeParams(base: NodeParamSet, delta: NodeParamDelta): NodeParamSet {
  const merge = <T>(b: Record<string, T> | undefined, d: Record<string, T | null> | undefined): Record<string, T> | undefined => {
    if (b === undefined && d === undefined) return undefined;
    const out: Record<string, T> = { ...b };
    for (const [k, v] of Object.entries(d ?? {})) {
      if (v === null) delete out[k];
      else out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const nodeRuntimes = merge(base.nodeRuntimes, delta.nodeRuntimes);
  const nodeModels = merge(base.nodeModels, delta.nodeModels);
  const nodeEfforts = merge(base.nodeEfforts, delta.nodeEfforts);
  const nodeBudgets = merge(base.nodeBudgets, delta.nodeBudgets);
  const nodeTimes = merge(base.nodeTimes, delta.nodeTimes);
  return {
    ...(nodeRuntimes !== undefined ? { nodeRuntimes } : {}),
    ...(nodeModels !== undefined ? { nodeModels } : {}),
    ...(nodeEfforts !== undefined ? { nodeEfforts } : {}),
    ...(nodeBudgets !== undefined ? { nodeBudgets } : {}),
    ...(nodeTimes !== undefined ? { nodeTimes } : {}),
  };
}

/** 某节点在给定有效参数下的覆盖快照；无覆盖返回 undefined */
export function instParamsOf(params: NodeParamSet, node: string): InstParams | undefined {
  const out: InstParams = {};
  const r = params.nodeRuntimes?.[node];
  if (r !== undefined) out.runtime = r;
  const m = params.nodeModels?.[node];
  if (m !== undefined) out.model = m;
  const e = params.nodeEfforts?.[node];
  if (e !== undefined) out.effort = e;
  const b = params.nodeBudgets?.[node];
  if (b !== undefined) out.budget = b;
  const t = params.nodeTimes?.[node];
  if (t !== undefined) out.time = t;
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface Registration {
  run: string;
  node: string;
  attempt: number;
  commit: string;
  blobs: { p: string; sha: string }[];
}

/** 节点级推导事实：就绪判定与重试额度的依据（implementation §6.9 seq 比较规则） */
export interface NodeFact {
  /** 最近 node_ready 的 seq；routed{to} 重置为 0——goto 节点重新 eligible */
  lastReadySeq: number;
  /** 最近 registered 的 seq：该节点最新产出对下游可见的时刻 */
  lastRegSeq: number;
  /** 派发过的尝试数（node_ready 计数，含初次） */
  attempts: number;
  /** 最新交付 verdict（contract_checked 推导，v2 ADR-007）：when 出口谓词求值源 */
  verdict?: 'green' | 'red';
}

/** ADR-037 图修订事实：由 graph_revised 推导，不持久化。 */
export interface GraphRevisionState {
  rev: number;
  parent: number;
  graph: string;
  path: string;
  by: 'user';
  source: string;
  nodeHashes: Record<string, string>;
  prevNodeHashes: Record<string, string>;
  seq: number;
  reopen?: true;
}

export interface FoldState {
  run: {
    id: string;
    status: 'running' | 'delivered' | 'failed' | 'aborted';
    graph: string;
    base: string;
    task?: string;
    /** 用户输入快照 commit（run_started 推导，ADR-039）；resume/retry 从事件回放。 */
    input?: string;
    /** run 以 --fake 启动（run_started 推导，v5 T18.5）：resume/confirm 缺省跟随的依据；
     * undefined = 旧版本日志未记录，按真跑处理 */
    fake?: boolean;
    /** 初始运行时覆盖，仅显式选图时可用（ADR-041）。 */
    nodeRuntimes?: Record<string, RuntimeId>;
    /** run 发起的节点级模型覆盖（ADR-016 修订）：节点名 → 具体型号 id；
     * resume/confirm 回放的依据，undefined = 无覆盖（含旧版本日志） */
    nodeModels?: Record<string, string>;
    /** run 发起的节点级思考深度覆盖（ADR-016 修订）：节点名 → off|high|max */
    nodeEfforts?: Record<string, string>;
    /** run 发起的节点级 token 上限覆盖（ADR-016）：节点名 → max_tokens */
    nodeBudgets?: Record<string, number>;
    /** run 发起的节点级墙钟覆盖（ADR-016 修订三）：节点名 → wall_clock_s（秒） */
    nodeTimes?: Record<string, number>;
    /** 节点运行时（ADR-032 / ADR-040）：dsh | codex | agy；缺省（旧版本日志）= dsh */
    runtime?: RuntimeId;
  } | null;
  insts: Map<string, InstState>;
  /** spawned 但无 exited：重放时按未完成 attempt 处理（design §10.6） */
  orphans: string[];
  /** 以 (run, node, slot, attempt) 为键（v3 扩 slot）；重复登记幂等跳过 */
  registrations: Map<string, Registration>;
  routes: { from: string; to: string; on: string; with: string[]; seq: number }[];
  /** 已触发的人工门禁（v4，ADR-009）：既存 = 该边 run 内已确认（一次性门禁），fold 推导 awaiting */
  gates: { from: string; to: string; on: string; seq: number }[];
  /** 已采纳的执行图（v5，ADR-010 决策 6）：graph_adopted 推导——run 图身份随之切换，
   * resume 按 path 从 run 登记树重载采纳图（现场构图无内置名可回查） */
  adopted: { graph: string; inst: string; path: string } | null;
  nodeFacts: Map<string, NodeFact>;
  terminal: { status: 'delivered' | 'failed' | 'aborted'; mainline?: string; why: string } | null;
  /** 当前图修订号（ADR-037）；旧日志与手工夹具缺省按 r1 解释 */
  graphRev?: number;
  /** 显式修订历史；r1 由 run_started / graph_adopted 隐式表达 */
  graphRevisions?: GraphRevisionState[];
  /** 与 routes 同下标的修订号侧表；旧日志全部按 r1 */
  routeRevs?: number[];
  /** 与 gates 同下标的修订号侧表；旧日志全部按 r1 */
  gateRevs?: number[];
  /** 当前有效节点参数（ADR-038）：run_started 初始覆盖 ∘ node_params_revised 增量，fold 推导不持久化 */
  nodeParams: NodeParamSet;
  /** 参数修订历史（node_params_revised 推导） */
  paramRevisions: ParamRevisionState[];
}

function regKey(run: string, node: string, slot: number | undefined, attempt: number): string {
  return `${run}/${node}#${slot ?? 0}.${attempt}`;
}

/** 纯函数 fold：事件日志 → 调度推导态。无时钟、无随机，重放确定。 */
export function fold(events: Envelope[]): FoldState {
  const state: FoldState = {
    run: null,
    insts: new Map(),
    orphans: [],
    registrations: new Map(),
    routes: [],
    gates: [],
    adopted: null,
    nodeFacts: new Map(),
    terminal: null,
    graphRev: 1,
    graphRevisions: [],
    routeRevs: [],
    gateRevs: [],
    nodeParams: emptyNodeParams(),
    paramRevisions: [],
  };
  const facts = (node: string): NodeFact => {
    let f = state.nodeFacts.get(node);
    if (!f) {
      f = { lastReadySeq: 0, lastRegSeq: 0, attempts: 0 };
      state.nodeFacts.set(node, f);
    }
    return f;
  };
  const revNow = (): number => state.graphRev ?? 1;

  for (const ev of events) {
    const inst = 'inst' in ev && typeof ev.inst === 'string' ? state.insts.get(ev.inst) : undefined;
    switch (ev.type) {
      case 'run_started':
        state.run = {
          id: ev.run,
          status: 'running',
          graph: ev.graph,
          base: ev.base,
          task: ev.task,
          ...(ev.input !== undefined ? { input: ev.input } : {}),
          fake: ev.fake,
          ...(ev.node_runtimes !== undefined ? { nodeRuntimes: ev.node_runtimes } : {}),
          ...(ev.node_models !== undefined ? { nodeModels: ev.node_models } : {}),
          ...(ev.node_efforts !== undefined ? { nodeEfforts: ev.node_efforts } : {}),
          ...(ev.node_budgets !== undefined ? { nodeBudgets: ev.node_budgets } : {}),
          ...(ev.node_times !== undefined ? { nodeTimes: ev.node_times } : {}),
          ...(ev.runtime !== undefined ? { runtime: parseRuntimeId(ev.runtime) } : {}),
        };
        state.nodeParams = mergeNodeParams(state.nodeParams, {
          ...(ev.node_runtimes !== undefined ? { nodeRuntimes: ev.node_runtimes } : {}),
          ...(ev.node_models !== undefined ? { nodeModels: ev.node_models } : {}),
          ...(ev.node_efforts !== undefined ? { nodeEfforts: ev.node_efforts } : {}),
          ...(ev.node_budgets !== undefined ? { nodeBudgets: ev.node_budgets } : {}),
          ...(ev.node_times !== undefined ? { nodeTimes: ev.node_times } : {}),
        });
        break;
      case 'node_ready':
        state.insts.set(ev.inst, {
          node: ev.node,
          attempt: ev.attempt,
          rev: revNow(),
          phase: 'ready',
          readySeq: ev.seq,
          ...(ev.slot !== undefined ? { slot: ev.slot } : {}),
        });
        facts(ev.node).lastReadySeq = ev.seq;
        facts(ev.node).attempts += 1;
        break;
      case 'worktree_added':
        if (inst) inst.worktree = { path: ev.path, branch: ev.branch };
        break;
      case 'spawned':
        if (inst) {
          inst.phase = 'running';
          inst.spawnPid = ev.pid;
          // 派发事实（ADR-038）：此刻的有效覆盖即该 attempt 实际使用的参数；修订不回写在途实例
          inst.params = instParamsOf(state.nodeParams, inst.node);
          inst.runtime = effectiveNodeRuntime(state.run?.runtime, state.nodeParams, inst.node);
          inst.model = ev.model ?? inst.params?.model;
        }
        break;
      case 'exited':
        if (inst) {
          inst.exitedCode = ev.code;
          if (ev.detail?.reason !== undefined) inst.exitReason = ev.detail.reason;
        }
        break;
      case 'contract_checked':
        // 观测事实：终态判定由 registered / attempt_failed 控制；verdict 同时落到实例，
        // 使当前修订的出口求值不会读到旧定义留下的全局 verdict。
        if (ev.verdict !== undefined) {
          if (inst) inst.verdict = ev.verdict;
          if (inst) facts(inst.node).verdict = ev.verdict;
        }
        break;
      case 'node_hello':
        if (inst && ev.impl) inst.enhancedBy = ev.impl;
        break;
      case 'node_usage':
        if (inst) inst.usage = { turn: ev.turn, tokens: ev.tokens };
        break;
      case 'registered':
        if (inst && state.run) {
          const key = regKey(state.run.id, inst.node, inst.slot, inst.attempt);
          if (!state.registrations.has(key)) {
            state.registrations.set(key, {
              run: state.run.id,
              node: inst.node,
              attempt: inst.attempt,
              commit: ev.commit,
              blobs: ev.blobs,
            });
          }
          inst.phase = 'succeeded';
          inst.regSeq = ev.seq;
          facts(inst.node).lastRegSeq = ev.seq;
        }
        break;
      case 'routed':
        state.routes.push({ from: ev.from, to: ev.to, on: ev.on, with: ev.with, seq: ev.seq });
        state.routeRevs!.push(revNow());
        // verdict 回路由不是失败：goto 节点的尝试标记清零，输入满足即重新派发（design §10.4）
        facts(ev.to).lastReadySeq = 0;
        break;
      case 'attempt_failed':
        if (inst) {
          inst.phase = 'failed';
          inst.failedKind = ev.kind;
          inst.failedAt = ev.t;
          if (ev.detail !== undefined) inst.failedDetail = ev.detail;
        }
        break;
      case 'interrupt_fired':
        state.gates.push({ from: ev.edge.from, to: ev.edge.to, on: ev.on, seq: ev.seq });
        state.gateRevs!.push(revNow());
        break;
      case 'graph_adopted':
        if (state.run) state.run.graph = ev.graph;
        state.adopted = { graph: ev.graph, inst: ev.inst, path: ev.path };
        break;
      case 'graph_revised': {
        if (state.run) state.run.graph = ev.graph;
        state.graphRev = ev.rev;
        state.graphRevisions!.push({
          rev: ev.rev,
          parent: ev.parent,
          graph: ev.graph,
          path: ev.path,
          by: ev.by,
          source: ev.source,
          nodeHashes: { ...ev.node_hashes },
          prevNodeHashes: { ...ev.prev_node_hashes },
          seq: ev.seq,
          ...(ev.reopen !== undefined ? { reopen: ev.reopen } : {}),
        });
        if (ev.reopen === true) {
          if (state.run) state.run.status = 'running';
          state.terminal = null;
        }
        break;
      }
      case 'node_params_revised': {
        // ADR-038：参数是派发事实——只叠加有效覆盖与修订历史，不碰图修订、终态与任何实例
        const delta: NodeParamDelta = {
          ...(ev.node_runtimes !== undefined ? { nodeRuntimes: ev.node_runtimes } : {}),
          ...(ev.node_models !== undefined ? { nodeModels: ev.node_models } : {}),
          ...(ev.node_efforts !== undefined ? { nodeEfforts: ev.node_efforts } : {}),
          ...(ev.node_budgets !== undefined ? { nodeBudgets: ev.node_budgets } : {}),
          ...(ev.node_times !== undefined ? { nodeTimes: ev.node_times } : {}),
        };
        state.nodeParams = mergeNodeParams(state.nodeParams, delta);
        state.paramRevisions.push({
          ...delta,
          seq: ev.seq,
          ...(ev.request_id !== undefined ? { requestId: ev.request_id } : {}),
          ...(ev.source !== undefined ? { source: ev.source } : {}),
        });
        break;
      }
      case 'run_reopened':
        // ADR-034：失败 run 续命——终态不是永久吸收，显式重开后按 node_ready 同语义派发。
        // 一个事件同时完成"清终态 + 建就绪实例"，避免两事件之间断电留下悬置窗口。
        if (state.run) state.run.status = 'running';
        state.terminal = null;
        state.insts.set(ev.inst, {
          node: ev.node,
          attempt: ev.attempt,
          rev: revNow(),
          phase: 'ready',
          readySeq: ev.seq,
          reopened: true,
          ...(ev.slot !== undefined ? { slot: ev.slot } : {}),
        });
        facts(ev.node).lastReadySeq = ev.seq;
        facts(ev.node).attempts += 1;
        break;
      case 'run_terminal':
        if (state.run) state.run.status = ev.status;
        state.terminal = { status: ev.status, mainline: ev.mainline, why: ev.why };
        break;
      default:
        // 未知事件类型：向前兼容，忽略
        break;
    }
  }

  state.orphans = [...state.insts.entries()]
    .filter(([, s]) => s.phase === 'running' && s.exitedCode === undefined)
    .map(([inst]) => inst);
  return state;
}
