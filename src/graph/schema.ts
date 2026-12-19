import { parse as parseYaml } from 'yaml';
import { NAME_RE } from '../nodespec/schema.ts';

/**
 * 图制品 schema 与解析（roadmap T1.1，design §6.1）。
 * 图是数据不是代码：加载即冻结，执行器不新增构造。字段级校验全量收集后一次性抛出。
 * fanout 是 v3 图语言特性（design §6.5 / ADR-008）：显式声明 N 来源 {source, count}。
 */

const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** 与 events AttemptFailedEvent.kind 对齐（implementation §6.6 失败与重试）；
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

/**
 * fanout（v3，ADR-008）：实例数动态——N 在节点首次物化时从 source 类型最新登记实例的
 * count 字段解析一次（非空数组取长度或正整数），run 内固定。拒绝裸 'auto'：无来源的魔法基数。
 */
export interface FanoutDecl {
  source: string;
  count: string;
}

export interface GraphNodeDecl {
  preset: PresetRef;
  consumes: readonly string[];
  produces: readonly string[];
  fanout?: FanoutDecl;
}

/**
 * 路由谓词（ADR-007 封闭词汇）：raw 原文进 routed 事件（图数据与事件词汇统一）。
 * 作用域由谓词决定：verdict/conflict 挂边（edge 形态），exhausted/kind 挂节点（node 形态）。
 */
export interface RoutePredicate {
  raw: string;
  kind: 'verdict' | 'conflict' | 'exhausted' | 'fail-kind';
  /** verdict → 'red'；fail-kind → RetryKind；conflict/exhausted 无值 */
  value?: string;
}

export const EXIT_PREDICATES: readonly string[] = ['verdict:green', 'verdict:red'];

export function parseRoutePredicate(raw: unknown, field: string, errors: string[]): RoutePredicate | undefined {
  if (typeof raw !== 'string' || raw.length === 0) {
    errors.push(`${field}: required predicate from {verdict:red | conflict | exhausted | kind:<crash|timeout|contract|budget-exhausted>}`);
    return undefined;
  }
  if (raw === 'fail') {
    errors.push(`${field}: 'fail' was v1 vocabulary, superseded by 'verdict:red' (ADR-007)`);
    return undefined;
  }
  if (raw === 'verdict:red') return { raw, kind: 'verdict', value: 'red' };
  if (raw === 'conflict') return { raw, kind: 'conflict' };
  if (raw === 'exhausted') return { raw, kind: 'exhausted' };
  if (raw.startsWith('kind:')) {
    const k = raw.slice('kind:'.length);
    if ((RETRY_KINDS as readonly string[]).includes(k)) return { raw, kind: 'fail-kind', value: k };
    errors.push(`${field}: unknown failure kind '${k}' (allowed: ${RETRY_KINDS.join('|')})`);
    return undefined;
  }
  errors.push(`${field}: unknown predicate '${raw}' (closed vocabulary: verdict:red | conflict | exhausted | kind:<crash|timeout|contract|budget-exhausted>)`);
  return undefined;
}

/** fan-in 边：from 集合产出的并集 ⊇ to 的 consumes（D-7，design §6.2）。
 * when = 出口谓词（ADR-007，词汇 verdict:green|red）：求值于边生产者最新 verdict，红时不满足。 */
export interface GraphEdge {
  from: readonly string[];
  to: string;
  when?: string;
}

/**
 * failure_routes（ADR-007）：条件路由的声明形态——谓词决定作用域绑定：
 * - edge 形态（verdict:red / conflict）：edge 引用的 to 端是触发节点；
 * - node 形态（exhausted / kind:<k>）：节点自身失败升级的定向处置。
 * max = 反馈预算（正整数）：成环路由必填（validate 层强制）；超限 ⇒ goto 节点升级路由或诚实地板。
 */
export interface FailureRouteDecl {
  scope: { kind: 'edge'; from: string; to: string } | { kind: 'node'; node: string };
  on: RoutePredicate;
  goto: string;
  with: readonly string[];
  max?: number;
}

/**
 * interrupt 触发词汇（v4，ADR-009 封闭）：manual-confirm = 人工门禁（生产）；
 * env-changed = 词汇预留（解析合法、运行时永假——与 conflict 在 v2 的先例同型）。
 */
export interface InterruptTrigger {
  raw: string;
  kind: 'manual-confirm' | 'env-changed';
}

export const INTERRUPT_TRIGGERS: readonly string[] = ['manual-confirm', 'env-changed'];

/** v4 执行语义见 ADR-009：消费者派发时触发（when 先、试合并与物化之前），一次性门禁 */
export interface InterruptDecl {
  edge: { from: string; to: string };
  on: InterruptTrigger;
}

export interface RetryDecl {
  max: number;
  /** 省略 = 全部失败类别可重试 */
  on: readonly RetryKind[];
}

export interface GraphDoc {
  name: string;
  version: string;
  /** 可选人读元数据（design §6.1 增补）：图用途/适用场景一句话——零执行语义，读面（图库）供出；
   * 缺省合法（字段缺席，读面诚实缺席） */
  description?: string;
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
    if (!['graph', 'description', 'nodes', 'edges', 'failure_routes', 'interrupts', 'retry'].includes(key)) {
      errors.push(`${key}: unknown root field (allowed: graph, description, nodes, edges, failure_routes, interrupts, retry)`);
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

  // description: 可选人读元数据（design §6.1 增补）——非空字符串，缺省合法；零执行语义仅读面供出
  let description: string | undefined;
  if (root.description !== undefined) {
    if (typeof root.description !== 'string' || root.description.trim().length === 0) {
      errors.push('description: optional human-readable one-liner; must be a non-empty string when present');
    } else {
      description = root.description;
    }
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
      let fanout: FanoutDecl | undefined;
      for (const key of Object.keys(decl)) {
        if (key === 'fanout') {
          const f = decl.fanout;
          if (f === 'auto') {
            errors.push(`${nf}.fanout: bare 'auto' rejected — declare the N source explicitly {source: <type>, count: <field>} (ADR-008)`);
            continue;
          }
          if (typeof f !== 'object' || f === null || Array.isArray(f)) {
            errors.push(`${nf}.fanout: must be {source: <type>, count: <field>} (ADR-008)`);
            continue;
          }
          const fd = f as Record<string, unknown>;
          for (const fk of Object.keys(fd)) {
            if (!['source', 'count'].includes(fk)) errors.push(`${nf}.fanout.${fk}: unknown field (allowed: source, count)`);
          }
          const sourceOk = typeof fd.source === 'string' && NAME_RE.test(fd.source);
          const countOk = typeof fd.count === 'string' && FIELD_RE.test(fd.count);
          if (!sourceOk) errors.push(`${nf}.fanout.source: required type name matching ${NAME_RE.source}`);
          if (!countOk) errors.push(`${nf}.fanout.count: required field identifier (e.g. work_packages)`);
          if (sourceOk && countOk) fanout = { source: fd.source as string, count: fd.count as string };
        } else if (!['preset', 'consumes', 'produces'].includes(key)) {
          errors.push(`${nf}.${key}: unknown field (allowed: preset, consumes, produces, fanout)`);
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
        nodes[nodeName] = {
          preset,
          consumes: consumes ?? [],
          produces: produces ?? [],
          ...(fanout !== undefined ? { fanout } : {}),
        };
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
          if (!['from', 'to', 'when'].includes(key)) errors.push(`${ef}.${key}: unknown field (allowed: from, to, when)`);
        }
        if (e.when !== undefined && !EXIT_PREDICATES.includes(e.when as string)) {
          errors.push(`${ef}.when: must be one of {verdict:green, verdict:red} (exit predicate, ADR-007)`);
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
          edges.push({ from, to: e.to, ...(e.when !== undefined ? { when: e.when as string } : {}) });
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
          if (!['edge', 'node', 'on', 'goto', 'with', 'max'].includes(key)) {
            errors.push(`${rf}.${key}: unknown field (allowed: edge|node, on, goto, with, max)`);
          }
        }
        let scope: FailureRouteDecl['scope'] | undefined;
        if (hasEdge) {
          const leg = parseEdgeRef(r.edge, `${rf}.edge`, errors);
          if (leg) scope = { kind: 'edge', from: leg.from, to: leg.to };
        } else if (typeof r.node !== 'string' || !NAME_RE.test(r.node)) {
          errors.push(`${rf}.node: must be a node name`);
        } else {
          scope = { kind: 'node', node: r.node };
        }
        const on = parseRoutePredicate(r.on, `${rf}.on`, errors);
        if (on !== undefined && scope !== undefined) {
          // 作用域由谓词决定（ADR-007）：verdict/conflict 挂边，exhausted/kind 挂节点
          if (scope.kind === 'edge' && on.kind !== 'verdict' && on.kind !== 'conflict') {
            errors.push(`${rf}.on: '${on.raw}' belongs to the node form (use 'node:' scope); edge form allows verdict:red | conflict`);
          }
          if (scope.kind === 'node' && on.kind !== 'exhausted' && on.kind !== 'fail-kind') {
            errors.push(`${rf}.on: '${on.raw}' belongs to the edge form (use 'edge:' scope); node form allows exhausted | kind:<failure-kind>`);
          }
        }
        if (r.max !== undefined && (typeof r.max !== 'number' || !Number.isInteger(r.max) || r.max < 1)) {
          errors.push(`${rf}.max: must be an integer >= 1 (feedback budget, required on cycle-closing routes)`);
        }
        if (typeof r.goto !== 'string' || !NAME_RE.test(r.goto)) errors.push(`${rf}.goto: must be a node name`);
        const withs = checkNames(r.with, `${rf}.with`, errors);
        if (scope && on && typeof r.goto === 'string') {
          failureRoutes.push({
            scope,
            on,
            goto: r.goto,
            with: withs ?? [],
            ...(typeof r.max === 'number' && Number.isInteger(r.max) && r.max >= 1 ? { max: r.max } : {}),
          });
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
        let trigger: InterruptTrigger | undefined;
        if (typeof r.on !== 'string' || r.on.trim().length === 0) {
          errors.push(`${inf}.on: required trigger from {manual-confirm | env-changed}`);
        } else if (!(INTERRUPT_TRIGGERS as readonly string[]).includes(r.on)) {
          errors.push(`${inf}.on: unknown trigger '${r.on}' (closed vocabulary: manual-confirm | env-changed, ADR-009)`);
        } else {
          trigger = { raw: r.on, kind: r.on as InterruptTrigger['kind'] };
        }
        if (leg && trigger) interrupts.push({ edge: leg, on: trigger });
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
    ...(description !== undefined ? { description } : {}),
    nodes,
    edges,
    failureRoutes,
    interrupts,
    retry,
  };
}
