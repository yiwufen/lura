import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';
import { defaultHome } from '../repo/project.ts';
import { classifyOfficialCopy, type CopyDisposition } from './manifest.ts';
import { parseNodeSpec, type NodeSpec } from './schema.ts';

/**
 * preset 注册表（roadmap T1.3；ADR-036 分层）：随包 presets/ 为底层，用户目录 <home>/presets/
 * （或 --presets <dir>）为覆盖层。随包 preset 直接从包里读、不复制进用户目录（升级 Lura 即升级）；
 * 用户目录里与随包同名的副本按安装清单判身份——托管副本由随包接管、解析时不读它（旧版副本的
 * node-spec 不再有机会把升级卡住），定制副本优先。T3.2 落定：headless 不组装 dsh 的 preset roster，
 * 模板与 sidecar 全部落在 Lura 自有命名空间，不进 ~/.dsh/.agent-presets。
 */

/** 用户层目录；每目录一 id 一版本，node.patch.yml 与 node-spec.yml 同目录 */
export function defaultPresetsDir(): string {
  return join(defaultHome(), 'presets');
}

/** 随包模板目录（发布物的 presets/；src 开发态与 npm 安装态同路径命中，见 pkgroot.ts） */
export function repoPresetsDir(): string {
  return join(packageRoot(), 'presets');
}

export type PresetSource = 'bundled' | 'user';

/** 用户目录里与随包同名的副本及其身份（doctor 读面；托管副本已被随包接管，不在 specs 里） */
export interface OfficialCopy {
  id: string;
  disposition: CopyDisposition;
  /** 与随包整棵目录树相同（仅显式 --reset-official 可据此删除，其余都备份保留） */
  identical: boolean;
  /** 安装该副本的包版本（线索字段）；清单缺席/坏形 = null */
  installedFrom: string | null;
  /** 定制副本与随包的差异摘要（doctor 读面）；托管副本 = '' */
  why: string;
}

export interface Registry {
  /** 用户层目录（<home>/presets 或 --presets）；呈现用 */
  dir: string;
  specs: ReadonlyMap<string, NodeSpec>;
  /** id → 实际来源目录：node.patch.yml / preset.yml / 人格一律从这里取 */
  dirs: ReadonlyMap<string, string>;
  sources: ReadonlyMap<string, PresetSource>;
  copies: readonly OfficialCopy[];
  /** 该 preset 的来源目录；不在注册表 = 调用方错误，fail-loud */
  presetDir(id: string): string;
}

/** 用户层目录下的 preset 子目录（点开头的目录与文件跳过：.retired/ 等不是 preset） */
function listPresetDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => !name.startsWith('.') && statSync(join(dir, name)).isDirectory())
    .sort();
}

/** 单目录扫描：每个子目录一个完整 preset（缺 sidecar / id 不符 / 坏形一律抛错，整份拒载） */
function parsePreset(presetDir: string, name: string): NodeSpec {
  // 目录内其他 sidecar（agent.cordis.yml / preset.yml 等）容忍：注册表只读 node-spec.yml
  const sidecar = join(presetDir, 'node-spec.yml');
  if (!existsSync(sidecar)) {
    throw new Error(`preset '${name}': missing node-spec.yml in ${presetDir}`);
  }
  const spec = parseNodeSpec(readFileSync(sidecar, 'utf8'), sidecar);
  if (spec.id !== name) {
    throw new Error(`preset '${name}': node-spec id '${spec.id}' must equal directory name (${sidecar})`);
  }
  return spec;
}

/** 单目录全量装载（安装源自检用：不带随包层）；目录缺席 = 空集 */
export function scanPresets(dir: string): Map<string, NodeSpec> {
  const specs = new Map<string, NodeSpec>();
  for (const name of listPresetDirs(dir)) specs.set(name, parsePreset(join(dir, name), name));
  return specs;
}

/**
 * 两层合成（CLI 与 web 同一入口）：随包层全量进场；用户层逐个判身份——
 * 与随包同名且托管 = 跳过（随包接管，不解析旧副本），其余解析后覆盖同 id（用户优先）。
 * 用户层坏形照旧整份拒载（用户数据诚实报错，不静默择一）。
 */
export function loadRegistry(userDir: string = defaultPresetsDir(), bundledDir: string = repoPresetsDir()): Registry {
  const specs = new Map<string, NodeSpec>();
  const dirs = new Map<string, string>();
  const sources = new Map<string, PresetSource>();
  const copies: OfficialCopy[] = [];
  const bundled = scanPresets(bundledDir);
  for (const name of listPresetDirs(userDir)) {
    const presetDir = join(userDir, name);
    if (bundled.has(name)) {
      const c = classifyOfficialCopy(presetDir, join(bundledDir, name));
      copies.push({ id: name, ...c });
      if (c.disposition === 'managed') continue;
    }
    specs.set(name, parsePreset(presetDir, name));
    dirs.set(name, presetDir);
    sources.set(name, 'user');
  }
  for (const [id, spec] of bundled) {
    if (specs.has(id)) continue;
    specs.set(id, spec);
    dirs.set(id, join(bundledDir, id));
    sources.set(id, 'bundled');
  }
  return {
    dir: userDir,
    specs,
    dirs,
    sources,
    copies,
    presetDir(id: string): string {
      const d = dirs.get(id);
      if (d === undefined) throw new Error(`preset '${id}' not in registry (looked in ${userDir} + ${bundledDir})`);
      return d;
    },
  };
}
