import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Registry } from '../nodespec/registry.ts';
import { builtinGraphDir } from './locations.ts';
import { loadGraph, type FrozenGraph, type LoadOptions } from './loader.ts';
import { rangeMatches } from './schema.ts';
import { scanGraphDir } from './resolve.ts';

/**
 * 内置图（roadmap T1.5）：graphs/ 下的 YAML 制品，与用户自定义图走完全同一条
 * loader 路径（design §6.1——内置 dev-flow 不享受任何专用代码路径）。
 * M21 起多目录解析（内置 + <home>/graphs/ 注册处）见 resolve.ts；本文件保持
 * 单目录解析的既有语义与错误文案（测试锚定），目录扫描共用 scanGraphDir。
 */

export { builtinGraphDir } from './locations.ts';

export function builtinGraphPath(name: string): string {
  return join(builtinGraphDir(), `${name}.yml`);
}

function compareSemver(a: string, b: string): number {
  const [aMaj, aMin, aPat] = a.split('.').map(Number);
  const [bMaj, bMin, bPat] = b.split('.').map(Number);
  return aMaj - bMaj || aMin - bMin || aPat - bPat;
}

/**
 * 内置图引用解析（发包 latest 语义）：精确文件优先命中；未命中时裸名/区间
 * 解析为目录内最高版本——`dev-flow` = 最高 x.y.z、`dev-flow@1.x` = 1.x 内最高、
 * `dev-flow@1.0.0` = 精确 pin。无命中时错误列出该图可用版本。
 * 解析只定文件；加载后的图 id（含解析出的版本）才是 run 事件记录的审计身份。
 */
export function resolveBuiltinGraphFile(ref: string, dir: string = builtinGraphDir()): string {
  const exact = join(dir, `${ref}.yml`);
  if (existsSync(exact)) return exact;

  const atIdx = ref.indexOf('@');
  const id = atIdx < 0 ? ref : ref.slice(0, atIdx);
  const range = atIdx < 0 ? null : ref.slice(atIdx + 1);
  const { dirFound, versions: available } = scanGraphDir(dir, id);

  const matching = available.filter((v) => range === null || rangeMatches(range, v)).sort(compareSemver);
  if (matching.length === 0) {
    const detail = !dirFound
      ? `graphs dir not found: ${dir}`
      : available.length === 0
        ? `no version installed for '${id}'`
        : `available: ${[...available].sort(compareSemver).join(', ')}`;
    throw new Error(`no builtin graph '${ref}' (${detail})`);
  }
  return join(dir, `${id}@${matching[matching.length - 1]}.yml`);
}

export function loadBuiltinGraph(ref: string, registry: Registry, opts: LoadOptions = {}): FrozenGraph {
  const file = resolveBuiltinGraphFile(ref);
  return loadGraph(readFileSync(file, 'utf8'), registry, { ...opts, ctx: file });
}
