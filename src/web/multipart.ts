/** 有界 multipart/form-data 解析：请求 JSON 有上限，文件顺序落盘，不把整个请求读入内存。 */
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_INPUT_BYTES } from '../task-input/contract.ts';

const CRLF = Buffer.from('\r\n');
const MAX_HEADER_BYTES = 16 * 1024;
const MAX_PREAMBLE_BYTES = 16 * 1024;
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

export class MultipartError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function multipartBoundary(contentType: string | undefined): string {
  if (contentType === undefined) throw new MultipartError('缺少 multipart Content-Type');
  const parts = splitParameters(contentType);
  if (parts.shift()?.trim().toLowerCase() !== 'multipart/form-data') {
    throw new MultipartError('附件上传必须使用 multipart/form-data');
  }
  const boundaries: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim().toLowerCase() !== 'boundary') continue;
    const raw = part.slice(eq + 1).trim();
    if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
      const value = raw.slice(1, -1);
      if (value.includes('\\') || value.includes('"')) throw new MultipartError('multipart boundary 无效');
      boundaries.push(value);
    } else {
      boundaries.push(raw);
    }
  }
  if (boundaries.length !== 1) throw new MultipartError('multipart 必须且只能提供一个 boundary');
  const boundary = boundaries[0]!;
  if (boundary.length < 1 || boundary.length > 70 || /[\r\n\u0000-\u001f]/.test(boundary)) {
    throw new MultipartError('multipart boundary 无效');
  }
  return boundary;
}

interface PartHeaders {
  name: string;
  filename?: string;
  contentType?: string;
}

function splitParameters(value: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (escaped) escaped = false;
    else if (quoted && ch === '\\') escaped = true;
    else if (ch === '"') quoted = !quoted;
    else if (ch === ';' && !quoted) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(value.slice(start).trim());
  return out;
}

/** 引号串内的反斜杠只能转义引号或反斜杠；裸值原样返回。 */
function parameterValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    let value = '';
    for (let i = 1; i < raw.length - 1; i++) {
      const ch = raw[i]!;
      if (ch === '\\' && i + 1 < raw.length - 1) {
        const next = raw[i + 1]!;
        if (next !== '"' && next !== '\\') throw new MultipartError('Content-Disposition 转义无效');
        value += next;
        i++;
      } else {
        if (ch === '"') throw new MultipartError('Content-Disposition 引号无效');
        value += ch;
      }
    }
    return value;
  }
  return raw;
}

function parsePartHeaders(raw: Buffer): PartHeaders {
  const text = raw.toString('latin1');
  const unfolded = text.replaceAll('\r\n', '');
  if (unfolded.includes('\r') || unfolded.includes('\n')) throw new MultipartError('multipart 头包含非法换行');
  const headers = new Map<string, string>();
  for (const line of text.split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0 || !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(line.slice(0, colon))) {
      throw new MultipartError('multipart 头格式无效');
    }
    const key = line.slice(0, colon).toLowerCase();
    if (headers.has(key)) throw new MultipartError('multipart 头重复');
    headers.set(key, line.slice(colon + 1).trim());
  }
  const disposition = headers.get('content-disposition');
  if (disposition === undefined) throw new MultipartError('multipart 部分缺少 Content-Disposition');
  const [kind, ...params] = splitParameters(disposition);
  if (kind?.toLowerCase() !== 'form-data') throw new MultipartError('multipart 部分必须是 form-data');
  let name: string | undefined;
  let filename: string | undefined;
  let hasFilename = false;
  for (const param of params) {
    const eq = param.indexOf('=');
    if (eq <= 0) throw new MultipartError('Content-Disposition 参数无效');
    const key = param.slice(0, eq).trim().toLowerCase();
    const value = parameterValue(param.slice(eq + 1).trim());
    if (key === 'name') {
      if (name !== undefined) throw new MultipartError('multipart name 重复');
      name = value;
    } else if (key === 'filename') {
      if (hasFilename) throw new MultipartError('multipart filename 重复');
      hasFilename = true;
      filename = value;
    }
  }
  if (name === undefined) throw new MultipartError('multipart 部分缺少 name');
  return { name, ...(hasFilename ? { filename } : {}), ...(headers.get('content-type') !== undefined ? { contentType: headers.get('content-type')! } : {}) };
}

export interface MultipartUpload {
  request: Buffer;
  files: string[];
  staging: string;
}

/** request 部分必须最先到达；onRequest 返回随后应有的文件数。文件名由服务端编号，客户端 filename 不落盘。 */
export async function receiveMultipart(
  req: IncomingMessage,
  boundary: string,
  stagingRoot: string,
  onRequest: (bytes: Buffer) => number | Promise<number>,
): Promise<MultipartUpload> {
  mkdirSync(stagingRoot, { recursive: true });
  const staging = mkdtempSync(join(stagingRoot, 'upload-'));
  const delimiter = Buffer.concat([CRLF, Buffer.from(`--${boundary}`)]);
  let buffer = CRLF;
  let state: 'preamble' | 'start' | 'headers' | 'body' | 'epilogue' = 'preamble';
  let skipped = 0;
  let requestSeen = false;
  let expectedFiles = 0;
  let requestBytes = 0;
  let requestValue = Buffer.alloc(0);
  const requestChunks: Buffer[] = [];
  const files: string[] = [];
  let totalBytes = 0;
  let current: { kind: 'request'; chunks: Buffer[] } | { kind: 'file'; stream: WriteStream; size: number } | null = null;

  const closeCurrent = async (): Promise<void> => {
    if (current?.kind === 'file') {
      current.stream.end();
      await finished(current.stream);
    }
    current = null;
  };

  const emit = async (chunk: Buffer): Promise<void> => {
    if (chunk.length === 0 || current === null) return;
    if (current.kind === 'request') {
      requestBytes += chunk.length;
      if (requestBytes > MAX_REQUEST_BYTES) throw new MultipartError('发起请求元数据过大', 413);
      current.chunks.push(chunk);
      requestChunks.push(chunk);
      return;
    }
    if (current.size + chunk.length > MAX_ATTACHMENT_BYTES) {
      throw new MultipartError(`单个附件不能超过 ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MiB`, 413);
    }
    if (totalBytes + chunk.length > MAX_INPUT_BYTES) {
      throw new MultipartError(`附件合计不能超过 ${MAX_INPUT_BYTES / 1024 / 1024} MiB`, 413);
    }
    if (!current.stream.write(chunk)) await once(current.stream, 'drain');
    current.size += chunk.length;
    totalBytes += chunk.length;
  };

  const finishPart = async (): Promise<void> => {
    if (current?.kind === 'request') {
      if (requestSeen) throw new MultipartError('request 部分重复');
      const bytes = Buffer.concat(requestChunks, requestBytes);
      requestValue = bytes;
      expectedFiles = await onRequest(bytes);
      if (!Number.isInteger(expectedFiles) || expectedFiles < 0 || expectedFiles > MAX_ATTACHMENTS) {
        throw new MultipartError('附件数量超出上限', 413);
      }
      requestSeen = true;
      requestChunks.length = 0;
    } else if (current?.kind === 'file') {
      if (files.length >= expectedFiles) throw new MultipartError('上传文件多于附件清单', 413);
      files.push(join(staging, `upload-${String(files.length + 1).padStart(2, '0')}.bin`));
    }
    await closeCurrent();
  };

  try {
    const iterator = req.iterator({ destroyOnReturn: false });
    for await (const input of iterator) {
      buffer = buffer.length === 0 ? Buffer.from(input) : Buffer.concat([buffer, input]);
      for (;;) {
        if (state === 'epilogue') {
          if (buffer.length > 1024) throw new MultipartError('multipart 尾部过大');
          buffer = Buffer.alloc(0);
          break;
        }
        if (state === 'preamble') {
          const at = buffer.indexOf(delimiter);
          if (at >= 0) {
            skipped += at;
            buffer = buffer.subarray(at + delimiter.length);
            state = 'start';
            continue;
          }
          const keep = delimiter.length - 1;
          const discard = Math.max(0, buffer.length - keep);
          skipped += discard;
          buffer = buffer.subarray(discard);
          if (skipped > MAX_PREAMBLE_BYTES) throw new MultipartError('multipart 前导内容过大');
          break;
        }
        if (state === 'start') {
          if (buffer.length < 2) break;
          if (buffer[0] !== 0x0d || buffer[1] !== 0x0a) throw new MultipartError('multipart 首个 boundary 后缺少 CRLF');
          buffer = buffer.subarray(2);
          state = 'headers';
          continue;
        }
        if (state === 'headers') {
          const at = buffer.indexOf('\r\n\r\n');
          if (at >= 0) {
            if (at + 4 > MAX_HEADER_BYTES) throw new MultipartError('multipart 头过大', 413);
            const part = parsePartHeaders(buffer.subarray(0, at));
            buffer = buffer.subarray(at + 4);
            if (part.name === 'request') {
              if (requestSeen || files.length > 0) throw new MultipartError('request 必须是第一个 multipart 部分');
              // 浏览器对 Blob 部分总会带 filename（缺省 "blob"），所以 request 只按 Content-Type 与 JSON 本体判定，不看 filename
              if (part.contentType !== undefined && !/^application\/json(?:\s*;|$)/i.test(part.contentType)) {
                throw new MultipartError('request 部分必须是 JSON');
              }
              current = { kind: 'request', chunks: [] };
            } else if (part.name === 'files') {
              if (!requestSeen) throw new MultipartError('文件必须位于 request 之后');
              if (part.filename === undefined) throw new MultipartError('文件部分缺少 filename');
              if (files.length >= expectedFiles) throw new MultipartError('上传文件多于附件清单', 413);
              const path = join(staging, `upload-${String(files.length + 1).padStart(2, '0')}.bin`);
              current = { kind: 'file', stream: createWriteStream(path, { flags: 'wx', highWaterMark: 64 * 1024 }), size: 0 };
            } else {
              throw new MultipartError(`未知 multipart 字段 '${part.name}'`);
            }
            state = 'body';
            continue;
          }
          if (buffer.length > MAX_HEADER_BYTES) throw new MultipartError('multipart 头过大', 413);
          break;
        }
        if (state === 'body') {
          const at = buffer.indexOf(delimiter);
          if (at >= 0) {
            await emit(buffer.subarray(0, at));
            buffer = buffer.subarray(at + delimiter.length);
            if (buffer.length < 2) break;
            const ending = buffer[0] === 0x2d && buffer[1] === 0x2d;
            const next = buffer[0] === 0x0d && buffer[1] === 0x0a;
            if (!ending && !next) throw new MultipartError('multipart 边界格式无效');
            await finishPart();
            buffer = buffer.subarray(2);
            state = ending ? 'epilogue' : 'headers';
            continue;
          }
          const keep = delimiter.length + 4;
          const safe = Math.max(0, buffer.length - keep);
          if (safe > 0) {
            await emit(buffer.subarray(0, safe));
            buffer = buffer.subarray(safe);
          }
          break;
        }
      }
    }
    if (state !== 'epilogue') throw new MultipartError('multipart 在结束边界前中断');
    if (!requestSeen) throw new MultipartError('缺少 request 部分');
    if (files.length !== expectedFiles) throw new MultipartError(`附件清单需要 ${expectedFiles} 个文件，实际收到 ${files.length} 个`);
    return { request: requestValue, files, staging };
  } catch (error) {
    if (current?.kind === 'file') current.stream.destroy();
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}
