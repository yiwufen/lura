import type { FoldState } from '../events/fold.ts';
import type { FrozenGraph, FrozenGraphNode } from '../graph/loader.ts';
import type { FailureRouteDecl, RetryKind } from '../graph/schema.ts';
import { instanceCompatible, nodeCompatibleAt } from './revision.ts';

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
 * 结论载体的呈现口径（FAKE 桩写结论与读面收集结论共用；契约执法仍只认路由——上面那个函数）：
 * 有 verdict 路由 = 路由反查（D-14）；无路由的单发验证形态（ADR-026，verdict 不执法、结论是制品事实）
 * = 按类型流回查——produces 含 test-report 的节点即验证节点，生产者的 test-report 只是伴随输出。
 */
export function verdictCarrierOf(g: FrozenGraph, node: FrozenGraphNode): string | null {
  const routed = verdictOutputOf(g, node);
  if (routed !== null) return routed;
  const o = node.spec.outputs['test-report'];
  return node.spec.produces.includes('test-report') && o !== undefined && o.channel === 'file' ? 'test-report' : null;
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

/** 路由历史触发次数（fold routes 推导；身份 = from/to/谓词原文）。ADR-037：跨修订累计。 */
export function routeFiredCount(state: FoldState, route: FailureRouteDecl, trigger: string): number {
  return state.routes.filter((r) => r.from === trigger && r.to === route.goto && r.on === route.on.raw).length;
}

/**
 * 节点是否被升级路由放弃（v2 终态定界，ADR-007）：∃ routed{from: N} 且谓词为升级类。
 * ADR-037：触发端 N 定义未变的旧修订放弃仍是同一执行语义的事实；缺当前哈希时只认当前修订。
 */
export function isAbandoned(state: FoldState, node: string, currentHashes?: Readonly<Record<string, string>>): boolean {
  const hashes = currentHashes ?? {};
  return state.routes.some(
    (r, i) =>
      r.from === node &&
      (r.on === 'exhausted' || r.on.startsWith('kind:')) &&
      nodeCompatibleAt(state, r.from, state.routeRevs?.[i] ?? 1, hashes),
  );
}

/** 出口谓词求值（when = verdict:green|red；v4 细化 ADR-009 决策 9）。
 * 只认当前定义兼容的成功实例 verdict；旧修订的全局 verdict 不参与。 */
export function exitHolds(
  state: FoldState,
  from: readonly string[],
  when: string,
  currentHashes?: Readonly<Record<string, string>>,
  mayProduceVerdict?: (node: string) => boolean,
): boolean {
  const want = when === 'verdict:green' ? 'green' : 'red';
  const verdicts = from.map((p) => {
    // 预检只允许可再次产出 verdict 的成员改变结论，固定成员仍须满足谓词。
    if (mayProduceVerdict?.(p)) return want;
    const candidates = [...state.insts.values()]
      .filter(
        (s) =>
          s.node === p &&
          s.phase === 'succeeded' &&
          (currentHashes === undefined || instanceCompatible(state, s, currentHashes)),
      )
      .sort((a, b) => b.attempt - a.attempt || (b.regSeq ?? 0) - (a.regSeq ?? 0));
    return candidates[0]?.verdict;
  });
  if (!verdicts.some((v) => v !== undefined)) return false;
  return verdicts.every((v) => v === undefined || v === want);
}

/** 消费者节点的 conflict 路由（v3，ADR-008）：edge 形态、scope.to = 消费者 */
export function conflictRouteFor(g: FrozenGraph, consumer: string): FailureRouteDecl | null {
  return (
    g.failureRoutes.find(
      (r) => r.on.kind === 'conflict' && r.scope.kind === 'edge' && r.scope.to === consumer,
    ) ?? null
  );
}

/**
 * conflict 路由是否已触发（fold routes 推导；身份 = 触发生产者 + goto + 谓词原文）。
 * ADR-037：触发生产者定义未变的旧修订触发仍是同一执行语义的事实；缺当前哈希时只认当前修订。
 */
export function conflictFired(
  state: FoldState,
  route: FailureRouteDecl,
  currentHashes?: Readonly<Record<string, string>>,
): boolean {
  if (route.scope.kind !== 'edge') return false;
  const hashes = currentHashes ?? {};
  return state.routes.some(
    (x, i) =>
      x.from === route.scope.from &&
      x.to === route.goto &&
      x.on === 'conflict' &&
      nodeCompatibleAt(state, x.from, state.routeRevs?.[i] ?? 1, hashes),
  );
}

/**
 * 消费者派发是否被未决的 conflict 路由阻塞（ADR-008 决策 6 的等待面）：
 * 路由已触发而解决节点尚无兼容成功交付 ⇒ 推迟派发——否则重复合并 → 重复路由 → 预算虚耗。
 */
export function conflictBlocked(
  state: FoldState,
  g: FrozenGraph,
  consumer: string,
  currentHashes?: Readonly<Record<string, string>>,
): boolean {
  const route = conflictRouteFor(g, consumer);
  if (!route) return false;
  if (!conflictFired(state, route, currentHashes)) return false;
  return latestSucceededInstOf(state, route.goto, currentHashes) === null;
}

/** conflict 回注（ADR-008 决策 6）：路由已触发且解决节点已交付 ⇒ 消费者对冲突类型的 git 输入改指解决节点 */
export function conflictOverride(
  state: FoldState,
  g: FrozenGraph,
  consumer: string,
  currentHashes?: Readonly<Record<string, string>>,
): string | null {
  const route = conflictRouteFor(g, consumer);
  if (!route || !conflictFired(state, route, currentHashes)) return null;
  return latestSucceededInstOf(state, route.goto, currentHashes) !== null ? route.goto : null;
}

/** 节点最新兼容成功实例的 inst 名（与 loop.latestSucceededInst 同取"最新 attempt 胜出"） */
function latestSucceededInstOf(
  state: FoldState,
  node: string,
  currentHashes?: Readonly<Record<string, string>>,
): string | null {
  let best: { attempt: number; inst: string; regSeq: number } | null = null;
  for (const [name, s] of state.insts) {
    if (s.node !== node || s.phase !== 'succeeded') continue;
    if (currentHashes !== undefined && !instanceCompatible(state, s, currentHashes)) continue;
    if (!best || s.attempt > best.attempt || (s.attempt === best.attempt && (s.regSeq ?? 0) > best.regSeq)) {
      best = { attempt: s.attempt, inst: name, regSeq: s.regSeq ?? 0 };
    }
  }
  return best?.inst ?? null;
}
