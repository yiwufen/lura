import type { FoldState } from '../events/fold.ts';
import type { FrozenGraph, FrozenGraphNode } from '../graph/loader.ts';
import type { FailureRouteDecl, RetryKind } from '../graph/schema.ts';

/**
 * 条件边求值器（v2，ADR-007）：纯函数查表——输入契约 verdict、失败 kind、fold 事实，
 * 输出命中路由。判断全在 supervisor（不变量 4：插件零路由决策）；谓词封闭词汇见 graph/schema.ts。
 */

/** verdict 路由：edge 形态、触发端 = 引用边 to 端（同触发端同谓词唯一由静态验证保证） */
export function verdictRouteOf(g: FrozenGraph, node: FrozenGraphNode): FailureRouteDecl | null {
  return (
    g.failureRoutes.find(
      (r) => r.scope.kind === 'edge' && r.scope.to === node.name && r.on.kind === 'verdict',
    ) ?? null
  );
}

/** verdict 载体类型：with 中最后一个属于触发端 outputs 的类型（静态验证保证存在） */
export function verdictOutputOf(g: FrozenGraph, node: FrozenGraphNode): string | null {
  const route = verdictRouteOf(g, node);
  if (!route) return null;
  for (const t of [...route.with].reverse()) {
    if (t in node.spec.outputs) return t;
  }
  return route.with[route.with.length - 1] ?? '';
}

/**
 * 升级路由（failAttemptNow 的查表）：kind:<k> 特异路由优先于 exhausted 泛化路由
 * （ADR-007：升级是单查表点，不与 retry 白名单竞争）。
 */
export function escalationRoute(
  g: FrozenGraph,
  node: string,
  kind: RetryKind | null,
): FailureRouteDecl | null {
  const scoped = g.failureRoutes.filter((r) => r.scope.kind === 'node' && r.scope.node === node);
  if (kind !== null) {
    const specific = scoped.find((r) => r.on.kind === 'fail-kind' && r.on.value === kind);
    if (specific) return specific;
  }
  return scoped.find((r) => r.on.kind === 'exhausted') ?? null;
}

/** 路由历史触发次数（fold routes 推导；身份 = from/to/谓词原文） */
export function routeFiredCount(state: FoldState, route: FailureRouteDecl, trigger: string): number {
  return state.routes.filter((r) => r.from === trigger && r.to === route.goto && r.on === route.on.raw).length;
}

/** 节点是否被升级路由放弃（v2 终态定界，ADR-007）：∃ routed{from: N} 且谓词为升级类 */
export function isAbandoned(state: FoldState, node: string): boolean {
  return state.routes.some(
    (r) => r.from === node && (r.on === 'exhausted' || r.on.startsWith('kind:')),
  );
}

/** 出口谓词求值（when = verdict:green|red）：全体 from 成员的最新 verdict 满足才成立 */
export function exitHolds(state: FoldState, from: readonly string[], when: string): boolean {
  const want = when === 'verdict:green' ? 'green' : 'red';
  return from.every((p) => state.nodeFacts.get(p)?.verdict === want);
}
