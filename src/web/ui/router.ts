/**
 * hash 路由表（M20 T20.3，ADR-012 决策 2）：会话式壳层——
 * `#/` = 欢迎空态、`#/p/:slug/r/:id` = run 会话（一张图的运行时）、`#/studio` = 图工坊（M22 占位）。
 * 侧栏常驻（不随路由重建），路由只换内容区。
 */

export type Route =
  | { view: 'welcome' }
  | { view: 'run'; slug: string; runId: string }
  | { view: 'studio' };

export function parseHash(hash: string): Route {
  const m = /^#\/p\/([^/]+)\/r\/([^/]+)$/.exec(hash);
  if (m) return { view: 'run', slug: decodeURIComponent(m[1]!), runId: decodeURIComponent(m[2]!) };
  if (/^#\/studio$/.test(hash)) return { view: 'studio' };
  return { view: 'welcome' };
}

export function hrefRun(slug: string, runId: string): string {
  return `#/p/${encodeURIComponent(slug)}/r/${encodeURIComponent(runId)}`;
}

export const hrefStudio = '#/studio';
export const hrefWelcome = '#/';
