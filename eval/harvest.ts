/**
 * 真实使用回访（ADR-028 决策 3）：对一个真实 home 只读。与通道 A 共用读面。
 * 只报分层计数，不画趋势线——版本、图构成、模型档三者混杂，趋势会骗人。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAnchors, pendingOf, scanDeliveries, type Pending, type ScannedDelivery } from './anchors.ts';
import { PROCESS_KINDS } from './reader.ts';

export interface FailureCell {
  graph: string;
  node: string;
  kind: string;
  n: number;
}

export interface RegistryRow {
  id: string;
  repo: string | null;
  installed: string | null;
  /** 最近若干次真实 run 里实际用到的版本 → 次数 */
  used: Record<string, number>;
  status: 'current' | 'behind' | 'ahead' | 'not-installed' | 'repo-only';
}

export interface CostRow {
  graph: string;
  n: number;
  /** 有用量读数的 run 数 */
  metered: number;
  medianFolded: number | null;
  medianRaw: number | null;
}

export interface Harvest {
  home: string;
  realRuns: number;
  status: Record<string, number>;
  nonterminal: number;
  /** 没有 node_usage 的 run（其中黑盒模式的数量） */
  noUsage: number;
  blackBox: number;
  failures: FailureCell[];
  registry: RegistryRow[];
  cost: CostRow[];
  pending: Pending[];
}

const versionOf = (file: string): string | null => {
  if (!existsSync(file)) return null;
  return /^version:\s*(\S+)\s*$/m.exec(readFileSync(file, 'utf8'))?.[1] ?? null;
};

type Parts = number[];

/** 粗略的 semver 比较：只比三段数字，返回 -1 / 0 / 1；比不了（非数字段）返回 0 */
export function compareVersion(a: string, b: string): number {
  const parse = (v: string): Parts | null => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i]! < pb[i]! ? -1 : 1;
  }
  return 0;
}

const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
};

const rawOf = (d: ScannedDelivery): number | null =>
  d.tokens ? Object.values(d.tokens.raw).reduce((a, b) => a + b, 0) : null;

export interface HarvestOptions {
  home: string;
  /** 产品仓库根：注册表对账的「仓库侧」取它的 presets/ */
  repo?: string;
  anchorsStore?: string | null;
  /** 注册表「实际用到」的回看窗口（最近 N 次真实 run） */
  recent?: number;
  includeFake?: boolean;
}

export async function harvest(opts: HarvestOptions): Promise<Harvest> {
  const all = await scanDeliveries({ home: opts.home, includeFake: opts.includeFake });
  const runs = all.filter((d) => d.source === 'real');
  const status: Record<string, number> = {};
  for (const d of runs) status[String(d.status)] = (status[String(d.status)] ?? 0) + 1;

  // 失败分层：每个 failed run 取末次过程失败，按 图 × 节点 × 类别 计数
  const cells = new Map<string, FailureCell>();
  for (const d of runs) {
    if (d.status !== 'failed') continue;
    const last = [...d.failures].reverse().find((f) => PROCESS_KINDS.includes(f.kind));
    if (!last) continue;
    const node = last.inst.replace(/-\d+$/, '');
    const graph = (d.graph ?? '?').replace(/@.*$/, '');
    const key = `${graph}\u0000${node}\u0000${last.kind}`;
    const cell = cells.get(key) ?? { graph, node, kind: last.kind, n: 0 };
    cell.n += 1;
    cells.set(key, cell);
  }
  const failures = [...cells.values()].sort((a, b) => b.n - a.n || a.graph.localeCompare(b.graph));

  // 注册表对账：仓库侧版本 vs 真实 home 已装版本 vs 最近实际用到的版本
  const repoPresets = opts.repo ? join(opts.repo, 'presets') : null;
  const installedPresets = join(opts.home, 'presets');
  const ids = new Set<string>([
    ...(repoPresets && existsSync(repoPresets) ? readdirSync(repoPresets, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []),
    ...(existsSync(installedPresets) ? readdirSync(installedPresets, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []),
  ]);
  const recent = [...runs].sort((a, b) => b.at.localeCompare(a.at)).slice(0, opts.recent ?? 30);
  const registry: RegistryRow[] = [];
  for (const id of [...ids].sort()) {
    const repo = repoPresets ? versionOf(join(repoPresets, id, 'node-spec.yml')) : null;
    const installed = versionOf(join(installedPresets, id, 'node-spec.yml'));
    const used: Record<string, number> = {};
    // presets 以节点名为键、值是 <id>@<版本>：按 id 解析出实际用到的版本
    for (const d of recent) {
      for (const spec of Object.values(d.presets)) {
        const m = /^([\w-]+)@(\S+)$/.exec(spec);
        if (m && m[1] === id) used[m[2]!] = (used[m[2]!] ?? 0) + 1;
      }
    }
    const cmp = repo !== null && installed !== null ? compareVersion(installed, repo) : 0;
    const status: RegistryRow['status'] =
      installed === null ? (repo !== null ? 'not-installed' : 'repo-only') : repo === null ? 'repo-only' : cmp < 0 ? 'behind' : cmp > 0 ? 'ahead' : 'current';
    registry.push({ id, repo, installed, used, status });
  }

  // 成本：按图给中位数（折算与原始口径并列）
  const costMap = new Map<string, ScannedDelivery[]>();
  for (const d of runs) costMap.set((d.graph ?? '?').replace(/@.*$/, ''), [...(costMap.get((d.graph ?? '?').replace(/@.*$/, '')) ?? []), d]);
  const cost: CostRow[] = [...costMap.entries()]
    .map(([graph, ds]) => ({
      graph,
      n: ds.length,
      metered: ds.filter((d) => d.tokens !== null).length,
      medianFolded: median(ds.filter((d) => d.tokens !== null).map((d) => d.tokens!.folded)),
      medianRaw: median(ds.map(rawOf).filter((x): x is number => x !== null)),
    }))
    .sort((a, b) => b.n - a.n);

  return {
    home: opts.home,
    realRuns: runs.length,
    status,
    nonterminal: runs.filter((d) => d.nonterminal).length,
    noUsage: runs.filter((d) => d.tokens === null).length,
    blackBox: runs.filter((d) => !d.enhanced).length,
    failures,
    registry,
    cost,
    pending: opts.anchorsStore ? loadAnchors(opts.anchorsStore).flatMap(pendingOf) : [],
  };
}

const K = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

export function renderHarvest(h: Harvest, out: (s: string) => void): void {
  out(`home ${h.home}\n真实使用 ${h.realRuns} 次真跑：`);
  out(Object.entries(h.status).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k === 'null' ? '未到终态' : k} ${v}`).join('，'));
  out(`；未到终态 ${h.nonterminal}\n`);
  out(`用量读数缺失 ${h.noUsage} 次（其中黑盒模式 ${h.blackBox} 次）\n`);
  out(`\n注册表对账（仓库 presets/ vs 本 home 已装；最近实际用到的版本）：\n`);
  for (const r of h.registry) {
    const used = Object.entries(r.used).map(([v, n]) => `${v}×${n}`).join(' ');
    const mark = r.status === 'current' ? '一致' : r.status === 'behind' ? '落后' : r.status === 'ahead' ? '超前' : r.status === 'not-installed' ? '未装' : '仅一侧';
    out(`  ${r.id.padEnd(18)} 仓库 ${String(r.repo).padEnd(8)} 已装 ${String(r.installed).padEnd(8)} 实际用到 ${used || '—'}  ${mark}\n`);
  }
  out(`\n失败分层（图 × 末次失败的节点 × 类别）：\n`);
  if (h.failures.length === 0) out('  （无）\n');
  for (const f of h.failures) out(`  ${String(f.n).padStart(3)}  ${f.graph.padEnd(18)} ${f.node.padEnd(14)} ${f.kind}\n`);
  out(`\n成本中位数（折算 / 原始，ADR-017 口径并列；只计有读数的 run）：\n`);
  for (const c of h.cost) {
    out(`  ${c.graph.padEnd(20)} n=${String(c.n).padStart(3)} 有读数 ${String(c.metered).padStart(3)}  折算 ${c.medianFolded === null ? '—' : K(c.medianFolded)}  原始 ${c.medianRaw === null ? '—' : K(c.medianRaw)}\n`);
  }
  out(`\n裁决待办 ${h.pending.length} 条：`);
  const byWhy = h.pending.reduce<Map<string, number>>((m, p) => m.set(p.why, (m.get(p.why) ?? 0) + 1), new Map());
  out([...byWhy.entries()].map(([w, n]) => `${w} ${n}`).join('，') || '（无）');
  out('\n');
}
