import type { GraphsResp } from './api.ts';

type Entry = GraphsResp['graphs'][number];

/** ADR-024 的选择顺序仅适用于内置图，不干预注册图或执行时的图解析。 */
export function automaticGraph(g: Pick<Entry, 'source' | 'id'>): boolean {
  return g.source === 'builtin' && g.id.startsWith('compose@');
}

export function graphChoices(graphs: Entry[]): Entry[] {
  const rank = (g: Entry) => automaticGraph(g) ? 1 : g.source === 'builtin' && g.id.startsWith('dev-flow@') ? 2 : 0;
  return graphs.toSorted((a, b) => rank(a) - rank(b));
}
