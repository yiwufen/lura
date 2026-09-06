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

/** dsh 当前会话格式版本（types.ts SESSION_FORMAT_VERSION）；不识别版本 = 拒读提示，不静默。 */
export const KNOWN_SESSION_FORMAT_VERSION = 0;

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
// 三类 surface 事件 + log-only 的 tool/call 补工具名；其余类型忽略——词表可增长，展示层向后兼容）

/** 聊天行（节点会话视图的消费形态）。 */
export type ChatRow =
  | { kind: 'user'; time: number; text: string }
  | { kind: 'assistant'; time: number; text: string; reasoning?: string; usage?: Record<string, number> }
  | { kind: 'tool'; time: number; name: string; callId: string; argsPreview: string; hasResult: boolean; isError?: boolean };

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
 * 折叠为聊天行。surfaceOp 的 `{op:'replace', start, end}` 按面序号替换（compaction 摘要行语义）；
 * 事件 seq 连续性不执法——dsh 读取侧（scanLog）严格，展示层对既有内容宽容 rendering。
 */
export function foldChatRows(events: readonly unknown[]): ChatRow[] {
  const rows: ChatRow[] = [];
  const openByCallId = new Map<string, ChatRow & { kind: 'tool' }>();
  const append = (row: ChatRow, replace?: { start: number; end: number }): void => {
    if (replace) rows.splice(replace.start, replace.end - replace.start + 1, row);
    else rows.push(row);
    if (row.kind === 'tool') openByCallId.set(row.callId, row);
  };
  const surfaceOpOf = (e: Record<string, unknown>): { start: number; end: number } | undefined => {
    const op = e.surfaceOp;
    if (isRecord(op) && op.op === 'replace'
      && typeof op.start === 'number' && typeof op.end === 'number' && op.start >= 0 && op.end >= op.start) {
      return { start: op.start, end: op.end };
    }
    return undefined;
  };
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
      append({
        kind: 'tool',
        time,
        name: typeof data.name === 'string' ? data.name : '?',
        callId: typeof data.callId === 'string' ? data.callId : '',
        argsPreview: typeof data.arguments === 'string' ? data.arguments.slice(0, 200) : '',
        hasResult: false,
      });
    } else if (type === 'tool/result') {
      const message = isRecord(data.message) ? data.message : {};
      const block = Array.isArray(message.content) && isRecord((message.content as unknown[])[0])
        ? (message.content as unknown[])[0] as Record<string, unknown>
        : {};
      const callId = typeof block.toolCallId === 'string' ? block.toolCallId
        : (isRecord(message.source) && typeof message.source.callId === 'string' ? message.source.callId : '');
      const open = openByCallId.get(callId);
      const isError = block.isError === true || data.error !== undefined;
      if (open !== undefined) {
        open.hasResult = true;
        open.isError = isError;
      } else {
        append({ kind: 'tool', time, name: '?', callId, argsPreview: '', hasResult: true, isError });
      }
    }
  }
  return rows;
}
