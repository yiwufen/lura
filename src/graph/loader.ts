import type { Registry } from '../nodespec/registry.ts';
import type { NodeSpec } from '../nodespec/schema.ts';
import { parseGraph, type FailureRouteDecl, type FanoutDecl, type GraphEdge, type InterruptDecl, type RetryKind } from './schema.ts';
import { validateGraph, type EnvChecker } from './validate.ts';

/**
 * 图加载器：parse → 静态验证 → 冻结图（roadmap T1.1/T1.4 组合出口）。
 * 执行器只消费 FrozenGraph（图是数据，加载即冻结，design §6.1/§6.6）。
 */

export interface FrozenGraphNode {
  name: string;
  preset: { id: string; version: string; range: string | null };
  /** 命中版本、已对账的 Node Spec（登记时写溯源用） */
  spec: NodeSpec;
  /** 就绪判定用：全部入边（M2 派发循环）；when = 出口谓词（v2，ADR-007） */
  inEdges: readonly { from: readonly string[]; when?: string }[];
  retry?: { max: number; on: readonly RetryKind[] };
  /** v3（ADR-008）：实例数动态——首次物化时从 source 制品解析 N；缺省 = 单实例轨 */
  fanout?: FanoutDecl;
}

export interface FrozenGraph {
  id: string;
  name: string;
  version: string;
  nodes: readonly FrozenGraphNode[];
  edges: readonly GraphEdge[];
  failureRoutes: readonly FailureRouteDecl[];
  interrupts: readonly InterruptDecl[];
}

export interface LoadOptions {
  /** 错误定位上下文（通常是文件路径） */
  ctx?: string;
  checkEnv?: EnvChecker;
}

export function loadGraph(text: string, registry: Registry, opts: LoadOptions = {}): FrozenGraph {
  const doc = parseGraph(text, opts.ctx);
  const { ok, errors } = validateGraph(doc, registry, { checkEnv: opts.checkEnv });
  if (!ok) {
    const numbered = errors.map((e, i) => `  ${i + 1}. ${e}`).join('\n');
    throw new Error(`graph ${doc.name}@${doc.version} rejected (${errors.length} error${errors.length > 1 ? 's' : ''}):\n${numbered}`);
  }

  const nodes: FrozenGraphNode[] = Object.entries(doc.nodes).map(([name, decl]) => {
    const spec = registry.specs.get(decl.preset.id)!; // 验证已保证命中
    const frozen: FrozenGraphNode = {
      name,
      preset: { id: decl.preset.id, version: spec.version, range: decl.preset.range },
      spec,
      inEdges: doc.edges
        .filter((e) => e.to === name)
        .map((e) => (e.when === undefined ? { from: e.from } : { from: e.from, when: e.when })),
    };
    const retry = doc.retry[name];
    if (retry) frozen.retry = { max: retry.max, on: retry.on };
    const fanout = doc.nodes[name]?.fanout;
    if (fanout) frozen.fanout = fanout;
    return frozen;
  });

  return {
    id: `${doc.name}@${doc.version}`,
    name: doc.name,
    version: doc.version,
    nodes,
    edges: doc.edges,
    failureRoutes: doc.failureRoutes,
    interrupts: doc.interrupts,
  };
}

/**
 * 输入解析（design §8.2 双信道）：消费类型 → 生产者节点与信道。
 * 前提：图已过验证——per-edge ⊇ 保证每个消费类型在入边 from 集合中有唯一来源。
 */
export function resolveInputs(
  g: FrozenGraph,
  node: string,
): Readonly<Record<string, { producer: string; channel: 'git' | 'file'; path?: string; multiple?: boolean }>> {
  const target = g.nodes.find((n) => n.name === node);
  if (!target) throw new Error(`resolveInputs: no such node '${node}'`);
  const result: Record<string, { producer: string; channel: 'git' | 'file'; path?: string; multiple?: boolean }> = {};
  for (const t of target.spec.consumes) {
    for (const e of g.edges) {
      if (e.to !== node) continue;
      for (const p of e.from) {
        const pspec = g.nodes.find((n) => n.name === p)?.spec;
        if (!pspec?.produces.includes(t)) continue;
        const out = pspec.outputs[t]; // schema 保证 produced type 必有 output 约定
        result[t] = {
          producer: p,
          channel: out.channel,
          ...(out.channel === 'file'
            ? { path: out.path, ...(out.multiple === true ? { multiple: true } : {}) }
            : {}),
        };
      }
    }
    if (!(t in result)) {
      throw new Error(`resolveInputs: type '${t}' for node '${node}' unresolvable (graph must be validated before use)`);
    }
  }
  return result;
}
