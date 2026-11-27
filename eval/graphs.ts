/**
 * 图数据的只读访问：评估器只读产品仓库里的图文件取节点名（给 --node-model 逐节点钉参考模型档），
 * 不 import 产品代码。图的加载与校验仍由产品自己做。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** 图名（可带版本）或图文件路径 → 图文件；找不到返回 null */
export function graphFile(repo: string, graph: string): string | null {
  if (graph.includes('/') || graph.endsWith('.yml') || graph.endsWith('.yaml')) {
    return existsSync(graph) ? graph : null;
  }
  const dir = join(repo, 'graphs');
  if (!existsSync(dir)) return null;
  const versioned = graph.includes('@');
  const hit = readdirSync(dir).find((f) => (versioned ? f === `${graph}.yml` || f === `${graph}.yaml` : f.startsWith(`${graph}@`)));
  return hit === undefined ? null : join(dir, hit);
}

/** 图里声明的节点名，按声明顺序；图文件读不到时为空 */
export function graphNodes(repo: string, graph: string): string[] {
  const file = graphFile(repo, graph);
  if (file === null) return [];
  const lines = readFileSync(file, 'utf8').split('\n');
  const start = lines.findIndex((l) => /^nodes:\s*$/.test(l));
  if (start < 0) return [];
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    // 回到顶层键 = nodes 段结束
    if (!line.startsWith(' ')) break;
    const m = /^ {2}([A-Za-z0-9_-]+):/.exec(line);
    if (m) names.push(m[1]!);
  }
  return names;
}
