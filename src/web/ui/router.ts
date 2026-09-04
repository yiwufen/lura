/** hash 路由表（roadmap T19.3 约定）：#/ = 项目列表、#/p/:slug = run 列表+发起、#/p/:slug/r/:id = run 详情 */

export type Route =
  | { view: 'projects' }
  | { view: 'project'; slug: string }
  | { view: 'run'; slug: string; runId: string };

export function parseHash(hash: string): Route {
  const m = /^#\/p\/([^/]+)\/r\/([^/]+)$/.exec(hash);
  if (m) return { view: 'run', slug: decodeURIComponent(m[1]!), runId: decodeURIComponent(m[2]!) };
  const p = /^#\/p\/([^/]+)$/.exec(hash);
  if (p) return { view: 'project', slug: decodeURIComponent(p[1]!) };
  return { view: 'projects' };
}

export function hrefProject(slug: string): string {
  return `#/p/${encodeURIComponent(slug)}`;
}

export function hrefRun(slug: string, runId: string): string {
  return `#/p/${encodeURIComponent(slug)}/r/${encodeURIComponent(runId)}`;
}
