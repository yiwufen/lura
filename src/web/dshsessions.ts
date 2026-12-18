/**
 * dsh 会话档只读取面（M20 T20.1，ADR-012 决策 3）：projectKey 反查键、zstd 多帧档案解码、
 * 会话事件 → 聊天行折叠——三件全纯函数（零 fs），server 端点（T20.2）与单测共用。
 * 边界：展示层只读呈现，不进事件词表；机制层观测流（.node-agent/）不经此路。
 *
 * 算法移植自 deepseek-harness（MIT，Copyright (c) 2026 DeepSeek）：
 * projectKey ← packages/session/session-persistence-jsonl/src/format.ts；
 * zstd 帧结构游走 ← 同包 zstd.ts scanZstdFrames；chunk 打包行展开 ← packages/core/session/src/chunk-rows.ts。
 */
import { zstdDecompressSync } from 'node:zlib';

// --------------------------------------------------------------------------------------
// projectKey：cwd → ~/.dsh/sessions/ 下的人读目录名（有损，可碰撞——反查必须 header.cwd 精确匹配）

/**
 * 分隔符折叠为单个 `-`；`[A-Za-z0-9._-]` 外字符（含 `~`）按 `~XXXX` 大写十六进制转义；
 * 前导 `-` 剥离（空 = `root`）；`--` 包裹；slug 251 截断（截断即碰撞源，禁止目录名前缀近似反查）。
 */
export function projectKey(cwd: string): string {
  if (cwd.length === 0) throw new Error('cannot encode an empty project path');
  let readable = '';
  let separatorRun = false;
  for (let i = 0; i < cwd.length; i++) {
    const code = cwd.charCodeAt(i);
    const ch = String.fromCharCode(code);
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-';
      separatorRun = true;
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch;
      separatorRun = false;
    } else {
      readable += '~' + code.toString(16).toUpperCase().padStart(4, '0');
      separatorRun = false;
    }
  }
  const slug = readable.replace(/^-+/, '') || 'root';
  return `--${slug.slice(0, 251)}--`;
}

// --------------------------------------------------------------------------------------
// zstd 多帧档案：每次 flush 追加一帧，档案 = 帧拼接；zstdDecompressSync 只解首帧（实测静默丢弃其余），
// 必须先按帧结构游走切分再逐帧解压

const ZSTD_MAGIC = 0xfd2fb528;

/** 一个结构完整帧的字节区间 [start, end)。 */
export interface ZstdFrameRange {
  start: number;
  end: number;
}

export interface ZstdFrameScan {
  frames: ZstdFrameRange[];
  /** EOF 落在最后一帧中间时的该帧起点（撕裂尾部）。 */
  tornStart?: number;
}

/**
 * 不解压数据块、仅按帧头/块头结构定位完整帧；坏结构拒收（throw），
 * EOF 打断尾帧返回 tornStart 交上层处置（展示层对终态档案按完整档案拒绝撕裂）。
 */
export function scanZstdFrames(buffer: Buffer, maxFrames = Number.POSITIVE_INFINITY): ZstdFrameScan {
  const frames: ZstdFrameRange[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) return { frames, tornStart: start };
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error(`corrupt zstd session log: invalid frame magic at byte ${offset}`);
    }
    offset += 4;
    if (offset === buffer.length) return { frames, tornStart: start };
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 0x18) !== 0) {
      throw new Error(`corrupt zstd session log: reserved frame-header bit at byte ${offset - 1}`);
    }
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const checksum = (descriptor & 0x04) !== 0;
    const dictionaryFlag = descriptor & 0x03;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start };
    offset += remainingHeaderBytes;
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start };
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 0x03;
      const blockSize = blockHeader >>> 3;
      if (blockType === 0x03) {
        throw new Error(`corrupt zstd session log: reserved block type at byte ${offset - 3}`);
      }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start };
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start };
      offset += 4;
    }
    frames.push({ start, end: offset });
    if (frames.length === maxFrames) return { frames };
  }
  return { frames };
}

/** 解码完整多帧档案为拼接明文；存在撕裂尾帧即 throw（终态档案不应有撕裂，交给上层诚实降级）。 */
export function decodeZstdFrames(buffer: Buffer): Buffer {
  const { frames, tornStart } = scanZstdFrames(buffer);
  if (tornStart !== undefined) {
    throw new Error(`torn zstd frame at byte ${tornStart} (archive incomplete)`);
  }
  return Buffer.concat(frames.map((f) => zstdDecompressSync(buffer.subarray(f.start, f.end))));
}

// --------------------------------------------------------------------------------------
// 会话 JSONL：首行 header，其后每行一个事件或 chunk 打包行

/**
 * 可读会话格式版本（dsh types.ts SESSION_FORMAT_VERSION）：0 = 0.1.5-rc.1 之前（`session.jsonl.zstd`），
 * 3 = 0.1.5-rc.1 起（`session.v3.jsonl.zstd`；事件词汇与 0 兼容——2026-09-12 以真实 v3 档全量解码实测），
 * 4 = 0.2.2-rc.1 起（`session.v4.jsonl.zstd`；header 增 isSeeded、词表增 log-only session/end-seed，
 * 折叠面消费词汇不变——2026-11-11 以本机升级后全部真实 v4 档全量解码实测，§8.85）。
 * 不识别版本 = 拒读提示，不静默。
 */
export const KNOWN_SESSION_FORMAT_VERSIONS: readonly number[] = [0, 3, 4];

/** 会话档首行（`type: 'session'`）；展示层只消费这几个字段。 */
export interface SessionHeaderLine {
  version: number;
  id: string;
  createdAt: number;
  cwd?: string;
  parentSession?: string;
  delegationDepth?: number;
  agentPreset?: string;
}

/** 宽容头行解析：非 header 形态返回 null（交上层判“不是会话档”），仅做形状检查不做版本门禁。 */
export function parseSessionHeader(value: unknown): SessionHeaderLine | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.type !== 'session' || typeof v.version !== 'number' || typeof v.id !== 'string'
    || typeof v.createdAt !== 'number' || typeof v.delegationDepth !== 'number') {
    return null;
  }
  return {
    version: v.version,
    id: v.id,
    createdAt: v.createdAt,
    ...(typeof v.cwd === 'string' ? { cwd: v.cwd } : {}),
    ...(typeof v.parentSession === 'string' ? { parentSession: v.parentSession } : {}),
    ...(typeof v.delegationDepth === 'number' ? { delegationDepth: v.delegationDepth } : {}),
    ...(typeof v.agentPreset === 'string' ? { agentPreset: v.agentPreset } : {}),
  };
}

interface TextChunkRowData {
  turn: number;
  step: number;
  index: number;
  dt: number[];
  texts: string[];
}

interface ToolCallChunkRowData extends TextChunkRowData {
  id: string;
  name?: string;
  args: string[];
}

type ChunkRow =
  | { type: 'text-chunks'; seq0: number; time0: number; data: TextChunkRowData }
  | { type: 'reasoning-chunks'; seq0: number; time0: number; data: TextChunkRowData }
  | { type: 'tool-call-chunks'; seq0: number; time0: number; data: ToolCallChunkRowData };

/**
 * chunk 打包行 → 原始事件（展示层不消费 assistant/chunk，这里只为不丢行序地过闸；
 * 打包词汇是存储编码不是事件——`text-chunks` 等无斜杠 tag 与事件词表不混淆）。
 */
function decodeStorageRecords(value: unknown): unknown[] {
  if (typeof value !== 'object' || value === null) return [value];
  const v = value as Record<string, unknown>;
  if (v.type !== 'text-chunks' && v.type !== 'reasoning-chunks' && v.type !== 'tool-call-chunks') return [value];
  const row = v as unknown as ChunkRow;
  const members = row.type === 'tool-call-chunks' ? row.data.args : row.data.texts;
  let time = row.time0;
  const out: unknown[] = [];
  for (let k = 0; k < members.length; k++) {
    if (k > 0) time += row.data.dt[k - 1] ?? 0;
    const chunk = row.type === 'tool-call-chunks'
      ? {
        type: 'tool-call-delta',
        index: row.data.index,
        id: row.data.id,
        ...(row.data.name !== undefined ? { name: row.data.name } : {}),
        argumentsDelta: members[k],
      }
      : { type: row.type === 'text-chunks' ? 'text-delta' : 'reasoning-delta', index: row.data.index, text: members[k] };
    out.push({ type: 'assistant/chunk', seq: row.seq0 + k, time, data: { turn: row.data.turn, step: row.data.step, chunk } });
  }
  return out;
}

export interface ParsedSessionLog {
  header: SessionHeaderLine;
  /** 逐行解码后的事件序列（含被折叠器忽略的 log-only 类型），顺序即日志序。 */
  events: unknown[];
}

/** 单行解码：JSON.parse + chunk 打包行展开（SSE 增量折叠与全量解析共用；坏 JSON throw 交上层）。 */
export function decodeSessionLine(line: string): unknown[] {
  return decodeStorageRecords(JSON.parse(line));
}

/**
 * 解析会话 JSONL 全文（完整文本；撕裂尾行由尾读层处置）：首行必须为 header，
 * 其余行 JSON.parse 后经 chunk 行展开。无法解析的已提交行 = 档案损坏，throw 带行号。
 */
export function parseSessionLog(text: string): ParsedSessionLog {
  const lines = text.split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length === 0) throw new Error('empty session log');
  const header = parseSessionHeader(JSON.parse(lines[0]));
  if (header === null) throw new Error('session log: first line is not a session header');
  const events: unknown[] = [];
  for (let i = 1; i < lines.length; i++) {
    let decoded: unknown[];
    try {
      decoded = decodeSessionLine(lines[i]!);
    } catch (e) {
      throw new Error(`corrupt session log: unparsable line ${i + 1}`, { cause: e });
    }
    events.push(...decoded);
  }
  return { header, events };
}

// --------------------------------------------------------------------------------------
// surface 折叠：事件序列 → 聊天行模型（渲染子集 = user/message、assistant/message、tool/result
// 三类 surface 事件 + log-only 的 tool/call 补工具名 + turn/end（reason=error）与 assistant/chunk
// （finish 错误）折叠出节点自报错误行；其余类型忽略——词表可增长，展示层向后兼容）

/** 聊天行（节点会话视图的消费形态）。 */
export interface ToolRow {
  kind: 'tool';
  time: number;
  name: string;
  callId: string;
  argsPreview: string;
  hasResult: boolean;
  isError?: boolean;
  /** 结果到达顺序独立于调用顺序，仅唯一配对才有。 */
  resultOrder?: number;
  errorCode?: 'SANDBOX_UNSUPPORTED_POLICY';
  diagnosis?: 'acl-extra-root' | 'approval-unavailable';
}

export type ChatRow =
  | { kind: 'user'; time: number; text: string }
  | { kind: 'assistant'; time: number; text: string; reasoning?: string; usage?: Record<string, number> }
  | ToolRow
  /**
   * 节点自报错误（`turn/end` reason=error 的原文；回合未收尾即死亡时取最后一次 finish 错误兜底）。
   * 模型不可达 / 鉴权失败 / 额度等节点侧死因的**唯一原文出处**：runtime 事件只留 `kind=crash` +
   * 插件 `reason=error`，具体报错只在会话档里——展示层必须原样呈现，否则页面上只剩「进程崩溃」。
   * `code` = dsh 侧错误码（AUTH/TRANSPORT/…），无码缺省。
   */
  | { kind: 'error'; time: number; text: string; code?: string };

interface ContentBlockIsh {
  type?: unknown;
  text?: unknown;
}

/**
 * content 块数组 → 可见文本：text 块原样拼接；reasoning 块走独立字段（不进可见文本）；
 * tool-call 块不占位——它就是 tool/call 事件折叠出的独立工具行（重复占位是噪音）；
 * 其余未知块占位（诚实，不吞）。
 */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const b of content as ContentBlockIsh[]) {
    if (b === null || typeof b !== 'object' || typeof b.type !== 'string') continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    else if (b.type !== 'reasoning' && b.type !== 'tool-call') parts.push(`[block:${b.type}]`);
  }
  return parts.join('');
}

function reasoningOf(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts = (content as ContentBlockIsh[])
    .filter((b) => b !== null && typeof b === 'object' && b.type === 'reasoning' && typeof b.text === 'string')
    .map((b) => b.text as string);
  return parts.length > 0 ? parts.join('') : undefined;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/**
 * 错误对象 → 原文与错误码（dsh 两种形状：`failure`（assistant 回合收尾块）与 `error`（turn/end））。
 * 只有 message 与 code 都缺才算「无错误可呈现」，返回 null（不造占位行）；只有 code 无 message 时
 * 上层仍能带上错误码（原文缺失如实说明）。
 */
function errorOf(raw: unknown): { text?: string; code?: string } | null {
  if (!isRecord(raw)) return null;
  const text = typeof raw.message === 'string' && raw.message.length > 0 ? raw.message : undefined;
  const code = typeof raw.code === 'string' && raw.code.length > 0 ? raw.code : undefined;
  if (text === undefined && code === undefined) return null;
  return { ...(text !== undefined ? { text } : {}), ...(code !== undefined ? { code } : {}) };
}

/**
 * 折叠为聊天行。surfaceOp 的 `{op:'replace', start, end}` 按面序号替换（compaction 摘要行语义）；
 * 事件 seq 连续性不执法——dsh 读取侧（scanLog）严格，展示层对既有内容宽容 rendering。
 */
export function foldChatRows(events: readonly unknown[]): ChatRow[] {
  const rows: ChatRow[] = [];
  const calls = new Map<string, ToolRow | null>();
  const approvals = new Map<string, ToolRow | null>();
  let resultOrder = 0;
  const append = (row: ChatRow, replace?: { start: number; end: number }): void => {
    if (replace) rows.splice(replace.start, replace.end - replace.start + 1, row);
    else rows.push(row);
  };
  const surfaceOpOf = (e: Record<string, unknown>): { start: number; end: number } | undefined => {
    const op = e.surfaceOp;
    if (isRecord(op) && op.op === 'replace'
      && typeof op.start === 'number' && typeof op.end === 'number' && op.start >= 0 && op.end >= op.start) {
      return { start: op.start, end: op.end };
    }
    return undefined;
  };
  // 节点自报错误：`turn/end` reason=error 是回合终态权威；assistant finish 的错误先挂起——
  // 同回合 turn/end 一到即由它取代（重试后成功的瞬时错误随之丢弃，不冒充死因），
  // 流末尾仍挂起 = 回合未收尾进程就死了，此时它就是唯一原文。
  let pendingError: { time: number; text: string; code?: string } | null = null;
  for (const raw of events) {
    if (!isRecord(raw)) continue;
    const type = raw.type;
    const time = typeof raw.time === 'number' ? raw.time : 0;
    const data = isRecord(raw.data) ? raw.data : {};
    if (type === 'user/message') {
      append({ kind: 'user', time, text: textOf(data.content) }, surfaceOpOf(raw));
    } else if (type === 'assistant/message') {
      const message = isRecord(data.message) ? data.message : {};
      const usage = isRecord(data.usage)
        ? Object.fromEntries(Object.entries(data.usage).filter(([, v]) => typeof v === 'number')) as Record<string, number>
        : undefined;
      append({
        kind: 'assistant',
        time,
        text: textOf(message.content),
        ...(reasoningOf(message.content) !== undefined ? { reasoning: reasoningOf(message.content) } : {}),
        ...(usage !== undefined ? { usage } : {}),
      }, surfaceOpOf(raw));
    } else if (type === 'tool/call') {
      const call: ToolRow = {
        kind: 'tool',
        time,
        name: typeof data.name === 'string' ? data.name : '?',
        callId: typeof data.callId === 'string' ? data.callId : '',
        argsPreview: typeof data.arguments === 'string' ? data.arguments.slice(0, 200) : '',
        hasResult: false,
      };
      append(call);
      if (call.callId) {
        const prev = calls.get(call.callId);
        if (prev) delete prev.resultOrder;
        calls.set(call.callId, prev === undefined ? call : null);
      }
    } else if (type === 'approval/asked' && typeof data.id === 'string' && data.id) {
      const call = typeof data.callId === 'string' && calls.get(data.callId);
      approvals.set(data.id, call && !call.hasResult && !approvals.has(data.id) &&
        (!data.toolName || data.toolName === call.name) ? call : null);
    } else if (type === 'approval/decided' && typeof data.id === 'string') {
      const call = approvals.get(data.id);
      if (call && !call.hasResult && data.outcome === 'unavailable') {
        call.diagnosis = 'approval-unavailable';
        call.isError = true;
        call.argsPreview = '';
      }
      approvals.set(data.id, null);
    } else if (type === 'tool/result') {
      const message = isRecord(data.message) ? data.message : {};
      const blocks = Array.isArray(message.content) ? message.content.filter(isRecord) : [];
      const ids = new Set([message.toolCallId, isRecord(message.source) ? message.source.callId : undefined,
        ...blocks.map(b => b.toolCallId)].filter((id): id is string => typeof id === 'string' && !!id));
      const callId = ids.size === 1 ? [...ids][0]! : '';
      const call = calls.get(callId);
      const error = isRecord(data.error) ? data.error : {};
      const isError = message.isError === true || blocks.some(b => b.isError === true) || data.error != null;
      const row: ToolRow = call && !call.hasResult ? call :
        { kind: 'tool', time, name: '?', callId, argsPreview: '', hasResult: true };
      if (row !== call) {
        if (call) delete call.resultOrder;
        append(row);
      } else {
        row.resultOrder = ++resultOrder;
      }
      row.hasResult = true;
      row.isError = isError || (row.diagnosis === 'approval-unavailable' && message.isError !== false);
      if (!row.isError) delete row.diagnosis;
      if (row.isError) row.argsPreview = '';
      // 只投影已知码和诊断类别，工具正文与任意错误字符串不进入诊断。
      if (error.code === 'SANDBOX_UNSUPPORTED_POLICY') {
        row.errorCode = error.code;
        const acl = /^(?:Error: )?Windows ACL confinement does not support additional writable directories(?:;|$)/;
        if ((error.name === undefined || error.name === 'SandboxUnsupportedPolicyError') &&
            [error.message, ...blocks.filter(b => b.type === 'text').map(b => b.text)]
              .some(text => typeof text === 'string' && acl.test(text))) row.diagnosis = 'acl-extra-root';
      }
    } else if (type === 'assistant/chunk') {
      const chunk = isRecord(data.chunk) ? data.chunk : {};
      const reason = isRecord(chunk.reason) ? chunk.reason : {};
      if (chunk.type === 'finish' && reason.kind === 'error') {
        const e = errorOf(reason.failure) ?? errorOf(reason.error);
        if (e?.text !== undefined) pendingError = { time, text: e.text, ...(e.code !== undefined ? { code: e.code } : {}) };
      }
    } else if (type === 'turn/end') {
      const reason = isRecord(data.reason) ? data.reason : {};
      if (reason.kind === 'error') {
        const e = errorOf(reason.error) ?? errorOf(reason.failure);
        append({
          kind: 'error',
          time,
          // 会话档记了错误却无 message（形状演进）：如实说明，不假装有原文
          text: e?.text ?? '节点回合以错误结束（会话档未记录错误原文）',
          ...(e?.code !== undefined ? { code: e.code } : {}),
        });
      }
      pendingError = null; // 回合已有终态：挂起的瞬时错误不再单独成行
    }
  }
  if (pendingError !== null) {
    append({
      kind: 'error',
      time: pendingError.time,
      text: pendingError.text,
      ...(pendingError.code !== undefined ? { code: pendingError.code } : {}),
    });
  }
  return rows;
}
