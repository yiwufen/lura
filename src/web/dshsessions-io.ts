/**
 * dsh 会话档只读 IO（M20 T20.2，ADR-012 决策 3）：定位、快照、增长尾读——dshsessions.ts 纯函数的 fs 侧消费。
 * 事实修正（§8.35）：dsh JSONL 后端不写 worktree 内明文文件，运行态也直写
 * `~/.dsh/sessions/<projectKey>/<sessionId>/session.jsonl.zstd`（每次 flush 追加一个完整可独立解码的帧）——
 * 运行态尾读 = 追增长中的多帧档案，只消费结构完整帧。
 * 只读：server 对会话档零写入；`$DSH_HOME || ~/.dsh` 与 dsh 同一约定。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import {
  decodeSessionLine,
  foldChatRows,
  parseSessionHeader,
  projectKey,
  scanZstdFrames,
  type ChatRow,
  type SessionHeaderLine,
} from './dshsessions.ts';

/** dsh 会话根（与 dsh home-paths 同约定：$DSSH_HOME 显式覆盖 → env → ~/.dsh）。 */
export function dshSessionsDir(explicit?: string): string {
  return join(explicit ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'sessions');
}

export interface SessionArchive {
  file: string;
  header: SessionHeaderLine;
}

/**
 * 按 worktree 路径反查全部会话档（M22 构图会话每轮一档 → 按序拼接呈现）：
 * 扫 `<sessions>/<projectKey(wt)>/<session-*>/session.jsonl(.zstd)`，只解首帧读 header、
 * `header.cwd` 与 worktree 路径精确匹配（projectKey 251 截断可碰撞，禁止目录名近似），
 * 命中按 createdAt 升序返回（同时刻按会话目录名稳定排序）。无命中 = 空数组。
 */
export function listSessionArchives(sessionsDir: string, worktreePath: string): SessionArchive[] {
  const projectDir = join(sessionsDir, projectKey(worktreePath));
  if (!existsSync(projectDir)) return [];
  const hits: SessionArchive[] = [];
  for (const name of readdirSync(projectDir).sort()) {
    for (const suffix of ['.jsonl.zstd', '.jsonl']) {
      const file = join(projectDir, name, `session${suffix}`);
      if (!existsSync(file)) continue;
      const header = readHeader(file);
      if (header === null || header.cwd !== worktreePath) continue;
      hits.push({ file, header });
      break; // 同目录双后缀并存（迁移残留）只取 zstd，防双计
    }
  }
  hits.sort((a, b) => a.header.createdAt - b.header.createdAt || (a.file < b.file ? -1 : 1));
  return hits;
}

/** 取最新一档（M20 节点会话语义：一 inst 一档）；多档场景（构图会话）用 listSessionArchives。 */
export function findSessionArchive(sessionsDir: string, worktreePath: string): SessionArchive | null {
  const hits = listSessionArchives(sessionsDir, worktreePath);
  return hits.length > 0 ? hits[hits.length - 1]! : null;
}

/** 首行 header：zstd 只解首帧（scanZstdFrames maxFrames=1 后逐帧边界已知），明文直接读首行。 */
function readHeader(file: string): SessionHeaderLine | null {
  try {
    const firstLine = file.endsWith('.zstd')
      ? firstFrameText(readFileSync(file)).split('\n', 1)[0]
      : readFileSync(file, 'utf8').split('\n', 1)[0];
    return parseSessionHeader(JSON.parse(firstLine ?? ''));
  } catch {
    return null;
  }
}

function firstFrameText(buf: Buffer): string {
  const { frames } = scanZstdFrames(buf, 1);
  const first = frames[0];
  return first === undefined ? '' : zstdDecompressSync(buf.subarray(first.start, first.end)).toString('utf8');
}

export interface SessionSnapshot {
  header: SessionHeaderLine;
  rows: ChatRow[];
}

/**
 * 全量快照：解码全部结构完整帧（撕裂尾帧宽容忽略——运行中 flush 边界常态），
 * 折叠为聊天行。折叠只在 server 侧做一份（前端不复制 fold，ADR-011 纪律的自然延伸）。
 */
export function readSessionSnapshot(file: string): SessionSnapshot {
  const text = file.endsWith('.zstd') ? completeFramesText(readFileSync(file)) : readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const header = parseSessionHeader(JSON.parse(lines[0] ?? 'null'));
  if (header === null) throw new Error(`session log: first line is not a session header (${file})`);
  const events: unknown[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '') continue;
    try {
      events.push(...decodeSessionLine(lines[i]!));
    } catch {
      break; // 撕裂尾行/坏行：呈现宽容，止于此前
    }
  }
  return { header, rows: foldChatRows(events) };
}

function completeFramesText(buf: Buffer): string {
  const { frames, tornStart } = scanZstdFrames(buf);
  if (frames.length === 0 && tornStart === undefined) return '';
  return Buffer.concat(frames.map((f) => zstdDecompressSync(buf.subarray(f.start, f.end)))).toString('utf8');
}

/**
 * 增长档案尾读（镜像 EventTail 的偏移轮询模式）：记忆已消费的完整帧字节数与未决明文残段，
 * 每次 poll 解码新出现的结构完整帧，返回新增完整行（含首行 header——消费侧自行分流）。
 * 明文档案退化为行尾读。撕裂帧与 IO 抖动静默跳过（下次 poll 再试）。
 */
export class ArchiveTail {
  private offset = 0;
  private pending = '';
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  poll(): string[] {
    let buf: Buffer;
    try {
      buf = readFileSync(this.file);
    } catch {
      return [];
    }
    let chunk: string;
    if (this.file.endsWith('.zstd')) {
      let end = 0;
      try {
        const scan = scanZstdFrames(buf);
        if (scan.frames.length === 0) return [];
        end = scan.frames[scan.frames.length - 1]!.end;
        if (end <= this.offset) return [];
        chunk = Buffer.concat(
          scan.frames.filter((f) => f.end > this.offset).map((f) => zstdDecompressSync(buf.subarray(f.start, f.end))),
        ).toString('utf8');
      } catch {
        return []; // 写入中途的坏结构：等下次
      }
      this.offset = end;
    } else {
      if (buf.length <= this.offset) return [];
      chunk = buf.subarray(this.offset).toString('utf8');
      this.offset = buf.length;
    }
    const joined = this.pending + chunk;
    const lastNl = joined.lastIndexOf('\n');
    if (lastNl === -1) {
      this.pending = joined;
      return [];
    }
    this.pending = joined.slice(lastNl + 1);
    return joined.slice(0, lastNl).split('\n').filter((l) => l.length > 0);
  }
}
