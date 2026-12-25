/**
 * web 用户面 server（v6 M19，design §18 / ADR-011 决策 1–2）：
 * 界面层非机制层——零新事件类型、零新状态、六项资产不动。
 * 读面 = EventLog/fold/git 纯函数复用（与 status/report 同一数据路径）；
 * 动作面 = spawn CLI 子进程；实时性 = SSE 增量尾读 + 客户端 refetch。
 * 仅绑定 127.0.0.1（本机单用户，绑定边界即安全边界）。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { defaultHome, syncMirror, classifySource } from '../repo/project.ts';
import { artifactsRef, inputRef } from '../repo/refs.ts';
import { git, gitBuffer } from '../repo/git.ts';
import { lsArtifacts, sortArtifactsByInst } from '../repo/artifacts/materialize.ts';
import { EventLog } from '../events/log.ts';
import type { Event } from '../events/types.ts';
import { fold, type FoldState } from '../events/fold.ts';
import { groupPidsOf, localLiveness, reconcile, runView, type RunView } from '../report/reconcile.ts';
import { buildRunReport } from '../report/run.ts';
import { readIntegration } from '../repo/integration.ts';
import { collectRunVerdicts, runGraphText } from '../report/verdicts.ts';
import { parseGraph } from '../graph/schema.ts';
import { builtinGraphDir, registeredGraphDir, resolveGraphFile, loadNamedGraph } from '../graph/resolve.ts';
import { loadRegistry } from '../nodespec/registry.ts';
import { readPresetMeta } from '../nodespec/meta.ts';
import { readModelEnv } from './modelenv.ts';
import { catalogIds, checkVisionRequirement, readModelCatalog, splitComposite, profilePatchPath, profilePatchPathIn } from '../nodespec/dshmodels.ts';
import { getRuntime, parseRuntimeId, runtimeSupportsBlackboxImages, type RuntimeId } from '../nodespec/runtime.ts';
import { readCodexModelCatalog, resetCodexAuthCache, resetCodexModelCatalogCache, resetCodexVersionCache } from '../nodespec/codexmodels.ts';
import { readAgyModelCatalog, resetAgyAuthCache, resetAgyModelCatalogCache, resetAgyVersionCache } from '../nodespec/agymodels.ts';
import { filePathOf } from '../pathenv.ts';
import { loadGraph } from '../graph/loader.ts';
import { packageRoot } from '../pkgroot.ts';
import { fmtTokens } from '../scheduler/nodeevents.ts';
import { spawnCli, spawnRecord } from './spawn.ts';
import { checkLaunch } from './launch-check.ts';
import { graphNodePermissionMode } from '../scheduler/process.ts';
import { readParamResult, writeParamRequest } from '../scheduler/params.ts';
import type { NodeParamDelta } from '../events/fold.ts';
import { EventTail } from './tail.ts';
import { decodeSessionLine, foldChatRows, KNOWN_SESSION_FORMAT_VERSIONS } from './dshsessions.ts';
import { ArchiveTail, dshSessionsDir, findSessionArchive, listSessionArchives, readSessionSnapshot } from './dshsessions-io.ts';
import { StudioSession, newStudioSessionId, studioArchiveRoot, studioDir, STUDIO_ARTIFACT, readArtifact, type StudioTurnResult } from '../studio/session.ts';
import type { ChatRow } from './dshsessions.ts';
import { taskExcerpt } from './ui/util.ts';
import { readTaskInput, readTaskInputAttachment } from '../repo/task-input.ts';
import { isNativeImage, validateTaskText } from '../task-input/contract.ts';
import { genRunId } from '../scheduler/loop.ts';
import { MultipartError, multipartBoundary, receiveMultipart } from './multipart.ts';
import { parseAttachmentPlan, RunHttpError, snapshotFromPlan } from './run-input.ts';
import { checkInputVision } from './input-vision.ts';

const HOST = '127.0.0.1';

/** RFC 5987 ext-value：文件名按 UTF-8 百分号编码，除 attr-char 外全部转义。 */
function encodeRfc5987(value: string): string {
  let out = '';
  for (const byte of new TextEncoder().encode(value)) {
    const attr = (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) || [0x21, 0x23, 0x24, 0x26, 0x2b, 0x2d, 0x2e, 0x5e, 0x5f, 0x60, 0x7c, 0x7e].includes(byte);
    out += attr ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** stop_requested 属于整次运行，只有启动与退出之间的请求才与这次尝试有关。 */
function attemptEvidence(events: Event[]) {
  const starts = new Map<string, number>();
  const exits = new Map<string, { code: number; wallS: number; stopRequested?: boolean }>();
  const checks = new Map<string, string[]>();
  const retries = new Map<string, boolean>();
  let stop = -1;
  for (const [index, event] of events.entries()) {
    if (event.type === 'spawned') starts.set(event.inst, index);
    if (event.type === 'stop_requested') stop = index;
    if (event.type === 'attempt_failed') retries.set(event.inst, event.retry);
    if (event.type === 'contract_checked') checks.set(event.inst, event.ok ? [] : event.missing);
    if (event.type !== 'exited') continue;
    const start = starts.get(event.inst);
    exits.set(event.inst, {
      code: event.code, wallS: event.wall_s,
      ...(start !== undefined && stop > start ? { stopRequested: true } : {}),
    });
  }
  return { exits, checks, retries };
}

/** URL 路径分量防注入：slug/runId/制品路径不接受遍历与绝对路径 */
function safeSegment(seg: string): boolean {
  return seg.length > 0 && !seg.startsWith('.') && !seg.startsWith('/') && !seg.includes('..');
}

function jsonResponse(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).byteLength;
    if (size > 8 * 1024 * 1024) throw new RunHttpError('JSON 请求超过 8 MiB 上限', 413);
    chunks.push(c as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

type NodeOverrideParse =
  | {
      ok: true;
      models: Map<string, string | null>;
      efforts: Map<string, string | null>;
      budgets: Map<string, number | null>;
      times: Map<string, number | null>;
    }
  | { ok: false; error: string };

/** POST runs 的节点级覆盖校验（ADR-016 修订二/三）：模型 = <provider>/<型号> ∈ dsh 环境聚合目录、
 * 深度 ∈ REASONING_EFFORTS、预算为正整数 tokens、时限为正整数秒；键合法性（节点名 ∈ 图）由 CLI 在图解析后判。
 * allowClear（ADR-038 revise）：值为 null = 清除该节点该项覆盖——发起期不开此口。 */
function parseNodeOverrides(
  b: Record<string, unknown>,
  runtime: RuntimeId,
  profilePatch: string,
): { ok: true; models: Map<string, string>; efforts: Map<string, string>; budgets: Map<string, number>; times: Map<string, number> } | { ok: false; error: string };
function parseNodeOverrides(
  b: Record<string, unknown>,
  runtime: RuntimeId,
  profilePatch: string,
  allowClear: true,
): NodeOverrideParse;
function parseNodeOverrides(b: Record<string, unknown>, runtime: RuntimeId, profilePatch: string, allowClear = false): NodeOverrideParse {
  const models = new Map<string, string | null>();
  const efforts = new Map<string, string | null>();
  const budgets = new Map<string, number | null>();
  const times = new Map<string, number | null>();
  const catalog = runtime === 'codex'
    ? readCodexModelCatalog()
    : runtime === 'agy'
      ? readAgyModelCatalog()
      : readModelCatalog({ profilePatch });
  const known = catalogIds(catalog);
  const knownEfforts = getRuntime(runtime).efforts();
  if (b.nodeModels !== undefined) {
    if (typeof b.nodeModels !== 'object' || b.nodeModels === null || Array.isArray(b.nodeModels)) {
      return { ok: false, error: 'nodeModels must be an object of node → model' };
    }
    for (const [node, model] of Object.entries(b.nodeModels as Record<string, unknown>)) {
      if (model === null && allowClear) {
        models.set(node, null);
        continue;
      }
      if (typeof model !== 'string') return { ok: false, error: `nodeModels.${node} must be a provider/model string` };
      if (splitComposite(model) === null || !known.includes(model)) {
        return { ok: false, error: `nodeModels.${node} 未知模型 '${model}'（值域 = <provider>/<型号>，已知：${known.join(', ')}）` };
      }
      models.set(node, model);
    }
  }
  if (b.nodeEfforts !== undefined) {
    if (typeof b.nodeEfforts !== 'object' || b.nodeEfforts === null || Array.isArray(b.nodeEfforts)) {
      return { ok: false, error: 'nodeEfforts must be an object of node → effort' };
    }
    for (const [node, effort] of Object.entries(b.nodeEfforts as Record<string, unknown>)) {
      if (effort === null && allowClear) {
        efforts.set(node, null);
        continue;
      }
      if (typeof effort !== 'string') return { ok: false, error: `nodeEfforts.${node} must be an effort string` };
      if (!knownEfforts.includes(effort)) {
        return { ok: false, error: `nodeEfforts.${node} 未知思考深度 '${effort}'（运行时 ${runtime}，已知：${knownEfforts.join(', ')}）` };
      }
      efforts.set(node, effort);
    }
  }
  if (b.nodeBudgets !== undefined) {
    if (typeof b.nodeBudgets !== 'object' || b.nodeBudgets === null || Array.isArray(b.nodeBudgets)) {
      return { ok: false, error: 'nodeBudgets must be an object of node → tokens' };
    }
    for (const [node, tokens] of Object.entries(b.nodeBudgets as Record<string, unknown>)) {
      if (tokens === null && allowClear) {
        budgets.set(node, null);
        continue;
      }
      if (typeof tokens !== 'number' || !Number.isInteger(tokens) || tokens <= 0) {
        return { ok: false, error: `nodeBudgets.${node} must be a positive integer (tokens)` };
      }
      budgets.set(node, tokens);
    }
  }
  if (b.nodeTimes !== undefined) {
    if (typeof b.nodeTimes !== 'object' || b.nodeTimes === null || Array.isArray(b.nodeTimes)) {
      return { ok: false, error: 'nodeTimes must be an object of node → seconds' };
    }
    for (const [node, seconds] of Object.entries(b.nodeTimes as Record<string, unknown>)) {
      if (seconds === null && allowClear) {
        times.set(node, null);
        continue;
      }
      if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds <= 0) {
        return { ok: false, error: `nodeTimes.${node} must be a positive integer (seconds)` };
      }
      times.set(node, seconds);
    }
  }
  return { ok: true, models, efforts, budgets, times };
}

/** run 摘要（对齐 cmdStatus 列表行语义：状态/完成数/门禁/孤儿/任务截断） */
/**
 * run 摘要（列表行语义对齐 cmdStatus，例外：orphans 是进程组探测后的真孤儿数，fold 原始口径含在跑实例）。
 * 状态推导统一走 reconcile（ADR-019）：终态 > 门禁驻留（interrupted）> 探活三态（running/stopped/
 * stopped-unknown）——「supervisor 死了」进不了事件日志，锁文件是存活唯一事实源，join 单点在 reconcile。
 */
interface RunSummary {
  run: string;
  graph: string;
  graphRev: number;
  revisions: RunView['revisions'];
  status: string;
  done: number;
  total: number;
  awaitingGate: boolean;
  /** 失败 run 可续命（ADR-034，reconcile 推导）：前端只渲染，不自行判定 */
  reopenable: boolean;
  orphans: number;
  task: string | null;
  /** run 级运行时（ADR-032）：新日志必有；旧日志缺席 = dsh，不造假补值 */
  runtime?: RuntimeId;
  updatedAt?: number;
}

function summarize(runId: string, view: RunView): RunSummary {
  return {
    run: runId,
    graph: view.graph,
    graphRev: view.graphRev,
    revisions: view.revisions,
    status: view.status,
    done: view.done,
    total: view.total,
    awaitingGate: view.awaitingGate,
    reopenable: view.reopenable,
    orphans: view.orphans.length,
    task: view.task ?? null,
    ...(view.runtime !== undefined ? { runtime: view.runtime } : {}),
    ...(view.updatedAt !== undefined ? { updatedAt: view.updatedAt } : {}),
  };
}

function projectRoot(home: string, slug: string): string {
  return join(home, 'projects', slug);
}

function eventsDirOf(home: string, slug: string): string {
  return join(projectRoot(home, slug), 'events');
}

/** 目录浏览一层（添加项目选目录）：只列子目录，标隐藏（点开头）与 git 仓库根；上限防超大目录拖垮响应 */
function listDirLevel(root: string): {
  path: string;
  entries: { name: string; path: string; hidden: boolean; repo: boolean }[];
  truncated: boolean;
} {
  let names: string[] = [];
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    throw new Error(`无法读取目录：${root}`);
  }
  names.sort((a, b) => (a.startsWith('.') ? 1 : 0) - (b.startsWith('.') ? 1 : 0) || a.localeCompare(b));
  const MAX = 2000;
  const truncated = names.length > MAX;
  if (truncated) names = names.slice(0, MAX);
  const entries = names.map((name) => {
    const p = join(root, name);
    return { name, path: p, hidden: name.startsWith('.'), repo: existsSync(join(p, '.git')) };
  });
  return { path: root, entries, truncated };
}

/** 可达卷根（盘符）清单——添加项目弹层的「位置」行据此让用户切到 C:/D: 等其它磁盘。
 *  能力探测即事实、无静态平台分支：Windows 上 A:–Z: 逐个探测（不存在的盘符 existsSync 立即 false，
 *  26 次 stat 代价可忽略），POSIX 上 `C:\` 不是绝对路径、直接跳过 → 空表，界面层据此不渲染该行。
 *  每次请求重算（U 盘/网络盘可随时增减，不做缓存）。 */
function listVolumes(): { name: string; path: string }[] {
  const out: { name: string; path: string }[] = [];
  for (let c = 65; c <= 90; c++) {
    const letter = String.fromCharCode(c);
    const root = `${letter}:\\`;
    if (!isAbsolute(root)) continue;
    if (existsSync(root)) out.push({ name: `${letter}:`, path: root });
  }
  return out;
}

function listRuns(home: string, slug: string, limit: number): RunSummary[] {
  const dir = eventsDirOf(home, slug);
  if (!existsSync(dir)) return [];
  const out: RunSummary[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().reverse()) {
    const id = f.slice(0, -'.jsonl'.length);
    out.push(summarize(id, runView({ eventsFile: join(dir, f), root: projectRoot(home, slug) })));
    if (out.length >= limit) break;
  }
  return out;
}

function loadRun(home: string, slug: string, runId: string) {
  const file = join(eventsDirOf(home, slug), `${runId}.jsonl`);
  if (!existsSync(file)) return null;
  return { file, events: new EventLog(file).readAll() };
}

/** composer 决策记录（readDecision 同型，读侧容忍缺失/坏 JSON） */
function readArtifactJson(repoDir: string, ref: string, path: string): Promise<unknown | null> {
  return gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir })
    .then((buf) => JSON.parse(new TextDecoder().decode(buf)) as unknown)
    .catch(() => null);
}

/** run 执行图数据四形态（ADR-011 决策 6 + M21 注册处）：采纳图制品 → 注册图按 id → 内置图按 id → 诚实降级 */

export interface WebServerHandle {
  server: Server;
  port: number;
  close: () => void;
}

/** 决策记录所在实例：采纳实例优先；未采纳时取最近一个登记了 routing-decision.json 的实例
 *  （规划拒绝出口，ADR-010 决策 11）——只从登记事实推导，不猜 */
function decisionInstOf(state: FoldState): string | undefined {
  if (state.adopted) return state.adopted.inst;
  let latest: string | undefined;
  for (const reg of state.registrations.values()) {
    for (const b of reg.blobs) {
      if (b.p.endsWith('/routing-decision.json')) latest = b.p.slice(0, b.p.lastIndexOf('/'));
    }
  }
  return latest;
}

export function startWebServer(opts: {
  home?: string;
  presetsDir?: string;
  port?: number;
  /** dsh 会话档根（$DSH_HOME 语义；测试注夹具目录用） */
  dshHome?: string;
}): Promise<WebServerHandle> {
  const home = opts.home ?? defaultHome();
  const presetsDir = opts.presetsDir;
  const checkOptions = { home, presetsDir, dshHome: opts.dshHome };
  const sessionsDir = dshSessionsDir(opts.dshHome);
  const sseTimers = new Set<ReturnType<typeof setInterval>>();
  // 构图会话表（M22 ADR-013）：id → 受管会话（内存态 = 真/假身份与可继续对话的唯一载体，
  // 磁盘零状态文件——server 重启后历史会话只读呈现，继续对话 = 开新会话）；轮进程短命且
  // 产物/档幂等可恢复，server 退出不杀在跑轮（对齐 spawnCli 哲学）；busy 由 inFlightTurns 推导
  const studioSessions = new Map<string, StudioSession>();
  const inFlightTurns = new Set<string>();
  // 轮次结果观测面（内存态，重启即失——非状态源，只呈现；§8.43：修复「失败静默无观测」）
  const lastTurns = new Map<string, StudioTurnResult>();

  function studioRegistry(): ReturnType<typeof loadRegistry> {
    return loadRegistry(presetsDir ?? join(home, 'presets'));
  }

  /** 会话读路径（不依赖活跃对象）：多档拼接 rows + 工件验证态（valid 时附图文档）+ 上轮结果观测 */
  function studioSnapshotFor(id: string): {
    id: string;
    turns: number;
    busy: boolean;
    active: boolean;
    rows: ChatRow[];
    artifact: ReturnType<typeof readArtifact>;
    graph?: unknown;
    lastTurn?: { turn: number; exitCode: number | null; timedOut: boolean; stderr: string; reply: string };
    /** 首条用户消息摘要 + 起止时间（列表行呈现用；0 轮会话缺省） */
    firstMessage?: string;
    startedAt?: number;
    updatedAt?: number;
  } | null {
    const dir = join(studioDir(home), id);
    if (!safeSegment(id) || !existsSync(dir)) return null;
    // 双根合并（ADR-013 决策 6 修订）：FAKE 档在会话目录本地根，真档在 dsh 会话根——一会话只落其一
    const archives = [...listSessionArchives(studioArchiveRoot(dir), dir), ...listSessionArchives(sessionsDir, dir)]
      .sort((a, b) => a.header.createdAt - b.header.createdAt || (a.file < b.file ? -1 : 1));
    const rows = archives.flatMap((a) => {
      try {
        return readSessionSnapshot(a.file).rows;
      } catch {
        return []; // 坏档跳过（呈现宽容）
      }
    });
    const artifact = readArtifact(dir, studioRegistry());
    let graph: unknown;
    if (artifact.valid) {
      try {
        graph = parseGraph(readFileSync(join(dir, STUDIO_ARTIFACT), 'utf8'));
      } catch {
        // 理论不可达（readArtifact 刚验证过）；graph 缺省由前端按不可预览处理
      }
    }
    const firstUser = rows.find((r) => r.kind === 'user');
    const startedAt = archives[0]?.header.createdAt;
    const times = rows.map((r) => r.time).filter((t) => t > 0);
    const updatedAt = times.length > 0 ? Math.max(...times) : startedAt;
    return {
      id,
      turns: archives.length,
      busy: inFlightTurns.has(id),
      active: studioSessions.has(id),
      rows,
      artifact,
      ...(graph !== undefined ? { graph } : {}),
      ...(lastTurns.get(id) !== undefined ? { lastTurn: lastTurns.get(id) } : {}),
      ...(firstUser !== undefined && firstUser.kind === 'user' ? { firstMessage: taskExcerpt(firstUser.text) } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
  }

  /**
   * 会话列表：活跃表 ∪ 磁盘目录（轮次与工件态现场读）。0 轮会话也呈现——
   * 首轮即失败的会话没有档可落（§8.43 轮内 attempt 语义），滤掉会使用户丢失死因入口；
   * 空呈现由前端按「无徽标 + 0 轮」处理。
   */
  function studioList(): {
    id: string;
    turns: number;
    busy: boolean;
    active: boolean;
    valid: boolean;
    graphId?: string;
    firstMessage?: string;
    updatedAt?: number;
    lastFailTurn?: number;
  }[] {
    const ids = new Set<string>([...studioSessions.keys(), ...studioSessionsOnDisk()]);
    const out: {
      id: string;
      turns: number;
      busy: boolean;
      active: boolean;
      valid: boolean;
      graphId?: string;
      firstMessage?: string;
      updatedAt?: number;
      lastFailTurn?: number;
    }[] = [];
    for (const id of ids) {
      const snap = studioSnapshotFor(id);
      if (snap === null) continue;
      const lt = snap.lastTurn;
      out.push({
        id,
        turns: snap.turns,
        busy: snap.busy,
        active: snap.active,
        valid: snap.artifact.valid,
        ...(snap.artifact.graphId !== undefined ? { graphId: snap.artifact.graphId } : {}),
        ...(snap.firstMessage !== undefined ? { firstMessage: snap.firstMessage } : {}),
        ...(snap.updatedAt !== undefined ? { updatedAt: snap.updatedAt } : {}),
        ...(lt !== undefined && (lt.exitCode !== 0 || lt.timedOut) ? { lastFailTurn: lt.turn } : {}),
      });
    }
    out.sort((a, b) => (a.id < b.id ? 1 : -1));
    return out;
  }

  function studioSessionsOnDisk(): string[] {
    try {
      return readdirSync(studioDir(home)).filter((d) => safeSegment(d));
    } catch {
      return [];
    }
  }

  /** 发一轮（fire-and-forget——回合完成由 SSE 快照流反映；结果存 lastTurns 供观测） */
  function fireStudioTurn(s: StudioSession, message: string): void {
    inFlightTurns.add(s.id);
    lastTurns.delete(s.id);
    void s
      .send(message)
      .then((r) => {
        lastTurns.set(s.id, { ...r, stderr: r.stderr.slice(0, 2000), reply: r.reply.slice(0, 2000) });
      })
      .finally(() => inFlightTurns.delete(s.id));
  }

  async function postRun(req: IncomingMessage, res: ServerResponse, slug: string, repoDir: string): Promise<void> {
    let staging: string | undefined;
    let snapshot: Awaited<ReturnType<typeof snapshotFromPlan>> | null = null;
    let spawned = false;
    let runId = '';
    try {
      let raw: unknown;
      let plan: ReturnType<typeof parseAttachmentPlan> | undefined;
      let uploadFiles: readonly string[] = [];
      const contentType = req.headers['content-type'];
      if (contentType !== undefined && contentType.toLowerCase().startsWith('multipart/form-data')) {
        const boundary = multipartBoundary(contentType);
        let prepared: ReturnType<typeof prepareLaunch> | undefined;
        const received = await receiveMultipart(req, boundary, join(repoDir, 'input-tmp'), (bytes) => {
          try {
            raw = JSON.parse(bytes.toString('utf8')) as unknown;
          } catch {
            throw new RunHttpError('request 部分不是有效 JSON');
          }
          plan = parseAttachmentPlan(raw);
          prepared = prepareLaunch(raw, plan);
          return plan.uploads.length;
        });
        staging = received.staging;
        uploadFiles = received.files;
        if (prepared === undefined || plan === undefined) throw new RunHttpError('缺少发起参数');
        return await finishLaunch(prepared, plan, uploadFiles);
      }
      raw = await readBody(req);
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new RunHttpError('body must be JSON');
      plan = parseAttachmentPlan(raw);
      if (plan.order.length > 0) throw new RunHttpError('附件发起必须使用 multipart/form-data');
      return await finishLaunch(prepareLaunch(raw, plan), plan, uploadFiles);

      function prepareLaunch(value: unknown, attachments: ReturnType<typeof parseAttachmentPlan>): {
        task: string;
        runtime: RuntimeId;
        fake: boolean;
        tail: string[];
      } {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RunHttpError('body must be JSON');
        const b = value as Record<string, unknown>;
        const task = typeof b.task === 'string' ? b.task.trim() : '';
        try {
          validateTaskText(task, attachments.order.length);
        } catch (error) {
          throw new RunHttpError((error as Error).message);
        }
        if (task.length === 0 && attachments.order.length === 0) throw new RunHttpError('task required（仅附件发起可省略）');
        let runtime: RuntimeId;
        try {
          runtime = parseRuntimeId(typeof b.runtime === 'string' ? b.runtime : undefined);
        } catch (error) {
          throw new RunHttpError((error as Error).message);
        }
        const tail: string[] = [];
        if (typeof b.graph === 'string' && b.graph.length > 0) tail.push('--graph', b.graph);
        if (typeof b.base === 'string' && b.base.length > 0) tail.push('--base', b.base);
        const fake = b.fake === true;
        if (fake) tail.push('--fake');
        if (typeof b.budget === 'number' && Number.isInteger(b.budget) && b.budget > 0) tail.push('--budget', String(b.budget));
        if (typeof b.inject === 'string' && b.inject.length > 0) tail.push('--inject', b.inject);
        if (typeof b.jobs === 'number' && Number.isInteger(b.jobs) && b.jobs > 0) tail.push('--jobs', String(b.jobs));
        const overrides = parseNodeOverrides(
          b,
          runtime,
          opts.dshHome !== undefined ? profilePatchPathIn(opts.dshHome) : profilePatchPath(),
        );
        if (!overrides.ok) throw new RunHttpError(overrides.error);
        if (
          (overrides.models.size > 0 || overrides.efforts.size > 0 || overrides.budgets.size > 0 || overrides.times.size > 0) &&
          (typeof b.graph !== 'string' || b.graph.length === 0)
        ) {
          throw new RunHttpError('nodeModels/nodeEfforts/nodeBudgets/nodeTimes 需要显式 graph（缺省路径由 composer 现场构图）');
        }
        if (b.fake !== true) {
          const graph = typeof b.graph === 'string' ? b.graph : undefined;
          const check = checkLaunch({ ...checkOptions, graph, runtime, allowFile: true });
          if (check.block) throw new RunHttpError('任务尚未发起，请检查运行环境。', 400, check);
        }
        if (typeof b.graph === 'string' && b.graph.length > 0) {
          try {
            const registry = loadRegistry(presetsDir ?? join(home, 'presets'));
            const frozen = existsSync(b.graph)
              ? loadGraph(readFileSync(b.graph, 'utf8'), registry, { ctx: b.graph })
              : loadNamedGraph(b.graph, registry, home);
            const vision = checkVisionRequirement(
              frozen.nodes.map((n) => ({ name: n.name, spec: n.spec })),
              Object.fromEntries(overrides.models),
              runtime === 'codex'
                ? readCodexModelCatalog()
                : runtime === 'agy'
                  ? readAgyModelCatalog()
                  : readModelCatalog({
                      profilePatch: opts.dshHome !== undefined ? profilePatchPathIn(opts.dshHome) : profilePatchPath(),
                    }),
              getRuntime(runtime).baseModel(),
            );
            if (vision.errors.length > 0) {
              throw new RunHttpError(`模型能力拦截（model_requires）：${vision.errors.join('；')}`);
            }
          } catch (error) {
            if (error instanceof RunHttpError) throw error;
            // 预检尽力而为：图/注册表解析异常交 CLI
          }
        }
        if (overrides.models.size > 0) tail.push('--node-model', [...overrides.models].map(([n, t]) => `${n}=${t}`).join(','));
        if (overrides.efforts.size > 0) tail.push('--node-effort', [...overrides.efforts].map(([n, t]) => `${n}=${t}`).join(','));
        if (overrides.budgets.size > 0) tail.push('--node-budget', [...overrides.budgets].map(([n, t]) => `${n}=${t}`).join(','));
        if (overrides.times.size > 0) tail.push('--node-time', [...overrides.times].map(([n, s]) => `${n}=${s}`).join(','));
        if (presetsDir !== undefined) tail.push('--presets', presetsDir);
        return { task, runtime, fake, tail };
      }

      async function finishLaunch(
        launch: { task: string; runtime: RuntimeId; fake: boolean; tail: string[] },
        attachments: ReturnType<typeof parseAttachmentPlan>,
        files: readonly string[],
      ): Promise<void> {
        runId = genRunId();
        if (existsSync(join(home, 'projects', slug, 'events', `${runId}.jsonl`))) {
          throw new RunHttpError('run id 冲突，请重试', 409);
        }
        snapshot = await snapshotFromPlan(repoDir, home, slug, runId, launch.task, attachments, files);
        if (!launch.fake && !runtimeSupportsBlackboxImages(launch.runtime) &&
            snapshot.manifest.files.some((file) => isNativeImage(file.mediaType)) && !getRuntime(launch.runtime).probe().enhanced) {
          throw new RunHttpError(
            launch.runtime === 'agy'
              ? 'agy 黑盒模式无法确认图片已送达模型；请确认 agy 桥接可用，或移除图片附件'
              : 'dsh 黑盒模式无法确认图片已送达模型；请安装 orchestra-node 增强件，或移除图片附件',
          );
        }
        const args = [
          'run', '--project', slug, '--run', runId, '--input', snapshot.commit,
          '--home', home, '--runtime', launch.runtime, ...launch.tail,
        ];
        const pid = spawnCli(args);
        spawned = true;
        jsonResponse(res, 202, { ok: true, pid, runId });
      }
    } catch (error) {
      if (snapshot !== null && !spawned && runId !== '') {
        await git(['update-ref', '-d', inputRef(runId)], { gitDir: repoDir }).catch(() => undefined);
      }
      const status = error instanceof RunHttpError || error instanceof MultipartError ? error.status : 500;
      const check = error instanceof RunHttpError ? error.check : undefined;
      jsonResponse(res, status, { error: (error as Error).message, ...(check !== undefined ? { check } : {}) });
    } finally {
      if (staging !== undefined) rmSync(staging, { recursive: true, force: true });
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((e: Error) => {
      const status = e instanceof RunHttpError || e instanceof MultipartError ? e.status : 500;
      jsonResponse(res, status, { error: e.message });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    const parts = url.pathname.split('/').filter((p) => p.length > 0);

    if (parts[0] !== 'api') return serveStatic(url.pathname, res);

    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'launch-check') {
      const graph = url.searchParams.get('graph') ?? '';
      if (graph && !/^[a-z0-9][a-z0-9-]*(?:@\d+\.(?:x|\d+\.(?:x|\d+)))?$/.test(graph)) {
        return jsonResponse(res, 400, { error: '请选择图库中的流程。' });
      }
      res.setHeader('Cache-Control', 'no-store');
      let runtime: RuntimeId;
      try {
        runtime = parseRuntimeId(url.searchParams.get('runtime') ?? undefined);
      } catch (e) {
        return jsonResponse(res, 400, { error: (e as Error).message });
      }
      // web 常驻：codex / agy 的版本 / 登录态 / 模型目录探测有进程级缓存——预检是用户主动的「重新检查」，
      // 重置后再探，装好 / 登录后不必重启网页服务（目录非空时后续 /api/models 仍走缓存，不反复起探测进程）
      resetCodexVersionCache();
      resetCodexAuthCache();
      resetCodexModelCatalogCache();
      resetAgyVersionCache();
      resetAgyAuthCache();
      resetAgyModelCatalogCache();
      const studio = url.searchParams.get('studio') === '1';
      const check = checkLaunch({ ...checkOptions, graph, runtime, studio });
      if (!studio && url.searchParams.get('images') === '1') {
        check.inputVision = checkInputVision({ graph, runtime, home, presetsDir });
      }
      return jsonResponse(res, 200, check);
    }

    // /api/projects —— GET = 项目清单；POST = 添加项目（目录选择或 Git URL → spawn CLI init，动作面纪律）
    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'projects') {
      const body = await readBody(req);
      if (body === null || typeof body !== 'object') {
        return jsonResponse(res, 400, { error: 'body must be JSON' });
      }
      const b = body as Record<string, unknown>;
      // URL 形态（ADR-021）：判定走 classifySource 单一咽喉（与 CLI init 同一执法点），
      // 非 url 形态/危险形态一律 400——服务端执法，前端零重复判定
      const url = typeof b.url === 'string' ? b.url.trim() : '';
      if (url !== '') {
        const path = typeof b.path === 'string' ? b.path.trim() : '';
        if (path !== '') {
          return jsonResponse(res, 400, { error: 'path 与 url 二选一' });
        }
        const cls = classifySource(url);
        if (!('form' in cls)) {
          return jsonResponse(res, 400, { error: cls.error });
        }
        if (cls.form.kind !== 'url') {
          return jsonResponse(res, 400, { error: `不构成 URL 源形态（需 https:// git@ ssh:// file:// 前缀；本地目录请用 path 字段）：${url}` });
        }
        const pid = spawnCli(['init', cls.form.url, '--home', home]);
        return jsonResponse(res, 202, { ok: true, pid });
      }
      const path = typeof b.path === 'string' ? b.path.trim() : '';
      if (path.length === 0) return jsonResponse(res, 400, { error: 'path required（要接入的本地 git 仓库目录）' });
      if (!isAbsolute(path)) return jsonResponse(res, 400, { error: '本地路径必须是绝对路径' });
      if (!existsSync(path) || !statSync(path).isDirectory()) {
        return jsonResponse(res, 400, { error: `目录不存在：${path}` });
      }
      const pid = spawnCli(['init', path, '--home', home]);
      return jsonResponse(res, 202, { ok: true, pid });
    }
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'projects') {
      const projectsDir = join(home, 'projects');
      const projects: { slug: string; runs: RunSummary[] }[] = [];
      if (existsSync(projectsDir)) {
        for (const slug of readdirSync(projectsDir).sort()) {
          if (!safeSegment(slug)) continue;
          if (!existsSync(join(projectsDir, slug, 'repo.git'))) continue;
          projects.push({ slug, runs: listRuns(home, slug, 50) });
        }
      }
      return jsonResponse(res, 200, { home, projects });
    }

    // /api/fs/list —— 目录浏览（添加项目弹层选目录；缺省用户主目录；界面层只读面）
    // drives = 可达盘符根（Windows 多盘符；POSIX 空表）——浏览起点不限于用户主目录所在卷
    if (req.method === 'GET' && parts.length === 3 && parts[1] === 'fs' && parts[2] === 'list') {
      const start = (url.searchParams.get('path') ?? '').trim();
      if (start !== '' && !isAbsolute(start)) {
        return jsonResponse(res, 400, { error: '目录路径必须是绝对路径' });
      }
      const root = start === '' ? homedir() : start;
      try {
        return jsonResponse(res, 200, { home: homedir(), drives: listVolumes(), ...listDirLevel(root) });
      } catch (e) {
        return jsonResponse(res, 500, { error: (e as Error).message });
      }
    }

    // /api/graphs 与 /api/presets（图库/图工坊预览与节点契约读面的数据源）；图清单 = 注册处 + 内置并列（M21）
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'graphs') {
      const graphs: { id: string; nodes: number; source: string; description?: string }[] = [];
      const seen = new Set<string>();
      for (const d of [
        { dir: registeredGraphDir(home), source: 'registered' },
        { dir: builtinGraphDir(), source: 'builtin' },
      ]) {
        let files: string[] = [];
        try {
          files = readdirSync(d.dir).filter((f) => f.endsWith('.yml')).sort();
        } catch {
          continue; // 目录不存在：该来源空清单
        }
        for (const f of files) {
          try {
            const doc = parseGraph(readFileSync(join(d.dir, f), 'utf8'));
            const id = `${doc.name}@${doc.version}`;
            // 清单去重（同 id 双目录时按注册处在先；解析该 id 会歧义报错，由详情端点如实呈现）
            if (seen.has(id)) continue;
            seen.add(id);
            graphs.push({
              id,
              nodes: Object.keys(doc.nodes).length,
              source: d.source,
              ...(doc.description !== undefined ? { description: doc.description } : {}),
            });
          } catch {
            // 坏文件不影响清单其余条目
          }
        }
      }
      return jsonResponse(res, 200, { graphs });
    }
    // /api/spawns/:pid —— 动作面子进程退出态查询（只读）：spawn 早死（preset 缺失等）时
    // 呈现面据此给根因，替代「15s 未发现新 run」的泛泛提示；进程还在跑则如实报未退出
    if (req.method === 'GET' && parts.length === 3 && parts[1] === 'spawns') {
      const pid = Number(parts[2]);
      const rec = Number.isInteger(pid) && pid > 0 ? spawnRecord(pid) : undefined;
      if (rec === undefined) return jsonResponse(res, 404, { error: `no spawn record for pid '${parts[2]}'` });
      return jsonResponse(res, 200, {
        exited: rec.exited,
        ...(rec.exited ? { code: rec.code, ...(rec.signal !== null ? { signal: rec.signal } : {}) } : {}),
        output: rec.output,
      });
    }
    // /api/graphs/:id —— 图库单图预览（注册处 → 内置 双目录解析；id 经 URL 编码）
    if (req.method === 'GET' && parts.length === 3 && parts[1] === 'graphs') {
      const id = decodeURIComponent(parts[2]!);
      if (id.includes('/') || id.includes('\\')) {
        return jsonResponse(res, 404, { error: `bad graph id '${id}'` });
      }
      try {
        const hit = resolveGraphFile(id, [
          { dir: registeredGraphDir(home), source: 'registered' },
          { dir: builtinGraphDir(), source: 'builtin' },
        ]);
        return jsonResponse(res, 200, {
          available: true,
          source: hit.source,
          graphId: id,
          graph: parseGraph(readFileSync(hit.file, 'utf8')),
        });
      } catch (e) {
        return jsonResponse(res, 200, { available: false, graphId: id, reason: (e as Error).message });
      }
    }

    // /api/studio（M22 图工坊，ADR-013）：读面 = 列表/快照/SSE（会话档多档拼接 + 工件验证态，
    // 折叠只在 server）；创建/发消息 = 受管子进程（交互必需）；定稿 = spawn CLI graphs register
    if (parts[1] === 'studio' && parts[2] === 'sessions') {
      if (req.method === 'GET' && parts.length === 3) {
        return jsonResponse(res, 200, { sessions: studioList() });
      }
      if (req.method === 'POST' && parts.length === 3) {
        const body = await readBody(req);
        if (body === null || typeof body !== 'object') return jsonResponse(res, 400, { error: 'body must be JSON' });
        const b = body as Record<string, unknown>;
        const message = typeof b.message === 'string' ? b.message.trim() : '';
        if (message.length === 0) return jsonResponse(res, 400, { error: 'message required' });
        const fake = b.fake === true; // web 不再提供演示模式：缺省真会话（显式 fake=true 仅供测试/自动化，产品面不展示）
        if (!fake) {
          const check = checkLaunch({ ...checkOptions, studio: true });
          if (check.block) return jsonResponse(res, 400, { error: '构图条件未满足，请检查运行环境。', check });
        }
        const plan = Array.isArray(b.plan)
          ? (b.plan as unknown[]).filter((x): x is string => typeof x === 'string')
          : undefined;
        let s: StudioSession;
        try {
          s = new StudioSession({
            id: newStudioSessionId(),
            home,
            registry: studioRegistry(),
            dshHome: opts.dshHome,
            fake,
            ...(plan !== undefined ? { fakePlan: plan } : {}),
          });
        } catch (e) {
          return jsonResponse(res, 400, { error: (e as Error).message });
        }
        studioSessions.set(s.id, s);
        fireStudioTurn(s, message);
        return jsonResponse(res, 202, { id: s.id });
      }
      if (parts.length >= 4) {
        const id = parts[3]!;
        if (!safeSegment(id)) return jsonResponse(res, 404, { error: `no studio session '${id}'` });
        if (req.method === 'GET' && parts.length === 4) {
          const snap = studioSnapshotFor(id);
          if (snap === null) return jsonResponse(res, 404, { error: `no studio session '${id}'` });
          return jsonResponse(res, 200, snap);
        }
        if (req.method === 'GET' && parts.length === 5 && parts[4] === 'stream') {
          if (studioSnapshotFor(id) === null) return jsonResponse(res, 404, { error: `no studio session '${id}'` });
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          let last = '';
          const pump = (): void => {
            const snap = studioSnapshotFor(id);
            if (snap === null) return;
            const lt = snap.lastTurn;
            const key = JSON.stringify([
              snap.turns,
              snap.busy,
              snap.artifact.valid,
              snap.artifact.graphId,
              snap.rows.length,
              lt?.turn ?? null,
              lt?.exitCode ?? null,
              lt?.timedOut ?? null,
              lt?.stderr.length ?? null,
            ]);
            if (key !== last) {
              last = key;
              res.write(`data: ${JSON.stringify(snap)}\n\n`);
            }
          };
          pump();
          const dataTimer = setInterval(pump, 300);
          const beatTimer = setInterval(() => {
            res.write(': ping\n\n');
          }, 15_000);
          sseTimers.add(dataTimer);
          sseTimers.add(beatTimer);
          req.on('close', () => {
            clearInterval(dataTimer);
            clearInterval(beatTimer);
            sseTimers.delete(dataTimer);
            sseTimers.delete(beatTimer);
          });
          return;
        }
        if (req.method === 'POST' && parts.length === 5 && parts[4] === 'messages') {
          const s = studioSessions.get(id);
          if (s === undefined) {
            return jsonResponse(res, 409, { error: '会话不在活跃表（server 重启后历史会话只读）——请开新会话继续' });
          }
          if (inFlightTurns.has(id)) return jsonResponse(res, 409, { error: '本轮进行中，回合完成后发送' });
          const body = await readBody(req);
          const text = body !== null && typeof body === 'object' && typeof (body as Record<string, unknown>).text === 'string'
            ? ((body as Record<string, unknown>).text as string).trim()
            : '';
          if (text.length === 0) return jsonResponse(res, 400, { error: 'text required' });
          fireStudioTurn(s, text);
          return jsonResponse(res, 202, { ok: true });
        }
        if (req.method === 'POST' && parts.length === 5 && parts[4] === 'finalize') {
          const snap = studioSnapshotFor(id);
          if (snap === null) return jsonResponse(res, 404, { error: `no studio session '${id}'` });
          if (!snap.artifact.present) return jsonResponse(res, 400, { error: '尚无图工件，无可定稿' });
          if (!snap.artifact.valid) {
            return jsonResponse(res, 400, { error: `图工件未过静态验证，修正后才能定稿：${snap.artifact.errors}` });
          }
          if (snap.busy) return jsonResponse(res, 409, { error: '本轮进行中，回合完成后定稿' });
          const args = ['graphs', 'register', join(studioDir(home), id, STUDIO_ARTIFACT), '--home', home];
          if (presetsDir !== undefined) args.push('--presets', presetsDir);
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid, graphId: snap.artifact.graphId });
        }
      }
    }
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'presets') {
      // 全字段契约（node-spec 原文事实 + preset.yml 人读元数据 join）：图节点详情「能做什么/产出什么」的数据源（design §18 契约读面）
      // 两层合成（ADR-036）：随包 + 用户目录；preset.yml 按该 id 的来源目录取
      const registry = loadRegistry(presetsDir ?? join(home, 'presets'));
      const presets = [...registry.specs.values()].map((s) => ({
        id: s.id,
        version: s.version,
        ...readPresetMeta(registry.presetDir(s.id)),
        consumes: s.consumes,
        produces: s.produces,
        outputs: s.outputs,
        completion: s.completion,
        evidence: s.evidence,
        budget: s.budget,
        environment: s.environment,
        ...(s.model !== undefined ? { model: s.model } : {}),
        ...(s.model_requires !== undefined ? { modelRequires: [...s.model_requires] } : {}),
      }));
      return jsonResponse(res, 200, { dir: registry.dir, presets });
    }

    // GET /api/models —— 全局缺省档（settings.yaml agent-default-model：缺省型号 + 思考深度基线）
    // 与 dsh 环境聚合模型目录（provider 分组）：发起面板节点配置卡的下拉数据源
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'models') {
      let runtime: RuntimeId;
      try {
        runtime = parseRuntimeId(url.searchParams.get('runtime') ?? undefined);
      } catch (e) {
        return jsonResponse(res, 400, { error: (e as Error).message });
      }
      const profilePatch = opts.dshHome !== undefined ? profilePatchPathIn(opts.dshHome) : profilePatchPath();
      if (runtime === 'codex' || runtime === 'agy') {
        const catalog = runtime === 'codex' ? readCodexModelCatalog() : readAgyModelCatalog();
        const def = catalog.groups.find((g) => g.provider === runtime)?.models.find((m) => m.isDefault);
        return jsonResponse(res, 200, {
          runtime,
          ...(def !== undefined ? { default: def.id } : {}),
          efforts: [...getRuntime(runtime).efforts()],
          groups: catalog.groups,
        });
      }
      const env = readModelEnv({ profilePatch: opts.dshHome !== undefined ? profilePatchPathIn(opts.dshHome) : undefined });
      return jsonResponse(res, 200, {
        ...env,
        runtime,
        efforts: [...getRuntime(runtime).efforts()],
        groups: readModelCatalog({ profilePatch }).groups,
      });
    }

    // /api/projects/:slug/...
    if (parts.length >= 4 && parts[1] === 'projects') {
      const slug = parts[2]!;
      const repoDir = join(projectRoot(home, slug), 'repo.git');
      if (!safeSegment(slug) || !existsSync(repoDir)) {
        return jsonResponse(res, 404, { error: `project '${slug}' not found` });
      }

      // GET /api/projects/:slug/source —— 项目源信息（ADR-014：同步目标缺省推导——
      // 本地路径源的 origin 就是用户工作副本，UI 零输入；远程源才需要手填一次）
      if (req.method === 'GET' && parts[3] === 'source' && parts.length === 4) {
        const origin = await git(['config', '--get', 'remote.origin.url'], { gitDir: repoDir }).catch(() => '');
        const raw = filePathOf(origin);
        const usable = isAbsolute(raw) && existsSync(join(raw, '.git'));
        return jsonResponse(res, 200, {
          kind: origin === '' ? 'empty' : isAbsolute(raw) ? 'local' : 'url',
          ...(usable ? { intoDefault: raw } : {}),
        });
      }

      // GET /api/projects/:slug/runs
      if (req.method === 'GET' && parts[3] === 'runs' && parts.length === 4) {
        return jsonResponse(res, 200, { slug, runs: listRuns(home, slug, 200) });
      }

      // GET /api/projects/:slug/branches —— 起点分支清单（发起表单 --base，ADR-014）。
      // 先做镜像同步（对 bare 缓存的整理，非机制状态）：表单选项必须与 run 启动时实际
      // 可解析的基线一致，否则会出现「表单里选得到、run 时不存在」的分支。
      // 排除 run/* 内部 ref（run 的 mainline/实例分支不是用户起点语义）。
      if (req.method === 'GET' && parts[3] === 'branches' && parts.length === 4) {
        try {
          await syncMirror(repoDir);
        } catch (e) {
          return jsonResponse(res, 500, { error: `源同步失败（不静默给旧分支清单）：${(e as Error).message}` });
        }
        const out = await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { gitDir: repoDir });
        const branches = out
          .split('\n')
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && !s.startsWith('run/'));
        return jsonResponse(res, 200, { branches });
      }

      // GET /api/projects/:slug/exit-mode?into=<path> —— merge 出口形态探测（ADR-018）：
      // --into 副本有无 origin 决定交付出口呈现形态（有 origin = 测试集成形态）。只读零网络；
      // 探测失败（路径不存在/非 git 仓）诚实降级 false（按无 origin 形态呈现），CLI 侧自检兜底。
      // 服务器零新增状态（ADR-014 同族护栏：客户端给路径、不记忆）
      if (req.method === 'GET' && parts[3] === 'exit-mode' && parts.length === 4) {
        const into = (url.searchParams.get('into') ?? '').trim();
        const intoOrigin =
          into.length > 0 &&
          (await git(['remote'], { cwd: into })
            .then((out) => out.split('\n').map((s) => s.trim()).includes('origin'))
            .catch(() => false));
        return jsonResponse(res, 200, { intoOrigin });
      }

      // POST /api/projects/:slug/runs —— 快照登记后 spawn CLI；multipart 与 JSON 共用预检
      if (req.method === 'POST' && parts[3] === 'runs' && parts.length === 4) {
        return postRun(req, res, slug, repoDir);
      }

      // /api/projects/:slug/runs/:id/...
      if (parts[3] === 'runs' && parts.length >= 5) {
        const runId = parts[4]!;
        if (!safeSegment(runId)) return jsonResponse(res, 404, { error: `run '${runId}' not found` });
        // 顺序契约（ADR-019 §5.3）：supervisor 探活先于日志读取——终态在合并侧覆盖探活
        const supervisor = localLiveness.supervisorAlive(projectRoot(home, slug), runId);
        const loaded = loadRun(home, slug, runId);
        if (loaded === null) {
          return jsonResponse(res, 404, { error: `no event log for run '${runId}'` });
        }
        const state = fold(loaded.events);
        const view = reconcile(state, {
          supervisor,
          groups: localLiveness.groupsAlive(groupPidsOf(state)),
        });
        const lastT = loaded.events.at(-1)?.t;
        if (lastT !== undefined) {
          const t = new Date(lastT).getTime();
          if (!Number.isNaN(t)) view.updatedAt = t;
        }

        // GET /runs/:id —— 详情 JSON（fold 全量 + token 合计 + 决策记录 + 验证结论，D-14）
        if (req.method === 'GET' && parts.length === 5) {
          const ref = artifactsRef(runId);
          const { exits, checks, retries } = attemptEvidence(loaded.events);
          // 决策记录（ADR-010 决策 11 读侧）：采纳 run 从采纳实例读；规划拒绝的 run 不产生 graph_adopted，
          // 记录仍随 graph 的伴随输出登记在产 graph 的实例树下——按登记 blob 定位，同一读法，坏 JSON 容忍
          const decisionInst = decisionInstOf(state);
          const decision = decisionInst
            ? await readArtifactJson(repoDir, ref, `${decisionInst}/routing-decision.json`)
            : null;
          const input = state.run?.input !== undefined
            ? await readTaskInput(repoDir, state.run.input)
                .then((snapshot) => ({ commit: snapshot.commit, files: snapshot.manifest.files }))
                .catch((error: Error) => ({ error: `输入快照不可用：${error.message}` }))
            : null;
          const verdicts = await collectRunVerdicts({
            repoDir,
            runId,
            events: loaded.events,
            home,
            presetsDir: presetsDir ?? join(home, 'presets'),
          });
          const t0 = loaded.events.length > 0 ? new Date(loaded.events[0]!.t).getTime() : 0;
          const t1 =
            loaded.events.length > 0
              ? new Date(loaded.events[loaded.events.length - 1]!.t).getTime()
              : 0;
          const usageInsts = [...state.insts.values()].filter((s) => s.usage);
          const sum: Record<string, number> = {};
          for (const s of usageInsts) {
            for (const [k, v] of Object.entries(s.usage!.tokens)) sum[k] = (sum[k] ?? 0) + v;
          }
          return jsonResponse(res, 200, {
            summary: summarize(runId, view),
            resumePermissionMode: state.run && !state.run.fake && !state.terminal ? graphNodePermissionMode() : undefined,
            run: state.run,
            input,
            adopted: state.adopted,
            decision,
            verdicts,
            gates: state.gates,
            routes: state.routes,
            orphans: view.orphans,
            // ADR-038：当前有效节点参数与修订历史（fold 推导）；run 页「调整参数」面板预填与历史用
            nodeParams: view.nodeParams,
            paramRevisions: view.paramRevisions,
            terminal: state.terminal,
            durationS: t1 - t0 > 0 ? Math.round((t1 - t0) / 1000) : 0,
            tokens: { total: fmtTokens(sum), covered: usageInsts.length, of: state.insts.size },
            // 实例相位呈现对账（ADR-019，reconcile 统一推导）：fold 对 spawned-无-exited 恒推导
            // running（事件视角正确——真孤儿与在跑实例在事件流上不可区分），但物理上进程组确死的
            // 实例呈现 orphan；吸收态不受探活改写；无 pid 旧日志按存活，不误标。
            // 只改呈现载荷；server 内部判定（awaitingGate 等）继续用 fold 原始 state。
            insts: view.insts.map((i) => ({
              inst: i.inst,
              node: i.node,
              attempt: i.attempt,
              rev: i.rev,
              ...(i.slot !== undefined ? { slot: i.slot } : {}),
              phase: i.phase,
              ...(i.worktree ? { worktree: i.worktree.path, branch: i.worktree.branch } : {}),
              ...(i.usage ? { usage: fmtTokens(i.usage.tokens) } : {}),
              ...(i.failedKind ? { failedKind: i.failedKind } : {}),
              ...(i.failedKind && retries.has(i.inst) ? { retry: retries.get(i.inst) } : {}),
              ...(i.failedKind && exits.has(i.inst) ? { exit: exits.get(i.inst) } : {}),
              ...(i.failedKind === 'contract' && checks.has(i.inst) ? { contractProblems: checks.get(i.inst) } : {}),
              ...(i.exitReason ? { exitReason: i.exitReason } : {}),
              ...(i.params ? { params: i.params } : {}),
            })),
          });
        }

        // 输入读面只接受清单序号；浏览器不能把任意路径或 Git 对象 id 传给服务端。
        const inputSnapshot = async () => {
          const commit = state.run?.input;
          if (commit === undefined) throw new Error('该 run 没有输入快照');
          return readTaskInput(repoDir, commit);
        };
        if (req.method === 'GET' && parts[5] === 'input' && parts.length === 6) {
          try {
            const snapshot = await inputSnapshot();
            return jsonResponse(res, 200, { commit: snapshot.commit, task: snapshot.task, files: snapshot.manifest.files });
          } catch (error) {
            return jsonResponse(res, 404, { error: (error as Error).message });
          }
        }
        if (req.method === 'GET' && parts[5] === 'input' && parts[6] === 'files' && parts.length === 8) {
          const rawIndex = parts[7]!;
          if (!/^(?:0|[1-9][0-9]*)$/.test(rawIndex)) return jsonResponse(res, 404, { error: '附件序号无效' });
          try {
            const snapshot = await inputSnapshot();
            const index = Number(rawIndex);
            const { file, bytes } = await readTaskInputAttachment(repoDir, snapshot, index);
            const download = url.searchParams.get('download') === '1';
            const inlineImage = !download && isNativeImage(file.mediaType);
            res.writeHead(200, {
              'Content-Type': inlineImage ? file.mediaType : 'application/octet-stream',
              'Content-Length': String(bytes.byteLength),
              'Content-Disposition': `${inlineImage ? 'inline' : 'attachment'}; filename="attachment"; filename*=UTF-8''${encodeRfc5987(file.name)}`,
              'X-Content-Type-Options': 'nosniff',
              'Cross-Origin-Resource-Policy': 'same-origin',
              'Content-Security-Policy': "sandbox; default-src 'none'",
              'Cache-Control': 'private, max-age=31536000, immutable',
            });
            // execFile 的 buffer 输出本身是 Buffer：直接写出，避免 50 MiB 附件再复制一份
            res.end(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
            return;
          } catch (error) {
            return jsonResponse(res, 404, { error: (error as Error).message });
          }
        }
        if (req.method === 'GET' && parts[5] === 'input' && parts[6] === 'files' && parts[8] === 'text' && parts.length === 9) {
          const rawIndex = parts[7]!;
          if (!/^(?:0|[1-9][0-9]*)$/.test(rawIndex)) return jsonResponse(res, 404, { error: '附件序号无效' });
          try {
            const snapshot = await inputSnapshot();
            const { file, bytes } = await readTaskInputAttachment(repoDir, snapshot, Number(rawIndex));
            const mediaType = file.mediaType.split(';')[0]!.trim().toLowerCase();
            const textual = mediaType === 'application/json' || (
              mediaType.startsWith('text/') && !['text/html', 'text/xml', 'text/svg', 'image/svg+xml'].includes(mediaType)
            );
            if (!textual) return jsonResponse(res, 415, { error: '该类型不支持文本预览，请下载原文件' });
            if (file.size > 64 * 1024) return jsonResponse(res, 413, { error: '文件超过 64 KiB，文本预览已停用，请下载查看' });
            let text: string;
            try {
              text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll('\0', '');
            } catch {
              return jsonResponse(res, 415, { error: '文件不是有效 UTF-8 文本，请下载原文件' });
            }
            res.setHeader('X-Content-Type-Options', 'nosniff');
            return jsonResponse(res, 200, { text, truncated: false });
          } catch (error) {
            return jsonResponse(res, 404, { error: (error as Error).message });
          }
        }

        // GET /runs/:id/graph[?rev=N] —— 默认当前修订；指定修订只读不可变存档。
        if (req.method === 'GET' && parts[5] === 'graph' && parts.length === 6) {
          const graphId = state.run?.graph ?? '?';
          const rawRev = url.searchParams.get('rev');
          const rev = rawRev === null ? undefined : Number(rawRev);
          if (rev !== undefined && (!Number.isInteger(rev) || rev < 1)) {
            return jsonResponse(res, 400, { error: 'rev 须为正整数' });
          }
          try {
            const hit = await runGraphText({ repoDir, runId, events: loaded.events, home, rev });
            if (hit === null) {
              return jsonResponse(res, rev === undefined ? 200 : 404, {
                available: false,
                graphId,
                reason: rev === undefined
                  ? '当前图原文不可回读（旧日志可能未存档，且图已不在注册处或内置目录）'
                  : `图修订 r${rev} 无存档`,
              });
            }
            const doc = parseGraph(hit.text);
            return jsonResponse(res, 200, {
              available: true,
              source: hit.source,
              graphId: `${doc.name}@${doc.version}`,
              rev: hit.rev ?? view.graphRev,
              graph: doc,
            });
          } catch (e: unknown) {
            return jsonResponse(res, 200, {
              available: false,
              graphId,
              reason: `图存档不可解析：${(e as Error).message}`,
            });
          }
        }

        // GET /runs/:id/report —— 交付报告（buildRunReport 纯读函数直用，与 CLI report 同一数据路径，不 spawn）
        if (req.method === 'GET' && parts[5] === 'report' && parts.length === 6) {
          const verdicts = await collectRunVerdicts({
            repoDir,
            runId,
            events: loaded.events,
            home,
            presetsDir: presetsDir ?? join(home, 'presets'),
          });
          const report = await buildRunReport({ repoDir, runId, events: loaded.events, slug, verdicts });
          return jsonResponse(res, 200, { report });
        }

        // GET /runs/:id/integration —— 集成状态读面：合入/推送/PR 全部查 git/gh 既有事实
        // （gh PR 优先 + ls-remote/ancestry 兜底），纯读直用不 spawn；into/branch/base 由前端
        // 显式提供（工作副本路径服务端零记忆，与交付出口动作同一持有方式）；合入基线分支名
        // 缺省 main——run_started.base 存的是基线 sha，分支名不在事件日志里，与 merge/pr
        // 出口的「缺省 main」同源对偶
        if (req.method === 'GET' && parts[5] === 'integration' && parts.length === 6) {
          const into = url.searchParams.get('into') ?? undefined;
          const branch = url.searchParams.get('branch') ?? undefined;
          const base = url.searchParams.get('base') ?? undefined;
          const integration = await readIntegration({
            repoDir,
            runId,
            base: base !== undefined && base.trim().length > 0 ? base.trim() : 'main',
            ...(into !== undefined && into.trim().length > 0 ? { into } : {}),
            ...(branch !== undefined && branch.trim().length > 0 ? { branch } : {}),
          });
          return jsonResponse(res, 200, integration);
        }

        // GET /runs/:id/events —— SSE：全量重放 + 增量尾推 + 心跳；断连清理
        if (req.method === 'GET' && parts[5] === 'events' && parts.length === 6) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          const send = (line: string): void => {
            res.write(`data: ${line}\n\n`);
          };
          const tail = new EventTail(loaded.file);
          for (const line of tail.poll()) send(line);
          const dataTimer = setInterval(() => {
            for (const line of tail.poll()) send(line);
          }, 300);
          const beatTimer = setInterval(() => {
            res.write(': ping\n\n');
          }, 15_000);
          sseTimers.add(dataTimer);
          sseTimers.add(beatTimer);
          req.on('close', () => {
            clearInterval(dataTimer);
            clearInterval(beatTimer);
            sseTimers.delete(dataTimer);
            sseTimers.delete(beatTimer);
          });
          return;
        }

        // GET /runs/:id/insts/:inst/session[/stream] —— 节点内 dsh 会话只读读面（ADR-012 决策 3）
        // 快照 = JSON（header + 已折叠聊天行；折叠只在 server，前端不复制）；运行中可订阅 stream 增量快照。
        // 诚实降级：fake run / 无 worktree 记录 / 档缺失 / 格式版本不识别 / 档坏——一律 available:false + 原因。
        if (req.method === 'GET' && parts[5] === 'insts' && parts.length >= 8 && parts[7] === 'session') {
          const instName = parts[6]!;
          const degrade = (reason: string, extra: Record<string, unknown> = {}): void => {
            jsonResponse(res, 200, { available: false, reason, ...extra });
          };
          if (!safeSegment(instName)) return jsonResponse(res, 404, { error: `no inst '${instName}'` });
          const s = state.insts.get(instName);
          if (s === undefined) return jsonResponse(res, 404, { error: `no inst '${instName}' in run '${runId}'` });
          const wt = s.worktree?.path;
          if (wt === undefined) return degrade('no-worktree：实例未物化或事件日志无 worktree 记录');
          // ADR-032 决策 7 / 修订四：Codex 节点会话由 Codex 落盘，Lura 读面不解析 Codex 会话档——诚实降级并指路 Codex 侧
          if (state.run?.runtime === 'codex') {
            return degrade('unsupported-runtime：Lura 读面不解析 Codex 会话档；节点会话由 Codex 自行落盘（早期运行的一次性会话未保存），用 codex resume 或 Codex 桌面端按实例 worktree 目录查看；节点工具与用量见运行时事件');
          }
          // ADR-040：Antigravity 节点会话由 Antigravity CLI 自行落盘，Lura 读面不解析
          if (state.run?.runtime === 'agy') {
            return degrade('unsupported-runtime：Lura 读面不解析 Antigravity 会话档；节点会话由 Antigravity CLI 自行落盘，用 agy conversations list 或 agy --conversation <id> 查看；节点工具与用量见运行时事件');
          }
          const found = findSessionArchive(sessionsDir, wt);
          if (!found) {
            // 读面不假设只查档：fake run 从不产生会话档，此处的缺失原因按 run 身份给足
            return degrade(
              state.run?.fake === true
                ? 'session-not-found：演示模式节点（FAKE 桩）不产生 dsh 会话，没有可回放的内容'
                : 'session-not-found：未找到该工作区的会话档（未产生或已被清理）',
            );
          }
          if (!KNOWN_SESSION_FORMAT_VERSIONS.includes(found.header.version)) {
            return degrade(
              `unsupported-version：会话格式 ${found.header.version} ∉ 已知 ${KNOWN_SESSION_FORMAT_VERSIONS.join('/')}（dsh 升级后读面需同步）`,
              { version: found.header.version },
            );
          }
          if (parts.length === 9 && parts[8] === 'stream') {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache',
              Connection: 'keep-alive',
            });
            const send = (o: unknown): void => {
              res.write(`data: ${JSON.stringify(o)}\n\n`);
            };
            const tail = new ArchiveTail(found.file);
            const events: unknown[] = [];
            let headerSeen = false;
            let first = true;
            const pump = (): void => {
              let changed = false;
              for (const line of tail.poll()) {
                if (!headerSeen) {
                  headerSeen = true; // 首行 header，发现阶段已读
                  continue;
                }
                try {
                  events.push(...decodeSessionLine(line));
                  changed = true;
                } catch {
                  // 撕裂/坏行：呈现宽容，跳过
                }
              }
              if (headerSeen && (first || changed)) {
                first = false;
                send({ rows: foldChatRows(events) });
              }
            };
            pump();
            const dataTimer = setInterval(pump, 500);
            const beatTimer = setInterval(() => {
              res.write(': ping\n\n');
            }, 15_000);
            sseTimers.add(dataTimer);
            sseTimers.add(beatTimer);
            req.on('close', () => {
              clearInterval(dataTimer);
              clearInterval(beatTimer);
              sseTimers.delete(dataTimer);
              sseTimers.delete(beatTimer);
            });
            return;
          }
          if (parts.length === 8) {
            try {
              const snap = readSessionSnapshot(found.file);
              if (snap.header.cwd !== wt || snap.header.id !== found.header.id || snap.header.version !== found.header.version) {
                return degrade('unreadable：会话档已变化');
              }
              return jsonResponse(res, 200, {
                available: true,
                mode: state.terminal === null ? 'live' : 'archived',
                header: snap.header,
                complete: snap.complete && found.unique && !snap.header.parentSession && !snap.header.delegationDepth,
                rows: snap.rows,
              });
            } catch {
              return degrade('unreadable：会话档解码失败');
            }
          }
        }

        // GET /runs/:id/artifacts[/path] —— 制品树 + 溯源 / 内容
        if (req.method === 'GET' && (parts[5] === 'artifacts' || parts[5] === 'artifacts%2F')) {
          const ref = artifactsRef(runId);
          // 读面按实际流程顺序（node_ready 派发序）排列：ls-tree 恒按路径字母序，对用户不可读
          const items = sortArtifactsByInst(await lsArtifacts(repoDir, ref).catch(() => []), state.insts.keys());
          if (parts.length === 6) {
            const metas: Record<string, unknown> = {};
            for (const it of items) {
              if (it.path.startsWith('.meta/')) continue;
              const inst = it.path.split('/')[0]!;
              if (metas[inst] === undefined) {
                metas[inst] = await readArtifactJson(repoDir, ref, `.meta/${inst}.json`);
              }
            }
            return jsonResponse(res, 200, { ref, items, metas });
          }
          const sub = decodeURIComponent(parts.slice(6).join('/'));
          if (
            !safeSegment(sub) ||
            sub.includes('\\') ||
            !items.some((it) => it.path === sub && it.type === 'blob')
          ) {
            return jsonResponse(res, 404, { error: `no artifact '${sub}'` });
          }
          const buf = await gitBuffer(['show', `${ref}:${sub}`], { gitDir: repoDir });
          // 图片制品按扩展名分派（ADR-014 读面补齐）：浏览器 <img> 直消费，其余维持纯文本
          const dot = sub.lastIndexOf('.');
          const imageTypes: Record<string, string> = {
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.gif': 'image/gif',
            '.webp': 'image/webp',
            '.svg': 'image/svg+xml',
          };
          const type = dot >= 0 ? imageTypes[sub.slice(dot).toLowerCase()] : undefined;
          if (type !== undefined) {
            res.writeHead(200, { 'Content-Type': type });
            return void res.end(buf);
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          return void res.end(buf);
        }

        // POST /runs/:id/confirm | /resume —— spawn CLI（fake 身份跟随由 CLI 处理）
        if (req.method === 'POST' && parts.length === 6 && (parts[5] === 'confirm' || parts[5] === 'resume')) {
          const body = await readBody(req);
          const b = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
          const args = [parts[5]!, '--project', slug, '--run', runId, '--home', home];
          if (parts[5] === 'confirm' && b.abort === true) args.push('--abort');
          if (parts[5] === 'resume' && b.retry === true) args.push('--retry');
          if (parts[5] === 'resume' && typeof b.graph === 'string' && b.graph.trim() !== '') {
            args.push('--graph', b.graph);
          }
          if (parts[5] === 'confirm' && b.graph !== undefined) {
            return jsonResponse(res, 400, { error: 'confirm 不接受 graph；调整 run 图只能用 resume' });
          }
          if (presetsDir !== undefined) args.push('--presets', presetsDir);
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }

        // POST /runs/:id/stop —— 停止执行中的 run（§6.12：SIGINT 转发 = Ctrl+C 同语义，
        // spawn CLI；仅非终态可触发——终态 run 无 supervisor 可停）
        if (req.method === 'POST' && parts.length === 6 && parts[5] === 'stop') {
          if (state.terminal !== null) {
            return jsonResponse(res, 400, {
              error: `run 已终态（${state.terminal.status}），无 supervisor 可停止`,
            });
          }
          const args = ['stop', '--project', slug, '--run', runId, '--home', home];
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }

        // POST /runs/:id/revise —— 运行中调整节点参数（ADR-038）：值域即时 400（与发起期同一校验），
        // 节点名按当前图校验（图不可回读交 CLI 权威拒绝）；delivered/aborted 拒绝，failed 允许。
        // supervisor 活着 = 它持锁消费 mailbox → 返回 requestId 供 GET 回读；否则 spawn CLI revise
        // （CLI 自己取锁消费，CLI 是唯一写路径）。
        if (req.method === 'POST' && parts.length === 6 && parts[5] === 'revise') {
          if (state.terminal?.status === 'delivered' || state.terminal?.status === 'aborted') {
            return jsonResponse(res, 400, {
              error: `run 已 ${state.terminal.status}，不再接受节点参数修订——要重做请重新发起`,
            });
          }
          const body = await readBody(req);
          if (body === null || typeof body !== 'object' || Array.isArray(body)) {
            return jsonResponse(res, 400, { error: 'body must be a JSON object' });
          }
          const runtime = state.run?.runtime ?? 'dsh';
          // 值为 null = 清除该项覆盖（ADR-038）：面板「默认」在有覆盖时提交 null
          const overrides = parseNodeOverrides(
            body as Record<string, unknown>,
            runtime,
            opts.dshHome !== undefined ? profilePatchPathIn(opts.dshHome) : profilePatchPath(),
            true,
          );
          if (!overrides.ok) return jsonResponse(res, 400, { error: overrides.error });
          const delta: NodeParamDelta = {
            ...(overrides.models.size > 0 ? { nodeModels: Object.fromEntries(overrides.models) } : {}),
            ...(overrides.efforts.size > 0 ? { nodeEfforts: Object.fromEntries(overrides.efforts) } : {}),
            ...(overrides.budgets.size > 0 ? { nodeBudgets: Object.fromEntries(overrides.budgets) } : {}),
            ...(overrides.times.size > 0 ? { nodeTimes: Object.fromEntries(overrides.times) } : {}),
          };
          const touched = new Set([
            ...overrides.models.keys(), ...overrides.efforts.keys(), ...overrides.budgets.keys(), ...overrides.times.keys(),
          ]);
          if (touched.size === 0) return jsonResponse(res, 400, { error: 'nodeModels/nodeEfforts/nodeBudgets/nodeTimes 至少一项' });
          // 节点名 ∈ 当前图：预检尽力而为（图不可回读时不拦，CLI/消费侧权威拒绝并回写原因）
          try {
            const hit = await runGraphText({ repoDir, runId, events: loaded.events, home });
            if (hit !== null) {
              const names = new Set(Object.keys(parseGraph(hit.text).nodes));
              const unknown = [...touched].filter((n) => !names.has(n));
              if (unknown.length > 0) {
                return jsonResponse(res, 400, { error: `节点参数修订引用了当前图 '${state.run?.graph ?? '?'}' 中不存在的节点 '${unknown.join("', '")}'` });
              }
            }
          } catch {
            // 图不可解析：交 CLI 诚实拒绝
          }
          if (supervisor === 'alive') {
            const req = writeParamRequest(projectRoot(home, slug), runId, delta, 'web');
            return jsonResponse(res, 202, { ok: true, mode: 'mailbox', requestId: req.requestId });
          }
          const args = ['revise', '--project', slug, '--run', runId, '--home', home];
          // null → `node=`（CLI 修订语义：空值 = 清除）
          for (const [n, m] of overrides.models) args.push('--node-model', `${n}=${m ?? ''}`);
          for (const [n, e] of overrides.efforts) args.push('--node-effort', `${n}=${e ?? ''}`);
          for (const [n, b] of overrides.budgets) args.push('--node-budget', `${n}=${b ?? ''}`);
          for (const [n, s] of overrides.times) args.push('--node-time', `${n}=${s ?? ''}`);
          if (presetsDir !== undefined) args.push('--presets', presetsDir);
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, mode: 'cli', pid });
        }

        // GET /runs/:id/revise/:requestId —— mailbox 请求结果回读（pending = supervisor 尚未消费）
        if (req.method === 'GET' && parts.length === 7 && parts[5] === 'revise') {
          const requestId = parts[6]!;
          if (!/^[A-Za-z0-9-]{1,64}$/.test(requestId)) return jsonResponse(res, 404, { error: 'bad request id' });
          const result = readParamResult(projectRoot(home, slug), runId, requestId);
          return jsonResponse(res, 200, result ?? { requestId, pending: true });
        }

        // POST /runs/:id/save-graph —— 当前修订图沉淀入注册处（CLI 负责同序回读与幂等）
        if (req.method === 'POST' && parts.length === 6 && parts[5] === 'save-graph') {
          const args = ['graphs', 'save', '--project', slug, '--run', runId, '--home', home];
          if (presetsDir !== undefined) args.push('--presets', presetsDir);
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }

        // POST /runs/:id/fetch —— 物化 mainline 为用户副本同名分支（ADR-015：spawn CLI fetch，
        // 只写 run/* 命名空间、当前分支/工作区零触碰；同名分支被移动的拒绝语义随 CLI 输出呈现）；
        // --into 由界面显式提供，服务器不记忆路径；仅 delivered 可触发
        if (req.method === 'POST' && parts.length === 6 && parts[5] === 'fetch') {
          if (state.terminal?.status !== 'delivered') {
            return jsonResponse(res, 400, {
              error: `仅 delivered run 可同步（当前 ${state.terminal?.status ?? state.run?.status ?? '?'}）`,
            });
          }
          const body = await readBody(req);
          const rawInto =
            body !== null && typeof body === 'object' ? (body as Record<string, unknown>).into : undefined;
          if (typeof rawInto !== 'string' || rawInto.trim().length === 0) {
            return jsonResponse(res, 400, { error: 'into required（本地工作副本路径）' });
          }
          const args = ['fetch', '--project', slug, '--run', runId, '--into', rawInto.trim(), '--home', home];
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }

        // POST /runs/:id/merge —— 本地集成出口（ADR-015/018）：spawn CLI merge（物化 + 合入；
        // 分流在 CLI 侧——有 origin 缺省方向反转）。branch 透传 = 显式 --branch（旧形态逃逸口）；
        // 冲突 abort + 手工指引的停摆不代决语义随 CLI 子进程输出呈现。仅 delivered 可触发
        if (req.method === 'POST' && parts.length === 6 && parts[5] === 'merge') {
          if (state.terminal?.status !== 'delivered') {
            return jsonResponse(res, 400, {
              error: `仅 delivered run 可合并（当前 ${state.terminal?.status ?? state.run?.status ?? '?'}）`,
            });
          }
          const body = await readBody(req);
          const rawInto =
            body !== null && typeof body === 'object' ? (body as Record<string, unknown>).into : undefined;
          if (typeof rawInto !== 'string' || rawInto.trim().length === 0) {
            return jsonResponse(res, 400, { error: 'into required（本地工作副本路径）' });
          }
          const rawBranch =
            body !== null && typeof body === 'object' ? (body as Record<string, unknown>).branch : undefined;
          const args = ['merge', '--project', slug, '--run', runId, '--into', rawInto.trim(), '--home', home];
          if (typeof rawBranch === 'string' && rawBranch.trim().length > 0) {
            args.push('--branch', rawBranch.trim());
          }
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }

        // POST /runs/:id/pr —— 托管集成出口（ADR-015）：spawn CLI pr（物化 + push origin +
        // gh pr create；缺件/失败附手工命令的语义随 CLI 输出呈现）。base 透传（缺省 main）；
        // gh 可执行经 DSH_ORCHESTRA_GH 环境缝注入（spawn 继承 server 进程环境）
        if (req.method === 'POST' && parts.length === 6 && parts[5] === 'pr') {
          if (state.terminal?.status !== 'delivered') {
            return jsonResponse(res, 400, {
              error: `仅 delivered run 可开 PR（当前 ${state.terminal?.status ?? state.run?.status ?? '?'}）`,
            });
          }
          const body = await readBody(req);
          const rawInto =
            body !== null && typeof body === 'object' ? (body as Record<string, unknown>).into : undefined;
          const intoVal = typeof rawInto === 'string' ? rawInto.trim() : '';
          const rawBase =
            body !== null && typeof body === 'object' ? (body as Record<string, unknown>).base : undefined;
          // 源形态分流（ADR-022）：URL 源项目免 into 镜像直推；本地路径源仍必填（判定 = 镜像 origin）
          const args = ['pr', '--project', slug, '--run', runId, '--home', home];
          if (intoVal !== '') {
            args.push('--into', intoVal);
          } else {
            const mirrorOrigin = await git(['config', '--get', 'remote.origin.url'], { gitDir: repoDir }).catch(() => '');
            const mirrorCls = classifySource(mirrorOrigin);
            const urlKind = mirrorOrigin !== '' && 'form' in mirrorCls && mirrorCls.form.kind === 'url';
            if (!urlKind) {
              return jsonResponse(res, 400, { error: 'into required（本地工作副本路径）' });
            }
          }
          if (typeof rawBase === 'string' && rawBase.trim().length > 0) {
            args.push('--base', rawBase.trim());
          }
          const pid = spawnCli(args);
          return jsonResponse(res, 202, { ok: true, pid });
        }
      }
    }

    return jsonResponse(res, 404, { error: `no route: ${req.method} ${url.pathname}` });
  }

  /** 前端静态资产：<pkgroot>/dist/web（刀 2/3 落地）；未构建返回提示页，API 照常 */
  function serveStatic(pathname: string, res: ServerResponse): void {
    const webDir = join(packageRoot(), 'dist', 'web');
    const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = join(webDir, rel);
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
    };
    if (
      existsSync(webDir) &&
      safeSegment(rel.replace(/\\/g, '/')) &&
      !rel.includes('\\') &&
      existsSync(file) &&
      statSync(file).isFile()
    ) {
      const ext = file.slice(file.lastIndexOf('.'));
      // no-cache：dist 重建后浏览器必须重验证——无缓存头时启发式缓存会继续跑旧 main.js
      // （用户实测「制品打不开」根因：服务端已是新 bundle，浏览器仍是旧 JS）
      res.writeHead(200, { 'Content-Type': types[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(readFileSync(file));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(
      '<!doctype html><meta charset="utf-8"><title>Lura</title>' +
        '<body style="font-family: system-ui; padding: 2rem"><h1>Lura web</h1>' +
        '<p>前端未构建（dist/web 不存在）——API 正常：/api/projects。' +
        '构建：<code>npm run build</code>（M19 刀 2 落地前端资产）。</p></body>',
    );
  }

  return new Promise((resolve, reject) => {
    // 端口被占是用户可自助解决的事（换 --port），不该甩一屏 Node 栈
    server.on('error', (err: NodeJS.ErrnoException) => {
      reject(err.code === 'EADDRINUSE' ? new Error(`端口 ${opts.port ?? 8787} 已被占用——换一个：--port <n>`) : err);
    });
    server.listen(opts.port ?? 8787, HOST, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : (opts.port ?? 8787);
      resolve({
        server,
        port,
        close: () => {
          for (const t of sseTimers) clearInterval(t);
          sseTimers.clear();
          server.close();
        },
      });
    });
  });
}

export { summarize };
