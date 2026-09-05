/**
 * hash 路由表（M20 T20.3，ADR-012 决策 2；T20.5 增会话子路由、M21 增图库）：会话式壳层——
 * `#/` = 工作台（落地页：发起 + 待处理 + 进行中 + 最近）、`#/p/:slug/r/:id` = run 会话（一张图的运行时）、
 * `#/p/:slug/r/:id/n/:inst` = 节点会话（inst 内 dsh 会话档只读）、
 * `#/graphs` = 图库（注册图 + 内置图，M21）、`#/studio` = 图工坊（M22）。
 * 侧栏常驻（不随路由重建），路由只换内容区。
 */

export type Route =
  | { view: 'dashboard' }
  | { view: 'run'; slug: string; runId: string }
  | { view: 'session'; slug: string; runId: string; inst: string }
  | { view: 'graphs'; id?: string }
  | { view: 'studio' }
  | { view: 'studioSession'; id: string };

export function parseHash(hash: string): Route {
  const m = /^#\/p\/([^/]+)\/r\/([^/]+)\/n\/([^/]+)$/.exec(hash);
  if (m) {
    return { view: 'session', slug: decodeURIComponent(m[1]!), runId: decodeURIComponent(m[2]!), inst: decodeURIComponent(m[3]!) };
  }
  const r = /^#\/p\/([^/]+)\/r\/([^/]+)$/.exec(hash);
  if (r) return { view: 'run', slug: decodeURIComponent(r[1]!), runId: decodeURIComponent(r[2]!) };
  const st = /^#\/studio\/([^/]+)$/.exec(hash);
  if (st) return { view: 'studioSession', id: decodeURIComponent(st[1]!) };
  const gl = /^#\/graphs\/([^/]+)$/.exec(hash);
  if (gl) return { view: 'graphs', id: decodeURIComponent(gl[1]!) };
  if (/^#\/graphs$/.test(hash)) return { view: 'graphs' };
  if (/^#\/studio$/.test(hash)) return { view: 'studio' };
  return { view: 'dashboard' };
}

export function hrefRun(slug: string, runId: string): string {
  return `#/p/${encodeURIComponent(slug)}/r/${encodeURIComponent(runId)}`;
}

export function hrefSession(slug: string, runId: string, inst: string): string {
  return `#/p/${encodeURIComponent(slug)}/r/${encodeURIComponent(runId)}/n/${encodeURIComponent(inst)}`;
}

export const hrefGraphs = '#/graphs';
/** 图库深链：直达指定图的预览（run 页「图不可回读」跳转用） */
export const hrefGraphsId = (id: string): string => `#/graphs/${encodeURIComponent(id)}`;
export const hrefStudio = '#/studio';
export const hrefStudioSession = (id: string): string => `#/studio/${encodeURIComponent(id)}`;
export const hrefDashboard = '#/';
