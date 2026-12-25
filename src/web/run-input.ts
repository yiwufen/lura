/** Web 发起请求中的附件计划；字节文件与复用项在服务端合并，浏览器不能提交任意 blob SHA。 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog } from '../events/log.ts';
import { fold } from '../events/fold.ts';
import {
  assertAttachmentNote,
  MAX_ATTACHMENTS,
  type AttachmentMetadata,
  type TaskInputSnapshot,
  normalizeAttachmentMetadata,
  validateTaskText,
} from '../task-input/contract.ts';
import { type AttachmentSource, createTaskInput, readTaskInput } from '../repo/task-input.ts';
import { assertRefComponent } from '../repo/refs.ts';

export class RunHttpError extends Error {
  readonly status: number;
  readonly check?: unknown;
  constructor(message: string, status = 400, check?: unknown) {
    super(message);
    this.status = status;
    if (check !== undefined) this.check = check;
  }
}

export type UploadAttachment = AttachmentMetadata;
export interface ReusedAttachment {
  run: string;
  index: number;
  name?: string;
  note?: string;
}
export interface AttachmentPlan {
  order: ('upload' | 'reuse')[];
  uploads: UploadAttachment[];
  reused: ReusedAttachment[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RunHttpError(`${label}无效`);
  }
  return value as Record<string, unknown>;
}

export function parseAttachmentPlan(raw: unknown): AttachmentPlan {
  const body = object(raw, '附件清单');
  const attachments = body['attachments'];
  if (attachments === undefined) return { order: [], uploads: [], reused: [] };
  if (!Array.isArray(attachments) || attachments.length > MAX_ATTACHMENTS) throw new RunHttpError(`附件必须是最多 ${MAX_ATTACHMENTS} 项的有序列表`);
  const plan: AttachmentPlan = { order: [], uploads: [], reused: [] };
  for (const [position, value] of attachments.entries()) {
    const item = object(value, `第 ${position + 1} 个附件`);
    const isReuse = item['run'] !== undefined || item['index'] !== undefined;
    if (isReuse) {
      const allowed = new Set(['run', 'index', 'name', 'note']);
      if (Object.keys(item).some((key) => !allowed.has(key))) throw new RunHttpError(`第 ${position + 1} 个复用附件包含未知字段`);
      if (typeof item['run'] !== 'string' || !Number.isInteger(item['index']) || (item['index'] as number) < 0) {
        throw new RunHttpError(`第 ${position + 1} 个复用附件需要有效的 run 与 index`);
      }
      try {
        assertRefComponent(item['run'] as string);
      } catch {
        throw new RunHttpError(`第 ${position + 1} 个复用附件的 run 无效`);
      }
      if ((item['index'] as number) >= MAX_ATTACHMENTS) throw new RunHttpError(`第 ${position + 1} 个复用附件序号超出上限`);
      if (item['name'] !== undefined && typeof item['name'] !== 'string') throw new RunHttpError(`第 ${position + 1} 个复用附件名称无效`);
      if (item['note'] !== undefined && typeof item['note'] !== 'string') throw new RunHttpError(`第 ${position + 1} 个复用附件说明无效`);
      if (item['note'] !== undefined) assertAttachmentNote(item['note'] as string);
      plan.reused.push({
        run: item['run'] as string,
        index: item['index'] as number,
        ...(item['name'] !== undefined ? { name: item['name'] as string } : {}),
        ...(item['note'] !== undefined ? { note: item['note'] as string } : {}),
      });
      plan.order.push('reuse');
      continue;
    }
    try {
      plan.uploads.push(normalizeAttachmentMetadata(item, position, { requireSize: false }));
      plan.order.push('upload');
    } catch (error) {
      throw new RunHttpError((error as Error).message);
    }
  }
  return plan;
}

export async function snapshotFromPlan(
  repoDir: string,
  home: string,
  slug: string,
  runId: string,
  task: string,
  plan: AttachmentPlan,
  uploadFiles: readonly string[],
): Promise<TaskInputSnapshot> {
  if (plan.uploads.length !== uploadFiles.length) throw new RunHttpError('附件清单与上传文件数量不一致');
  validateTaskText(task, plan.uploads.length + plan.reused.length);
  const snapshots = new Map<string, TaskInputSnapshot>();
  const sources: AttachmentSource[] = [];
  let uploadIndex = 0;
  let reuseIndex = 0;
  for (const kind of plan.order) {
    if (kind === 'upload') {
      sources.push({ ...plan.uploads[uploadIndex++]!, filePath: uploadFiles[uploadIndex - 1]! });
      continue;
    }
    const reuse = plan.reused[reuseIndex++]!;
    let snapshot = snapshots.get(reuse.run);
    if (snapshot === undefined) {
      const eventsFile = join(home, 'projects', slug, 'events', `${reuse.run}.jsonl`);
      if (!existsSync(eventsFile)) throw new RunHttpError(`复用附件的原 run '${reuse.run}' 不存在`);
      const state = fold(new EventLog(eventsFile).readAll());
      const commit = state.run?.input;
      if (commit === undefined) throw new RunHttpError(`原 run '${reuse.run}' 没有可复用的附件快照`);
      try {
        snapshot = await readTaskInput(repoDir, commit);
      } catch (error) {
        throw new RunHttpError(`复用附件快照不可用：${(error as Error).message}`);
      }
      snapshots.set(reuse.run, snapshot);
    }
    const original = snapshot.manifest.files[reuse.index];
    if (original === undefined) throw new RunHttpError(`原 run '${reuse.run}' 的附件序号 ${reuse.index} 不存在`);
    const note = reuse.note === undefined ? original.note : reuse.note.trim();
    if (note !== undefined) assertAttachmentNote(note);
    sources.push({
      name: reuse.name === undefined ? original.name : normalizeReusedName(reuse.name),
      mediaType: original.mediaType,
      note,
      reusedBlob: original.blob,
    });
  }
  try {
    return await createTaskInput(repoDir, runId, task, sources);
  } catch (error) {
    throw new RunHttpError((error as Error).message);
  }
}

function normalizeReusedName(name: string): string {
  const normalized = normalizeAttachmentMetadata({ name, mediaType: 'application/octet-stream' }, 0, { requireSize: false });
  return normalized.name;
}
