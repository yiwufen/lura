import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cpus, totalmem } from 'node:os';
import { parse as parseYaml } from 'yaml';
import type { FrozenGraph, FrozenGraphNode } from '../graph/loader.ts';
import { loadGraph, resolveInputs } from '../graph/loader.ts';
import { graphNodeHashes } from '../graph/revision.ts';
import { decisionForm, decisionProblems, parseDecision } from '../graph/decision.ts';
import { graphCatalog } from '../graph/resolve.ts';
import type { Registry } from '../nodespec/registry.ts';
import { manifestDrift } from '../nodespec/manifest.ts';
import type { OutputConvention } from '../nodespec/schema.ts';
import type { FailureRouteDecl } from '../graph/schema.ts';
import { fold, instParamsOf, type FoldState, type InstState } from '../events/fold.ts';
import { validateNodeParamDelta, checkRuntimeTarget, describeParamDelta, drainParamRequests } from './params.ts';
import { EventLog } from '../events/log.ts';
import { packageRoot } from '../pkgroot.ts';
import { addWorktree, removeWorktree } from '../repo/worktree.ts';
import { git, gitOk } from '../repo/git.ts';
import { artifactsRef, instBranch, mainlineBranch, revParse } from '../repo/refs.ts';
import { archiveGraphVersion } from '../repo/graphs.ts';
import { mergeBranches } from '../repo/merge.ts';
import { materialize } from '../repo/artifacts/materialize.ts';
import { registerArtifacts } from '../repo/artifacts/registry.ts';
import { launchNode, type Launched, type NodeExecutable } from './process.ts';
import type { SpawnResult } from './process.ts';
import { agentCtrlPath } from '../ipc.ts';
import { NodeEventTail, pluginTurnText, refineFailureKind } from './nodeevents.ts';
import { BudgetGuard, budgetTokens, sendCommand, wallClockWrapupText } from './budget.ts';
import { resolveNodeBudget } from '../budget-policy.ts';
import {
  conflictBlocked,
  conflictOverride,
  conflictRouteFor,
  escalationRoute,
  exitHolds,
  isAbandoned,
  routeFiredCount,
  verdictCarrierOf,
  verdictOutputOf,
  verdictRouteOf,
} from './routing.ts';
import { effectiveNodeRuntime, parseRuntimeId, getRuntime, resolveRuntimeModel, type RuntimeId } from '../nodespec/runtime.ts';
import {
  currentRevision,
  instanceCompatible,
  instanceRevision,
  nextAttempt,
  relevantGates,
  relevantRoutes,
  reusableSuccess,
  revisionRelevant,
} from './revision.ts';
import { validateContract } from '../contract/validate.ts';
import { composeJob, rosterEntries, type JobInput } from '../job/compose.ts';
import type { FakePlan, FakePluginPlan } from '../fake/plan.ts';
import { parseBehavior } from '../fake/plan.ts';
import { defaultHome } from '../repo/project.ts';
import { loadRegistry } from '../nodespec/registry.ts';
import { readTaskInput } from '../repo/task-input.ts';
import { isNativeImage, INPUT_DIR, MAX_ATTACHMENT_BYTES } from '../task-input/contract.ts';
import { catalogEntryOf } from '../nodespec/dshmodels.ts';

/**
 * 派发循环（roadmap T2.2，design §10.3）——运行时的心脏。
 * 每轮从磁盘全量重放 fold（日志小、确定性，崩溃恢复零额外机制）；
 * 就绪判定 = seq 比较规则（implementation §6.9）；失败处置 = 查表路由，零智能（design §10.5）。
 */

// FAKE 桩与运行时同形态：src 态跑 .ts，dist 态（npm 发布物）跑 .js——字面量 .ts 在
// 安装形态下指向不存在的文件，spawn exit=1（v0.1.1 前夜发现，测试探不到 dist 形态）。
// bundle 后模块布局坍缩（一切皆 dist/cli.js），按包根 + 当前形态解析（pkgroot.ts）
const FAKE_SCRIPT = import.meta.filename.endsWith('.ts')
  ? join(packageRoot(), 'src', 'fake', 'node.ts')
  : join(packageRoot(), 'dist', 'fake', 'node.js');

export interface RunGraphOptions {
  root: string;
  repoDir: string;
  base: string | null;
  graph: FrozenGraph;
  /** 显式起始图原文（ADR-037）：新 run 在 run_started 前归档为 r1 */
  graphText?: string;
  graphSource?: string;
  task: string;
  /** 新 run 的用户输入快照 commit（ADR-039）；续跑只认 run_started，不接受替换。 */
  input?: string;
  jobs?: number;
  runId?: string;
  fake?: { behaviors?: Record<string, string>; plugins?: Record<string, FakePluginPlan> } | null;
  /** 真节点解析 dsh 资产与节点 patch 的根（fake 路径不消费） */
  home?: string;
  /** 用户层 preset 目录（--presets）；未传 registry 时据此装注册表（ADR-036 分层：随包 + 用户目录） */
  presetsDir?: string;
  /** 强制黑盒（v1.5）：禁用 orchestra-node 增强探测——降级演示与对照用 */
  noPlugin?: boolean;
  /** preset 注册表（v5，ADR-010）：compose 阶段图制品采纳（同 loader 静态验证）与
   * composer job 的 Node Spec 清单注入用；非 compose 图可缺省 */
  registry?: Registry;
  /** run 级预算 tokens（v5，ADR-010 决策 3）：仅作为 composer 的输入事实注入（不执法）；
   * 未声明 = 无预算约束 */
  runBudgetTokens?: number;
  /** 初始运行时覆盖，仅显式选图时可用（ADR-041）。 */
  nodeRuntimes?: Record<string, RuntimeId>;
  /** run 发起的节点级模型覆盖（ADR-016 修订二）：节点名 → <provider>/<型号> 复合 id；
   * spawn 期按全局缺省档拷贝改写生成实例 settings 文档 + patch；记入 run_started，
   * resume 时日志事件优先（opts 仅新 run 生效） */
  nodeModels?: Record<string, string>;
  /** run 发起的节点级思考深度覆盖（ADR-016 修订）：节点名 → off|high|max */
  nodeEfforts?: Record<string, string>;
  /** run 发起的节点级 token 上限覆盖（ADR-016）：节点名 → tokens（四桶原始口径）；
   * ADR-035 起与 nodeTimes 同为唯一的显式预算约束，未覆盖的项走异常兜底 */
  nodeBudgets?: Record<string, number>;
  /** run 发起的节点级墙钟覆盖（ADR-016 修订三）：节点名 → 秒；覆盖值即 H，带软目标收尾段 */
  nodeTimes?: Record<string, number>;
  /** run 默认运行时（ADR-041），缺省 dsh。resume/confirm 从日志回放（prior 优先） */
  runtime?: RuntimeId;
  /** 优雅关闭（implementation §4）：abort 后停派发、SIGTERM 全部在跑进程组后返回 interrupted；
   * 不落任何节点事件——被终止的 attempt 保持孤儿态（spawned 无 exited），
   * 与 kill -9 同路径，由 resume 统一收敛，run 不终态。
   * 2026-09-10 增补（§6.12）：落一条 stop_requested control 事件（纯记录不推导），"为什么停"可归因 */
  signal?: AbortSignal;
  /** stop_requested 事件的信号名来源（cli attachSignal 的 rig；库层调用缺省则事件不记 signal） */
  stopSignalName?: () => 'SIGINT' | 'SIGTERM' | null;
  /** 每次物化后、spawn 前回调（测试断言 inputs/检出内容用） */
  onSpawned?: (info: { inst: string; node: string; worktree: string }) => void;
  /** 重试退避基值 ms（v4，ADR-009 决策 7）：同 kind 连续失败翻倍封顶 5min；默认 30s，测试可注入小值 */
  backoffBaseMs?: number;
  /** 在途实例存续期间的参数修订轮询 ms（ADR-038）：每轮回到派发循环顶部消费 run 级 mailbox；
   *  缺省 1000，测试可调小，0 = 关闭（只在新事件到达时重新扫描） */
  paramPollMs?: number;
}

export interface RunResult {
  runId: string;
  status: 'delivered' | 'failed' | 'interrupted' | 'aborted';
  why: string;
  mainline?: string;
  /** true = 人工门禁暂停（v4，ADR-009）：interrupted 但属图声明的预期暂停，confirm/resume 放行续跑 */
  awaitingConfirm?: boolean;
}

export function genRunId(): string {
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

interface Inflight {
  inst: string;
  node: string;
  /** fanout 轨（v3）：同一（节点, 轨）单在途实例，不同轨并行 */
  slot?: number;
  attempt: number;
  wt: string;
  branch: string;
  base: string;
  launched: Launched;
  job: ReturnType<typeof composeJob>;
  /** 节点代理协议上行 tail（v1.5）：usage/hello 实时落事件 + 退出归因 */
  tail: NodeEventTail;
  /** token 预算守卫（v1.5 M6）：node-spec 声明 max_tokens 时创建 */
  guard: BudgetGuard | null;
}

function latestSucceededBranch(state: FoldState, node: string, hashes: Readonly<Record<string, string>>): string | null {
  return latestSucceededInst(state, node, hashes)?.branch ?? null;
}

/** 生产节点最新兼容成功实例（最新 attempt 胜出，与 mainline 快进同规则）；file 信道消费指针由此解析 */
function latestSucceededInst(
  state: FoldState,
  node: string,
  hashes: Readonly<Record<string, string>>,
): { inst: string; branch: string } | null {
  const hit = reusableSuccess(state, node, hashes);
  return hit === null ? null : { inst: hit.inst, branch: hit.branch };
}

/** file 输入的树路径解析（design §8.3 2026-09-18 多文件输出）：单文件 = <inst>/<basename>；
 *  multiple = <inst>/<目录名>/ 前缀下全部登记 blob——从 fold 的 registrations 推导，零额外 git 调用 */
function treePathsOf(state: FoldState, inst: string, out: OutputConvention): string[] {
  const single = `${inst}/${basename(out.path as string)}`;
  if (!out.multiple) return [single];
  const prefix = `${single}/`;
  const paths = new Set<string>();
  for (const reg of state.registrations.values()) {
    for (const b of reg.blobs) {
      if (b.p.startsWith(prefix)) paths.add(b.p);
    }
  }
  return [...paths].sort();
}

/** fanout 节点的轨集合（v3，ADR-008）：slot 升序。只收当前修订与仍兼容的旧成功/失败轨。 */
function fanoutSlots(state: FoldState, node: string, hashes: Readonly<Record<string, string>>): number[] {
  const slots = new Set<number>();
  for (const s of state.insts.values()) {
    if (s.node !== node || s.slot === undefined) continue;
    if (!revisionRelevant(state, s, hashes)) continue;
    slots.add(s.slot);
  }
  return [...slots].sort((a, b) => a - b);
}

/** fanout 节点按轨分组的实例（inst 名成对返回——登记/分支/指针都要用）；只含当前相关轨。 */
function tracksOf(
  state: FoldState,
  node: string,
  hashes: Readonly<Record<string, string>>,
): Map<number, [string, InstState][]> {
  const m = new Map<number, [string, InstState][]>();
  for (const [inst, s] of state.insts) {
    if (s.node !== node || s.slot === undefined) continue;
    if (!revisionRelevant(state, s, hashes)) continue;
    let arr = m.get(s.slot);
    if (!arr) {
      arr = [];
      m.set(s.slot, arr);
    }
    arr.push([inst, s]);
  }
  return m;
}

/** 轨的最新相关实例（最高 attempt）；旧修订不兼容实例不污染当前轨状态。 */
function latestTrackInst(
  state: FoldState,
  node: string,
  slot: number,
  hashes: Readonly<Record<string, string>>,
): [string, InstState] | null {
  let best: [string, InstState] | null = null;
  for (const e of state.insts) {
    const s = e[1];
    if (s.node !== node || s.slot !== slot) continue;
    if (!revisionRelevant(state, s, hashes)) continue;
    if (!best || s.attempt > best[1].attempt) best = e;
  }
  return best;
}

/** 重试反馈的求值源（ADR-010 决策 12）：同节点（fanout 同轨）上一次尝试——仅失败且带详情才作反馈；
 *  当前定义不兼容的旧失败不作为反馈。 */
export function priorFailureOf(
  state: FoldState,
  s: InstState,
  compatible?: (x: InstState) => boolean,
): { attempt: number; kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted'; detail: string } | undefined {
  const prior = [...state.insts.values()]
    .filter(
      (x) =>
        x.node === s.node &&
        (x.slot ?? undefined) === (s.slot ?? undefined) &&
        x.attempt < s.attempt &&
        (compatible === undefined || compatible(x)),
    )
    .sort((a, b) => b.attempt - a.attempt)[0];
  if (prior === undefined || prior.phase !== 'failed' || prior.failedKind === undefined || prior.failedDetail === undefined) {
    return undefined;
  }
  return { attempt: prior.attempt, kind: prior.failedKind, detail: prior.failedDetail };
}

/**
 * 生产者对下游的就绪完备性（v3 泛化）：非 fanout = 有兼容成功登记；
 * fanout = 全部相关轨的最新实例都已成功登记（ADR-008 决策 2）——缺一轨即合并集不完整。
 */
function producerComplete(state: FoldState, g: FrozenGraph, node: string, hashes: Readonly<Record<string, string>>): boolean {
  const isFanout = g.nodes.find((n) => n.name === node)?.fanout !== undefined;
  if (!isFanout) return reusableSuccess(state, node, hashes) !== null;
  const slots = fanoutSlots(state, node, hashes);
  if (slots.length === 0) return false;
  return slots.every((slot) => {
    const latest = latestTrackInst(state, node, slot, hashes);
    return latest !== null && latest[1].phase === 'succeeded';
  });
}

/** 节点最近一次兼容成功登记序号；旧修订成功在当前定义未变时仍可作为下游的新鲜输入。 */
function latestSuccessRegSeq(state: FoldState, node: string, hashes: Readonly<Record<string, string>>): number {
  return reusableSuccess(state, node, hashes)?.regSeq ?? 0;
}
// 实际就绪与续跑预检共用同一门槛。预检中 possible 的生产者仍可交付更新的登记与 verdict。
function inputsReady(
  state: FoldState, g: FrozenGraph, node: FrozenGraphNode, hashes: Record<string, string>,
  lastReady: number, armed: boolean, possible?: ReadonlySet<string>,
): boolean {
  if (!node.inEdges.length) {
    const conflictOnly = g.failureRoutes.some(r => r.on.kind === 'conflict' && r.goto === node.name);
    return armed || (!conflictOnly && lastReady === 0);
  }
  return node.inEdges.every(e => {
    if (!e.from.every(p => possible?.has(p) || producerComplete(state, g, p, hashes))) return false;
    if (!armed && !e.from.some(p => possible?.has(p) || latestSuccessRegSeq(state, p, hashes) > lastReady)) return false;
    if (!e.when || armed) return true;
    return exitHolds(state, e.from, e.when, hashes, possible && (p =>
      possible.has(p) && verdictCarrierOf(g, g.nodes.find(n => n.name === p)!) !== null
    ));
  });
}

/** 预检与派发共用冲突回注：合并集的 git 输入改取解决节点同一条分支，file 输入不变。 */
function dispatchInputs(state: FoldState, g: FrozenGraph, node: string, hashes: Record<string, string>) {
  const inputs = resolveInputs(g, node);
  const override = conflictOverride(state, g, node, hashes);
  if (!override) return inputs;
  const scope = conflictRouteFor(g, node)?.scope;
  if (scope?.kind !== 'edge') throw new Error(`conflict override without edge for '${node}'`);
  const mergeSet = g.edges.find(e => e.to === node && e.from.includes(scope.from))?.from ?? [];
  return Object.fromEntries(Object.entries(inputs).map(([type, input]) => [
    type, input.channel === 'git' && mergeSet.includes(input.producer) ? { ...input, producer: override } : input,
  ]));
}

function canMergeBranches(state: FoldState, g: FrozenGraph, node: string, hashes: Record<string, string>): boolean {
  const inputs = Object.values(dispatchInputs(state, g, node, hashes));
  const producers = new Set(inputs.filter(i => i.channel === 'git').map(i => i.producer));
  if (producers.size > 1) return true;
  // 同一生产者的多个类型共用分支。fanout 未物化时轨数未知；已物化的重试、重臂不改变轨数。
  return g.nodes.some(n => producers.has(n.name) && n.fanout && fanoutSlots(state, n.name, hashes).length !== 1);
}

/** 从实际待办和逐轨续命出发，沿数据边和仍有额度的路由求闭包。已物化 fanout 只按轨重臂。 */
export function dispatchableNodes(state: FoldState, g: FrozenGraph, reopen: readonly { node: string }[]): FrozenGraphNode[] {
  const hashes = graphNodeHashes(g);
  const routes = relevantRoutes(state, hashes);
  const possible = new Set(reopen.map(t => t.node));
  const armed = new Set<string>();
  const last = new Map<string, number>();
  const materialized = new Set<string>();
  for (const { name, fanout } of g.nodes) {
    const latest = new Map<number, InstState>();
    for (const s of state.insts.values()) {
      if (s.node !== name || !revisionRelevant(state, s, hashes)) continue;
      const slot = s.slot ?? 0;
      if ((latest.get(slot)?.attempt ?? 0) < s.attempt) latest.set(slot, s);
    }
    if (fanout && latest.size) materialized.add(name);
    if (!latest.size) last.set(name, 0);
    for (const track of latest.values()) {
      if (track.phase === 'ready') possible.add(name);
      if (routes.some(r => r.to === name && r.seq > track.readySeq)) armed.add(name);
      last.set(name, track.readySeq);
    }
  }
  let size;
  do {
    size = possible.size;
    for (const route of g.failureRoutes) {
      const scope = route.scope;
      if (!possible.has(scope.kind === 'node' ? scope.node : scope.to)) continue;
      if (route.on.kind === 'conflict' && scope.kind === 'edge' && !canMergeBranches(state, g, scope.to, hashes)) continue;
      const trigger = scope.kind === 'node' ? scope.node : route.on.kind === 'conflict' ? scope.from : scope.to;
      const target = availableRoute(state, g, trigger, route);
      if (target) armed.add(target.goto);
    }
    for (const node of g.nodes) {
      const name = node.name;
      if (possible.has(name)) continue;
      if (materialized.has(name) ? armed.has(name) : inputsReady(state, g, node, hashes, last.get(name)!, armed.has(name), possible)) {
        possible.add(name);
      }
    }
  } while (possible.size > size);
  return g.nodes.filter(n => possible.has(n.name));
}

/**
 * fanout N 解析（ADR-008 决策 1）：source 制品最新登记实例的 count 字段——
 * 正整数或非空数组取长度；不可解析返回 null（诚实终态失败）。一次解析、run 内固定。
 */
async function resolveFanoutN(
  repoDir: string,
  run: string,
  state: FoldState,
  g: FrozenGraph,
  node: FrozenGraphNode,
  hashes: Readonly<Record<string, string>>,
): Promise<number | null> {
  const f = node.fanout!;
  const producer = node.inEdges
    .flatMap((e) => [...e.from])
    .find((p) => g.nodes.find((n) => n.name === p)?.spec.produces.includes(f.source));
  const producerNode = producer !== undefined ? g.nodes.find((n) => n.name === producer) : undefined;
  const out = producerNode?.spec.outputs[f.source];
  const p = producer !== undefined ? latestSucceededInst(state, producer, hashes) : null;
  if (!producerNode || !out || out.channel !== 'file' || !out.path || out.multiple || !p) return null;
  try {
    const content = await git(['show', `${artifactsRef(run)}:${p.inst}/${basename(out.path)}`], { gitDir: repoDir });
    const doc = parseYaml(content) as Record<string, unknown> | null;
    const v = doc?.[f.count];
    if (typeof v === 'number' && Number.isInteger(v) && v > 0) return v;
    if (Array.isArray(v) && v.length > 0) return v.length;
  } catch {
    // 制品不可读/非 YAML：走诚实失败
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function signalFired(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.onabort = () => resolve();
  });
}

/** 在途等待的三种唤醒词（ADR-038 短轮询加入后与退出、信号并列；symbol 防与实例名撞型） */
const WOKE_EXIT = Symbol('exit');
const WOKE_SIGNAL = Symbol('signal');
const WOKE_POLL = Symbol('poll');

/** ADR-038 在途等待的短轮询：unref 使 run 收尾时不被残留定时器拖住 */
function pollTimer(ms: number): Promise<typeof WOKE_POLL> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(WOKE_POLL), ms).unref();
  });
}

/** 失败处置的共享上下文：runGraph 在线路径与 resume 孤儿收敛走同一语义（防分叉） */
export interface RunCtx {
  run: string;
  graph: FrozenGraph;
  repoDir: string;
  log: EventLog;
  /** resume 收敛时无进程在途，传空 Map */
  inflight: Map<string, Inflight>;
}

export interface AttemptRef {
  inst: string;
  node: string;
  attempt: number;
  /** fanout 轨（v3）：重试的 attempt 计数与实例命名按轨独立 */
  slot?: number;
}

async function cleanupWorktreesOf(ctx: Pick<RunCtx, 'log' | 'repoDir'>): Promise<void> {
  const state = fold(ctx.log.readAll());
  for (const s of state.insts.values()) {
    if (s.worktree) {
      // force：inputs/ 物化副本与未跟踪产物留在工作区会让 remove 拒绝；
      // 已交付产出在制品树/分支上，工作区残留无保留价值（分支 ref 保留）
      // 回收失败不阻断终态（gc 兜底）
      await removeWorktree(ctx.repoDir, s.worktree.path, { force: true }).catch(() => undefined);
    }
  }
}

export async function failRunNow(ctx: RunCtx, why: string): Promise<RunResult> {
  await Promise.all([...ctx.inflight.values()].map((f) => f.launched.done.catch(() => undefined)));
  ctx.inflight.clear();
  ctx.log.append({ type: 'run_terminal', status: 'failed', why });
  await cleanupWorktreesOf(ctx);
  return { runId: ctx.run, status: 'failed', why };
}

/**
 * 人工门禁显式放弃（v4，ADR-009 决策 4）：run 终态 aborted——主动放弃 ≠ 失败，无失败归因，
 * mainline 停在已集成位置；暂停时本就无在跑进程，"下游 cancelled"体现为不再物化。
 */
export async function abortRun(ctx: Pick<RunCtx, 'run' | 'log' | 'inflight' | 'repoDir'>, why: string): Promise<RunResult> {
  await Promise.all([...ctx.inflight.values()].map((f) => f.launched.done.catch(() => undefined)));
  ctx.inflight.clear();
  ctx.log.append({ type: 'run_terminal', status: 'aborted', why });
  await cleanupWorktreesOf(ctx);
  return { runId: ctx.run, status: 'aborted', why };
}

/** manual-confirm 门禁腿（v4，ADR-009 决策 1/2）：挂到该消费者的数据边；env-changed 预留运行时永假 */
function manualGateLegs(g: FrozenGraph, consumer: string): { from: string; to: string }[] {
  return g.interrupts
    .filter((r) => r.edge.to === consumer && r.on.kind === 'manual-confirm')
    .map((r) => ({ from: r.edge.from, to: r.edge.to }));
}

const gateKey = (l: { from: string; to: string }): string => `${l.from}->${l.to}`;

/** 门禁已确认（一次性，ADR-009）：两端节点定义在触发修订与当前修订一致的事实才延续（ADR-037）。 */
const gateFired = (
  state: FoldState,
  l: { from: string; to: string },
  hashes: Readonly<Record<string, string>>,
): boolean => relevantGates(state, hashes).some((f) => f.from === l.from && f.to === l.to);

/** 重试退避上限（v4，ADR-009 决策 7） */
export const BACKOFF_CAP_MS = 300_000;

/** 失败详情上限：事件日志是重试反馈的求值源，过长详情截断保日志可读（ADR-010 决策 12） */
const ATTEMPT_DETAIL_MAX = 4000;

export function truncateDetail(detail: string): string {
  const cps = [...detail];
  return cps.length > ATTEMPT_DETAIL_MAX ? `${cps.slice(0, ATTEMPT_DETAIL_MAX).join('')}…` : detail;
}

/**
 * 重试退避的最早可派发时刻（v4，ADR-009 决策 7）：就绪 attempt 之前的同（节点,轨）失败序列
 * 从尾向前数同 kind 连续段——30s 起翻倍封顶 5min；contract 失败不退避（确定性失败，
 * 立即重试无害）；中间夹成功（如 verdict 红重臂）即断链。锚点 = 最近 attempt_failed 事件时刻
 * （推导源全在既有事件，零新增持久字段）。返回 0 = 可立即派发。
 */
export function retryBackoffMs(
  state: FoldState,
  s: { node: string; slot?: number; attempt: number },
  baseMs: number,
  compatible?: (x: InstState) => boolean,
): number {
  if (s.attempt <= 1) return 0;
  const bucket = [...state.insts.values()]
    .filter(
      (x) =>
        x.node === s.node &&
        (x.slot ?? undefined) === (s.slot ?? undefined) &&
        x.attempt < s.attempt &&
        (compatible === undefined || compatible(x)),
    )
    .sort((a, b) => b.attempt - a.attempt);
  let kind: InstState['failedKind'] | undefined;
  let n = 0;
  let anchor = 0;
  for (const x of bucket) {
    if (x.phase !== 'failed' || x.failedKind === undefined) break;
    if (kind === undefined) kind = x.failedKind;
    if (x.failedKind !== kind) break;
    n++;
    if (anchor === 0) anchor = Date.parse(x.failedAt ?? '0');
  }
  if (n === 0 || kind === 'contract') return 0;
  return anchor + Math.min(baseMs * 2 ** (n - 1), BACKOFF_CAP_MS);
}

function availableRoute(state: FoldState, graph: FrozenGraph, trigger: string, route: FailureRouteDecl): FailureRouteDecl | null {
  if (route.max === undefined || routeFiredCount(state, route, trigger) < route.max) return route;
  const esc = escalationRoute(graph, route.goto, null);
  return esc && esc !== route && (esc.max === undefined || routeFiredCount(state, esc, route.goto) < esc.max) ? esc : null;
}

/**
 * 路由触发（ADR-007）：预算内即发 routed（谓词原文进事件）；
 * 超限 ⇒ goto 节点升级单跳（升级路由自身同样受预算约束）或诚实地板。
 */
async function fireRoute(
  ctx: RunCtx,
  trigger: string,
  route: FailureRouteDecl,
  budgetWhy: string,
): Promise<RunResult | null> {
  const state = fold(ctx.log.readAll());
  const target = availableRoute(state, ctx.graph, trigger, route);
  if (!target) return failRunNow(ctx, budgetWhy);
  ctx.log.append({ type: 'routed', from: target === route ? trigger : route.goto, to: target.goto, on: target.on.raw, with: [...target.with] });
  return null;
}

export async function failAttemptNow(
  ctx: RunCtx,
  f: AttemptRef,
  kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted',
  detail: string,
): Promise<RunResult | null> {
  const node = ctx.graph.nodes.find((n) => n.name === f.node);
  // fanout 轨的重试额度按轨独立计数（ADR-008 决策 2）；非 fanout 节点 slot 全 undefined 等价按节点计数
  const failedCount =
    [...fold(ctx.log.readAll()).insts.values()].filter(
      (s) => s.node === f.node && s.phase === 'failed' && (f.slot === undefined || s.slot === f.slot),
    ).length + 1;
  const decl = node?.retry;
  const willRetry = decl !== undefined && failedCount <= decl.max && decl.on.includes(kind);
  ctx.log.append({
    type: 'attempt_failed',
    inst: f.inst,
    kind,
    retry: willRetry,
    ...(detail.length > 0 ? { detail: truncateDetail(detail) } : {}),
  });
  if (willRetry) {
    const next = nextAttempt(fold(ctx.log.readAll()), f.node, f.slot);
    const attempt = next.attempt;
    const inst = next.inst;
    ctx.log.append({
      type: 'node_ready',
      node: f.node,
      inst,
      attempt,
      ...(f.slot !== undefined ? { slot: f.slot } : {}),
    });
    return null;
  }
  // 升级路由（ADR-007）：kind:<k> 特异优先于 exhausted 泛化
  const esc = escalationRoute(ctx.graph, f.node, kind);
  if (esc) {
    return fireRoute(
      ctx,
      f.node,
      esc,
      `节点 '${f.node}' 的失败路由（${esc.on.raw} → ${esc.goto}）重试上限已用尽（max=${esc.max ?? '∞'}）——没有更多重试机会，run 判定失败`,
    );
  }
  return failRunNow(
    ctx,
    `节点 '${f.node}' 第 ${f.attempt} 次尝试失败（${kindLabel(kind)}）：${detail}。` +
      `重试已耗尽，图也没有为这种失败声明替代路由——run 判定失败`,
  );
}

/** 失败种类 → 用户面标签（枚举原文并列保留，便于与事件日志/CLI 互查） */
function kindLabel(kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted'): string {
  const map = { crash: '进程崩溃', timeout: '超时', contract: '产物契约不符', 'budget-exhausted': '预算耗尽' } as const;
  return `${map[kind]} ${kind}`;
}

export async function runGraph(opts: RunGraphOptions): Promise<RunResult> {
  const run = opts.runId ?? genRunId();
  // 两段式（v5，ADR-010 决策 6）：compose 阶段图制品过静态验证后在此换 g——
  // 两段各是冻结图，切换发生在段间；dispatch/handleExit 闭包读的是同一绑定
  let g = opts.graph;
  // 并发槽内存档位（v3，ADR-008 决策 10）：R3 实测单实例峰值 RSS ≈217MB——按 300MB/实例预算、
  // 保留 50% 内存，另受 CPU 与上限 8 约束；--jobs 显式覆盖优先（线性图就绪节点数天然低于槽位，行为不变）
  const memSlots = Math.floor(totalmem() / 2 / (300 * 1024 * 1024));
  const jobs = opts.jobs ?? Math.max(1, Math.min(8, memSlots, cpus().length - 1));
  // 真节点读 preset 文件的来源（ADR-036）：注册表按 id 给来源目录（随包或用户目录）；
  // 未传 registry 时按 home / --presets 现装一份（fake 路径不消费）
  const registry = opts.registry ?? loadRegistry(opts.presetsDir ?? join(opts.home ?? defaultHome(), 'presets'));
  // FAKE 模式默认 10ms：桩的失败注入是瞬时的（退避面向真实供应商/进程故障的恢复时间），
  // 离线测试不必等真退避——显式传值仍可覆盖（backoff.test 以 400ms 验证语义）
  const backoffBaseMs = opts.backoffBaseMs ?? (opts.fake ? 10 : 30_000);
  const eventsDir = join(opts.root, 'events');
  const log = new EventLog(join(eventsDir, `${run}.jsonl`));

  // resume 幂等（T4.2）：日志非空 = 续跑既有 run——不重发 run_started，base 以日志为准
  const existing = existsSync(join(eventsDir, `${run}.jsonl`)) ? log.readAll() : [];
  const prior = existing.length > 0 ? fold(existing).run : null;
  if (existing.length > 0 && !prior) {
    throw new Error(`event log for run ${run} lacks run_started; cannot resume`);
  }
  const base = prior?.base ?? opts.base;
  if (base === null) {
    throw new Error(`runGraph: project has no base commit (empty entry); graph ${g.id} requires one`);
  }
  // 节点级覆盖（ADR-016 修订）：resume 时日志事件优先——覆盖是 run 的既定事实，续跑不改判
  const task = prior?.task ?? opts.task;
  if (task === undefined) throw new Error('runGraph: run_started has no task on record');
  const inputCommit = prior ? prior.input : opts.input;
  if (prior && opts.input !== undefined && opts.input !== prior.input) {
    throw new Error('runGraph: resume cannot replace the registered user input snapshot');
  }
  const inputSnapshot = inputCommit !== undefined ? await readTaskInput(opts.repoDir, inputCommit) : null;
  const runtime = parseRuntimeId(prior ? prior.runtime : opts.runtime);
  const context = {
    fake: opts.fake != null, noPlugin: opts.noPlugin === true,
    hasNativeImages: inputSnapshot?.manifest.files.some(file => isNativeImage(file.mediaType)) ?? false,
  };
  if (!prior) {
    const { nodeRuntimes, nodeModels, nodeEfforts, nodeBudgets, nodeTimes } = opts;
    const { warnings } = validateNodeParamDelta(g, runtime, {
      nodeRuntimes, nodeModels, nodeEfforts, nodeBudgets, nodeTimes,
    }, {}, { ...context, launch: true });
    for (const warning of warnings) process.stdout.write(`提示: ${warning}\n`);
    mkdirSync(eventsDir, { recursive: true });
    // 含 composer 的起始图只是规划段；执行图 r1 在 graph_adopted 时归档，避免两份图争用同一路径。
    if (opts.graphText !== undefined && !g.nodes.some((n) => n.spec.produces.includes('graph'))) {
      await archiveGraphVersion(opts.repoDir, run, 1, opts.graphText);
    }
    log.append({
      type: 'run_started',
      run,
      graph: g.id,
      base,
      task,
      ...(inputCommit !== undefined ? { input: inputCommit } : {}),
      fake: opts.fake != null,
      ...(nodeRuntimes && Object.keys(nodeRuntimes).length ? { node_runtimes: nodeRuntimes } : {}),
      ...(nodeModels !== undefined && Object.keys(nodeModels).length > 0 ? { node_models: nodeModels } : {}),
      ...(nodeEfforts !== undefined && Object.keys(nodeEfforts).length > 0 ? { node_efforts: nodeEfforts } : {}),
      ...(nodeBudgets !== undefined && Object.keys(nodeBudgets).length > 0 ? { node_budgets: nodeBudgets } : {}),
      ...(nodeTimes !== undefined && Object.keys(nodeTimes).length > 0 ? { node_times: nodeTimes } : {}),
      runtime,
    });
  }

  const inflight = new Map<string, Inflight>();
  const ctx: RunCtx = { run, graph: g, repoDir: opts.repoDir, log, inflight };

  const cleanupWorktrees = (): Promise<void> => cleanupWorktreesOf(ctx);

  const failRun = (why: string): Promise<RunResult> => failRunNow(ctx, why);

  const failAttempt = (
    f: AttemptRef,
    kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted',
    detail: string,
  ): Promise<RunResult | null> => failAttemptNow(ctx, f, kind, detail);

  // conflict 路由在派发段触发（消费者不 spawn）时，解决节点要到下一轮扫描才就绪——
  // 本轮可能无在跑进程，须回到扫描而不是落入 deadlock 判定（ADR-008 决策 4 的时序缝隙）
  let conflictFiredRound = false;
  // 本轮触发的人工门禁腿（v4，ADR-009）：瞬态——区分「本轮已触发待确认」（持续拦截直到本次
  // 调用退出）与「事件既存」（confirm/resume 再入 = 已确认放行，一次性门禁）
  const gatesFiredHere = new Set<string>();

  const handleExit = async (f: Inflight, res: SpawnResult): Promise<RunResult | null> => {
    // 协议终读（v1.5）：停止轮询、补落剩余事件后折叠尾部，增强归因（黑盒观察永远兜底）
    f.tail.stop();
    const flushed: Event[] = [];
    f.tail.flush((events) => {
      flushed.push(...events);
    });
    // 短命节点的读数可能只经 flush 到达：跑一次 guard 检查保证超限必有 node_injected 审计记录
    // （此时注入命令发给将退/已退进程必然无效果——事件仅作审计事实）
    if (f.guard) {
      const lastUsage = [...flushed].reverse().find((ev): ev is Extract<Event, { type: 'node_usage' }> => ev.type === 'node_usage');
      if (lastUsage) {
        const auditEv = await f.guard.onUsage(budgetTokens(lastUsage.tokens));
        if (auditEv) flushed.push(auditEv);
      }
    }
    for (const ev of flushed) log.append(ev);
    const facts = f.tail.facts();
    log.append({
      type: 'exited',
      inst: f.inst,
      code: res.code ?? -1,
      wall_s: Math.round(res.wallS * 1000) / 1000,
      detail: facts.sawHello
        ? {
            impl: facts.impl ?? undefined,
            reason: facts.lastTurn?.reason,
            ...(facts.lastTurn?.error !== undefined ? { message: facts.lastTurn.error } : {}),
          }
        : undefined,
    });
    if (res.timedOut || res.code !== 0) {
      const observed = res.timedOut ? ('timeout' as const) : ('crash' as const);
      // supervisor 主动 cancel（硬限）的退出归因为 budget-exhausted；插件 reason=aborted 佐证
      const kind =
        observed === 'crash' && f.guard?.didCancel
          ? ('budget-exhausted' as const)
          : refineFailureKind(observed, facts);
      const pluginDetail = facts.sawHello ? `；插件 ${facts.impl} 最后 turn ${pluginTurnText(facts)}` : '';
      const spawnNote = res.spawnError ? `；spawn 失败：${res.spawnError}` : '';
      return failAttempt(f, kind, `exit=${res.code} signal=${res.signal ?? '-'}${spawnNote}${pluginDetail}`);
    }

    const node = g.nodes.find((n) => n.name === f.node)!;
    const contract = await validateContract(opts.repoDir, {
      spec: node.spec,
      worktree: f.wt,
      branch: f.branch,
      // 非空性对照 run 起点（design §8.4② 2026-09-06 修订）：传递面生产者携带上游变更即满足，
      // 稳态零自有提交合法；f.base（出芽基线）仅作 run 无起点时的防御回退
      baseCommit: opts.base ?? f.base,
      verdictOutput: verdictOutputOf(g, node),
    });
    log.append({
      type: 'contract_checked',
      inst: f.inst,
      ok: contract.ok,
      missing: contract.problems,
      ...(contract.verdict !== null ? { verdict: contract.verdict } : {}),
    });
    if (!contract.ok) {
      return failAttempt(f, 'contract', contract.problems.join('; '));
    }

    // file 输出收集（design §8.3）：单文件 = <inst>/<basename>；multiple = 目录顶层常规文件集
    // <inst>/<目录名>/<文件名>（排序保确定性；契约验证已保证目录存在且 ≥1 文件）
    const entries: { path: string; file: string }[] = [];
    for (const o of Object.values(node.spec.outputs)) {
      if (o.channel !== 'file' || !o.path) continue;
      // 可选输出缺席合法（ADR-010 决策 11）：不 hash-object 不存在的文件
      if (o.optional && !existsSync(join(f.wt, o.path))) continue;
      if (o.multiple) {
        const dir = join(f.wt, o.path);
        for (const name of readdirSync(dir).filter((n) => statSync(join(dir, n)).isFile()).sort()) {
          entries.push({ path: `${f.inst}/${basename(o.path)}/${name}`, file: join(dir, name) });
        }
      } else {
        entries.push({ path: `${f.inst}/${basename(o.path)}`, file: join(f.wt, o.path) });
      }
    }
    const metaInputs = Object.entries(f.job.inputs).map(([type, i]) => `${type}:${i.producerInst}`);
    let commit = '';
    let blobs: { p: string; sha: string }[] = [];
    if (entries.length > 0) {
      const reg = await registerArtifacts(opts.repoDir, run, entries, {
        run,
        node: f.node,
        inst: f.inst,
        attempt: f.attempt,
        preset: `${node.spec.id}@${node.spec.version}`,
        inputs: metaInputs,
      });
      commit = reg.commit;
      blobs = reg.blobs.filter((b) => !b.p.startsWith('.meta/'));
    } else {
      // 纯 git 信道节点：无文件制品可入树，登记事件记录分支 tip，保证下游就绪判定统一
      commit = (await revParse(opts.repoDir, f.branch)) ?? '';
    }
    log.append({ type: 'registered', inst: f.inst, commit, blobs });

    // verdict = red 是路由事实不是失败（design §10.4）；
    // 无路由认领 = 未收敛的交付不许 delivered；有路由则经 fireRoute 受反馈预算约束（ADR-007）
    if (contract.verdict === 'red') {
      const route = verdictRouteOf(g, node);
      if (!route) {
        return failRun(
          `节点 '${f.node}' 交付自评未通过（verdict=red），且图未声明任何路由认领这种结果——未通过的交付不能按成功处理，run 判定失败`,
        );
      }
      const out = await fireRoute(
        ctx,
        f.node,
        route,
        `反馈预算耗尽：${f.node} --${route.on.raw}--> ${route.goto} 的重试上限（max=${route.max}）已用尽，` +
          `且 ${route.goto} 也没有可用的进一步路由——run 判定失败`,
      );
      if (out) return out;
    }
    return null;
  };

  // ADR-023：每 preset 每 run 首次派发时对账一次（首次消耗即锚定时刻，attempt 级重警只添噪）
  const driftWarned = new Set<string>();

  const dispatch = async (state: FoldState, instName: string): Promise<RunResult | null> => {
    const s = state.insts.get(instName)!;
    const node = g.nodes.find((n) => n.name === s.node)!;
    const hashes = graphNodeHashes(g);
    const nodeRuntime = effectiveNodeRuntime(runtime, state.nodeParams, node.name);
    const wtPath = join(opts.root, 'worktrees', `${run}-${instName}`);
    const branch = instBranch(run, instName);

    // ── 输入解析（design §8.2/§8.3；ADR-008 决策 5/6）──
    // 冲突解决节点（conflict 路由的 goto + 无数据入边）：git 输入取冲突合并集，file 输入按图内唯一生产者
    const resolverRoute = g.failureRoutes.find((r) => r.on.kind === 'conflict' && r.goto === node.name) ?? null;
    const isResolver = resolverRoute !== null && node.inEdges.length === 0;
    const jobInputs: Record<string, JobInput> = {};
    const gitSources: { type: string; producer: string }[] = [];
    if (isResolver) {
      const mergeSet =
        g.edges.find((e) => e.to === resolverRoute.scope.to && e.from.includes(resolverRoute.scope.from))?.from ?? [];
      for (const t of node.spec.consumes) {
        const inMerge = mergeSet.find((p) => g.nodes.find((n) => n.name === p)?.spec.produces.includes(t));
        if (inMerge !== undefined) {
          gitSources.push({ type: t, producer: inMerge });
          continue;
        }
        const producers = g.nodes.filter((n) => n.spec.produces.includes(t));
        if (producers.length !== 1) {
          return failRun(
            `冲突解决节点 '${node.name}' 的 file 输入 '${t}' 生产者不唯一（${producers.length} 个）——静态验证应已拦截，请报告`,
          );
        }
        const out = producers[0]!.spec.outputs[t];
        const p = latestSucceededInst(state, producers[0]!.name, hashes);
        if (!out || out.channel !== 'file' || !out.path || !p) {
          return failRun(`冲突解决节点 '${node.name}' 的 file 输入 '${t}' 不可解析（生产者实例缺失或产物声明不符）——run 判定失败`);
        }
        jobInputs[t] = { channel: 'file', producerInst: p.inst, treePaths: treePathsOf(state, p.inst, out) };
      }
    } else {
      // 普通节点：边 consumes 解析 + conflict 回注（解决节点已交付时，冲突类型改指其合并分支）
      const inputs = dispatchInputs(state, g, node.name, hashes);
      for (const [type, input] of Object.entries(inputs)) {
        if (input.channel === 'git') {
          gitSources.push({ type, producer: input.producer });
        } else {
          const p = latestSucceededInst(state, input.producer, hashes);
          if (!p) {
            throw new Error(`dispatch: producer '${input.producer}' of '${node.name}' has no succeeded instance`);
          }
          jobInputs[type] = {
            channel: 'file',
            producerInst: p.inst,
            treePaths: treePathsOf(state, p.inst, {
              channel: 'file',
              path: input.path,
              ...(input.multiple ? { multiple: true } : {}),
            }),
          };
        }
      }
    }

    // git 信道分支展开：fanout = 全部轨最新成功分支（slot 序）；含解决节点回注后的单分支（ADR-008 决策 3/6）
    const gitBranches: { branch: string; inst: string; node: string }[] = [];
    const seenBranch = new Set<string>();
    for (const src of gitSources) {
      const producerIsFanout = g.nodes.find((n) => n.name === src.producer)?.fanout !== undefined;
      const entries: { branch: string; inst: string }[] = [];
      if (producerIsFanout) {
        for (const slot of fanoutSlots(state, src.producer, hashes)) {
          const latest = latestTrackInst(state, src.producer, slot, hashes);
          if (latest && latest[1].phase === 'succeeded' && latest[1].worktree) {
            entries.push({ branch: latest[1].worktree.branch, inst: latest[0] });
          }
        }
      } else {
        const p = latestSucceededInst(state, src.producer, hashes);
        if (p) entries.push({ branch: p.branch, inst: p.inst });
      }
      if (entries.length > 0) {
        jobInputs[src.type] = { channel: 'git', producerInst: entries.map((e) => e.inst).join('、') };
        for (const e of entries) {
          if (seenBranch.has(e.branch)) continue;
          seenBranch.add(e.branch);
          gitBranches.push({ ...e, node: src.producer });
        }
      }
    }

    // 反馈载荷（ADR-007 with 证据回带）：指向本节点的路由 with 类型按触发端最新登记实例解析——
    // 生产节点带着验证证据修复，不盲修；旧报告即最新验证状态，如实携带（无新鲜度特判）
    for (const r of g.failureRoutes) {
      if (r.goto !== node.name) continue;
      const trigger = r.scope.kind === 'edge' ? r.scope.to : r.scope.node;
      const trigNode = g.nodes.find((n) => n.name === trigger);
      const p = trigNode ? latestSucceededInst(state, trigger, hashes) : null;
      if (!trigNode || !p) continue;
      for (const t of r.with) {
        if (jobInputs[t] !== undefined) continue;
        const out = trigNode.spec.outputs[t];
        if (out?.channel === 'file' && out.path) {
          jobInputs[t] = { channel: 'file', producerInst: p.inst, treePaths: treePathsOf(state, p.inst, out) };
        }
      }
    }

    // ── 检出物化：单 git 生产者 = 分支出芽（v1/v2 路径）；多分支 = 出芽 + 依序试合并（ADR-008 决策 3/5）──
    // v4 断电硬化：同一 inst 曾物化过（worktree_added 已落而断电于 spawn/试合并前）——
    // 先清残留 worktree 与出芽分支再重新物化（attempt 间零共享状态；conflict 回注重派发同路径）
    if (s.worktree) {
      await removeWorktree(opts.repoDir, s.worktree.path, { force: true }).catch(() => undefined);
      await git(['update-ref', '-d', `refs/heads/${s.worktree.branch}`], { gitDir: opts.repoDir }).catch(() => undefined);
    }
    let sproutBase = base;
    if (gitBranches.length === 1) sproutBase = gitBranches[0]!.branch;
    else if (gitBranches.length >= 2 && isResolver) sproutBase = gitBranches[0]!.branch;
    await addWorktree(opts.repoDir, { path: wtPath, branch, base: sproutBase });
    log.append({ type: 'worktree_added', inst: instName, path: wtPath, branch });

    // 解决节点的剩余合并清单（ADR-008 决策 5）：现场直送覆盖到首个冲突为止，
    // 其后分支经 job 文本交付——解决节点完成全部合并，集成线才含全部轨
    let mergeQueue: string[] = [];
    if (gitBranches.length >= 2) {
      // 解决节点从首分支出芽合并其余（冲突现场直送：不 abort）；消费者从 base/首分支出芽合并全部
      const mergeList = (isResolver ? gitBranches.slice(1) : gitBranches).map((b) => b.branch);
      const outcome = await mergeBranches(wtPath, mergeList, { scene: isResolver });
      log.append({
        type: 'merge_checked',
        inst: instName,
        branches: mergeList,
        ok: outcome.ok,
        ...(outcome.conflictWith !== undefined ? { conflictWith: outcome.conflictWith } : {}),
      });
      if (!outcome.ok && !isResolver) {
        // fan-in 试合并冲突（ADR-008 决策 3/4）：交付动作失败而非节点失败——不 spawn、不消耗 attempt。
        // 同一 inst 会经回注重派发：worktree 与出芽分支一并清掉，避免 -b 撞名
        await removeWorktree(opts.repoDir, wtPath, { force: true }).catch(() => undefined);
        await git(['update-ref', '-d', `refs/heads/${branch}`], { gitDir: opts.repoDir }).catch(() => undefined);
        const route = conflictRouteFor(g, node.name);
        if (!route) {
          return failRun(
            `多个分支在合并时冲突（合并 ${outcome.conflictWith} 时），且图未声明 conflict 处理路由——无法自动解决，run 判定失败`,
          );
        }
        const out = await fireRoute(
          ctx,
          route.scope.from,
          route,
          `conflict 路由 ${route.scope.from} --conflict--> ${route.goto} 的重试上限已用尽——run 判定失败`,
        );
        if (out) return out;
        conflictFiredRound = true;
        return null; // ready inst 留驻：解决节点交付后经回注（决策 6）重新派发
      }
      if (isResolver && !outcome.ok && outcome.conflictWith !== undefined) {
        mergeQueue = mergeList.slice(mergeList.indexOf(outcome.conflictWith) + 1);
      }
      // 解决节点的 ok=false 是预期形态（冲突现场已就位）；ok=true（干净合并）照常 spawn 完成交付
    }

    const filePaths = Object.values(jobInputs)
      .filter((i): i is { channel: 'file'; producerInst: string; treePaths: readonly string[] } => i.channel === 'file')
      .flatMap((i) => i.treePaths ?? []);
    if (filePaths.length > 0) {
      await materialize(opts.repoDir, artifactsRef(run), join(wtPath, 'inputs'), { paths: filePaths });
    }
    if (inputSnapshot !== null) {
      await materialize(opts.repoDir, inputSnapshot.commit, join(wtPath, INPUT_DIR), {
        maxBufferBytes: MAX_ATTACHMENT_BYTES + 1024 * 1024,
      });
    }

    // fanout 分工事实（ADR-008 决策 9）：指针纪律——指向 source 制品与序号
    let fanoutFact: { index: number; total: number; sourceTreePath: string } | undefined;
    if (s.slot !== undefined && node.fanout) {
      const src = jobInputs[node.fanout.source];
      // 分解清单源按契约限单文件（design §8.3 2026-09-18）：multiple 目录输出不可作 fanout source
      if (src?.channel === 'file' && src.treePaths !== undefined && src.treePaths.length !== 1) {
        return failRun(
          `fanout source '${node.fanout.source}' 必须是单文件 file 输出（multiple 目录输出不可作分解清单源）——run 判定失败`,
        );
      }
      if (src?.channel === 'file' && src.treePaths?.length === 1) {
        fanoutFact = { index: s.slot, total: fanoutSlots(state, node.name, hashes).length, sourceTreePath: src.treePaths[0]! };
      }
    }
    // composer 输入面（ADR-010 决策 3 + 2026-09-19 增补）：Node Spec 清单（注册表搬运）
    // + 可用图清单（目录枚举搬运，路径兼作 schema 示例指针）+ 机器事实（五信号的后四样；
    // 任务文本即第一信号）。权衡在 composer，运行时只陈述事实
    const isComposer = node.spec.produces.includes('graph');
    const memGb = Math.round(totalmem() / 1024 ** 3);
    // 重试反馈（ADR-010 决策 12）：fold 从 attempt_failed.detail 推导同节点上一次尝试——
    // 仅当它是失败且带详情；带过去的是事件日志里的事实，worktree 仍全新物化
    const priorFailure =
      s.attempt > 1
        ? priorFailureOf(
            state,
            s,
            (x) => instanceRevision(x) === currentRevision(state) || instanceCompatible(state, x, hashes),
          )
        : undefined;
    const adapter = getRuntime(nodeRuntime);
    const raw = state.nodeParams.nodeModels?.[node.name] ?? node.spec.model;
    const resolveModel = () => {
      if (raw !== undefined) return resolveRuntimeModel(nodeRuntime, raw);
      const base = adapter.baseModel();
      return base.model ? `${base.provider}/${base.model}` : undefined;
    };
    const model = !opts.fake || inputSnapshot?.manifest.files.length ? resolveModel() : undefined;
    const job = composeJob({
      graph: g,
      node: node.name,
      branch,
      base: sproutBase,
      task,
      ...(inputSnapshot !== null && inputSnapshot.manifest.files.length > 0
        ? {
            userInput: {
              manifest: inputSnapshot.manifest,
              vision: model !== undefined && (catalogEntryOf(adapter.modelCatalog(), model)?.inputModalities.includes('image') ?? false),
            },
          }
        : {}),
      inputs: jobInputs,
      ...(priorFailure !== undefined ? { priorFailure } : {}),
      ...(fanoutFact !== undefined ? { fanout: fanoutFact } : {}),
      ...(mergeQueue.length > 0 ? { mergeQueue } : {}),
      ...(isComposer && opts.registry ? { roster: rosterEntries(opts.registry) } : {}),
      ...(isComposer ? { graphCatalog: graphCatalog(opts.home ?? defaultHome()) } : {}),
      ...(isComposer
        ? {
            decisionFacts: {
              concurrency: jobs,
              memGb,
              ...(opts.runBudgetTokens !== undefined ? { budgetTokens: opts.runBudgetTokens } : {}),
            },
          }
        : {}),
    });

    // 节点代理协议（v1.5）：上行文件与下行端点地址经 env 交付——插件侧零路径知识（协议公理 2）。
    // 地址生成收口 ipc.ts（ADR-020）：win32 = named pipe；POSIX = worktree 内 ctrl.sock 优先
    //（生命周期自包含），路径超 108 上限（sun_path）回落系统临时目录短路径
    const agentDir = join(wtPath, '.node-agent');
    const eventsFile = join(agentDir, 'events.jsonl');
    const sockPath = agentCtrlPath(run, instName, agentDir);

    let exe: NodeExecutable;
    let env: Record<string, string | undefined> | undefined;
    if (opts.fake) {
      // 零注入默认行为按结构角色分化（识别键同为契约类型，非节点名）：产 graph 制品 →
      // compose-single、被 fanout source 引用 → arch-plan——通用假制品缺结构化字段时下游
      // 解析必败（采纳/实例数解析），默认路径 --fake 必须开箱即用（用户级 CLI 首跑实测发现）
      const isFanoutSource = g.nodes.some((n) => n.fanout !== undefined && node.spec.produces.includes(n.fanout.source));
      const behavior = parseBehavior(
        opts.fake.behaviors?.[node.name] ??
          (isComposer ? 'compose-single' : isFanoutSource ? 'arch-plan' : 'ok'),
      );
      const instParams = instParamsOf(state.nodeParams, node.name);
      const plan: FakePlan = {
        preset: `${node.spec.id}@${node.spec.version}`,
        node: node.name,
        attempt: s.attempt,
        outputs: node.spec.outputs as Record<string, { channel: 'git' | 'file'; path?: string; multiple?: boolean }>,
        runtime: nodeRuntime,
        mode: behavior.mode,
        ...(behavior.redRounds !== undefined ? { redRounds: behavior.redRounds } : {}),
        ...(behavior.pkgCount !== undefined ? { pkgCount: behavior.pkgCount } : {}),
        verdictOutput: verdictCarrierOf(g, node) ?? undefined,
        plugin: opts.fake.plugins?.[node.name],
        ...(s.slot !== undefined
          ? { slot: s.slot, fanoutTotal: fanoutSlots(state, node.name, hashes).length }
          : {}),
        ...(mergeQueue.length > 0 ? { mergeQueue } : {}),
        ...(behavior.mode === 'compose-echo-job' ? { jobText: job.text } : {}),
        // ADR-038：桩把当次派发的参数覆盖写进产物，测试据此断言「哪次 attempt 用了什么」
        ...(instParams !== undefined ? { params: instParams } : {}),
      };
      exe = { file: process.execPath, args: [FAKE_SCRIPT] };
      env = { FAKE_NODE_PLAN: JSON.stringify(plan) };
    } else {
      // T3.4 真节点：运行时适配器（ADR-032）把 job 文本与模型/深度/沙箱映射为可执行体——
      // dsh = headless + 双 --patch（含 orchestra-node 增强探测）；codex = 桥接或 codex exec 黑盒。
      // env 继承父环境（R5：编排变量不走 .env 走进程 env）；ORCH_NODE 恒注入由适配器承担。
      // 模型覆盖（ADR-016 修订 → ADR-025）：run 覆盖 > spec 声明的节点默认型号；覆盖链末端
      // = 运行时缺省档，两运行时都由适配器显式钉住（dsh 恒生成 agent-default-model patch；
      // codex 取目录 isDefault 显式传 -m / thread/start.model，ADR-032 修订三）
      // 有效参数读 fold 推导态（ADR-038）：run_started 初始覆盖 ∘ 运行中修订，派发那一刻定下本次 attempt 的参数
      const ovEffort = state.nodeParams.nodeEfforts?.[node.name];
      mkdirSync(agentDir, { recursive: true });
      // ADR-023（B 形态）：用户目录里的定制副本与安装清单对账，漂移 = 一句警告——检测、警告、
      // 不阻塞、零新事件（init 脏状态警告同型）。随包与无清单的手放副本 = 无基线，跳过。
      if (!driftWarned.has(node.spec.id)) {
        driftWarned.add(node.spec.id);
        const drift = manifestDrift(registry.presetDir(node.spec.id), node.spec.id);
        if (drift) {
          process.stderr.write(
            `警告：已安装副本与安装清单不符，行为可能偏离 ${node.spec.id}@${node.spec.version}` +
              `（差异文件：${drift.issues.join('、')}）\n`,
          );
        }
      }
      const rt = adapter.executable({
        presetDir: registry.presetDir(node.spec.id),
        jobText: job.text,
        cwd: wtPath,
        // 工作树、试合并与附件物化都可能耗时，装配前重新探测实际版本与图片通道。
        enhanced: checkRuntimeTarget(nodeRuntime, node.name, context).enhanced,
        ...(model !== undefined ? { model } : {}),
        ...(ovEffort !== undefined ? { effort: ovEffort } : {}),
        agentDir,
        workspace: { spec: node.spec, repoDir: opts.repoDir },
      });
      exe = rt.exe;
      env = rt.env;
    }
    // fanout 命名空间注入（ADR-008 决策 9）：并行实例的端口等固定资源按 index 错开
    if (s.slot !== undefined) {
      const total = fanoutSlots(state, node.name, hashes).length;
      env = {
        ...env,
        ORCH_FANOUT_INDEX: String(s.slot),
        ORCH_FANOUT_TOTAL: String(total),
        ORCH_PORT_OFFSET: String((s.slot - 1) * 1000),
      };
    }
    // composer 机器事实注入（v5，ADR-010 决策 3）：env 是机器可读通道，与 job 事实行同源；
    // 预算未声明不注入（无约束 ≠ 零预算）
    if (node.spec.produces.includes('graph')) {
      env = {
        ...env,
        ORCH_CONCURRENCY: String(jobs),
        ORCH_MEM_GB: String(memGb),
        ...(opts.runBudgetTokens !== undefined ? { ORCH_RUN_BUDGET: String(opts.runBudgetTokens) } : {}),
      };
    }
    // ORCH_RUN（v4，ADR-009 决策 8）：节点构建镜像时打 org.dsh-orchestra.run=<runId> label 的数据源（回收契约）
    env = {
      ...env,
      NODE_AGENT_EVENTS_FILE: eventsFile,
      NODE_AGENT_CTRL_SOCKET: sockPath,
      ORCH_RUN: run,
      ...(inputSnapshot !== null ? { NODE_AGENT_INPUT_DIR: join(wtPath, INPUT_DIR) } : {}),
    };

    // 节点预算（ADR-035）：preset 档位不执法，只有 run 覆盖是显式约束，其余走异常兜底；
    // 软目标只在显式 --node-time 时存在（ADR-009 决策 10），兜底时限不定时收尾
    const { wallClockS, softTargetS, maxTokens } = resolveNodeBudget(node.name, state.nodeParams);
    let guard: BudgetGuard | null = null;
    const launched = launchNode(exe, {
      cwd: wtPath,
      env,
      wallClockS,
      softTargetS,
      // 软目标注入决策：已 cancel 或 token 软线已注入（共用一次标志）即跳过；黑盒无下行
      // 端点时 sendCommand 返 false，事件照落不伪称送达（ADR-009 决策 10）
      onSoftTarget: () => {
        if (softTargetS === undefined || guard?.didCancel || guard?.didInject) return;
        guard?.markInjected();
        void (async () => {
          const delivered = await sendCommand(
            sockPath,
            JSON.stringify({ cmd: 'inject', text: wallClockWrapupText(wallClockS - softTargetS, wallClockS) }),
          );
          log.append({
            type: 'node_injected',
            inst: instName,
            level: 'soft',
            scope: 'wall-clock',
            used: softTargetS,
            max: wallClockS,
            delivered,
          });
        })();
      },
      // 协议下行端点（ADR-020 win32 优雅收尾段：墙钟超时先 inject 收尾再树杀）
      ctrlEndpoint: sockPath,
      // 执法原语缺席（§6.14 刀 A）：墙钟触发而无执法可用时落审计缺口，不发无效信号
      onEnforcementGap: (gap) => {
        log.append({ type: 'enforcement_gap', inst: instName, op: gap.op, pid: gap.pid });
      },
    });
    // token 上限：显式 --node-budget 或异常兜底，执法机制（80% 软着陆/100% cancel）不变；
    // 黑盒无 usage 读数，guard 不动作（墙钟兜底）
    guard = new BudgetGuard(sockPath, maxTokens, instName);
    const tail = new NodeEventTail(eventsFile, instName);
    tail.start(async (events) => {
      for (const ev of events) {
        log.append(ev);
        if (guard && ev.type === 'node_usage') {
          const actionEv = await guard.onUsage(budgetTokens(ev.tokens));
          if (actionEv) log.append(actionEv);
        }
      }
    });
    log.append({ type: 'spawned', inst: instName, pid: launched.pid, job_sha: job.sha, ...(!opts.fake && model ? { model } : {}) });
    inflight.set(instName, {
      inst: instName,
      node: s.node,
      ...(s.slot !== undefined ? { slot: s.slot } : {}),
      attempt: s.attempt,
      wt: wtPath,
      branch,
      base: sproutBase,
      launched,
      job,
      tail,
      guard,
    });
    opts.onSpawned?.({ inst: instName, node: node.name, worktree: wtPath });
    return null;
  };

  const drainMailbox = async (): Promise<FoldState> => {
    const eventsNow = log.readAll();
    let state = fold(eventsNow);
    // ADR-038：每轮派发前消费 run 级 mailbox——参数修订只在派发边界生效；终态与规划段在此拒绝并回写结果。
    // 单写者：本函数始终在持锁 supervisor 内运行，mailbox 不是状态，事件是唯一事实。
    const revised = await drainParamRequests({ root: opts.root, run, graph: g, runtime, context, log, events: eventsNow, state });
    if (revised.length > 0) {
      for (const r of revised) {
        process.stdout.write(
          r.ok
            ? `节点参数已修订（${r.requestId}）：${describeParamDelta(r.delta ?? {})}；在途实例不变，下一次派发生效\n`
            : `节点参数修订被拒绝（${r.requestId}）：${r.error ?? '未知原因'}\n`,
        );
      }
      state = fold(log.readAll());
    }
    return state;
  };

  while (true) {
    let state = await drainMailbox();
    if (state.terminal?.status) {
      // 已终态（resume 场景防御）：直接按既有终态返回
      return {
        runId: run,
        status: state.terminal.status,
        why: state.terminal.why,
        mainline: state.terminal.mainline,
      };
    }

    // 关闭信号且无在跑进程：run 保持非终态退出（事件日志完整，可 resume）
    if (opts.signal?.aborted && inflight.size === 0) {
      return {
        runId: run,
        status: 'interrupted',
        why: 'supervisor 收到关闭信号；run 未终态，可用 resume 续跑',
      };
    }

    // ── 图采纳（v5，ADR-010 决策 6）：当前图含产 graph 制品的节点（compose 阶段）且其有
    // 已登记未裁决的实例 ⇒ 读登记制品过同一 loader 的静态验证。采纳是重放推导动作：
    // 登记与裁决间断电，resume 幂等重裁；被裁决否决的实例（phase 翻 failed）不再重裁。
    // 在跑实例收尾后才换图（compose@1 单节点天然满足；一般形态下保守等待）
    if (state.adopted === null && inflight.size === 0) {
      const composer = g.nodes.find((n) => n.spec.produces.includes('graph'));
      if (composer) {
        const pending = [...state.insts.entries()].find(
          ([, s]) => s.node === composer.name && s.phase === 'succeeded' && (s.regSeq ?? 0) > 0,
        );
        if (pending) {
          const [instName, s] = pending;
          const out = composer.spec.outputs['graph']!;
          const failComposer = (detail: string): Promise<RunResult | null> =>
            failAttempt({ inst: instName, node: composer.name, attempt: s.attempt }, 'contract', detail);
          if (out.multiple) {
            const failed = await failComposer(
              `graph 制品输出不可为 multiple 目录形态（fanout source / graph / verdict 载体限单文件，design §8.3）`,
            );
            if (failed) return failed;
            continue;
          }
          // 决策记录先行（ADR-010 决策 10/11）：路径由 evidence.graph → outputs 解析，零硬编码文件名
          const decisionOutName = composer.spec.evidence['graph']?.requires;
          const decisionOut = decisionOutName !== undefined ? composer.spec.outputs[decisionOutName] : undefined;
          if (decisionOut === undefined || decisionOut.channel !== 'file' || !decisionOut.path) {
            const failed = await failComposer('composer 缺 evidence.graph → routing-decision 的 file 输出声明，无法定位决策记录');
            if (failed) return failed;
            continue;
          }
          const decisionPath = `${instName}/${basename(decisionOut.path)}`;
          let decisionText: string | null = null;
          try {
            decisionText = await git(['show', `${artifactsRef(run)}:${decisionPath}`], { gitDir: opts.repoDir });
          } catch {
            // 决策记录不可读：走契约失败
          }
          if (decisionText === null) {
            const failed = await failComposer(`决策记录 ${decisionPath} 在登记树不可读`);
            if (failed) return failed;
            continue;
          }
          const parsed = parseDecision(decisionText);
          if (!parsed.ok) {
            const failed = await failComposer(`决策记录形式检查未过：${parsed.problems.join('；')}`);
            if (failed) return failed;
            continue;
          }
          const decision = parsed.decision;
          const formProblems = decisionProblems(decision);
          if (decisionForm(decision) === 'rejected') {
            if (formProblems.length > 0) {
              const failed = await failComposer(`决策记录形式检查未过：${formProblems.join('；')}`);
              if (failed) return failed;
              continue;
            }
            // 规划拒绝出口（ADR-010 决策 11）：run 以 failed 终态结束，不重试、不派发执行节点
            return failRunNow(
              ctx,
              `规划拒绝执行：${String(decision.reason)}。任务未进入执行——按理由补全或澄清后重新发起；也可以用显式 --graph 跳过规划。`,
            );
          }
          if (formProblems.length > 0) {
            const failed = await failComposer(`决策记录形式检查未过：${formProblems.join('；')}`);
            if (failed) return failed;
            continue;
          }
          // 非拒绝形态：读图制品过同一静态验证
          const treePath = `${instName}/${basename(out.path as string)}`;
          let content: string | null = null;
          try {
            content = await git(['show', `${artifactsRef(run)}:${treePath}`], { gitDir: opts.repoDir });
          } catch {
            // 制品不可读：可选输出缺席与收集残缺同走契约失败
          }
          let adopted: FrozenGraph | null = null;
          let rejectWhy = '';
          if (content === null) {
            rejectWhy = out.optional
              ? '未产出图制品且决策记录未拒绝——graph 为可选输出，缺席只在 form: rejected 时合法'
              : `graph 制品 ${treePath} 在登记树不可读`;
          } else if (!opts.registry) {
            rejectWhy = '采纳需要 preset 注册表（--presets / registry 未提供）';
          } else {
            try {
              adopted = loadGraph(content, opts.registry, { ctx: `graph 制品 ${treePath}` });
            } catch (e) {
              rejectWhy = `graph 制品未过静态验证：${(e as Error).message}`;
            }
          }
          if (adopted === null) {
            const failed = await failComposer(rejectWhy);
            if (failed) return failed;
            continue; // 重扫：打回重写的重试已排程（contract 不退避）
          }
          const adoptedProblems = decisionProblems(decision, { id: adopted.id, nodeCount: adopted.nodes.length });
          if (adoptedProblems.length > 0) {
            const failed = await failComposer(`决策记录形式检查未过：${adoptedProblems.join('；')}`);
            if (failed) return failed;
            continue;
          }
          // ADR-037：采纳图是执行图 r1；先归档再落事件，崩溃重裁同内容幂等。
          await archiveGraphVersion(opts.repoDir, run, 1, content!);
          log.append({ type: 'graph_adopted', graph: adopted.id, inst: instName, path: treePath });
          g = adopted;
          ctx.graph = adopted;
          continue; // 以采纳图重扫就绪：compose 节点退场，phase-2 节点成为执行对象
        }
      }
    }

    // ① 就绪扫描：为满足 seq 规则且无在途尝试的节点发 node_ready（implementation §6.9；fanout 轨级泛化 ADR-008）
    // ADR-037：相关实例 = 定义兼容的全部相位实例——旧修订 succeeded/failed 是事实、ready 是尚未执行的工作包
    // （以新实例名在当前修订重新就绪，旧 ready 自身不派发）；路由只认触发端仍兼容的事实，按事件时序被后续就绪消费。
    const hashes = graphNodeHashes(g);
    const rev = currentRevision(state);
    const routes = relevantRoutes(state, hashes);
    const latestOf = (insts: InstState[]): InstState | undefined =>
      insts.reduce<InstState | undefined>((best, s) => (best === undefined || s.attempt > best.attempt ? s : best), undefined);
    for (const node of g.nodes) {
      const relevant = [...state.insts.values()].filter((s) => s.node === node.name && revisionRelevant(state, s, hashes));
      const nodeCurrent = relevant.filter((s) => instanceRevision(s) === rev);
      const routesToNode = routes.filter((r) => r.to === node.name);
      // 路由重臂（ADR-007）：与当前语义兼容的 routed{to: N} 晚于 N 最近一次就绪（含兼容旧修订）⇒ 义务未消费，when 门控豁免。
      const lastReadyAll = relevant.reduce((m, s) => Math.max(m, s.readySeq), 0);
      const routeArmed = routesToNode.some((r) => r.seq > lastReadyAll);

      // fanout 已物化：轨级重臂——兼容路由触发晚于该轨上次就绪 ⇒ 新 attempt（红重臂 = 全轨，ADR-008 决策 8）
      if (node.fanout !== undefined) {
        const tracks = tracksOf(state, node.name, hashes);
        if (tracks.size > 0) {
          for (const [slot, trackInsts] of tracks) {
            if (trackInsts.some(([, s]) => instanceRevision(s) === rev && (s.phase === 'ready' || s.phase === 'running'))) continue;
            const latest = latestOf(trackInsts.map(([, s]) => s))!;
            if (instanceRevision(latest) !== rev && latest.phase === 'ready') {
              // 旧修订已就绪未派发的轨：工作包仍在，按当前修订重新就绪
              const next = nextAttempt(state, node.name, slot);
              log.append({ type: 'node_ready', node: node.name, inst: next.inst, attempt: next.attempt, slot });
              continue;
            }
            const trackReady = trackInsts.reduce((m, [, s]) => Math.max(m, s.readySeq), 0);
            if (routesToNode.some((r) => r.seq > trackReady)) {
              const next = nextAttempt(state, node.name, slot);
              log.append({ type: 'node_ready', node: node.name, inst: next.inst, attempt: next.attempt, slot });
            }
          }
          continue;
        }
        // 无兼容旧轨 = 首次物化或 fanout 定义已变，落入下方统一就绪判定。
      }

      const latest = latestOf(relevant);
      if (
        latest !== undefined &&
        instanceRevision(latest) !== rev &&
        latest.phase === 'ready' &&
        !nodeCurrent.some((s) => s.phase === 'ready' || s.phase === 'running')
      ) {
        // 旧修订已就绪未派发：同一待办在当前修订重新就绪
        const next = nextAttempt(state, node.name);
        log.append({ type: 'node_ready', node: node.name, inst: next.inst, attempt: next.attempt });
        continue;
      }
      // 可派发的只在当前修订；旧修订 running 在修订前已收敛，若仍在则按在途对待（不重复就绪）
      if (
        nodeCurrent.some((s) => s.phase === 'ready' || s.phase === 'running') ||
        relevant.some((s) => s.phase === 'running')
      ) {
        continue;
      }
      const eligible = inputsReady(state, g, node, hashes, lastReadyAll, routeArmed);
      if (!eligible) continue;
      if (node.fanout !== undefined) {
        // 首次物化：解析 N（一次、run 内固定；不可解析 = 诚实终态失败，ADR-008 决策 1）
        const n = await resolveFanoutN(opts.repoDir, run, state, g, node, hashes);
        if (n === null) {
          return failRun(
            `fanout 数量解析失败：节点 '${node.name}' 的 ${node.fanout.source} 制品 count 字段 '${node.fanout.count}' ` +
              `不可解析（须为正整数或非空数组）——run 判定失败`,
          );
        }
        for (let slot = 1; slot <= n; slot++) {
          const next = nextAttempt(state, node.name, slot);
          log.append({ type: 'node_ready', node: node.name, inst: next.inst, attempt: next.attempt, slot });
        }
        continue;
      }
      const next = nextAttempt(state, node.name);
      log.append({ type: 'node_ready', node: node.name, inst: next.inst, attempt: next.attempt });
    }
    state = fold(log.readAll());

    // ② 派发：每（节点, 轨）取最高 attempt 的当前修订 ready inst，占满并发槽为止
    const readyByKey = new Map<string, string>();
    for (const [instName, s] of state.insts) {
      if (s.phase !== 'ready' || inflight.has(instName)) continue;
      if (instanceRevision(s) !== currentRevision(state)) continue;
      const key = s.slot !== undefined ? `${s.node}#${s.slot}` : s.node;
      const cur = readyByKey.get(key);
      if (!cur || s.attempt > (state.insts.get(cur)?.attempt ?? 0)) readyByKey.set(key, instName);
    }
    let backoffPendingUntil = 0;
    for (const instName of readyByKey.values()) {
      if (opts.signal?.aborted) break;
      if (inflight.size >= jobs) break;
      const s0 = state.insts.get(instName)!;
      // fanout 轨间可并行；同一（节点, 轨）仍单在途实例（attempt 间零共享状态，不变量 7）
      if (
        [...inflight.values()].some((f) => f.inst === instName || (f.node === s0.node && f.slot === s0.slot))
      ) {
        continue;
      }
      // 重试退避（v4，ADR-009 决策 7）：同 kind 连续失败的重试延迟派发（contract 不退避）
      // 人工续命的首个尝试不继承自动重试退避（ADR-034）：人已经等过，点击即派发
      const until =
        s0.reopened === true
          ? 0
          : retryBackoffMs(state, s0, backoffBaseMs, (x) => instanceRevision(x) === rev || instanceCompatible(state, x, hashes));
      if (Date.now() < until) {
        backoffPendingUntil = backoffPendingUntil === 0 ? until : Math.min(backoffPendingUntil, until);
        continue;
      }
      // interrupt 人工门禁（v4，ADR-009 决策 2/3）：① 就绪判定已含 when 先行，此处查表于
      // fan-in 试合并与物化之前——门禁挡在消耗资源之前；未触发的腿落 interrupt_fired 并持续拦截，
      // 事件既存且非本轮触发 = 已确认（一次性门禁，重臂后再次通过不拦）
      const gateLegs = manualGateLegs(g, s0.node);
      if (gateLegs.some((l) => gatesFiredHere.has(gateKey(l)) || !gateFired(state, l, hashes))) {
        for (const l of gateLegs) {
          if (!gateFired(state, l, hashes)) {
            log.append({ type: 'interrupt_fired', edge: { from: l.from, to: l.to }, on: 'manual-confirm' });
            gatesFiredHere.add(gateKey(l));
          }
        }
        continue;
      }
      // conflict 路由已触发而解决节点未交付：推迟消费者派发（否则重复合并 → 重复路由 → 预算虚耗）
      if (conflictBlocked(state, g, s0.node, hashes)) continue;
      try {
        const out = await dispatch(state, instName);
        if (out) return out;
      } catch (error) {
        // 派发拒绝不消耗 attempt。停止派发，仍在锁内按正常退出/关闭规则收尾，才把错误交给调用方。
        // 进入收尾、短轮询与最后一次退出都答复 mailbox。写结果失败也不能丢下在途子进程。
        let result: RunResult | null = null;
        let failure = error;
        for (;;) {
          try {
            await drainMailbox();
          } catch (mailError) {
            failure = new Error(`${(error as Error).message}；mailbox: ${(mailError as Error).message}`, { cause: error });
          }
          if (result) throw new Error(`${(failure as Error).message}；${result.why}`, { cause: failure });
          if (!inflight.size) throw failure;
          result = await waitForExit();
        }
      }
    }

    // 本轮触发过 conflict 路由：回到扫描让解决节点物化（此刻可能无在跑进程，不得落入 deadlock 判定）
    if (conflictFiredRound) {
      conflictFiredRound = false;
      continue;
    }

    if (inflight.size === 0) {
      // 信号落在无在跑窗口（派发间隙的毫秒级盲区，stop 使其成为常触路径）：直接落 stop_requested
      // 返回 interrupted——否则穿过退避/门禁/结算检查落入 deadlock 判定（误报）
      if (opts.signal?.aborted) {
        log.append({
          type: 'stop_requested',
          ...(opts.stopSignalName ? { signal: opts.stopSignalName() ?? undefined } : {}),
        });
        return {
          runId: run,
          status: 'interrupted',
          why: 'supervisor 收到关闭信号；run 未终态，可用 resume 续跑',
        };
      }
      // v4 重试退避等待：就绪实例仅被退避挂起 ⇒ 睡到最早可派发时刻再扫描，非死锁、非终态
      if (backoffPendingUntil > Date.now()) {
        await sleep(backoffPendingUntil - Date.now());
        continue;
      }
      // v4 人工门禁暂停（ADR-009 决策 3）：就绪实例仅被本轮触发的门禁挂起 ⇒ 暂停等待确认，非死锁；
      // confirm/resume 再入后事件既存即放行（新调用的 gatesFiredHere 为空）
      let pendingGate: { from: string; to: string } | null = null;
      for (const s of state.insts.values()) {
        if (s.phase !== 'ready' || instanceRevision(s) !== rev) continue;
        pendingGate = manualGateLegs(g, s.node).find((l) => gatesFiredHere.has(gateKey(l))) ?? null;
        if (pendingGate !== null) break;
      }
      if (pendingGate !== null) {
        return {
          runId: run,
          status: 'interrupted',
          why:
            `人工门禁：edge ${pendingGate.from}->${pendingGate.to}（manual-confirm）已触发，在跑实例已收尾——` +
            `run 未终态，confirm 放行续跑（resume 等价）`,
          awaitingConfirm: true,
        };
      }
      // v2 终态定界（ADR-007）：每个节点有终局 = 成功交付 或 被升级路由放弃（routed 事件推导，零新增持久字段）；
      // v3 增补（ADR-008）：fanout 节点的"成功交付" = 全轨最新实例登记；conflict goto（goto-only）未触发即无需在场
      const settled = g.nodes.filter((n) => producerComplete(state, g, n.name, hashes));
      // 三类归宿互斥（逐节点判定，避免重叠计数凑出假的"全部有终局"）
      const abandoned = g.nodes.filter(
        (n) => !settled.includes(n) && isAbandoned(state, n.name, hashes),
      );
      const neverRouted = g.nodes.filter(
        (n) =>
          !settled.includes(n) &&
          !abandoned.includes(n) &&
          g.failureRoutes.some((r) => r.on.kind === 'conflict' && r.goto === n.name) &&
          !routes.some((r) => r.to === n.name),
      );
      if (settled.length + abandoned.length + neverRouted.length === g.nodes.length) {
        const mainline = await advanceMainline(opts.repoDir, run, base, g, state, hashes);
        const why =
          abandoned.length === 0
            ? `图 ${g.id} 全部 ${g.nodes.length} 个节点成功交付`
            : `图 ${g.id} 收敛交付：${settled.length} 个节点成功，${abandoned.length} 个被升级路由放弃` +
              `（${abandoned.map((n) => n.name).join('、')}，证据链见路由记录）`;
        log.append({ type: 'run_terminal', status: 'delivered', mainline, why });
        await cleanupWorktrees();
        return { runId: run, status: 'delivered', why, mainline };
      }
      throw new Error(`scheduler deadlock in run ${run}: no inflight, no ready, nodes without terminal outcome`);
    }

    const result = await waitForExit();
    if (result) return result;
  }

  async function waitForExit(): Promise<RunResult | null> {
    // ③ 等最早退出的进程，处理后再评估（失败终态由处理器经 failRun 直接返回）；
    // 关闭信号唤醒时只终止进程组、不落节点事件——attempt 留作孤儿由 resume 收敛
    // ADR-038：在途等待带短轮询——无实例退出时也回到循环顶部消费参数修订请求（缺省 1s）
    const pollMs = opts.paramPollMs ?? 1000;
    const poll = pollMs > 0 ? pollTimer(pollMs) : new Promise<typeof WOKE_POLL>(() => undefined);
    const anyExit = (): Promise<typeof WOKE_EXIT> =>
      Promise.race([...inflight.values()].map((f) => f.launched.done.catch(() => undefined))).then(() => WOKE_EXIT);
    if (opts.signal) {
      const woke = await Promise.race([anyExit(), signalFired(opts.signal).then(() => WOKE_SIGNAL), poll]);
      // 轮询唤醒时信号已到：不再绕一圈（否则多派发一轮），直接走关闭路径
      if (woke === WOKE_POLL && !opts.signal.aborted) return null;
      if (opts.signal.aborted) {
        // stop_requested（§6.12）："为什么停"落日志——stop 命令与 Ctrl+C 同路径同受益
        log.append({
          type: 'stop_requested',
          ...(opts.stopSignalName ? { signal: opts.stopSignalName() ?? undefined } : {}),
        });
        for (const [inst, f] of inflight.entries()) {
          if (!f.launched.terminate()) {
            // 能力缺席（§6.14 刀 A）：组信号未发出——落审计缺口；记账不变（attempt 仍为孤儿，resume 收敛）
            log.append({ type: 'enforcement_gap', inst, op: 'graceful-close', pid: f.launched.pid });
          }
          f.tail.stop();
        }
        await Promise.race([
          Promise.all([...inflight.values()].map((f) => f.launched.done.catch(() => undefined))),
          sleep(2500),
        ]);
        return {
          runId: run,
          status: 'interrupted',
          why: 'supervisor 收到关闭信号；run 未终态，可用 resume 续跑',
        };
      }
    }
    const woke = await Promise.race([
      ...[...inflight.keys()].map(async (name) => {
        const f = inflight.get(name)!;
        await f.launched.done.catch(() => undefined);
        return name;
      }),
      poll,
    ]);
    if (woke === WOKE_POLL) return null;
    const doneInst = woke as string;
    const f = inflight.get(doneInst)!;
    inflight.delete(doneInst);
    return handleExit(f, await f.launched.done);
  }
}

/**
 * mainline 前进（design §7.5 / ADR-008 决策 7）：
 * 必须包含的生产分支全集 = 各 git 信道生产者的成功分支（fanout = 全部轨）；
 * 集成线 = 最新成功实例中「分支含全部生产分支」的 tip（fan-in 消费者/解决节点的合并提交）。
 * 单生产者退化：其自身分支平凡包含自己 → 取最新成功实例（线性图 = 消费者 tip 与生产者 tip 同 commit，行为与 v1/v2 等价）。
 */
async function advanceMainline(
  repoDir: string,
  run: string,
  base: string,
  g: FrozenGraph,
  state: FoldState,
  hashes: Readonly<Record<string, string>>,
): Promise<string | undefined> {
  const required: string[] = [];
  for (const n of g.nodes) {
    const hasGit = Object.entries(n.spec.outputs).some(
      ([name, o]) => o.channel === 'git' && n.spec.produces.includes(name),
    );
    if (!hasGit) continue;
    if (n.fanout !== undefined) {
      for (const slot of fanoutSlots(state, n.name, hashes)) {
        const latest = latestTrackInst(state, n.name, slot, hashes);
        if (latest && latest[1].phase === 'succeeded' && latest[1].worktree) {
          required.push(latest[1].worktree.branch);
        }
      }
    } else {
      const b = latestSucceededBranch(state, n.name, hashes);
      if (b !== null) required.push(b);
    }
  }
  if (required.length === 0) {
    await git(['update-ref', mainlineBranch(run), base], { gitDir: repoDir });
    return undefined;
  }
  const candidates = [...state.insts.entries()]
    .filter(
      ([, s]) =>
        s.phase === 'succeeded' &&
        s.worktree !== undefined &&
        g.nodes.some((n) => n.name === s.node) &&
        instanceCompatible(state, s, hashes),
    )
    .sort((a, b) => (b[1].regSeq ?? 0) - (a[1].regSeq ?? 0));
  for (const [, c] of candidates) {
    const tip = c.worktree!.branch;
    let containsAll = true;
    for (const ref of required) {
      if (!(await gitOk(['merge-base', '--is-ancestor', ref, tip], { gitDir: repoDir }))) {
        containsAll = false;
        break;
      }
    }
    if (containsAll) {
      const sha = await revParse(repoDir, tip);
      const tipSha = sha ?? base;
      await git(['update-ref', mainlineBranch(run), tipSha], { gitDir: repoDir });
      return `${mainlineBranch(run)}@${tipSha}`;
    }
  }
  // 无实例包含全部生产分支（理论上不可达：登记即包含）——base 兜底，诚实地板语义
  await git(['update-ref', mainlineBranch(run), base], { gitDir: repoDir });
  return undefined;
}
