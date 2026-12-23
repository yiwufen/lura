import { createHash } from 'node:crypto';
import type { FrozenGraph, FrozenGraphNode } from './loader.ts';

/**
 * 图执行语义哈希（ADR-037）：只描述"同一张图跑起来是否同义"，不包含图名、版本、description。
 * 节点哈希纳入直接数据上游哈希，使上游定义变化沿 DAG 传播；整图计划哈希用于同语义提交的零事件判定。
 * 依赖仅 Node 内置，冻结图本身已经是可 JSON 规范化的数据。
 */

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => canonical(v));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonical(v);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function sha(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

function routeInvolves(route: FrozenGraph['failureRoutes'][number], node: string): boolean {
  if (route.scope.kind === 'node') {
    return route.scope.node === node || route.goto === node;
  }
  return route.scope.from === node || route.scope.to === node || route.goto === node;
}

function interruptInvolves(i: FrozenGraph['interrupts'][number], node: string): boolean {
  return i.edge.from === node || i.edge.to === node;
}

function byJson(a: unknown, b: unknown): number {
  return canonicalJson(a).localeCompare(canonicalJson(b));
}

/** 节点执行语义哈希；按数据 DAG 顺序计算，上游哈希进入下游。 */
export function graphNodeHashes(g: FrozenGraph): Record<string, string> {
  const hashes: Record<string, string> = {};
  const visiting = new Set<string>();
  const byName = new Map(g.nodes.map((n) => [n.name, n] as const));

  const hashNode = (node: FrozenGraphNode): string => {
    const cached = hashes[node.name];
    if (cached !== undefined) return cached;
    if (visiting.has(node.name)) throw new Error(`graph revision hash: cycle at node '${node.name}'`);
    visiting.add(node.name);
    const upstream: Record<string, string> = {};
    for (const p of node.inEdges.flatMap((e) => [...e.from])) {
      const producer = byName.get(p);
      if (producer) upstream[p] = hashNode(producer);
    }
    const value = {
      name: node.name,
      preset: { id: node.preset.id, version: node.preset.version },
      spec: node.spec,
      inputs: node.inEdges
        .map((e) => ({
          from: [...e.from].sort(),
          ...(e.when !== undefined ? { when: e.when } : {}),
        }))
        .sort(byJson),
      retry: node.retry ?? null,
      fanout: node.fanout ?? null,
      failure_routes: g.failureRoutes
        .filter((r) => routeInvolves(r, node.name))
        .map((r) => ({ ...r }))
        .sort(byJson),
      interrupts: g.interrupts
        .filter((i) => interruptInvolves(i, node.name))
        .map((i) => ({ ...i }))
        .sort(byJson),
      upstream,
    };
    const h = sha(value);
    visiting.delete(node.name);
    hashes[node.name] = h;
    return h;
  };

  for (const node of [...g.nodes].sort((a, b) => a.name.localeCompare(b.name))) hashNode(node);
  return hashes;
}

/** 整图执行语义哈希；用于候选图与当前图的"是否真的变了"判定。 */
export function graphPlanHash(g: FrozenGraph): string {
  return sha({
    nodes: graphNodeHashes(g),
    edges: [...g.edges]
      .map((e) => ({ from: [...e.from].sort(), to: e.to, ...(e.when !== undefined ? { when: e.when } : {}) }))
      .sort(byJson),
    failure_routes: [...g.failureRoutes].map((r) => ({ ...r })).sort(byJson),
    interrupts: [...g.interrupts].map((i) => ({ ...i })).sort(byJson),
  });
}
