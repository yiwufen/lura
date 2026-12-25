/**
 * Antigravity 运行时的 prompt 与多模态附件装配（ADR-039 / ADR-040）：
 * - persona 无独立 CLI/ACP system prompt 参数且不向 worktree 写 .agents/，以前置块注入首轮文本；
 * - 原生图片经 ACP image content block（base64 + mimeType）送达，按 Antigravity ACP 协议上限
 *   （单图 20 MiB、合计 30 MiB）显式执法——超限或读取异常直接抛出，绝不静默丢图。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isNativeImage } from '../../../src/task-input/contract.ts';
import { readMaterializedInput } from '../../../src/task-input/node.ts';

export const AGY_ACP_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const AGY_ACP_MAX_TOTAL_MEDIA_BYTES = 30 * 1024 * 1024;

export type AgyContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export function formatAgyPromptText(jobText: string, persona?: string): string {
  const trimmed = persona?.trim();
  if (trimmed === undefined || trimmed.length === 0) return jobText;
  return `<system_persona>\n${trimmed}\n</system_persona>\n\n${jobText}`;
}

export function agyPromptBlocks(jobText: string, persona?: string, inputDir?: string): AgyContentBlock[] {
  const blocks: AgyContentBlock[] = [{ type: 'text', text: formatAgyPromptText(jobText, persona) }];
  if (inputDir === undefined) return blocks;
  const manifest = readMaterializedInput(inputDir);
  const root = resolve(inputDir);
  let totalBytes = 0;
  for (const file of manifest.files) {
    if (!isNativeImage(file.mediaType)) continue;
    if (file.size > AGY_ACP_MAX_IMAGE_BYTES) {
      throw new Error(
        `Antigravity ACP 单张图片上限 20 MiB：'${file.name}' 为 ${file.size} 字节，无法原样送达模型`,
      );
    }
    totalBytes += file.size;
    if (totalBytes > AGY_ACP_MAX_TOTAL_MEDIA_BYTES) {
      throw new Error(
        `Antigravity ACP 单次内联媒体合计上限 30 MiB：当前图片附件累计 ${totalBytes} 字节，无法原样送达模型`,
      );
    }
    const buf = readFileSync(join(root, file.path));
    if (buf.length !== file.size) {
      throw new Error(`materialized input attachment is missing or changed: ${file.name}`);
    }
    blocks.push({ type: 'image', data: buf.toString('base64'), mimeType: file.mediaType });
  }
  return blocks;
}
