/**
 * preset 安装清单与漂移对账（ADR-023，B 形态）：install 落逐文件 sha256 清单，
 * 派发点对账，漂移 = 一句警告——检测、警告、不阻塞、零新事件（init 脏状态警告同型）。
 * 范围只取节点级（orchestra 安装的 preset 副本）；用户级/项目级技能根不进清单不校验。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';

export const MANIFEST_FILE = '.manifest.json';

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** 清单条目集 = 安装目录全量文件（递归），清单自身除外 */
function listFiles(dir: string, base = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (base === '' && name === MANIFEST_FILE) continue;
    const rel = base === '' ? name : `${base}/${name}`;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** 安装来源包版本（package.json version；读不到 = 'unknown'——线索字段，不构成对账依据） */
export function installedFromVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

export interface PresetManifest {
  installed_from: string;
  files: Record<string, string>;
}

/** install 复制完成后调用：为已复制目录写清单（清单自身不计入条目） */
export function writeManifest(presetDir: string, installedFrom: string = installedFromVersion()): void {
  const files: Record<string, string> = {};
  for (const rel of listFiles(presetDir)) files[rel] = sha256(join(presetDir, rel));
  const manifest: PresetManifest = { installed_from: installedFrom, files };
  writeFileSync(join(presetDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
}

export interface ManifestDrift {
  presetId: string;
  issues: string[];
}

/**
 * 派发点对账。返回 null = 无漂移，或无基线（清单缺席/坏形 = 从未记录，诚实降级跳过，
 * 与 readPresetMeta 同型——清单也是用户可编辑数据，坏清单不构成漂移事实）。
 * 清单内条目缺失或哈希不符 = 漂移；清单外新增文件不算（preset 目录容忍 sidecar 先例）。
 */
export function manifestDrift(presetsDir: string, presetId: string): ManifestDrift | null {
  const file = join(presetsDir, presetId, MANIFEST_FILE);
  if (!existsSync(file)) return null;
  let m: PresetManifest;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof raw !== 'object' || raw === null) return null;
    const { installed_from, files } = raw as Record<string, unknown>;
    if (typeof installed_from !== 'string' || typeof files !== 'object' || files === null) return null;
    m = { installed_from, files: files as Record<string, string> };
  } catch {
    return null;
  }
  const issues: string[] = [];
  for (const [rel, expect] of Object.entries(m.files)) {
    if (typeof expect !== 'string' || isAbsolute(rel) || rel.split('/').includes('..')) continue;
    const full = join(presetsDir, presetId, rel);
    if (!existsSync(full)) issues.push(`${rel}（缺失）`);
    else if (sha256(full) !== expect) issues.push(`${rel}（哈希不符）`);
  }
  return issues.length > 0 ? { presetId, issues } : null;
}
