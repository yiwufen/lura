/**
 * 运行中节点参数修订（ADR-038）：校验、run 级 mailbox 传输与消费的唯一咽喉。
 * 参数是派发事实不是图结构——不进节点哈希、不触发重跑、不打断在途实例；有效值由 fold 叠加推导。
 * 增量里的 null = 清除该节点该项覆盖（回到节点默认 / 全局基线）：预算与时限一旦设过仍能回退，不是单向门。
 * 写侧只有持锁者：drainParamRequests 由 runGraph、resumeRun 与无 supervisor 时的 CLI revise 调用。
 * mailbox 只是请求传输，不是状态：不进事件词表、不参与 fold；零新依赖、零 shell。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FrozenGraph } from '../graph/loader.ts';
import { effectiveNodeRuntime, getRuntime, involvedRuntimes, parseRuntimeId, runtimeSupportsBlackboxImages, type RuntimeId } from '../nodespec/runtime.ts';
import { dshUpgrade, DSH_INSTALL } from '../nodespec/dsh-policy.ts';
import { agentBaseModel } from '../nodespec/install.ts';
import { profilePatchPathIn, readModelCatalog, catalogIds, checkVisionRequirement, splitComposite } from '../nodespec/dshmodels.ts';
import type { Envelope, NodeParamsRevisedEvent } from '../events/types.ts';
import { fold, mergeNodeParams, type FoldState, type NodeParamDelta, type NodeParamSet } from '../events/fold.ts';
import type { EventLog } from '../events/log.ts';

export type ParamSource = NonNullable<NodeParamsRevisedEvent['source']>;

/** 是否有任何修订项（含清除；空集 = 无事可做，调用方据此跳过校验与事件） */
export function hasAnyParam(p: NodeParamDelta | undefined): boolean {
  if (p === undefined) return false;
  return (
    Object.keys(p.nodeRuntimes ?? {}).length > 0 ||
    Object.keys(p.nodeModels ?? {}).length > 0 ||
    Object.keys(p.nodeEfforts ?? {}).length > 0 ||
    Object.keys(p.nodeBudgets ?? {}).length > 0 ||
    Object.keys(p.nodeTimes ?? {}).length > 0
  );
}

/** 只保留非空映射的增量形态（字段省略 = 不改该项）；null 原样保留 = 清除 */
export function paramDeltaOf(p: NodeParamDelta): NodeParamDelta {
  return {
    ...(p.nodeRuntimes !== undefined && Object.keys(p.nodeRuntimes).length > 0 ? { nodeRuntimes: { ...p.nodeRuntimes } } : {}),
    ...(p.nodeModels !== undefined && Object.keys(p.nodeModels).length > 0 ? { nodeModels: { ...p.nodeModels } } : {}),
    ...(p.nodeEfforts !== undefined && Object.keys(p.nodeEfforts).length > 0 ? { nodeEfforts: { ...p.nodeEfforts } } : {}),
    ...(p.nodeBudgets !== undefined && Object.keys(p.nodeBudgets).length > 0 ? { nodeBudgets: { ...p.nodeBudgets } } : {}),
    ...(p.nodeTimes !== undefined && Object.keys(p.nodeTimes).length > 0 ? { nodeTimes: { ...p.nodeTimes } } : {}),
  };
}

/** 增量 → 事件字段（词表是 snake_case；缺省项省略 = 不改该项） */
export function eventFieldsOf(p: NodeParamDelta): Pick<NodeParamsRevisedEvent, 'node_runtimes' | 'node_models' | 'node_efforts' | 'node_budgets' | 'node_times'> {
  return {
    ...(p.nodeRuntimes !== undefined && Object.keys(p.nodeRuntimes).length > 0 ? { node_runtimes: { ...p.nodeRuntimes } } : {}),
    ...(p.nodeModels !== undefined && Object.keys(p.nodeModels).length > 0 ? { node_models: { ...p.nodeModels } } : {}),
    ...(p.nodeEfforts !== undefined && Object.keys(p.nodeEfforts).length > 0 ? { node_efforts: { ...p.nodeEfforts } } : {}),
    ...(p.nodeBudgets !== undefined && Object.keys(p.nodeBudgets).length > 0 ? { node_budgets: { ...p.nodeBudgets } } : {}),
    ...(p.nodeTimes !== undefined && Object.keys(p.nodeTimes).length > 0 ? { node_times: { ...p.nodeTimes } } : {}),
  };
}

/** 人读摘要（supervisor 终端行 / CLI 输出）：清除项写明「回到默认」 */
export function describeParamDelta(p: NodeParamDelta): string {
  const bits: string[] = [];
  for (const [n, r] of Object.entries(p.nodeRuntimes ?? {})) bits.push(`${n}: 运行时 ${r ?? '回到默认'}`);
  for (const [n, m] of Object.entries(p.nodeModels ?? {})) bits.push(`${n}: 模型 ${m ?? '回到默认'}`);
  for (const [n, e] of Object.entries(p.nodeEfforts ?? {})) bits.push(`${n}: 深度 ${e ?? '回到默认'}`);
  for (const [n, b] of Object.entries(p.nodeBudgets ?? {})) bits.push(`${n}: token ${b === null ? '上限 回到默认' : `≤${b}`}`);
  for (const [n, t] of Object.entries(p.nodeTimes ?? {})) bits.push(`${n}: 时限 ${t === null ? '回到默认' : `${t}s`}`);
  return bits.join('；');
}

export interface RuntimeContext {
  fake?: boolean;
  noPlugin?: boolean;
  hasNativeImages?: boolean;
  dshHome?: string;
}

export function checkRuntimeTarget(runtime: RuntimeId, nodes: string, ctx: RuntimeContext) {
  const probe = getRuntime(runtime).probe({ dshHome: ctx.dshHome });
  const label = `节点 ${nodes}（${runtime}）`;
  if (!probe.installed) {
    const install = runtime === 'dsh' ? `\n请运行 ${DSH_INSTALL}` : '';
    throw new Error(`${label}：${runtime} 环境检查未过：未定位到 ${runtime} 命令${install}`);
  }
  if (runtime === 'dsh' && probe.supported !== true) {
    throw new Error(`${label}：dsh 环境检查未过：${dshUpgrade(probe.version)}`);
  }
  const enhanced = !ctx.noPlugin && probe.enhanced;
  if (ctx.hasNativeImages && !runtimeSupportsBlackboxImages(runtime) && !enhanced) {
    throw new Error(`${label}：${runtime} 黑盒模式无法确认图片已送达模型；请启用增强模式（不要带 --no-plugin），或移除图片附件`);
  }
  return { enhanced, version: probe.version };
}

export function checkRuntimeScope(
  graph: Pick<FrozenGraph, 'nodes'>, runtime: RuntimeId, params: NodeParamSet, ctx: RuntimeContext,
): void {
  if (ctx.fake) return;
  for (const id of involvedRuntimes(graph, runtime, params)) {
    const names = graph.nodes.filter(n => effectiveNodeRuntime(runtime, params, n.name) === id).map(n => n.name);
    checkRuntimeTarget(id, names.join(', '), ctx);
  }
}

export function validateNodeParamDelta(
  graph: FrozenGraph,
  runtime: RuntimeId,
  delta: NodeParamDelta,
  currentNodeParams: NodeParamSet = {},
  ctx: RuntimeContext & { launch?: boolean } = {},
): { warnings: readonly string[] } {
  const names = new Set(graph.nodes.map((n) => n.name));
  for (const map of [delta.nodeRuntimes, delta.nodeModels, delta.nodeEfforts, delta.nodeBudgets, delta.nodeTimes] as const) {
    if (map === undefined) continue;
    for (const name of Object.keys(map)) {
      if (!names.has(name)) throw new Error(`节点参数修订引用了当前图 '${graph.id}' 中不存在的节点 '${name}'`);
    }
  }
  for (const [n, v] of Object.entries(delta.nodeBudgets ?? {})) {
    if (v === null) continue;
    if (!Number.isInteger(v) || v <= 0) throw new Error(`节点参数修订：${n} 的 token 上限须为正整数（得到 '${v}'）`);
  }
  for (const [n, v] of Object.entries(delta.nodeTimes ?? {})) {
    if (v === null) continue;
    if (!Number.isInteger(v) || v <= 0) throw new Error(`节点参数修订：${n} 的时限须为正整数秒（得到 '${v}'）`);
  }
  for (const value of Object.values(delta.nodeRuntimes ?? {})) {
    if (value === null && ctx.launch) throw new Error('发起时不能清除节点运行时，请指定 --node-runtime 节点=运行时');
    if (value !== null) parseRuntimeId(value);
  }
  const next = mergeNodeParams(currentNodeParams, delta);
  const warnings: string[] = [];
  const targets = graph.nodes.filter(n => ctx.launch || Object.hasOwn(delta.nodeRuntimes ?? {}, n.name));
  checkRuntimeScope({ nodes: targets }, runtime, next, ctx);
  for (const node of graph.nodes) {
    const n = node.name;
    const switched = Object.hasOwn(delta.nodeRuntimes ?? {}, n);
    const modelChanged = switched || Object.hasOwn(delta.nodeModels ?? {}, n);
    const effortChanged = switched || Object.hasOwn(delta.nodeEfforts ?? {}, n);
    const vision = (ctx.launch || modelChanged) && node.spec.model_requires?.includes('vision');
    if (!modelChanged && !effortChanged && !vision) continue;
    const id = effectiveNodeRuntime(runtime, next, n);
    const adapter = getRuntime(id);
    const label = `节点 ${n}（运行时 ${id}）`;
    const m = next.nodeModels?.[n];
    if ((modelChanged && m !== undefined) || vision) {
      const paths = id === 'dsh' && ctx.dshHome ? { profilePatch: profilePatchPathIn(ctx.dshHome) } : undefined;
      const catalog = paths ? readModelCatalog(paths) : adapter.modelCatalog();
      if (m !== undefined) {
        const hint = `请同批调整或清除 --node-model ${n}=`;
        if (!splitComposite(m)) throw new Error(`${label}：模型 '${m}' 须为 <provider>/<型号> 复合形态；${hint}`);
        if (!catalogIds(catalog).includes(m)) throw new Error(`${label}：未知模型 '${m}'；${hint}`);
      }
      if (vision) {
        const result = checkVisionRequirement([node], next.nodeModels, catalog, paths ? agentBaseModel(paths) : adapter.baseModel());
        if (result.errors.length) throw new Error(`${label} 模型能力拦截（model_requires）：\n- ${result.errors.join('\n- ')}`);
        warnings.push(...result.warnings.map(w => `${label}：${w}`));
      }
    }
    const e = next.nodeEfforts?.[n];
    if (effortChanged && e !== undefined && !adapter.efforts().includes(e)) {
      throw new Error(`${label}：未知思考深度 '${e}'；请同批调整或清除 --node-effort ${n}=`);
    }
  }
  return { warnings };
}

// ── run 级 mailbox：<root>/mailbox/<run>/<requestId>.req.json | .result.json ──

export interface ParamRequest {
  requestId: string;
  source: ParamSource;
  /** 本次增量（值可为 null = 清除） */
  delta: NodeParamDelta;
}

export interface ParamRevisionResult {
  requestId: string;
  ok: boolean;
  /** 被拒绝原因（用户可读） */
  error?: string;
  /** 已落事件的 seq */
  seq?: number;
  /** 本次接受的增量 */
  delta?: NodeParamDelta;
  /** 接受后的有效参数（整体快照） */
  applied?: NodeParamSet;
}

export function paramMailboxDir(root: string, run: string): string {
  return join(root, 'mailbox', run);
}

function requestPathOf(root: string, run: string, requestId: string): string {
  return join(paramMailboxDir(root, run), `${requestId}.req.json`);
}

export function paramResultPath(root: string, run: string, requestId: string): string {
  return join(paramMailboxDir(root, run), `${requestId}.result.json`);
}

/** 原子写入：临时文件 + rename（同卷），读者永远不会看到半截请求 */
function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  writeFileSync(tmp, text);
  try {
    renameSync(tmp, path);
  } catch {
    // Windows 下 rename 不覆盖已存在文件（幂等重写结果）：移走旧文件再换
    try {
      unlinkSync(path);
    } catch {
      // 目标已不在
    }
    renameSync(tmp, path);
  }
}

/** Web / CLI 发起修订：写请求文件，返回 request（request_id 即崩溃幂等键） */
export function writeParamRequest(root: string, run: string, delta: NodeParamDelta, source: ParamSource): ParamRequest {
  const dir = paramMailboxDir(root, run);
  mkdirSync(dir, { recursive: true });
  // 文件名即消费顺序。旧 UUID 排在 z 前；微秒时间前缀区分同毫秒提交，UUID 保留幂等键唯一性。
  const submitted = Math.floor((performance.timeOrigin + performance.now()) * 1000);
  const requestId = `z${submitted}-${randomUUID()}`;
  const req: ParamRequest = { requestId, source, delta: paramDeltaOf(delta) };
  writeAtomic(requestPathOf(root, run, requestId), `${JSON.stringify(req)}\n`);
  return req;
}

export function readParamResult(root: string, run: string, requestId: string): ParamRevisionResult | null {
  const path = paramResultPath(root, run, requestId);
  if (!existsSync(path)) return null;
  try {
    const d = JSON.parse(readFileSync(path, 'utf8')) as ParamRevisionResult;
    return typeof d === 'object' && d !== null && typeof d.ok === 'boolean' ? d : null;
  } catch {
    return null; // 半截结果（极小窗口）：按未就绪处理，调用方继续等
  }
}

function writeParamResult(root: string, run: string, result: ParamRevisionResult): void {
  mkdirSync(paramMailboxDir(root, run), { recursive: true });
  writeAtomic(paramResultPath(root, run, result.requestId), `${JSON.stringify(result)}\n`);
}

/** 待处理请求（按文件名 = request_id 排序，先进先处理） */
export function listParamRequests(root: string, run: string): { path: string; requestId: string }[] {
  const dir = paramMailboxDir(root, run);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith('.req.json'))
    .sort()
    .map((n) => ({ path: join(dir, n), requestId: n.slice(0, -'.req.json'.length) }));
}

/** 读请求；null = 文件不可解析或形态不合法（调用方写拒绝结果并删除，不让客户端无限等）。
 *  映射值可为 null（清除）；其余类型不符即整份请求作废 */
export function readParamRequest(path: string, requestId: string): ParamRequest | null {
  try {
    const d = JSON.parse(readFileSync(path, 'utf8')) as { requestId?: unknown; source?: unknown; delta?: unknown };
    if (typeof d !== 'object' || d === null || typeof d.delta !== 'object' || d.delta === null || Array.isArray(d.delta)) {
      return null;
    }
    const raw = d.delta as Record<string, unknown>;
    const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
    const strMap = (v: unknown): Record<string, string | null> | undefined =>
      isMap(v) && Object.values(v).every((x) => typeof x === 'string' || x === null) ? (v as Record<string, string | null>) : undefined;
    const numMap = (v: unknown): Record<string, number | null> | undefined =>
      isMap(v) && Object.values(v).every((x) => (typeof x === 'number' && Number.isFinite(x)) || x === null)
        ? (v as Record<string, number | null>)
        : undefined;
    for (const key of ['nodeRuntimes', 'nodeModels', 'nodeEfforts']) {
      if (raw[key] !== undefined && strMap(raw[key]) === undefined) return null;
    }
    for (const key of ['nodeBudgets', 'nodeTimes']) {
      if (raw[key] !== undefined && numMap(raw[key]) === undefined) return null;
    }
    const source: ParamSource = d.source === 'web' || d.source === 'resume' ? d.source : 'revise';
    return {
      requestId,
      source,
      delta: paramDeltaOf({
        ...(strMap(raw.nodeRuntimes) !== undefined ? { nodeRuntimes: strMap(raw.nodeRuntimes) as Record<string, RuntimeId | null> } : {}),
        ...(strMap(raw.nodeModels) !== undefined ? { nodeModels: strMap(raw.nodeModels)! } : {}),
        ...(strMap(raw.nodeEfforts) !== undefined ? { nodeEfforts: strMap(raw.nodeEfforts)! } : {}),
        ...(numMap(raw.nodeBudgets) !== undefined ? { nodeBudgets: numMap(raw.nodeBudgets)! } : {}),
        ...(numMap(raw.nodeTimes) !== undefined ? { nodeTimes: numMap(raw.nodeTimes)! } : {}),
      }),
    };
  } catch {
    return null;
  }
}

function eventDeltaOf(ev: NodeParamsRevisedEvent): NodeParamDelta {
  return {
    ...(ev.node_runtimes !== undefined ? { nodeRuntimes: ev.node_runtimes } : {}),
    ...(ev.node_models !== undefined ? { nodeModels: ev.node_models } : {}),
    ...(ev.node_efforts !== undefined ? { nodeEfforts: ev.node_efforts } : {}),
    ...(ev.node_budgets !== undefined ? { nodeBudgets: ev.node_budgets } : {}),
    ...(ev.node_times !== undefined ? { nodeTimes: ev.node_times } : {}),
  };
}

/**
 * 消费 mailbox（只有持锁者调用）：每个请求 → 校验 → 落 node_params_revised → 写结果 → 删请求。
 * - 终态 delivered/aborted 与规划段拒绝；failed 允许（终态不变，随后 resume --retry 用新参数）。
 * - 崩溃落在事件与删请求之间：按 request_id 检出已落事件即视为已接受，补写结果、删除、不重复落事件。
 * - 文件不可解析：写拒绝结果并删除。返回每条结果供调用方打印。
 */
export async function drainParamRequests(input: {
  root: string;
  run: string;
  graph: FrozenGraph;
  runtime: RuntimeId;
  log: EventLog;
  events: Envelope[];
  state?: FoldState;
  context?: RuntimeContext;
  readNativeImages?: () => Promise<boolean>;
}): Promise<ParamRevisionResult[]> {
  const requests = listParamRequests(input.root, input.run);
  if (requests.length === 0) return [];
  const state = input.state ?? fold(input.events);
  const acceptedBy = new Map<string, NodeParamsRevisedEvent & Envelope>();
  for (const ev of input.events) {
    if (ev.type === 'node_params_revised' && ev.request_id !== undefined) acceptedBy.set(ev.request_id, ev);
  }
  const out: ParamRevisionResult[] = [];
  // 同批多条请求依次叠加：后一条的 applied 以前一条已接受为基
  let effective = state.nodeParams;
  for (const r of requests) {
    const prior = acceptedBy.get(r.requestId);
    if (prior !== undefined) {
      const result: ParamRevisionResult = { requestId: r.requestId, ok: true, seq: prior.seq, delta: eventDeltaOf(prior) };
      writeParamResult(input.root, input.run, result);
      try {
        unlinkSync(r.path);
      } catch {
        // 已被并发消费者清走（单写者下不应发生）
      }
      out.push(result);
      continue;
    }
    const req = readParamRequest(r.path, r.requestId);
    let result: ParamRevisionResult;
    let event: NodeParamsRevisedEvent | null = null;
    if (req === null) {
      result = { requestId: r.requestId, ok: false, error: '请求文件不可解析：不是合法的节点参数修订请求' };
    } else if (state.terminal?.status === 'delivered' || state.terminal?.status === 'aborted') {
      result = {
        requestId: r.requestId,
        ok: false,
        error: `run '${input.run}' 已 ${state.terminal.status}，节点参数修订被拒绝（ADR-038）`,
      };
    } else if (state.adopted === null && input.graph.nodes.some((n) => n.spec.produces.includes('graph'))) {
      result = {
        requestId: r.requestId,
        ok: false,
        error: `run '${input.run}' 仍在规划段（执行图尚未采纳），不能修订节点参数——待规划采纳后再提交（ADR-038）`,
      };
    } else {
      try {
        const context = { fake: state.run?.fake, ...input.context };
        if (!context.fake && req.delta.nodeRuntimes && input.readNativeImages) {
          context.hasNativeImages = await input.readNativeImages();
        }
        const { warnings } = validateNodeParamDelta(input.graph, input.runtime, req.delta, effective, context);
        for (const w of warnings) process.stderr.write(`提示：${w}\n`);
        event = {
          type: 'node_params_revised',
          by: 'user',
          request_id: r.requestId,
          source: req.source,
          ...eventFieldsOf(req.delta),
        };
      } catch (e: unknown) {
        result = { requestId: r.requestId, ok: false, error: (e as Error).message };
      }
    }
    if (event !== null) {
      const envelope = input.log.append(event);
      result = {
        requestId: r.requestId,
        ok: true,
        seq: envelope.seq,
        delta: paramDeltaOf(req!.delta),
        applied: (effective = mergeNodeParams(effective, req!.delta)),
      };
    }
    writeParamResult(input.root, input.run, result!);
    try {
      unlinkSync(r.path);
    } catch {
      // 已不在
    }
    out.push(result!);
  }
  return out;
}
