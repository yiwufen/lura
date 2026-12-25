/** 用户输入快照的纯契约：Web、CLI、调度与浏览器共用，无 Node 依赖。 */
export const INPUT_MANIFEST_VERSION = 1 as const;
export const MAX_ATTACHMENTS = 20;
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_INPUT_BYTES = 100 * 1024 * 1024;
export const MAX_TASK_CHARS = 1024 * 1024;
export const MAX_ATTACHMENT_NOTE_CHARS = 4_000;
export const MAX_ATTACHMENT_NAME_CHARS = 180;
export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const INPUT_DIR = '.lura-input';
export const INPUT_MANIFEST_PATH = 'manifest.json';
export const INPUT_TASK_PATH = 'task.md';
export const INPUT_GITIGNORE = '*\n';
export const DEFAULT_MEDIA_TYPE = 'application/octet-stream';

export const NATIVE_IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type NativeImageMediaType = (typeof NATIVE_IMAGE_MEDIA_TYPES)[number];

export interface AttachmentMetadata {
  name: string;
  mediaType: string;
  size?: number;
  note?: string;
}

export interface StoredAttachment extends AttachmentMetadata {
  size: number;
  blob: string;
  path: string;
}

export interface TaskInputManifest {
  version: typeof INPUT_MANIFEST_VERSION;
  files: StoredAttachment[];
}

export interface TaskInputSnapshot {
  commit: string;
  task: string;
  manifest: TaskInputManifest;
}

export function isNativeImage(mediaType: string): boolean {
  return NATIVE_IMAGE_MEDIA_TYPES.includes(mediaType as NativeImageMediaType);
}

export function nativeImageExtension(mediaType: string): string {
  if (mediaType === 'image/png') return '.png';
  if (mediaType === 'image/jpeg') return '.jpg';
  if (mediaType === 'image/webp') return '.webp';
  if (mediaType === 'image/gif') return '.gif';
  return '';
}

function utf8LengthOfChar(ch: string): number {
  const cp = ch.codePointAt(0)!;
  return cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
}

/** 先按跨平台文件名分量上限截断（UTF-8 字节与 UTF-16 单元均留余量），短扩展名优先保留。 */
function fitAttachmentName(name: string): string {
  const maxUnits = 240;
  const maxChars = MAX_ATTACHMENT_NAME_CHARS;
  const dot = name.lastIndexOf('.');
  const candidateSuffix = dot > 0 ? name.slice(dot) : '';
  const suffix = candidateSuffix !== '' && Array.from(candidateSuffix).length <= 16 && !/\s/.test(candidateSuffix)
    ? candidateSuffix
    : '';
  const stem = suffix === '' ? name : name.slice(0, dot);
  let suffixBytes = 0;
  let suffixUnits = 0;
  let suffixChars = 0;
  for (const ch of suffix) {
    suffixBytes += utf8LengthOfChar(ch);
    suffixUnits += ch.length;
    suffixChars += 1;
  }
  let bytes = suffixBytes;
  let units = suffixUnits;
  let chars = suffixChars;
  let kept = '';
  for (const ch of stem) {
    const nextBytes = utf8LengthOfChar(ch);
    if (chars + 1 > maxChars || bytes + nextBytes > maxUnits || units + ch.length > maxUnits) break;
    kept += ch;
    bytes += nextBytes;
    units += ch.length;
    chars += 1;
  }
  return `${kept.replace(/[. ]+$/g, '').trim()}${suffix}`;
}

/** 文件名只保留末段；控制字符与 Windows 非法字符替换为下划线，截断时保留可读扩展名。 */
export function sanitizeAttachmentName(raw: string): string {
  let name = raw.normalize('NFC').split(/[\\/]/).pop() ?? '';
  name = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim();
  name = name.replace(/[. ]+$/g, '').trim();
  if (name !== '') name = fitAttachmentName(name);
  if (name === '' || name === '.' || name === '..') name = 'attachment';
  const stem = name.split('.')[0] ?? '';
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem)) name = `_${name}`;
  return name;
}

export function attachmentTreePath(index: number, name: string): string {
  return `files/${String(index + 1).padStart(2, '0')}-${name}`;
}

export function assertAttachmentNote(note: string | undefined): void {
  if (note !== undefined && Array.from(note).length > MAX_ATTACHMENT_NOTE_CHARS) {
    throw new Error(`附件说明不能超过 ${MAX_ATTACHMENT_NOTE_CHARS} 字符`);
  }
}

/** 返回规范化元数据；size 缺省只允许本地文件等随后由存储层补齐的入口。 */
export function normalizeAttachmentMetadata(
  value: unknown,
  index: number,
  opts: { requireSize?: boolean } = {},
): AttachmentMetadata {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`第 ${index + 1} 个附件格式无效`);
  }
  const allowed = new Set(['name', 'mediaType', 'size', 'note']);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new Error(`附件字段 '${key}' 不受支持`);
  }
  if (record['name'] === undefined || typeof record['name'] !== 'string') {
    throw new Error(`第 ${index + 1} 个附件缺少文件名`);
  }
  const name = sanitizeAttachmentName(record['name']);
  const rawType = record['mediaType'];
  if (rawType !== undefined && typeof rawType !== 'string') {
    throw new Error(`附件「${name}」的媒体类型无效`);
  }
  const mediaType = rawType === undefined || rawType === '' ? DEFAULT_MEDIA_TYPE : rawType;
  if (
    mediaType.length > 128 ||
    !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(mediaType) ||
    mediaType !== mediaType.toLowerCase()
  ) {
    throw new Error(`附件「${name}」的媒体类型无效`);
  }
  const rawSize = record['size'];
  if (rawSize === 0) throw new Error(`附件「${name}」为空`);
  if (rawSize !== undefined && (!Number.isSafeInteger(rawSize) || (rawSize as number) < 0)) {
    throw new Error(`附件「${name}」的大小无效`);
  }
  if (opts.requireSize !== false && rawSize === undefined) {
    throw new Error(`附件「${name}」缺少大小`);
  }
  if (rawSize !== undefined && (rawSize as number) > MAX_ATTACHMENT_BYTES) {
    throw new Error(`附件「${name}」超过单文件 ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MiB 上限`);
  }
  if (record['note'] !== undefined && typeof record['note'] !== 'string') {
    throw new Error(`附件「${name}」的说明无效`);
  }
  const note = record['note'] === undefined ? undefined : (record['note'] as string).trim();
  assertAttachmentNote(note);
  return {
    name,
    mediaType,
    ...(rawSize !== undefined ? { size: rawSize as number } : {}),
    ...(note !== undefined && note.length > 0 ? { note } : {}),
  };
}

export function validateTaskText(task: string, attachmentCount: number): void {
  if (typeof task !== 'string' || Array.from(task).length > MAX_TASK_CHARS) {
    throw new Error(`任务文本不能超过 ${MAX_TASK_CHARS} 字符`);
  }
  if (task.trim().length === 0 && attachmentCount === 0) {
    throw new Error('任务文本与附件不能同时为空');
  }
}

export function normalizeAttachmentList(value: unknown): AttachmentMetadata[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) {
    throw new Error(`附件必须是最多 ${MAX_ATTACHMENTS} 项的有序列表`);
  }
  return value.map((item, index) => normalizeAttachmentMetadata(item, index));
}

export function assertAttachmentTotal(files: readonly AttachmentMetadata[]): void {
  const known = files.every((file) => file.size !== undefined);
  if (known && files.reduce((sum, file) => sum + (file.size ?? 0), 0) > MAX_INPUT_BYTES) {
    throw new Error(`附件合计不能超过 ${MAX_INPUT_BYTES / 1024 / 1024} MiB`);
  }
}

export function parseTaskInputManifest(text: string): TaskInputManifest {
  if (new TextEncoder().encode(text).length > MAX_MANIFEST_BYTES) throw new Error('附件清单过大');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('附件清单不是有效 JSON');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('附件清单根节点无效');
  }
  const root = value as Record<string, unknown>;
  if (Object.keys(root).some((key) => key !== 'version' && key !== 'files')) {
    throw new Error('附件清单包含未知字段');
  }
  if (root['version'] !== INPUT_MANIFEST_VERSION || !Array.isArray(root['files'])) {
    throw new Error('附件清单版本或文件列表无效');
  }
  if (root['files'].length > MAX_ATTACHMENTS) throw new Error('附件清单超过数量上限');
  const files = root['files'].map((item, index) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`第 ${index + 1} 个附件记录无效`);
    }
    const allowed = new Set(['name', 'mediaType', 'size', 'note', 'blob', 'path']);
    const record = item as Record<string, unknown>;
    if (Object.keys(record).some((key) => !allowed.has(key))) {
      throw new Error(`第 ${index + 1} 个附件记录包含未知字段`);
    }
    const base = normalizeAttachmentMetadata(
      {
        name: record['name'],
        mediaType: record['mediaType'],
        size: record['size'],
        ...(record['note'] !== undefined ? { note: record['note'] } : {}),
      },
      index,
    );
    if (record['blob'] === undefined || !/^[0-9a-f]{40}$/.test(record['blob'] as string)) {
      throw new Error(`附件「${base.name}」的 blob 无效`);
    }
    const path = attachmentTreePath(index, base.name);
    if (record['path'] !== path) throw new Error(`附件「${base.name}」的物化路径无效`);
    return {
      ...base,
      size: base.size!,
      blob: record['blob'] as string,
      path,
    };
  });
  const manifest = { version: INPUT_MANIFEST_VERSION, files };
  assertAttachmentTotal(files);
  return manifest;
}

/** 读取文件前 12 字节即可识别首期原生图片；媒体类型与签名必须同时成立。 */
export function detectNativeImage(bytes: Uint8Array): NativeImageMediaType | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6) {
    const gif = String.fromCharCode(...bytes.slice(0, 6));
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}
