/**
 * 图内节点声明读面（图库预览 / run 节点抽屉 / 图工坊画布共用）：点开一张图时用户该看到的
 * 「图内详细配置」= 各节点的声明（preset 引用、输入/输出类型、fanout、重试策略），以及节点牵涉的
 * 边条件（when 出口谓词）、人工门禁与条件路由——这些是跑之前唯一可信的图配置依据。
 * 拆两层：nodeDecl 纯数据（node:test 直测、零 DOM）；nodeDeclCard 渲染（调用时才触 DOM）。
 */
import type { GraphDoc } from '../../graph/schema.ts';
import { el } from './util.ts';

export interface DeclEdgeHit {
  members: string[];
  to: string;
  when?: string;
  /** 人工门禁触发原文（interrupts 挂在同一条数据边上时） */
  gate?: string;
}

export interface DeclRouteHit {
  on: string;
  /** 路由挂载点（edge 形态为 `from->to`，node 形态为节点名） */
  scope: string;
  goto: string;
  withs: string[];
  max?: number;
}

export interface NodeDecl {
  preset: string;
  consumes: string[];
  produces: string[];
  fanout?: { source: string; count: string };
  retry?: { max: number; on: string[] };
  /** 终点在本节点的数据边（入边，含 when / 门禁） */
  inEdges: DeclEdgeHit[];
  /** 本节点出发的数据边（出边，含 when / 门禁） */
  outEdges: DeclEdgeHit[];
  /** 关联本节点的条件路由（触发端 / 引用边成员 / goto 目标任一命中） */
  routes: DeclRouteHit[];
}

export function nodeDecl(doc: GraphDoc, name: string): NodeDecl | null {
  const decl = doc.nodes[name];
  if (decl === undefined) return null;
  const inEdges: DeclEdgeHit[] = [];
  const outEdges: DeclEdgeHit[] = [];
  for (const e of doc.edges) {
    const gate = doc.interrupts.find((it) => it.edge.to === e.to && e.from.includes(it.edge.from));
    const hit: DeclEdgeHit = { members: [...e.from], to: e.to };
    if (e.when !== undefined) hit.when = e.when;
    if (gate !== undefined) hit.gate = gate.on.raw;
    if (e.to === name) inEdges.push(hit);
    if (e.from.includes(name)) outEdges.push(hit);
  }
  const routes: DeclRouteHit[] = [];
  for (const r of doc.failureRoutes) {
    const involved =
      r.scope.kind === 'edge'
        ? r.scope.from === name || r.scope.to === name || r.goto === name
        : r.scope.node === name || r.goto === name;
    if (!involved) continue;
    const hit: DeclRouteHit = {
      on: r.on.raw,
      scope: r.scope.kind === 'edge' ? `${r.scope.from}->${r.scope.to}` : r.scope.node,
      goto: r.goto,
      withs: [...r.with],
    };
    if (r.max !== undefined) hit.max = r.max;
    routes.push(hit);
  }
  const retry = doc.retry[name];
  const out: NodeDecl = { preset: decl.preset.raw, consumes: [...decl.consumes], produces: [...decl.produces], inEdges, outEdges, routes };
  if (decl.fanout !== undefined) out.fanout = { source: decl.fanout.source, count: decl.fanout.count };
  if (retry !== undefined) out.retry = { max: retry.max, on: [...retry.on] };
  return out;
}

const kv = (label: string, value: string): HTMLElement =>
  el('div', { class: 'kv' }, [el('span', { class: 'muted' }, [label]), el('span', { class: 'mono' }, [value])]);

/**
 * 节点声明卡（一个 bordered 卡）：配置字段（preset/输入输出/fanout/重试）直列，
 * 边条件（when）/人工门禁/条件路由按区单行列出——只读呈现，无折叠（点开就是要看）。
 */
export function nodeDeclCard(doc: GraphDoc, name: string): HTMLElement | null {
  const info = nodeDecl(doc, name);
  if (info === null) return null;
  const parts: HTMLElement[] = [
    el('div', { class: 'kv' }, [el('span', { class: 'badge b-blue' }, [info.preset]), el('span', { class: 'muted' }, ['节点声明'])]),
    kv('输入类型：', info.consumes.length > 0 ? info.consumes.join(' · ') : '—（无上游输入）'),
    kv('输出类型：', info.produces.length > 0 ? info.produces.join(' · ') : '—'),
  ];
  if (info.fanout !== undefined) {
    parts.push(kv('fanout：', `N 按 ${info.fanout.source} 的 ${info.fanout.count} 计数展开`));
  }
  if (info.retry !== undefined) {
    parts.push(kv('重试：', `×max ${info.retry.max}${info.retry.on.length > 0 ? `（${info.retry.on.join(' / ')}）` : ''}`));
  }
  const section = (label: string, lines: string[]): HTMLElement[] =>
    lines.length === 0 ? [] : [el('div', { class: 'declSec' }, [label]), ...lines.map((t) => el('div', { class: 'declLine' }, [t]))];
  const edgeTxt = (h: DeclEdgeHit): string =>
    `${h.members.join(' + ')} → ${h.to}${h.when !== undefined ? ` · when ${h.when}` : ''}${h.gate !== undefined ? ` · 门禁 ${h.gate}` : ''}`;
  const inTxt = info.inEdges.map(edgeTxt);
  const outTxt = info.outEdges.map(edgeTxt);
  const routeTxt = info.routes.map(
    (r) => `on ${r.on}（${r.scope}）→ ${r.goto}${r.withs.length > 0 ? ` · with ${r.withs.join(', ')}` : ''}${r.max !== undefined ? ` · ×max${r.max}` : ''}`,
  );
  parts.push(...section('入边', inTxt), ...section('出边', outTxt), ...section('条件路由', routeTxt));
  return el('div', { class: 'instCard nodeDecl' }, parts);
}
