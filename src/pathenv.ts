/**
 * 路径词汇收口点（docs/platform-adaptation.md P0）：PATH 解析与 file URL 转换的唯一居所。
 * 平台分隔符差异（path.delimiter）只允许出现在本文件——调用方手写 split(':') 即跑偏。
 */
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** PATH 环境变量 → 非空目录列表（分隔符按平台取 path.delimiter） */
export function pathEntries(pathEnv?: string): string[] {
  return (pathEnv ?? process.env.PATH ?? '').split(delimiter).filter((d) => d.length > 0);
}

/** 名字在 PATH 上的首个目录（join(dir, name) 存在）；找不到 = null */
export function firstOnPath(name: string, pathEnv?: string): string | null {
  for (const dir of pathEntries(pathEnv)) {
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** file:// URL → 本地路径（标准 API，正确解码百分号编码）；非 file:// 原样返回；
 *  坏形（如非法 host，标准 API 会抛）退回剥前缀，维持既有行为 */
export function filePathOf(raw: string): string {
  if (!raw.startsWith('file://')) return raw;
  try {
    return fileURLToPath(raw);
  } catch {
    return raw.slice('file://'.length);
  }
}
