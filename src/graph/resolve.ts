import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Registry } from '../nodespec/registry.ts';
import { builtinGraphDir, registeredGraphDir } from './locations.ts';
import { loadGraph, type FrozenGraph, type LoadOptions } from './loader.ts';
import { rangeMatches } from './schema.ts';

export { builtinGraphDir, registeredGraphDir } from './locations.ts';

/**
 * 图名多目录解析（M21 图注册处，ADR-011 决策 4）：内置目录与注册处同一套
 * `<name>@<semver>.yml` 约定与 range 语义（裸名/X.x/X.Y.x = 目录内最高版本）。
 * 无遮蔽纪律：同名在多个目录都有版本（注册侧有内置名保留执法，手动绕过放置仍可能）→
 * 解析歧义报错列出处，绝不静默择一；精确 id（name@X.Y.Z）仅唯一目录存在时命中。
 * 注册处的写侧执法（验证 + 内置名保留 + 拒重名）在 cli.ts registerGraphContent 一处。
 */

export interface GraphDir {
  dir: string;
  /** 呈现标签：'builtin' | 'registered' */
  source: string;
}

export interface ResolvedGraphFile {
  file: string;
  source: string;
}

export interface GraphSource {
  graph: FrozenGraph;
  text: string;
  source: string;
}

/** 目录内某图名的可用版本扫描（与 builtin.ts 同一实现；非版本形文件名静默跳过） */
export function scanGraphDir(dir: string, id: string): { dirFound: boolean; versions: string[] } {
  const versions: string[] = [];
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.yml')) continue;
      const stem = f.slice(0, -'.yml'.length);
      if (!stem.startsWith(`${id}@`)) continue;
      const v = stem.slice(id.length + 1);
      if (/^\d+\.\d+\.\d+$/.test(v)) versions.push(v);
    }
  } catch {
    return { dirFound: false, versions: [] };
  }
  return { dirFound: true, versions };
}

/** 内置图 name 集合（注册侧保留字执法用；目录缺失 = 空集防御态） */
export function builtinGraphNames(dir: string): Set<string> {
  const names = new Set<string>();
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.yml')) continue;
      const stem = f.slice(0, -'.yml'.length);
      const at = stem.lastIndexOf('@');
      if (at > 0) names.add(stem.slice(0, at));
    }
  } catch {
    return names;
  }
  return names;
}

export interface CatalogGraph {
  id: string;
  file: string;
  source: string;
  /** 图文件根字段 description（非空字符串才带；不可读/解析失败/缺席省略） */
  description?: string;
}

/** 图文件根字段 description（ADR-010 决策 9）：非空字符串才带，其余一律省略 */
function graphDescription(file: string): string | undefined {
  try {
    const raw = parseYaml(readFileSync(file, 'utf8'));
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const description = (raw as Record<string, unknown>).description;
    return typeof description === 'string' && description.length > 0 ? description : undefined;
  } catch {
    return undefined;
  }
}

/** 可用图清单（composer 第五信号，ADR-010 2026-09-19 增补）：注册处 → 内置并列枚举，
 * 文件名 stem 即身份；不解析内容——清单是目录事实，合法性归 loader 单点裁决 */
export function graphCatalog(home: string): CatalogGraph[] {
  const out: CatalogGraph[] = [];
  for (const d of [
    { dir: registeredGraphDir(home), source: 'registered' },
    { dir: builtinGraphDir(), source: 'builtin' },
  ]) {
    let files: string[] = [];
    try {
      files = readdirSync(d.dir).filter((f) => f.endsWith('.yml')).sort();
    } catch {
      continue; // 目录不存在：该来源空清单（与 web 图清单同语义）
    }
    for (const f of files) {
      const stem = f.slice(0, -'.yml'.length);
      if (!/^.+@\d+\.\d+\.\d+$/.test(stem)) continue; // 非版本形文件名跳过（scanGraphDir 同款约定）
      const file = join(d.dir, f);
      const description = graphDescription(file);
      out.push({ id: stem, file, source: d.source, ...(description !== undefined ? { description } : {}) });
    }
  }
  return out;
}

function compareSemver(a: string, b: string): number {
  const [aMaj, aMin, aPat] = a.split('.').map(Number);
  const [bMaj, bMin, bPat] = b.split('.').map(Number);
  return aMaj - bMaj || aMin - bMin || aPat - bPat;
}

function ambiguous(
  ref: string,
  hits: readonly { where: string; versions?: readonly string[] }[],
): Error {
  const detail = hits
    .map((h) => `${h.where}${h.versions !== undefined ? ` (${h.versions.slice().sort(compareSemver).join(', ')})` : ''}`)
    .join('; ');
  return new Error(
    `graph '${ref}' exists in multiple graph dirs — ${detail}; resolution never shadows, remove the duplicate to disambiguate`,
  );
}

export function resolveGraphFile(ref: string, dirs: readonly GraphDir[]): ResolvedGraphFile {
  // 精确 id（或恰好存在的完整 stem）：多目录命中 = 歧义
  const exact = dirs.filter((d) => existsSync(join(d.dir, `${ref}.yml`)));
  if (exact.length > 1) {
    throw ambiguous(
      ref,
      exact.map((d) => ({ where: `${d.source} ${join(d.dir, `${ref}.yml`)}` })),
    );
  }
  if (exact.length === 1) return { file: join(exact[0]!.dir, `${ref}.yml`), source: exact[0]!.source };

  const atIdx = ref.indexOf('@');
  const id = atIdx < 0 ? ref : ref.slice(0, atIdx);
  const range = atIdx < 0 ? null : ref.slice(atIdx + 1);
  const found: { dir: GraphDir; versions: string[] }[] = [];
  const absent: string[] = [];
  for (const d of dirs) {
    const { dirFound, versions } = scanGraphDir(d.dir, id);
    if (!dirFound || versions.length === 0) {
      absent.push(`${d.source} ${d.dir}: ${dirFound ? `no version of '${id}'` : 'dir not found'}`);
      continue;
    }
    found.push({ dir: d, versions });
  }
  if (found.length > 1) {
    throw ambiguous(
      id,
      found.map((f) => ({ where: `${f.dir.source} ${f.dir.dir}`, versions: f.versions })),
    );
  }
  if (found.length === 0) {
    throw new Error(`no graph '${ref}' found (checked: ${absent.join('; ')})`);
  }
  const { dir, versions } = found[0]!;
  const matching = versions.filter((v) => range === null || rangeMatches(range, v)).sort(compareSemver);
  if (matching.length === 0) {
    throw new Error(`no graph '${ref}' (${dir.source}: available ${[...versions].sort(compareSemver).join(', ')})`);
  }
  return { file: join(dir.dir, `${id}@${matching[matching.length - 1]}.yml`), source: dir.source };
}

/** 名字取图（CLI/web 消费端）：注册处 → 内置 双目录解析后走同一 loader（图是数据） */
export function loadNamedGraph(
  ref: string,
  registry: Registry,
  home: string,
  opts: LoadOptions = {},
): FrozenGraph {
  return loadNamedGraphSource(ref, registry, home, opts).graph;
}

/** 与 loadNamedGraph 同一解析和静态验证，同时保留归档所需的原文与来源。 */
export function loadNamedGraphSource(
  ref: string,
  registry: Registry,
  home: string,
  opts: LoadOptions = {},
): GraphSource {
  const resolved = resolveGraphFile(ref, [
    { dir: registeredGraphDir(home), source: 'registered' },
    { dir: builtinGraphDir(), source: 'builtin' },
  ]);
  const text = readFileSync(resolved.file, 'utf8');
  return {
    graph: loadGraph(text, registry, { ...opts, ctx: resolved.file }),
    text,
    source: resolved.file,
  };
}
