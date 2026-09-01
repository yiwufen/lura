import { parse as parseYaml } from 'yaml';
import { NAME_RE } from '../nodespec/schema.ts';

/**
 * 图制品 schema 与解析（roadmap T1.1，design §6.1）。
 * 图是数据不是代码：加载即冻结，执行器不新增构造。字段级校验全量收集后一次性抛出。
 * fanout 是 v3 图语言特性（design §6.6），v1 schema 拒绝并提示。
 */

/** 与 events AttemptFailedEvent.kind 对齐（implementation §6.6 失败矩阵）；
 * budget-exhausted = 内环预算耗尽（v1.5 节点代理协议细化，design §10.5 独立失败种类） */
export type RetryKind = 'crash' | 'timeout' | 'contract' | 'budget-exhausted';
export const RETRY_KINDS: readonly RetryKind[] = ['crash', 'timeout', 'contract', 'budget-exhausted'];

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const RANGE_RE = /^(?:\d+\.x|\d+\.\d+\.x|\d+\.\d+\.\d+)$/;

/** preset 引用（D-6）：`id`（任意版本）| `id@1.x` | `id@1.2.x` | `id@1.2.3` */
export interface PresetRef {
  id: string;
  range: string | null;
  raw: string;
}

export interface GraphNodeDecl {
  preset: PresetRef;
  consumes: readonly string[];
  produces: readonly string[];
}

/** fan-in 边：from 集合产出的并集 ⊇ to 的 consumes（D-7，design §6.2） */
export interface GraphEdge {
  from: readonly string[];
  to: string;
}

/**
 * failure_routes 两种作用域（design §6.1）：
 * - edge + on: fail——测试节点 verdict 红，沿边把证据带回生产节点（v2 语义，M3 起执行）
 * - node + on: exhausted——重试耗尽后的升级路由
 * 两种形态与 on 取值绑定，混用即解析错误。
 */
export interface FailureRouteDecl {
  scope: { kind: 'edge'; from: string; to: string } | { kind: 'node'; node: string };
  on: 'fail' | 'exhausted';
  goto: string;
  with: readonly string[];
}

/** v4 语义预留（roadmap §4）：v1 只做 schema 与边引用校验，不执行 */
export interface InterruptDecl {
  edge: { from: string; to: string };
  on: string;
}

export interface RetryDecl {
  max: number;
  /** 省略 = 全部失败类别可重试 */
  on: readonly RetryKind[];
}

export interface GraphDoc {
  name: string;
  version: string;
  nodes: Readonly<Record<string, GraphNodeDecl>>;
  edges: readonly GraphEdge[];
  failureRoutes: readonly FailureRouteDecl[];
  interrupts: readonly InterruptDecl[];
  retry: Readonly<Record<string, RetryDecl>>;
}

export function graphId(doc: { name: string; version: string }): string {
  return `${doc.name}@${doc.version}`;
}

/** `a->b` 边引用（failure_routes / interrupts 共用） */
function parseEdgeRef(raw: unknown, field: string, errors: string[]): { from: string; to: string } | undefined {
  if (typeof raw !== 'string' || !raw.includes('->')) {
    errors.push(`${field}: must look like '<from>-><to>'`);
    return undefined;
  }
  const parts = raw.split('->');
  if (parts.length !== 2 || !NAME_RE.test(parts[0]) || !NAME_RE.test(parts[1])) {
    errors.push(`${field}: must look like '<from>-><to>' with valid names`);
    return undefined;
  }
  return { from: parts[0], to: parts[1] };
}

function checkNames(v: unknown, field: string, errors: string[]): readonly string[] | undefined {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !NAME_RE.test(x))) {
    errors.push(`${field}: must be an array of type names matching ${NAME_RE.source}`);
    return undefined;
  }
  return v as readonly string[];
}

export function rangeMatches(range: string, version: string): boolean {
  if (/^\d+\.\d+\.\d+$/.test(range)) return range === version;
  const m = /^(\d+)(?:\.(\d+))?\.x$/.exec(range);
  if (!m) return false;
  const [vmaj, vmin] = version.split('.').map(Number);
  if (Number(m[1]) !== vmaj) return false;
  return m[2] === undefined || Number(m[2]) === vmin;
}

export function parseGraph(text: string, ctx?: string): GraphDoc {
  const at = ctx ?? 'input';
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (e) {
    throw new Error(`invalid graph ${at}: YAML parse failed: ${(e as Error).message}`);
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw new Error(`invalid graph ${at}: root must be a mapping`);
  }
  const root = doc as Record<string, unknown>;
  const errors: string[] = [];

  for (const key of Object.keys(root)) {
    if (!['graph', 'nodes', 'edges', 'failure_routes', 'interrupts', 'retry'].includes(key)) {
      errors.push(`${key}: unknown root field (allowed: graph, nodes, edges, failure_routes, interrupts, retry)`);
    }
  }

  // graph: <name>@<semver>
  let name = '';
  let version = '';
  if (typeof root.graph !== 'string' || root.graph.split('@').length !== 2) {
    errors.push("graph: required, must look like 'dev-flow@1.0.0'");
  } else {
    const [n, v] = root.graph.split('@');
    if (!NAME_RE.test(n)) errors.push(`graph: invalid name '${n}' (must match ${NAME_RE.source})`);
    if (!SEMVER_RE.test(v)) errors.push(`graph: invalid version '${v}' (must be semver X.Y.Z)`);
    name = n;
    version = v;
  }

  // nodes
  const nodes: Record<string, GraphNodeDecl> = {};
  if (typeof root.nodes !== 'object' || root.nodes === null || Array.isArray(root.nodes)) {
    errors.push('nodes: required mapping of node name -> declaration');
  } else {
    const rawNodes = root.nodes as Record<string, unknown>;
    if (Object.keys(rawNodes).length === 0) errors.push('nodes: must contain at least one node');
    for (const [nodeName, rawDecl] of Object.entries(rawNodes)) {
      const nf = `nodes.${nodeName}`;
      if (!NAME_RE.test(nodeName)) {
        errors.push(`${nf}: invalid node name (must match ${NAME_RE.source})`);
        continue;
      }
      if (typeof rawDecl !== 'object' || rawDecl === null || Array.isArray(rawDecl)) {
        errors.push(`${nf}: must be a mapping`);
        continue;
      }
      const decl = rawDecl as Record<string, unknown>;
      for (const key of Object.keys(decl)) {
        if (key === 'fanout') {
          errors.push(`${nf}.fanout: v3 graph-language feature, rejected in v1 (design §6.6)`);
        } else if (!['preset', 'consumes', 'produces'].includes(key)) {
          errors.push(`${nf}.${key}: unknown field (allowed: preset, consumes, produces)`);
        }
      }
      let preset: PresetRef | undefined;
      if (typeof decl.preset !== 'string' || decl.preset.length === 0) {
        errors.push(`${nf}.preset: required`);
      } else {
        const atIdx = decl.preset.indexOf('@');
        if (atIdx < 0) {
          preset = { id: decl.preset, range: null, raw: decl.preset };
          if (!NAME_RE.test(decl.preset)) errors.push(`${nf}.preset: invalid preset id '${decl.preset}'`);
        } else {
          const id = decl.preset.slice(0, atIdx);
          const range = decl.preset.slice(atIdx + 1);
          if (!NAME_RE.test(id)) errors.push(`${nf}.preset: invalid preset id '${id}'`);
          if (!RANGE_RE.test(range)) {
            errors.push(`${nf}.preset: bad version range '@${range}' (allowed: @1.x | @1.2.x | @1.2.3, bare id = any)`);
          }
          preset = { id, range, raw: decl.preset };
        }
      }
      const consumes = checkNames(decl.consumes, `${nf}.consumes`, errors);
      const produces = checkNames(decl.produces, `${nf}.produces`, errors);
      if (decl.produces !== undefined && Array.isArray(decl.produces) && decl.produces.length === 0) {
        errors.push(`${nf}.produces: must not be empty (a node feeding nothing is dead weight)`);
      }
      if (preset) {
        nodes[nodeName] = { preset, consumes: consumes ?? [], produces: produces ?? [] };
      }
    }
  }

  // edges
  const edges: GraphEdge[] = [];
  if (root.edges !== undefined) {
    if (!Array.isArray(root.edges)) {
      errors.push('edges: must be an array');
    } else {
      const seen = new Set<string>();
      root.edges.forEach((rawE, i) => {
        const ef = `edges[${i}]`;
        if (typeof rawE !== 'object' || rawE === null || Array.isArray(rawE)) {
          errors.push(`${ef}: must be a mapping`);
          return;
        }
        const e = rawE as Record<string, unknown>;
        for (const key of Object.keys(e)) {
          if (!['from', 'to'].includes(key)) errors.push(`${ef}.${key}: unknown field (allowed: from, to)`);
        }
        let from: readonly string[] | undefined;
        if (typeof e.from === 'string') {
          from = [e.from];
        } else if (Array.isArray(e.from) && e.from.every((x) => typeof x === 'string')) {
          from = e.from as readonly string[];
        } else {
          errors.push(`${ef}.from: must be a node name or an array of node names (fan-in)`);
        }
        if (from !== undefined) {
          if (from.length === 0) errors.push(`${ef}.from: must not be empty`);
          if (new Set(from).size !== from.length) errors.push(`${ef}.from: duplicate member`);
          for (const f of from) {
            if (!NAME_RE.test(f)) errors.push(`${ef}.from: invalid node name '${f}'`);
          }
        }
        if (typeof e.to !== 'string' || !NAME_RE.test(e.to)) {
          errors.push(`${ef}.to: must be a node name`);
        }
        if (from !== undefined && typeof e.to === 'string') {
          const key = `${[...from].sort().join(',')}->${e.to}`;
          if (seen.has(key)) errors.push(`${ef}: duplicate edge`);
          seen.add(key);
          edges.push({ from, to: e.to });
        }
      });
    }
  }

  // failure_routes
  const failureRoutes: FailureRouteDecl[] = [];
  if (root.failure_routes !== undefined) {
    if (!Array.isArray(root.failure_routes)) {
      errors.push('failure_routes: must be an array');
    } else {
      root.failure_routes.forEach((rawR, i) => {
        const rf = `failure_routes[${i}]`;
        if (typeof rawR !== 'object' || rawR === null || Array.isArray(rawR)) {
          errors.push(`${rf}: must be a mapping`);
          return;
        }
        const r = rawR as Record<string, unknown>;
        const hasEdge = r.edge !== undefined;
        const hasNode = r.node !== undefined;
        if (hasEdge === hasNode) {
          errors.push(`${rf}: exactly one of 'edge' or 'node' required`);
          return;
        }
        for (const key of Object.keys(r)) {
          if (!['edge', 'node', 'on', 'goto', 'with'].includes(key)) {
            errors.push(`${rf}.${key}: unknown field (allowed: edge|node, on, goto, with)`);
          }
        }
        let scope: FailureRouteDecl['scope'] | undefined;
        let expectedOn: 'fail' | 'exhausted';
        if (hasEdge) {
          const leg = parseEdgeRef(r.edge, `${rf}.edge`, errors);
          if (leg) scope = { kind: 'edge', from: leg.from, to: leg.to };
          expectedOn = 'fail';
        } else {
          if (typeof r.node !== 'string' || !NAME_RE.test(r.node)) errors.push(`${rf}.node: must be a node name`);
          else scope = { kind: 'node', node: r.node };
          expectedOn = 'exhausted';
        }
        if (r.on !== expectedOn) {
          errors.push(`${rf}.on: must be '${expectedOn}' for the ${hasEdge ? 'edge' : 'node'} form (fail = verdict routing on an edge; exhausted = retry-budget escalation on a node)`);
        }
        if (typeof r.goto !== 'string' || !NAME_RE.test(r.goto)) errors.push(`${rf}.goto: must be a node name`);
        const withs = checkNames(r.with, `${rf}.with`, errors);
        if (scope && typeof r.goto === 'string') {
          failureRoutes.push({ scope, on: expectedOn, goto: r.goto, with: withs ?? [] });
        }
      });
    }
  }

  // interrupts
  const interrupts: InterruptDecl[] = [];
  if (root.interrupts !== undefined) {
    if (!Array.isArray(root.interrupts)) {
      errors.push('interrupts: must be an array');
    } else {
      root.interrupts.forEach((rawI, i) => {
        const inf = `interrupts[${i}]`;
        if (typeof rawI !== 'object' || rawI === null || Array.isArray(rawI)) {
          errors.push(`${inf}: must be a mapping`);
          return;
        }
        const r = rawI as Record<string, unknown>;
        for (const key of Object.keys(r)) {
          if (!['edge', 'on'].includes(key)) errors.push(`${inf}.${key}: unknown field (allowed: edge, on)`);
        }
        const leg = parseEdgeRef(r.edge, `${inf}.edge`, errors);
        if (typeof r.on !== 'string' || r.on.trim().length === 0) errors.push(`${inf}.on: required non-empty condition name`);
        if (leg && typeof r.on === 'string') interrupts.push({ edge: leg, on: r.on });
      });
    }
  }

  // retry
  const retry: Record<string, RetryDecl> = {};
  if (root.retry !== undefined) {
    if (typeof root.retry !== 'object' || root.retry === null || Array.isArray(root.retry)) {
      errors.push('retry: must be a mapping of node name -> policy');
    } else {
      for (const [node, rawDecl] of Object.entries(root.retry as Record<string, unknown>)) {
        const rf = `retry.${node}`;
        if (!NAME_RE.test(node)) {
          errors.push(`${rf}: invalid node name`);
          continue;
        }
        if (typeof rawDecl !== 'object' || rawDecl === null || Array.isArray(rawDecl)) {
          errors.push(`${rf}: must be a mapping`);
          continue;
        }
        const decl = rawDecl as Record<string, unknown>;
        for (const key of Object.keys(decl)) {
          if (!['max', 'on'].includes(key)) errors.push(`${rf}.${key}: unknown field (allowed: max, on)`);
        }
        const max = decl.max;
        if (typeof max !== 'number' || !Number.isInteger(max) || max < 0) {
          errors.push(`${rf}.max: must be an integer >= 0`);
        }
        let on: readonly RetryKind[] = RETRY_KINDS;
        if (decl.on !== undefined) {
          if (!Array.isArray(decl.on) || decl.on.some((k) => !(RETRY_KINDS as readonly string[]).includes(k))) {
            errors.push(`${rf}.on: must be an array from {crash, timeout, contract}`);
            on = [];
          } else {
            on = decl.on as readonly RetryKind[];
          }
        }
        retry[node] = { max: typeof max === 'number' ? max : 0, on };
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(`invalid graph ${at}:\n- ${errors.join('\n- ')}`);
  }

  return {
    name,
    version,
    nodes,
    edges,
    failureRoutes,
    interrupts,
    retry,
  };
}
