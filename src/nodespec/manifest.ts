/**
 * preset 安装清单与漂移对账（ADR-023，B 形态）：install 落逐文件 sha256 清单，
 * 派发点对账，漂移 = 一句警告——检测、警告、不阻塞、零新事件（init 脏状态警告同型）。
 * 范围只取节点级（用户目录里 --presets 装入的定制副本）；用户级/项目级技能根不进清单不校验。
 * ADR-036：清单只落在用户目录的定制副本上；随包 preset 不走清单（完整性归 npm）。
 * 官方 id 的用户副本按清单判身份——托管（清单完整或与随包相同，随包接管）/ 定制（用户目录优先）。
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

/** 整棵目录树（含空目录，目录以 / 结尾标记）；仅顶层清单自身不参与一致性比较 */
function listTree(dir: string, base = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (base === '' && name === MANIFEST_FILE) continue;
    const rel = base === '' ? name : `${base}/${name}`;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(`${rel}/`, ...listTree(full, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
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

/** 副本来源（ADR-036）：bundled = 随包官方（旧清单缺此字段按 bundled 处理）；custom = --presets <src> 装入 */
export type ManifestSource = 'bundled' | 'custom';

export interface PresetManifest {
  installed_from: string;
  /** 缺席 = ADR-036 之前的清单（只可能是官方安装或旧形态的 --presets 安装） */
  source?: ManifestSource;
  files: Record<string, string>;
}

/** --presets <src> 安装完成后调用：为已复制目录写清单（清单自身不计入条目）；source 缺席 = bundled */
export function writeManifest(presetDir: string, installedFrom: string = installedFromVersion(), source: ManifestSource = 'bundled'): void {
  const files: Record<string, string> = {};
  for (const rel of listFiles(presetDir)) files[rel] = sha256(join(presetDir, rel));
  const manifest: PresetManifest = { installed_from: installedFrom, ...(source === 'custom' ? { source } : {}), files };
  writeFileSync(join(presetDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
}

export interface ManifestDrift {
  presetId: string;
  issues: string[];
}

/** 清单读取（缺席/坏形 = null，诚实降级）：派发点对账与副本身份判定共用 */
export function readManifest(file: string): PresetManifest | null {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof raw !== 'object' || raw === null) return null;
    const { installed_from, files, source } = raw as Record<string, unknown>;
    if (typeof installed_from !== 'string' || typeof files !== 'object' || files === null) return null;
    return {
      installed_from,
      ...(source === 'custom' || source === 'bundled' ? { source } : {}),
      files: files as Record<string, string>,
    };
  } catch {
    return null;
  }
}

/** 清单内条目缺失或哈希不符 = 漂移；清单外新增文件不算（preset 目录容忍 sidecar 先例） */
function driftOf(presetDir: string, m: PresetManifest): string[] {
  const issues: string[] = [];
  for (const [rel, expect] of Object.entries(m.files)) {
    if (typeof expect !== 'string' || isAbsolute(rel) || rel.split('/').includes('..')) continue;
    const full = join(presetDir, rel);
    if (!existsSync(full)) issues.push(`${rel}（缺失）`);
    else {
      // 文件被目录顶替 / 独占锁：读不了 = 不一致（清单路判漂移后由逐文件比对给出原因），不让对账抛错
      let actual: string | undefined;
      try {
        actual = sha256(full);
      } catch {
        actual = undefined;
      }
      if (actual === undefined) issues.push(`${rel}（无法读取）`);
      else if (actual !== expect) issues.push(`${rel}（哈希不符）`);
    }
  }
  return issues;
}

/**
 * 派发点对账（定制副本）。presetDir = 该 preset 的来源目录（注册表给，与 nodePatchPath 同口径）。
 * 返回 null = 无漂移，或无基线（清单缺席/坏形 = 从未记录，诚实降级跳过，与 readPresetMeta 同型——
 * 清单也是用户可编辑数据，坏清单不构成漂移事实）。
 */
export function manifestDrift(presetDir: string, presetId: string): ManifestDrift | null {
  const m = readManifest(join(presetDir, MANIFEST_FILE));
  if (m === null) return null;
  const issues = driftOf(presetDir, m);
  return issues.length > 0 ? { presetId, issues } : null;
}

export type CopyDisposition = 'managed' | 'custom';

export interface OfficialCopyClass {
  disposition: CopyDisposition;
  /** 与随包整棵目录树相同（显式重置时「内容可由包完整复现」的唯一可删判据）；比不了 = false */
  identical: boolean;
  /** 安装该副本的包版本（线索字段）；清单缺席/坏形 = null */
  installedFrom: string | null;
  /** 定制副本与随包的差异摘要（最多 3 处；比不了 = 读不到的原因）；托管副本 = '' */
  why: string;
}

/** 副本相对随包的整树差异：文件/目录的增删改都算；随包或副本读不到 = null（比不了） */
function diffAgainstBundled(copyDir: string, bundledDir: string): string[] | null {
  const diffs: string[] = [];
  try {
    const copyEntries = new Set(listTree(copyDir));
    const bundledEntries = new Set(listTree(bundledDir));
    const all = [...new Set([...copyEntries, ...bundledEntries])].sort();
    for (const rel of all) {
      if (!copyEntries.has(rel)) diffs.push(`${rel}（副本缺失）`);
      else if (!bundledEntries.has(rel)) diffs.push(`${rel}（副本多出）`);
      else if (!rel.endsWith('/') && sha256(join(bundledDir, rel)) !== sha256(join(copyDir, rel))) {
        diffs.push(`${rel}（内容不同）`);
      }
    }
  } catch {
    return null;
  }
  return diffs;
}

/**
 * 官方 id 的用户副本身份（ADR-036 决策 2）：托管 = 清单完整（在场、逐文件一致、source 非 custom）
 * 或与随包整树相同——安装后没动过，由随包版本接管；其余 = 定制副本，用户目录优先、永不自动改写。
 * identical 是自动删除的唯一许可：只在整棵目录树完全一致时为 true。
 */
export function classifyOfficialCopy(copyDir: string, bundledDir: string): OfficialCopyClass {
  const m = readManifest(join(copyDir, MANIFEST_FILE));
  const installedFrom = m?.installed_from ?? null;
  const diffs = diffAgainstBundled(copyDir, bundledDir);
  const identical = diffs !== null && diffs.length === 0;
  if (m !== null && m.source !== 'custom' && driftOf(copyDir, m).length === 0) {
    return { disposition: 'managed', identical, installedFrom, why: '' };
  }
  if (identical && m?.source !== 'custom') return { disposition: 'managed', identical, installedFrom, why: '' };
  // source: custom = 用户显式选了 --presets <src>：即便内容恰与随包相同也按定制处理（用户目录优先）
  const why = diffs === null
    ? '与随包版本比对失败（目录权限 / 独占锁 / 悬空链接）'
    : identical
      ? '清单标记为 --presets <src> 装入（内容与随包相同）'
      : `${diffs.slice(0, 3).join('、')}${diffs.length > 3 ? ` 等 ${diffs.length} 处` : ''}`;
  return { disposition: 'custom', identical, installedFrom, why };
}
