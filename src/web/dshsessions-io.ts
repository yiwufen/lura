/**
 * dsh 会话档只读 IO（M20 T20.2，ADR-012 决策 3）：定位、快照、增长尾读——dshsessions.ts 纯函数的 fs 侧消费。
 * 事实修正（§8.35）：dsh JSONL 后端不写 worktree 内明文文件，运行态也直写
 * `~/.dsh/sessions/<projectKey>/<sessionId>/session[.vN].jsonl.zstd`（每次 flush 追加一个完整可独立解码的帧；
 * 版本段命名自 dsh 0.1.5-rc.1 起（v3）、0.2.2-rc.1 起升 v4，旧档无版本段，读面多格式兼容）——
 * 运行态尾读 = 追增长中的多帧档案，只消费结构完整帧。
 * 只读：server 对会话档零写入；`$DSH_HOME || ~/.dsh` 与 dsh 同一约定。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { dshHome } from '../nodespec/profile.ts';
import {
  decodeSessionLine,
  foldChatRows,
  parseSessionHeader,
  projectKey,
  scanZstdFrames,
  type ChatRow,
  type SessionHeaderLine,
} from './dshsessions.ts';

/** dsh 会话根（$DSH_HOME 解析单点：nodespec/profile.ts dshHome；测试可显式覆盖）。 */
export function dshSessionsDir(explicit?: string): string {
  return join(explicit ?? dshHome(), 'sessions');
}

export interface SessionArchive {
  file: string;
  header: SessionHeaderLine;
}

/**
 * 按 worktree 路径反查全部会话档（M22 构图会话每轮一档 → 按序拼接呈现）：
 * 扫 `<sessions>/<projectKey(wt)>/<session-*>/session[.vN].jsonl(.zstd)`，只解首帧读 header、
 * `header.cwd` 与 worktree 路径精确匹配（projectKey 251 截断可碰撞，禁止目录名近似），
 * 命中按 createdAt 升序返回（同时刻按会话目录名稳定排序）。无命中 = 空数组。
 */
export function listSessionArchives(sessionsDir: string, worktreePath: string): SessionArchive[] {
  const projectDir = join(sessionsDir, projectKey(worktreePath));
  if (!existsSync(projectDir)) return [];
  const hits: SessionArchive[] = [];
  for (const name of readdirSync(projectDir).sort()) {
    for (const file of archiveCandidates(projectDir, name)) {
      const header = readHeader(file);
      if (header === null || header.cwd !== worktreePath) continue;
      hits.push({ file, header });
      break; // 同目录多档并存（迁移残留）只取一份，防双计
    }
  }
  hits.sort((a, b) => a.header.createdAt - b.header.createdAt || (a.file < b.file ? -1 : 1));
  return hits;
}

/** 会话档文件名：版本段可选——dsh 0.1.5-rc.1 起写 `session.v3.jsonl.zstd`、0.2.2-rc.1 起写 `session.v4.jsonl.zstd`，最早已无版本段（`session.jsonl.zstd`）。 */
const SESSION_ARCHIVE_RE = /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/;

/** 文件名版本段：`session.v3.jsonl.zstd` → 3，无版本段（旧命名）→ 0。 */
function archiveVersionOf(name: string): number {
  const m = /^session\.v(\d+)\.jsonl/.exec(name);
  return m === null ? 0 : Number(m[1]);
}

/**
 * 单会话目录内的档候选按优先序排列：版本段高者在前（新格式为真身）、同版本压缩在前（明文是迁移残留）。
 * 宽模式而非枚举具体名：dsh 未来再升版时档以 unsupported-version 显式拒读，不静默失踪为 session-not-found。
 */
function archiveCandidates(projectDir: string, name: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(join(projectDir, name));
  } catch {
    return []; // 扫描间隙目录被回收（gc 竞态）
  }
  return entries
    .filter((n) => SESSION_ARCHIVE_RE.test(n))
    .sort((a, b) => archiveVersionOf(b) - archiveVersionOf(a)
      || Number(b.endsWith('.zstd')) - Number(a.endsWith('.zstd')))
    .map((n) => join(projectDir, name, n));
}

/** 取最新一档（M20 节点会话语义：一 inst 一档）；多档场景（构图会话）用 listSessionArchives。 */
export function findSessionArchive(sessionsDir: string, worktreePath: string): (SessionArchive & { unique: boolean }) | null {
  const hits = listSessionArchives(sessionsDir, worktreePath);
  const latest = hits.at(-1);
  return latest ? { ...latest, unique: hits.length === 1 } : null;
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
  /** 展示容忍残档，推断命令未恢复则必须看到完整的结束记录。 */
  complete: boolean;
}

/**
 * 全量快照：解码全部结构完整帧（撕裂尾帧宽容忽略——运行中 flush 边界常态），
 * 折叠为聊天行。折叠只在 server 侧做一份（前端不复制 fold，ADR-011 纪律的自然延伸）。
 */
export function readSessionSnapshot(file: string): SessionSnapshot {
  const buf = readFileSync(file);
  const scan = file.endsWith('.zstd') ? scanZstdFrames(buf) : undefined;
  const text = (scan ? Buffer.concat(scan.frames.map(f => zstdDecompressSync(buf.subarray(f.start, f.end)))) : buf).toString('utf8');
  let intact = scan?.tornStart === undefined && text.endsWith('\n') && !text.includes('\ufffd');
  const lines = text.split('\n');
  const header = parseSessionHeader(JSON.parse(lines[0] ?? 'null'));
  if (header === null) throw new Error(`session log: first line is not a session header (${file})`);
  const events: unknown[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '') continue;
    try {
      events.push(...decodeSessionLine(lines[i]!));
    } catch {
      intact = false;
      break; // 撕裂尾行/坏行：呈现宽容，止于此前
    }
  }
  const end = events.at(-1) as { type?: string; data?: { reason?: { kind?: string } } } | undefined;
  const complete = intact && end?.type === 'turn/end' && end.data?.reason?.kind === 'completed' &&
    events.every((event, index) => {
      const e = event as { seq?: unknown; type?: unknown; surfaceOp?: { op?: string } } | null;
      return e?.seq === index && typeof e.type === 'string' && e.surfaceOp?.op !== 'replace';
    });
  return { header, rows: foldChatRows(events), complete };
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
