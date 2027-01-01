/**
 * fetch 封装 + API 类型对齐（契约权威 = src/web/server.ts 与 test/web.test.ts，本文件不另立契约）。
 * 零 DOM 依赖（全局 fetch，Node 24 同样可用），纯模块可被 node:test import。
 */

import type { GraphDoc } from '../../graph/schema.ts';
import type { Integration } from '../../repo/integration.ts';
import type { ChatRow, SessionHeaderLine } from '../dshsessions.ts';
import type { LaunchCheck } from '../launch-check.ts';
import { buildLaunchFormData, launchUsesMultipart } from './launchUpload.ts';
import type { RuntimeId } from '../../nodespec/runtime.ts';
import type { InstParams, NodeParamDelta, NodeParamSet, ParamRevisionState } from '../../events/fold.ts';
import type { AttachmentMetadata, StoredAttachment } from '../../task-input/contract.ts';

export interface RunSummary {
  run: string;
  graph: string;
  graphRev: number;
  revisions: { rev: number; parent: number; graph: string; path: string; by: 'user'; source: string; seq: number; reopen?: true }[];
  status: string;
  done: number;
  total: number;
  awaitingGate: boolean;
  /** 失败 run 可续命（ADR-034）：显示「继续执行」；服务端 reconcile 推导，前端不自行判定 */
  reopenable: boolean;
  orphans: number;
  task: string | null;
  /** run 发起的节点运行时（run_started 推导）；旧日志缺席 = dsh，不造假补值 */
  runtime?: RuntimeId;
  /** 最近事件时间（epoch ms）——侧栏相对时间用；旧日志缺失时缺省 */
  updatedAt?: number;
  runtimes?: RuntimeId[];
}

export interface ProjectsResp {
  home: string;
  projects: { slug: string; runs: RunSummary[] }[];
}

export interface GraphsResp {
  /** 图根字段 description（可选人读元数据）：缺省诚实缺席（不造摘要） */
  graphs: { id: string; nodes: number; source: string; description?: string }[];
}

/** preset 契约（GET /api/presets 全字段 = node-spec 原文事实 + preset.yml 人读元数据 join）：图节点详情「能做什么/产出什么」的数据源 */
export interface PresetSpecView {
  id: string;
  version: string;
  /** preset.yml 人读元数据（join 供出；sidecar 缺失/不可解析则缺席——契约卡人话行诚实降级） */
  name?: string;
  description?: string;
  consumes: string[];
  produces: string[];
  outputs: Record<string, { channel: 'git' | 'file'; path?: string }>;
  completion: string;
  evidence: Record<string, { requires: string }>;
  /** ADR-035 起 wall_clock_s / max_tokens 为退役字段（仅解析不执法）；budget 整体可缺席 */
  budget?: { wall_clock_s?: number; max_attempts?: number; max_tokens?: number };
  environment?: { requires: string[]; daemons?: string[] };
  /** node-spec `model` 字段 = 节点默认型号（具体型号 id；可不在目录内——目录具建议性）；缺席 = 走全局缺省档 */
  model?: string;
  /** node-spec `model_requires` = 节点所需输入能力（ADR-016 修订四）：含 vision 的节点在发起期
   *  对有效型号做 image 声明硬拦截（CLI 权威；配置卡即时警示同口径） */
  modelRequires?: string[];
}

/** 全局模型基线 + dsh 环境聚合模型目录（GET /api/models）：未覆盖节点的型号基线 = 全局缺省档；
 *  思考深度基线 = reasoningEffort（缺席 = dsh 侧解析缺省 high）。 */
export interface ModelEnv {
  /** 本次目录所属的节点运行时（ADR-032）；旧服务端缺席 = dsh */
  runtime?: RuntimeId;
  /** 全局缺省型号（settings.yaml agent-default-model.model；codex / agy = 目录 isDefault 型号） */
  default?: string;
  /** 全局思考深度基线（agent-default-model.reasoningEffort）；codex / agy 无全局基线 = 缺席 */
  reasoningEffort?: string;
  /** 思考深度值域（运行时词表，服务端给出；旧服务端缺席时 UI 用 dsh 基线 off/high/max） */
  efforts?: string[];
  /** dsh 环境聚合目录（provider 分组，与 dsh web 模型列表同源）；inputModalities = 输入模态
   *  声明（ADR-016 修订四，含 image = vision 型号；缺席视为纯 text） */
  groups: { provider: string; models: { id: string; name?: string; inputModalities?: string[] }[] }[];
}

export interface RunDetail {
  /** 续跑时将请求的权限，不描述历史节点的实际权限。 */
  resumePermissionMode?: 'danger-full-access';
  summary: RunSummary;
  run: {
    id: string;
    status: string;
    graph: string;
    base: string;
    task?: string;
    fake?: boolean;
    /** run 发起的节点级覆盖（ADR-016 修订二，run_started 推导）：run 会话图示/注意力卡的覆盖事实源 */
    nodeRuntimes?: Record<string, RuntimeId>;
    nodeModels?: Record<string, string>;
    nodeEfforts?: Record<string, string>;
    nodeBudgets?: Record<string, number>;
    nodeTimes?: Record<string, number>;
    /** run 发起的节点运行时（run_started 推导；旧日志缺席 = dsh） */
    runtime?: RuntimeId;
  } | null;
  /** ADR-039 输入快照读面；旧日志没有快照时为 null，快照损坏时只返回原因。 */
  input?: { commit: string; files: StoredAttachment[] } | { error: string } | null;
  adopted: { graph: string; inst: string; path: string } | null;
  decision: unknown;
  /** 验证结论（D-14 裁决依据面）：逐 verdict 载体实例；null = 图不可回读诚实缺席。
   *  checks / reservations / unverified（ADR-027 报而不红）为可选证据——旧制品缺席 */
  verdicts: {
    inst: string;
    node: string;
    verdict: 'green' | 'red';
    path: string;
    summary: string | null;
    checks?: { item: string; pass: boolean; detail: string }[];
    reservations?: string[];
    unverified?: string[];
  }[] | null;
  gates: { from: string; to: string; on: string; seq: number }[];
  routes: { from: string; to: string; on: string; with: string[]; seq: number }[];
  orphans: string[];
  /** 当前有效节点参数（ADR-038，fold 推导）：run_started 初始覆盖 ∘ 运行中修订——「调整参数」面板预填与覆盖行的数据源 */
  nodeParams?: NodeParamSet;
  /** 参数修订历史（node_params_revised 推导）；旧服务端缺席 */
  paramRevisions?: ParamRevisionState[];
  terminal: { status: string; mainline?: string; why: string } | null;
  durationS: number;
  tokens: {
    total: string; totalTokens?: number; covered: number; of: number;
    byRuntime?: { runtime: RuntimeId; total: string; totalTokens: number; covered: number; of: number }[];
    byModel?: { runtime: RuntimeId; model: string | null; total: string; totalTokens: number; covered: number; of: number }[];
  };
  insts: {
    inst: string;
    node: string;
    attempt: number;
    dispatchOrder?: number;
    rev?: number;
    slot?: number;
    phase: string;
    branch?: string;
    usage?: string;
    failedKind?: string;
    /** 本次尝试的产出检查原文，旧服务端不提供。 */
    contractProblems?: string[];
    retry?: boolean;
    /** 失败尝试的退出记录。-1 也用于恢复记账，不能当作实测退出码。 */
    exit?: { code: number; wallS: number; stopRequested?: boolean };
    exitReason?: string;
    authIssue?: 'missing-credential' | 'authentication';
    /** worktree 绝对路径（worktree_added 事件留存；FAKE/未物化实例缺省）——节点会话定位用 */
    worktree?: string;
    /** 本次尝试派发时实际使用的节点参数覆盖（ADR-038，spawned 推导）；无覆盖 = 缺席 */
    params?: InstParams;
    runtime?: RuntimeId;
    model?: string;
  }[];
}

/** 节点参数修订请求（ADR-038）：只带改动的项；值 null = 清除该节点该项覆盖（回到节点默认 / 全局基线） */
export interface ReviseBody {
  nodeRuntimes?: Record<string, RuntimeId | null>;
  nodeModels?: Record<string, string | null>;
  nodeEfforts?: Record<string, string | null>;
  nodeBudgets?: Record<string, number | null>;
  nodeTimes?: Record<string, number | null>;
}

/** POST /runs/:id/revise 的 202 形态：supervisor 在跑 = 写 run 级 mailbox（按 requestId 回读结果）；
 *  否则 spawn CLI revise（CLI 自己取锁消费，按 pid 轮询） */
export type ReviseResp = { ok: true; mode: 'mailbox'; requestId: string } | { ok: true; mode: 'cli'; pid: number };

/** GET /runs/:id/revise/:requestId：pending = supervisor 尚未消费（下一轮派发前应用） */
export type ReviseResultResp =
  | { requestId: string; pending: true }
  | { requestId: string; ok: boolean; error?: string; seq?: number; delta?: NodeParamDelta; applied?: NodeParamSet };

export interface GraphResp {
  available: boolean;
  source?: string;
  graphId: string;
  rev?: number;
  reason?: string;
  graph?: GraphDoc;
}

export interface ArtifactsResp {
  ref: string;
  items: { path: string; type: string }[];
  metas: Record<string, { preset?: string; inputs?: Record<string, string> } | null>;
}

export interface InputSnapshotResp {
  commit: string;
  task: string;
  files: StoredAttachment[];
}

export type PostAttachment =
  | (AttachmentMetadata & { size: number })
  | { run: string; index: number; name?: string; note?: string };

export interface PostRunBody {
  task: string;
  /** 有序附件计划。上传项只含元数据，字节由 multipart 的 files 部分按同序携带。 */
  attachments?: PostAttachment[];
  /** Run 默认运行时，缺省 dsh。 */
  runtime?: RuntimeId;
  graph?: string;
  /** 起点分支（ADR-015 --base；省略时 CLI 使用 main） */
  base?: string;
  fake?: boolean;
  budget?: number;
  inject?: string;
  jobs?: number;
  /** 显式图节点的运行时覆盖。 */
  nodeRuntimes?: Record<string, RuntimeId>;
  /** 节点名 → <provider>/<型号> 复合 id；仅显式 graph 可带。 */
  nodeModels?: Record<string, string>;
  /** run 级节点级思考深度覆盖（ADR-016 修订）：节点名 → off|high|max */
  nodeEfforts?: Record<string, string>;
  /** run 级节点级 token 上限覆盖（ADR-016）：节点名 → max_tokens */
  nodeBudgets?: Record<string, number>;
  /** run 级节点级墙钟覆盖（ADR-016 修订三）：节点名 → wall_clock_s（正整数秒） */
  nodeTimes?: Record<string, number>;
}

/** 节点会话（server 折叠好的聊天行；降级形态只带原因，T20.2 契约） */
export type SessionResp =
  | { available: true; mode: 'live' | 'archived'; complete?: boolean; header: SessionHeaderLine; rows: ChatRow[] }
  | { available: false; reason: string; version?: number };

/** 图工坊（M22，ADR-013） */
export interface StudioArtifactState {
  present: boolean;
  valid: boolean;
  graphId?: string;
  errors?: string;
  decision?: unknown;
}

export interface StudioSummary {
  id: string;
  turns: number;
  busy: boolean;
  active: boolean;
  valid: boolean;
  graphId?: string;
  /** 首条用户消息摘要（列表行标题；0 轮或无档会话缺省） */
  firstMessage?: string;
  /** 最近活动时间（epoch ms，相对时间呈现用） */
  updatedAt?: number;
  /** 最近一轮失败轮号（server 内存观测面；重启即失） */
  lastFailTurn?: number;
}

export interface StudioSnapshot {
  id: string;
  turns: number;
  busy: boolean;
  active: boolean;
  rows: ChatRow[];
  artifact: StudioArtifactState;
  graph?: GraphDoc;
  /** 上轮结果观测（server 内存态；失败呈现，成功安静） */
  lastTurn?: { turn: number; exitCode: number | null; timedOut: boolean; stderr: string; reply: string };
}

export interface PostRunResponse {
  ok: boolean;
  pid: number;
  runId: string;
}

export interface SpawnStatus {
  exited: boolean;
  code?: number | null;
  signal?: string;
  /** 死因输出（CLI error 行走 stdout；成功运行的进度行也在内） */
  output: string;
}

/** 项目源信息（ADR-014：本地路径源的 intoDefault 即用户工作副本） */
export interface SourceResp {
  kind: 'local' | 'url' | 'empty';
  intoDefault?: string;
}

/** merge 出口形态探测（ADR-018）：--into 副本有无 origin（探测失败诚实降级 false） */
export interface ExitModeResp {
  intoOrigin: boolean;
}

/** 添加项目目录浏览器（GET /api/fs/list）——一层子目录条目 */
export interface FsEntry {
  name: string;
  /** 绝对路径（弹层导航/确认直接用） */
  path: string;
  /** 点开头目录（缺省隐藏，可切换显示） */
  hidden: boolean;
  /** 目录内含 .git（仓库根）——可被 init 直接接入 */
  repo: boolean;
}

/** 可达卷根（盘符）：只有名称与路径，无 hidden/repo 语义 */
export interface FsVolume {
  /** 展示名（如 `C:`） */
  name: string;
  /** 卷根绝对路径（如 `C:\`） */
  path: string;
}

export interface FsListingResp {
  /** 本次列出的目录 */
  path: string;
  /** 浏览起点（用户主目录，弹层渲染为首个面包屑） */
  home: string;
  /** 可达卷根（Windows 盘符 C:/D: 等；POSIX 空表）——弹层「位置」行据此切换磁盘 */
  drives: FsVolume[];
  entries: FsEntry[];
  /** 超大目录被截断（界面层诚实标注） */
  truncated?: boolean;
}

export interface AddProjectResp {
  ok: boolean;
  pid: number;
}

export class LaunchBlocked extends Error {
  check: LaunchCheck;
  constructor(message: string, check: LaunchCheck) {
    super(message);
    this.check = check;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text.length > 0 ? (JSON.parse(text) as unknown) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const msg =
      body !== null && typeof body === 'object' && 'error' in body
        ? String((body as { error: unknown }).error)
        : `${res.status} ${res.statusText}`;
    if (body && typeof body === 'object' && 'check' in body && body.check) {
      throw new LaunchBlocked(msg, body.check as LaunchCheck);
    }
    throw new Error(msg);
  }
  return body as T;
}

const runBase = (slug: string, runId: string): string =>
  `/api/projects/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}`;

/** 制品内容 URL（图片直连 <img> 用；与 artifactText 同一编码规则） */
export const artifactUrl = (slug: string, runId: string, path: string): string =>
  `${runBase(slug, runId)}/artifacts/${path.split('/').map(encodeURIComponent).join('/')}`;

function postRunMultipart(
  slug: string,
  body: PostRunBody,
  files: readonly Blob[],
  onProgress?: (loaded: number, total: number) => void,
): Promise<PostRunResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = buildLaunchFormData(body, files);
    xhr.open('POST', `/api/projects/${encodeURIComponent(slug)}/runs`);
    xhr.responseType = 'text';
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.onerror = () => reject(new Error('网络连接中断，附件和任务已保留，请重试。'));
    xhr.onabort = () => reject(new Error('上传已取消，附件和任务已保留。'));
    xhr.onload = () => {
      let value: unknown = null;
      try { value = JSON.parse(xhr.responseText) as unknown; } catch { /* 下方按非 JSON 响应报错。 */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(value as PostRunResponse);
        return;
      }
      const record = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
      const message = typeof record['error'] === 'string' ? record['error'] : `上传失败：${xhr.status} ${xhr.statusText}`;
      if (record['check']) reject(new LaunchBlocked(message, record['check'] as LaunchCheck));
      else reject(new Error(message));
    };
    xhr.send(form);
  });
}

export const api = {
  /** 运行时预检（ADR-032）：studio 恒 dsh，不带 runtime 参数 */
  launchCheck: (
    graph: string, studio = false, runtime?: RuntimeId, images = false,
    overrides?: Pick<PostRunBody, 'nodeRuntimes' | 'nodeModels'>,
  ) => {
    const params = new URLSearchParams(studio ? { studio: '1' } : { graph, runtime: runtime ?? 'dsh' });
    if (!studio && images) params.set('images', '1');
    if (!studio) {
      for (const key of ['nodeRuntimes', 'nodeModels'] as const) {
        for (const [node, value] of Object.entries(overrides?.[key] ?? {})) params.append(key, `${node}=${value}`);
      }
    }
    return request<LaunchCheck>(`/api/launch-check?${params}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
  },
  projects: () => request<ProjectsResp>('/api/projects'),
  graphs: () => request<GraphsResp>('/api/graphs'),
  presets: () => request<{ dir: string; presets: PresetSpecView[] }>('/api/presets'),
  models: (runtime: RuntimeId = 'dsh') => request<ModelEnv>(`/api/models?runtime=${runtime}`),
  runs: (slug: string) =>
    request<{ slug: string; runs: RunSummary[] }>(`/api/projects/${encodeURIComponent(slug)}/runs`),
  postRun: (slug: string, body: PostRunBody, files: readonly Blob[] = [], onUploadProgress?: (loaded: number, total: number) => void) =>
    !launchUsesMultipart(body, files)
      ? request<PostRunResponse>(`/api/projects/${encodeURIComponent(slug)}/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      : postRunMultipart(slug, body, files, onUploadProgress),
  spawnStatus: (pid: number) => request<SpawnStatus>(`/api/spawns/${pid}`),
  branches: (slug: string) =>
    request<{ branches: string[] }>(`/api/projects/${encodeURIComponent(slug)}/branches`),
  source: (slug: string) =>
    request<SourceResp>(`/api/projects/${encodeURIComponent(slug)}/source`),
  /** merge 出口形态探测（ADR-018）：分流呈现面（有 origin = 测试集成形态）；只读、服务器零状态 */
  exitMode: (slug: string, into: string) =>
    request<ExitModeResp>(
      `/api/projects/${encodeURIComponent(slug)}/exit-mode?into=${encodeURIComponent(into)}`,
    ),
  /** 添加项目：目录浏览一层（path 缺省 = 用户主目录） */
  fsList: (path?: string) =>
    request<FsListingResp>(`/api/fs/list${path !== undefined ? `?path=${encodeURIComponent(path)}` : ''}`),
  /** 添加项目：spawn CLI init（目录选择或 Git URL 手填 → 自动初始化；退出码 0 = 注册完成；URL 判定执法在服务端） */
  addProject: (source: { path: string } | { url: string }) =>
    request<AddProjectResp>('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(source),
    }),
  /** 交付出口三件（ADR-015，均 spawn CLI）：fetch 物化同名分支 / merge 合入 --into 检出分支 / pr 推送并开 PR */
  fetchInto: (slug: string, runId: string, into: string) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ into }),
    }),
  mergeInto: (slug: string, runId: string, into: string, branch?: string) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ into, ...(branch !== undefined ? { branch } : {}) }),
    }),
  prInto: (slug: string, runId: string, into: string, base?: string) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/pr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ into, ...(base !== undefined ? { base } : {}) }),
    }),
  /** pr 直推（ADR-022）：URL 源项目免 into——镜像直推 + gh --repo；分流判定在服务端（本地路径源仍 400） */
  prDirect: (slug: string, runId: string, base?: string) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/pr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(base !== undefined ? { base } : {}) }),
    }),
  detail: (slug: string, runId: string) => request<RunDetail>(runBase(slug, runId)),
  input: (slug: string, runId: string) => request<InputSnapshotResp>(`${runBase(slug, runId)}/input`),
  inputFileUrl: (slug: string, runId: string, index: number, download = false) =>
    `${runBase(slug, runId)}/input/files/${index}${download ? '?download=1' : ''}`,
  inputText: async (slug: string, runId: string, index: number): Promise<string> => {
    const res = await fetch(`${runBase(slug, runId)}/input/files/${index}/text`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `文本预览失败：${res.status}`);
    const body = await res.json() as { text?: string };
    return body.text ?? '';
  },
  /** 集成状态（合入/推送/PR 读面）：into/branch 为本地工作副本视角参数，缺省只出 origin 视角 */
  integration: (slug: string, runId: string, into?: string, branch?: string) => {
    const params: string[] = [];
    if (into !== undefined && into.length > 0) params.push(`into=${encodeURIComponent(into)}`);
    if (branch !== undefined && branch.length > 0) params.push(`branch=${encodeURIComponent(branch)}`);
    const qs = params.length > 0 ? `?${params.join('&')}` : '';
    return request<Integration>(`${runBase(slug, runId)}/integration${qs}`);
  },
  graph: (slug: string, runId: string, rev?: number) =>
    request<GraphResp>(`${runBase(slug, runId)}/graph${rev !== undefined ? `?rev=${encodeURIComponent(String(rev))}` : ''}`),
  graphById: (id: string) => request<GraphResp>(`/api/graphs/${encodeURIComponent(id)}`),
  artifacts: (slug: string, runId: string) => request<ArtifactsResp>(`${runBase(slug, runId)}/artifacts`),
  artifactText: async (slug: string, runId: string, path: string): Promise<string> => {
    const res = await fetch(artifactUrl(slug, runId, path));
    if (!res.ok) throw new Error(`制品读取失败：${res.status}`);
    return res.text();
  },
  confirm: (slug: string, runId: string, abort: boolean) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(abort ? { abort: true } : {}),
    }),
  resume: (slug: string, runId: string, opts?: { retry?: boolean; graph?: string }) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(opts?.retry === true ? { retry: true } : {}),
        ...(opts?.graph !== undefined && opts.graph.trim() !== '' ? { graph: opts.graph } : {}),
      }),
    }),
  stop: (slug: string, runId: string) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
  /** 运行中调整节点参数（ADR-038）：只改参数不改图，在途尝试不变，新参数从下一次派发开始用 */
  revise: (slug: string, runId: string, body: ReviseBody) =>
    request<ReviseResp>(`${runBase(slug, runId)}/revise`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  reviseResult: (slug: string, runId: string, requestId: string) =>
    request<ReviseResultResp>(`${runBase(slug, runId)}/revise/${encodeURIComponent(requestId)}`),
  saveGraph: (slug: string, runId: string) =>
    request<{ ok: boolean; pid: number }>(`${runBase(slug, runId)}/save-graph`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
  session: (slug: string, runId: string, inst: string) =>
    request<SessionResp>(`${runBase(slug, runId)}/insts/${encodeURIComponent(inst)}/session`),
  studioSessions: () => request<{ sessions: StudioSummary[] }>('/api/studio/sessions'),
  studioCreate: (body: { message: string; fake?: boolean; plan?: string[] }) =>
    request<{ id: string }>('/api/studio/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  studioSnapshot: (id: string) => request<StudioSnapshot>(`/api/studio/sessions/${encodeURIComponent(id)}`),
  studioSend: (id: string, text: string) =>
    request<{ ok: boolean }>(`/api/studio/sessions/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }),
  studioFinalize: (id: string) =>
    request<{ ok: boolean; pid: number; graphId: string }>(`/api/studio/sessions/${encodeURIComponent(id)}/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
};

export const eventsUrl = (slug: string, runId: string): string => `${runBase(slug, runId)}/events`;
export const sessionStreamUrl = (slug: string, runId: string, inst: string): string =>
  `${runBase(slug, runId)}/insts/${encodeURIComponent(inst)}/session/stream`;
export const studioStreamUrl = (id: string): string => `/api/studio/sessions/${encodeURIComponent(id)}/stream`;
