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
/** 清单读取（缺席/坏形 = null，诚实降级）：派发点对账与注册表对账共用 */
function readManifest(file: string): PresetManifest | null {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof raw !== 'object' || raw === null) return null;
    const { installed_from, files } = raw as Record<string, unknown>;
    if (typeof installed_from !== 'string' || typeof files !== 'object' || files === null) return null;
    return { installed_from, files: files as Record<string, string> };
  } catch {
    return null;
  }
}

export function manifestDrift(presetsDir: string, presetId: string): ManifestDrift | null {
  const m = readManifest(join(presetsDir, presetId, MANIFEST_FILE));
  if (m === null) return null;
  const issues: string[] = [];
  for (const [rel, expect] of Object.entries(m.files)) {
    if (typeof expect !== 'string' || isAbsolute(rel) || rel.split('/').includes('..')) continue;
    const full = join(presetsDir, presetId, rel);
    if (!existsSync(full)) issues.push(`${rel}（缺失）`);
    else if (sha256(full) !== expect) issues.push(`${rel}（哈希不符）`);
  }
  return issues.length > 0 ? { presetId, issues } : null;
}

export interface RegistryStalePreset {
  presetId: string;
  /** 安装该副本的包版本（线索字段）；清单缺席/坏形 = null */
  installedFrom: string | null;
  /** missing = 注册表缺该 preset 目录；differs = 副本缺文件或内容不同；no-manifest = 文件一致但无清单；unreadable = 比对时读不到 */
  kind: 'missing' | 'differs' | 'no-manifest' | 'unreadable';
  why: string;
}

export interface RegistryStaleness {
  dir: string;
  /** 注册表目录在场（从未安装 = false，调用方给一句首次安装提示） */
  installed: boolean;
  stale: RegistryStalePreset[];
}

/**
 * 注册表副本对账随包模板（doctor 读面，ADR-023 清单的线索复用）：逐文件比对**副本与随包文件本身**，
 * 不经清单哈希——旧版安装、手改、副本缺文件都是「副本 ≠ 随包」同一事实；清单只提供安装来源线索。
 * 副本多出的文件不算（preset 目录容忍 sidecar 先例，与 manifestDrift 同型）。只读、零事件、不阻塞。
 * bundledDir 由调用方传入（install.ts 依赖本模块，避免环）。
 */
export function registryStaleness(presetsDir: string, bundledDir: string): RegistryStaleness {
  const installed = existsSync(presetsDir);
  const stale: RegistryStalePreset[] = [];
  if (!installed) return { dir: presetsDir, installed, stale };
  let names: string[];
  try {
    names = readdirSync(bundledDir);
  } catch {
    return { dir: presetsDir, installed, stale };
  }
  for (const name of names) {
    const from = join(bundledDir, name);
    const to = join(presetsDir, name);
    let m: PresetManifest | null = null;
    const diffs: string[] = [];
    try {
      if (!statSync(from).isDirectory()) continue;
      if (!existsSync(to)) {
        stale.push({ presetId: name, installedFrom: null, kind: 'missing', why: '注册表缺此 preset' });
        continue;
      }
      m = readManifest(join(to, MANIFEST_FILE));
      for (const rel of listFiles(from)) {
        const copy = join(to, rel);
        if (!existsSync(copy)) diffs.push(`${rel}（副本缺失）`);
        else if (sha256(join(from, rel)) !== sha256(copy)) diffs.push(`${rel}（内容不同）`);
      }
    } catch (e) {
      // 读不到（权限 / 独占锁 / 悬空链接）是「比不了」不是「不一致」：如实报，不冒充漂移
      stale.push({ presetId: name, installedFrom: null, kind: 'unreadable', why: (e as Error).message.slice(0, 200) });
      continue;
    }
    if (diffs.length > 0) {
      stale.push({
        presetId: name,
        installedFrom: m?.installed_from ?? null,
        kind: 'differs',
        why: `${diffs.slice(0, 3).join('、')}${diffs.length > 3 ? ` 等 ${diffs.length} 处` : ''}`,
      });
    } else if (m === null) {
      stale.push({ presetId: name, installedFrom: null, kind: 'no-manifest', why: '无安装清单（旧版安装或手改）' });
    }
  }
  return { dir: presetsDir, installed, stale };
}
