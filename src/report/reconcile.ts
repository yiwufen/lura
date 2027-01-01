/**
 * 读面 reconcile 层（ADR-019 / implementation §6.13）：fold 推导态 + 日志外存活事实 → 呈现态。
 * 「supervisor 死了」进不了事件日志（死者不能自记）——存活恒是日志外事实，join 收口在此单点。
 * 纯读零写：不落文件、零新事件、零持久字段。机制侧（scheduler/resume/gc/verdicts 与 server
 * 内部判定）禁消费本模块——呈现词与探活事实不得渗入调度决策（CQRS 读模型不回流写侧）。
 */
import { basename, join } from 'node:path';
import { involvedRuntimes, type RuntimeId } from '../nodespec/runtime-id.ts';
import type { Envelope } from '../events/types.ts';
import { runGraphNodeNames } from './verdicts.ts';
import { fold, type FoldState, type InstState, type InstParams, type NodeParamSet, type ParamRevisionState } from '../events/fold.ts';
import { EventLog } from '../events/log.ts';
import { readRunLock } from '../scheduler/runlock.ts';
import { reopenTargets } from '../scheduler/reopen.ts';
import { currentRevision, instanceRevision, relevantGates, revisionHashes } from '../scheduler/revision.ts';
import { probeGroup, probePid, type GroupVerdict } from '../scheduler/process.ts';
import { type InstPhaseWord, type RunStatusWord } from './vocabulary.ts';

export type SupervisorVerdict = 'alive' | 'dead' | 'unknown';

/** 探针接口（注入点：生产 localLiveness / 测试桩各接线）；组探活三态——能力缺席/证不出按 unknown 不误标 */
export interface Liveness {
  supervisorAlive(root: string, runId: string): SupervisorVerdict;
  groupsAlive(pids: number[]): Record<number, GroupVerdict>;
}

/** 存活事实快照：编排层一次采样所得；reconcile 只收快照不碰探针 */
export interface LivenessSnapshot {
  supervisor: SupervisorVerdict;
  groups: Record<number, GroupVerdict>;
}

export interface InstView {
  inst: string;
  node: string;
  attempt: number;
  /** 实例所属图修订；旧日志缺省 r1 */
  rev: number;
  slot?: number;
  phase: InstPhaseWord;
  worktree?: { path: string; branch: string };
  enhancedBy?: string;
  usage?: { turn: number; tokens: Record<string, number> };
  failedKind?: InstState['failedKind'];
  exitReason?: string;
  /** 本实例派发时实际使用的节点参数覆盖（ADR-038，spawned 推导）；无覆盖 = 缺席 */
  params?: InstParams;
  runtime?: RuntimeId;
  model?: string;
}

/** 呈现态唯一形态：CLI status 两分支与 web 列表/详情全部消费此输出（词表闭集词） */
export interface RunView {
  runId: string;
  graph: string;
  /** 当前执行图修订；旧日志缺省 r1 */
  graphRev: number;
  /** 显式修订历史，不含 run_started / graph_adopted 隐含的 r1 */
  revisions: { rev: number; parent: number; graph: string; path: string; by: 'user'; source: string; seq: number; reopen?: true }[];
  /** 当前有效节点参数（ADR-038）：run_started 初始覆盖 ∘ node_params_revised 增量（fold 推导，不持久化） */
  nodeParams: NodeParamSet;
  /** 参数修订历史（node_params_revised 推导，ADR-038） */
  paramRevisions: ParamRevisionState[];
  status: RunStatusWord;
  awaitingGate: boolean;
  /** 失败 run 可续命（ADR-034）：failed 终态且有可追加尝试的目标——与 resume --retry 同一目标选择（reopen.ts） */
  reopenable: boolean;
  done: number;
  total: number;
  /** 真孤儿（fold running ∧ 组确死），inst id 列表——count = length */
  orphans: string[];
  task?: string;
  /** run 级运行时（ADR-032）：新日志必有；旧日志缺席 = dsh（fold 约定），读面呈现时补缺省 */
  runtime: RuntimeId;
  runtimes: RuntimeId[];
  insts: InstView[];
  /** 最近事件时刻（ms epoch；侧栏相对时间） */
  updatedAt?: number;
}

/**
 * 三态判定阶梯纯核（ADR-019 决策 2，ADR-020 决策 4 修订；可测）：
 * 1. 无锁 → dead（不在执行）；2. pid 亡 → dead（崩溃遗留）；3. 其余 → alive。
 * ADR-019 的「/proc starttime vs acquiredAt 外部对账」随刀 C 消 /proc 撤销——锁内
 * startMs（supervisor 起始时刻，runlock 写入）为审计事实；pid 复用窗口全平台接受，
 * 误判方向仍是被写侧 runlock 保守拒绝兜底的「假 running」（ADR-019 误判方向闭环不破）。
 */
export function judgeSupervisor(
  lock: { pid: number; acquiredAt: string; startMs?: number } | null,
  probe: { exists: boolean },
): SupervisorVerdict {
  if (lock === null) return 'dead';
  if (!probe.exists) return 'dead';
  return 'alive';
}

/** 生产探针：依赖仅 scheduler（process/runlock）——零 web 依赖，无 report→web 层次倒置 */
export const localLiveness: Liveness = {
  supervisorAlive(root, runId) {
    const lock = readRunLock(root, runId);
    if (lock === null) return 'dead';
    return judgeSupervisor(lock, { exists: probePid(lock.pid) });
  },
  groupsAlive(pids) {
    const out: Record<number, GroupVerdict> = {};
    for (const p of pids) out[p] = probeGroup(p);
    return out;
  },
};

/** 组探活目标集合：fold 相位 running 且有 pid 的实例（pid 集来自日志——组探活故为编排第三步） */
export function groupPidsOf(state: FoldState): number[] {
  const rev = currentRevision(state);
  return [...state.insts.values()]
    .filter((s) => s.phase === 'running' && s.spawnPid !== undefined && instanceRevision(s) === rev)
    .map((s) => s.spawnPid!);
}

/** 已派发历史按事件顺序；仅在非终态或缺少派发历史时补当前图。 */
export function runRuntimes(state: FoldState, events?: readonly Envelope[], currentNodes?: readonly string[]): RuntimeId[] {
  const runtime = state.run?.runtime ?? 'dsh';
  const history = new Set<RuntimeId>();
  const dispatches = events === undefined
    ? state.insts.values()
    : events.flatMap(event => event.type === 'spawned' ? [state.insts.get(event.inst)] : []);
  for (const inst of dispatches) if (inst?.runtime !== undefined) history.add(inst.runtime);
  if (state.terminal !== null && history.size > 0) return [...history];
  const names = currentNodes ?? Object.keys(revisionHashes(state, currentRevision(state)) ?? {});
  if (names.length > 0) {
    for (const id of involvedRuntimes({ nodes: names.map(name => ({ name })) }, runtime, state.nodeParams)) history.add(id);
  }
  return history.size > 0 ? [...history] : [runtime];
}

/**
 * 纯函数推导：终态 > 门禁驻留 interrupted > 探活三态；实例相位对账（running ∧ 组确死 → orphan；
 * unknown 不标——「证不出死不标 orphan」，§6.14，fold 相位是事件事实非探活断言）。
 * 吸收态（succeeded/failed/终态）不因探活改写——持久事实优先（顺序契约的合并侧）。
 */
export function reconcile(
  state: FoldState, facts: LivenessSnapshot, events?: readonly Envelope[], currentNodes?: readonly string[],
): RunView {
  const rev = currentRevision(state);
  const awaitingGate =
    relevantGates(state, revisionHashes(state, rev)).length > 0 &&
    state.terminal === null &&
    ![...state.insts.values()].some((s) => s.phase === 'running' && instanceRevision(s) === rev);
  let status: RunStatusWord;
  if (state.terminal !== null) status = state.terminal.status;
  else if (awaitingGate) status = 'interrupted';
  else if (facts.supervisor === 'alive') status = 'running';
  else if (facts.supervisor === 'dead') status = 'stopped';
  else status = 'stopped-unknown';

  const insts: InstView[] = [...state.insts.entries()].map(([inst, s]) => {
    let phase: InstPhaseWord = s.phase; // fold InstPhase ⊆ INST_WORDS（除 orphan 由下面对账产生）
    if (phase === 'running' && instanceRevision(s) === rev && s.spawnPid !== undefined && facts.groups[s.spawnPid] === 'dead') {
      phase = 'orphan';
    }
    return {
      inst,
      node: s.node,
      attempt: s.attempt,
      rev: instanceRevision(s),
      ...(s.slot !== undefined ? { slot: s.slot } : {}),
      phase,
      ...(s.worktree !== undefined ? { worktree: s.worktree } : {}),
      ...(s.enhancedBy !== undefined ? { enhancedBy: s.enhancedBy } : {}),
      ...(s.usage !== undefined ? { usage: s.usage } : {}),
      ...(s.failedKind !== undefined ? { failedKind: s.failedKind } : {}),
      ...(s.exitReason !== undefined ? { exitReason: s.exitReason } : {}),
      ...(s.params !== undefined ? { params: s.params } : {}),
      ...(s.runtime !== undefined ? { runtime: s.runtime } : {}),
      ...(s.model !== undefined ? { model: s.model } : {}),
    };
  });

  return {
    runId: state.run?.id ?? '',
    graph: state.run?.graph ?? '?',
    graphRev: rev,
    revisions: state.graphRevisions ?? [],
    nodeParams: state.nodeParams,
    paramRevisions: state.paramRevisions,
    status,
    awaitingGate,
    reopenable: state.terminal?.status === 'failed' && reopenTargets(state).length > 0,
    done: insts.filter((i) => i.phase === 'succeeded' || i.phase === 'failed').length,
    total: insts.length,
    orphans: insts.filter((i) => i.phase === 'orphan' && i.rev === rev).map((i) => i.inst),
    ...(state.run?.task !== undefined ? { task: state.run.task } : {}),
    runtime: state.run?.runtime ?? 'dsh',
    runtimes: runRuntimes(state, events, currentNodes),
    insts,
  };
}

/**
 * 一次性读取编排（CLI / web 列表共用）：采样顺序契约内化于此（ADR-019 决策 3）——
 * supervisor 探活先于日志读取、终态在合并侧覆盖探活（无结局性误报：复活/终结落在探活与读取
 * 之间时，前者残余仅对探活时刻为真的瞬态过时、后者被终态修正）；组探活第三步（pid 集来自
 * 日志，其误向只产生自纠瞬态）。root 缺失 = 无可探事实，按不在执行呈现（与收口前同形）。
 */
export async function runView(input: { eventsFile: string; root?: string; home?: string; live?: Liveness }): Promise<RunView> {
  const live = input.live ?? localLiveness;
  const runId = basename(input.eventsFile).replace(/\.jsonl$/, '');
  const supervisor = input.root !== undefined ? live.supervisorAlive(input.root, runId) : 'dead';
  const events = new EventLog(input.eventsFile).readAll();
  const state = fold(events);
  const facts = { supervisor, groups: live.groupsAlive(groupPidsOf(state)) };
  const currentNodes = input.home && input.root
    ? await runGraphNodeNames({ repoDir: join(input.root, 'repo.git'), runId, events, home: input.home }, state)
    : undefined;
  const view = reconcile(state, facts, events, currentNodes);
  const last = events.at(-1);
  if (last !== undefined) {
    const t = new Date(last.t).getTime();
    if (!Number.isNaN(t)) view.updatedAt = t;
  }
  return view;
}
