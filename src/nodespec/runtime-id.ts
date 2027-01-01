// ADR-041：fold 与浏览器共享的纯推导，不引入宿主探测或文件系统。
export const RUNTIME_IDS = ['dsh', 'codex', 'agy'] as const;
export type RuntimeId = (typeof RUNTIME_IDS)[number];

/** run 级运行时解析（缺省 dsh；未知值 fail-loud——不静默回落） */
export function parseRuntimeId(value: string | undefined): RuntimeId {
  if (value === undefined) return 'dsh';
  if (value === 'dsh' || value === 'codex' || value === 'agy') return value;
  throw new Error(`unknown runtime '${value}'（已知：${RUNTIME_IDS.join(', ')}）`);
}

type RuntimeOverrides = { nodeRuntimes?: Record<string, RuntimeId> };

export function effectiveNodeRuntime(runDefault: RuntimeId | undefined, params: RuntimeOverrides | undefined, node: string): RuntimeId {
  const overrides = params?.nodeRuntimes;
  return parseRuntimeId(overrides && Object.hasOwn(overrides, node) ? overrides[node] : runDefault);
}

export function involvedRuntimes(
  graph: { nodes: readonly { name: string }[] } | null | undefined,
  runDefault: RuntimeId | undefined,
  params?: RuntimeOverrides,
): RuntimeId[] {
  if (!graph) return [parseRuntimeId(runDefault)];
  return [...new Set(graph.nodes.map(n => effectiveNodeRuntime(runDefault, params, n.name)))];
}
