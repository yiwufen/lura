/**
 * 发起表单草稿。localStorage 只保存元数据；附件字节由 attachmentBytes.ts 放入 IndexedDB。
 * 旧草稿没有 attachments 字段时按空清单处理，不改变原有任务草稿语义。
 */
import type { RuntimeId } from '../../nodespec/runtime.ts';
import { DEFAULT_MEDIA_TYPE, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_NAME_CHARS, MAX_INPUT_BYTES, nativeImageExtension, sanitizeAttachmentName } from '../../task-input/contract.ts';

export const LAUNCH_DRAFT_KEY = 'dsh-orchestra:launchDraft';

export interface DraftUploadAttachment {
  kind: 'upload';
  id: string;
  name: string;
  mediaType: string;
  size: number;
  note?: string;
}

export interface DraftReuseAttachment {
  kind: 'reuse';
  id: string;
  run: string;
  index: number;
  name: string;
  mediaType: string;
  size: number;
  note?: string;
}

export type DraftAttachment = DraftUploadAttachment | DraftReuseAttachment;

export interface LaunchDraft {
  task: string;
  slug: string;
  graph: string;
  base: string;
  budget: string;
  runtime: RuntimeId;
  attachments?: DraftAttachment[];
}

const FIELDS: readonly (keyof LaunchDraft)[] = ['task', 'slug', 'graph', 'base', 'budget'];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(value);
}

/** 拒绝路径、对象地址与未知字段；损坏草稿整份弃用，避免恢复出无法提交的附件。 */
export function parseAttachmentDraft(value: unknown): DraftAttachment[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) return null;
  const ids = new Set<string>();
  let total = 0;
  const out: DraftAttachment[] = [];
  for (const item of value) {
    const rec = record(item);
    if (rec === null || !validId(rec['id']) || ids.has(rec['id']) ||
        typeof rec['name'] !== 'string' || rec['name'].length === 0 || Array.from(rec['name']).length > 180 ||
        typeof rec['mediaType'] !== 'string' || rec['mediaType'].length === 0 || rec['mediaType'].length > 128 ||
        typeof rec['size'] !== 'number' || !Number.isSafeInteger(rec['size']) || rec['size'] <= 0 || rec['size'] > MAX_ATTACHMENT_BYTES ||
        (rec['note'] !== undefined && (typeof rec['note'] !== 'string' || Array.from(rec['note']).length > 4000))) return null;
    const base = {
      id: rec['id'], name: rec['name'], mediaType: rec['mediaType'], size: rec['size'],
      ...(typeof rec['note'] === 'string' ? { note: rec['note'] } : {}),
    };
    ids.add(base.id);
    total += base.size;
    if (rec['kind'] === 'upload') {
      if (Object.keys(rec).some(key => !['kind', 'id', 'name', 'mediaType', 'size', 'note'].includes(key))) return null;
      out.push({ kind: 'upload', ...base });
    } else if (rec['kind'] === 'reuse') {
      const run = rec['run'];
      const index = rec['index'];
      if (Object.keys(rec).some(key => !['kind', 'id', 'run', 'index', 'name', 'mediaType', 'size', 'note'].includes(key)) ||
          typeof run !== 'string' || run.length === 0 || run.startsWith('.') || run.startsWith('-') || run.endsWith('.lock') ||
          /[\s~^:?*[\\\u0000-\u001f]/.test(run) || run.split('/').some(seg => seg.length === 0 || seg === '.' || seg === '..') ||
          typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= MAX_ATTACHMENTS) return null;
      out.push({ kind: 'reuse', run, index, ...base });
    } else {
      return null;
    }
  }
  return total > MAX_INPUT_BYTES ? null : out;
}

export interface PlannedAttachment {
  name: string;
  mediaType: string;
  size: number;
}

export interface PlannedFile {
  addition?: PlannedAttachment;
  rejection?: string;
}

const MIB = (bytes: number): string => String(bytes / 1024 / 1024);

/** 拖自网页的图片由 Chromium 以 GUID 命名且无扩展名：词干还原为 image，四类原生图片按媒体类型补扩展名；名字已到长度上限时给扩展名让位。 */
export function withImageExtension(name: string, mediaType: string): string {
  const ext = nativeImageExtension(mediaType);
  if (!ext || /\.[^./\\]+$/.test(name)) return name;
  const base = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name) ? 'image' : name;
  const stem = Array.from(base).slice(0, MAX_ATTACHMENT_NAME_CHARS - ext.length).join('').replace(/[ .]+$/, '');
  return `${stem}${ext}`;
}

/** 同批文件逐个判定，被拒文件不阻断其余文件；结果与入参文件一一对应，调用方据此配对字节。 */
export function planAttachmentAdditions(
  existing: readonly { size: number }[],
  files: readonly { name: string; size: number; type: string }[],
): PlannedFile[] {
  let total = existing.reduce((sum, item) => sum + item.size, 0);
  let accepted = 0;
  return files.map((file) => {
    if (file.size === 0) return { rejection: `「${file.name}」是空文件` };
    if (file.size > MAX_ATTACHMENT_BYTES) return { rejection: `「${file.name}」超过单文件 ${MIB(MAX_ATTACHMENT_BYTES)} 上限` };
    if (total + file.size > MAX_INPUT_BYTES) return { rejection: `「${file.name}」加入后会超过合计 ${MIB(MAX_INPUT_BYTES)} 上限` };
    if (existing.length + accepted >= MAX_ATTACHMENTS) return { rejection: `「${file.name}」超出 ${MAX_ATTACHMENTS} 个附件的数量上限` };
    total += file.size;
    accepted += 1;
    const mediaType = file.type.trim().toLowerCase() || DEFAULT_MEDIA_TYPE;
    return { addition: { name: withImageExtension(sanitizeAttachmentName(file.name), mediaType), mediaType, size: file.size } };
  });
}

export function attachmentRejectionNotice(rejections: readonly string[]): string {
  if (rejections.length === 0) return '';
  return `未添加 ${rejections.length} 个文件：${rejections.slice(0, 3).join('；')}${rejections.length > 3 ? ' 等' : ''}。`;
}

export function parseLaunchDraft(raw: string | null): LaunchDraft | null {
  if (raw === null) return null;
  try {
    const rec = record(JSON.parse(raw));
    if (rec === null) return null;
    const fields: Record<string, string> = {};
    for (const key of FIELDS) {
      if (typeof rec[key] !== 'string') return null;
      fields[key] = rec[key] as string;
    }
    const runtime = rec.runtime === undefined ? 'dsh' : rec.runtime;
    if (runtime !== 'dsh' && runtime !== 'codex' && runtime !== 'agy') return null;
    const out = { ...fields, runtime } as LaunchDraft;
    const attachments = parseAttachmentDraft(rec.attachments);
    if (attachments === null) return null;
    if (rec.attachments !== undefined) out.attachments = attachments;
    return out;
  } catch {
    return null;
  }
}

interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function storage(): DraftStorage | null {
  try {
    const value: unknown = (globalThis as { localStorage?: unknown }).localStorage;
    return value !== null && typeof value === 'object' ? value as DraftStorage : null;
  } catch {
    return null;
  }
}

export function readLaunchDraft(): LaunchDraft | null {
  const store = storage();
  if (store === null) return null;
  try { return parseLaunchDraft(store.getItem(LAUNCH_DRAFT_KEY)); } catch { return null; }
}

export function saveLaunchDraft(draft: LaunchDraft): void {
  const store = storage();
  if (store === null) return;
  try { store.setItem(LAUNCH_DRAFT_KEY, JSON.stringify(draft)); } catch { /* 当前表单仍可提交。 */ }
}

export function clearLaunchDraft(): void {
  const store = storage();
  if (store === null) return;
  try { store.removeItem(LAUNCH_DRAFT_KEY); } catch { /* 无缓存可清。 */ }
}
