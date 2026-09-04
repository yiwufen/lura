/**
 * hash 路由表（M20 T20.3，ADR-012 决策 2；T20.5 增会话子路由）：会话式壳层——
 * `#/` = 欢迎空态、`#/p/:slug/r/:id` = run 会话（一张图的运行时）、
 * `#/p/:slug/r/:id/n/:inst` = 节点会话（inst 内 dsh 会话档只读）、`#/studio` = 图工坊（M22 占位）。
 * 侧栏常驻（不随路由重建），路由只换内容区。
 */

export type Route =
  | { view: 'welcome' }
  | { view: 'run'; slug: string; runId: string }
  | { view: 'session'; slug: string; runId: string; inst: string }
  | { view: 'studio' };

export function parseHash(hash: string): Route {
  const m = /^#\/p\/([^/]+)\/r\/([^/]+)\/n\/([^/]+)$/.exec(hash);
  if (m) {
    return { view: 'session', slug: decodeURIComponent(m[1]!), runId: decodeURIComponent(m[2]!), inst: decodeURIComponent(m[3]!) };
  }
  const r = /^#\/p\/([^/]+)\/r\/([^/]+)$/.exec(hash);
  if (r) return { view: 'run', slug: decodeURIComponent(r[1]!), runId: decodeURIComponent(r[2]!) };
  if (/^#\/studio$/.test(hash)) return { view: 'studio' };
  return { view: 'welcome' };
}

export function hrefRun(slug: string, runId: string): string {
  return `#/p/${encodeURIComponent(slug)}/r/${encodeURIComponent(runId)}`;
}

export function hrefSession(slug: string, runId: string, inst: string): string {
  return `#/p/${encodeURIComponent(slug)}/r/${encodeURIComponent(runId)}/n/${encodeURIComponent(inst)}`;
}

export const hrefStudio = '#/studio';
export const hrefWelcome = '#/';
