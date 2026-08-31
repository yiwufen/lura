import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Registry } from '../nodespec/registry.ts';
import { loadGraph, type FrozenGraph, type LoadOptions } from './loader.ts';

/**
 * 内置图（roadmap T1.5）：graphs/ 下的 YAML 制品，与用户自定义图走完全同一条
 * loader 路径（design §6.1——内置 dev-flow 不享受任何专用代码路径）。
 */

export function builtinGraphPath(name: string): string {
  return join(import.meta.dirname, '..', '..', 'graphs', `${name}.yml`);
}

export function loadBuiltinGraph(name: string, registry: Registry, opts: LoadOptions = {}): FrozenGraph {
  const file = builtinGraphPath(name);
  return loadGraph(readFileSync(file, 'utf8'), registry, { ...opts, ctx: file });
}
