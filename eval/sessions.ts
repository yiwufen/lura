/**
 * dsh 会话档的只读读取（评估器独立实现，不 import 产品代码）。
 * 限流的签名只出现在节点会话档里：事件日志把限流窗口内的失败只记成 crash（M37 实测，实录 §8.93-11），
 * 熔断只看 CLI 输出与退出原因就会触发不了。会话档是多帧拼接的 zstd——每次 flush 追加一个可独立解码的帧，
 * Node 的解压只吃第一帧，所以按帧头 / 块头结构定位每一帧再逐帧解压。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { SESSION_LIMITED_SOURCE } from './ledger.ts';

const ZSTD_MAGIC = 0xfd2fb528;

/** 完整帧的区间；写到一半的尾帧与坏结构都停在这里，返回已定位的帧（限流探测是尽力而为，不因档案撕裂报错） */
export function scanZstdFrames(buffer: Buffer): { start: number; end: number }[] {
  const frames: { start: number; end: number }[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 5) break;
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break;
    offset += 4;
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 0x18) !== 0) break;
    const singleSegment = (descriptor & 0x20) !== 0;
    const contentSizeFlag = descriptor >>> 6;
    const dictionaryFlag = descriptor & 0x03;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    offset += (singleSegment ? 0 : 1) + (dictionaryFlag === 3 ? 4 : dictionaryFlag) + contentSizeBytes;
    let complete = true;
    for (;;) {
      if (buffer.length - offset < 3) {
        complete = false;
        break;
      }
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 0x03;
      if (blockType === 0x03) return frames;
      const payloadBytes = blockType === 0x01 ? 1 : blockHeader >>> 3;
      if (buffer.length - offset < payloadBytes) {
        complete = false;
        break;
      }
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (!complete) break;
    if ((descriptor & 0x04) !== 0) offset += 4;
    frames.push({ start, end: offset });
  }
  return frames;
}

/** 会话档全文：.zstd 逐帧解压拼接；明文 jsonl 直接读 */
export function sessionText(file: string): string | null {
  let buf: Buffer;
  try {
    buf = readFileSync(file);
  } catch {
    return null;
  }
  if (!file.endsWith('.zstd')) return buf.toString('utf8');
  const frames = scanZstdFrames(buf);
  const parts: Buffer[] = [];
  for (const f of frames) {
    try {
      parts.push(zstdDecompressSync(buf.subarray(f.start, f.end)));
    } catch {
      break; // 坏帧：后面的帧边界不可信，读到这儿为止
    }
  }
  return Buffer.concat(parts).toString('utf8');
}

const SESSION_RE = /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/;

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/** 目录下全部会话档（递归）；目录不存在返回空 */
export function sessionFiles(dir: string): string[] {
  if (!isDir(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return SESSION_RE.test(name) ? [p] : sessionFiles(p);
  });
}

// 全局匹配才是计数：非全局的 match 只返回第一处
const LIMITED_RE = new RegExp(SESSION_LIMITED_SOURCE, 'gi');

/** 隔离 dsh home 的会话档里限流签名的命中数（读评估器自己的隔离目录；真实 home 不读） */
export function sessionLimitHits(sessionsDir: string): number {
  let hits = 0;
  for (const file of sessionFiles(sessionsDir)) {
    const text = sessionText(file);
    if (text !== null) {
      LIMITED_RE.lastIndex = 0;
      hits += (text.match(LIMITED_RE) ?? []).length;
    }
  }
  return hits;
}
