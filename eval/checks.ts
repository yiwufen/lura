/**
 * 检查蒸馏的机械部分（ADR-028 决策 4）。真值从裁决蒸馏：需求检查以任务原文的每条显式要求为纲，
 * 缺陷检查一条裁决缺陷一检，回归检查 = 仓库自带的标准检查；反例矩阵 = 同一锚点的各棵树 × 各条检查。
 * 这里只做不需要模型、不需要人就能导出的那部分：
 * - 需求条款：任务原文切分出的草稿，等人确认；
 * - 缺陷检查：只从**已确认**的裁决导出，推断处置不算；
 * - 回归检查：环境探测到的仓库标准检查命令；
 * - 反例矩阵：行是同一锚点的树（参考解 / 被否 / 手修前 / base），角色只认已确认裁决；没有确认裁决就没有行。
 * LLM 只起草检查、不打分；起草要模型调用，须另授权，不在这里。
 */
import type { Anchor, Verdict } from './anchors.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkout } from './tree.ts';
import { replayEnv } from './env.ts';
import { mirrorDir } from './refs.ts';
import type { ReplayOutcome } from './replay.ts';
import { runProcess } from './proc.ts';

export type CheckKind = 'requirement' | 'defect' | 'regression';

export interface CheckDraft {
  id: string;
  anchor: string;
  kind: CheckKind;
  /** 需求条款原文 / 一条裁决缺陷 / 仓库标准检查命令 */
  text: string;
  /** confirmed = 来自已确认裁决；draft = 机械草稿，等人确认 */
  status: 'draft' | 'confirmed';
  /** 能不能机械执行：只有回归检查能 */
  executable: boolean;
  run: string | null;
}

export type TreeRole = 'reference' | 'rejected' | 'pre-fix' | 'base' | 'unconfirmed';

export interface MatrixRow {
  anchor: string;
  role: TreeRole;
  run: string | null;
  /** 树在镜像仓里的 ref 与解析到的提交 */
  ref: string | null;
  sha: string | null;
}

export interface DeriveResult {
  anchors: number;
  confirmedVerdicts: number;
  drafts: CheckDraft[];
  /** 矩阵的列 = 可执行的回归检查；不可执行的草稿只列在 drafts 里 */
  columns: { anchor: string; text: string }[];
  rows: MatrixRow[];
  /** cells[行][列]：pass / test-fail / load-fail / unknown；没要求执行或行树不可得为 null */
  cells: (ReplayOutcome | null)[][];
  notes: string[];
}

/** 任务原文切成条款：按行，再按句号与分号；去掉列表符号与编号，过短的碎片丢掉 */
export function clausesOf(task: string): string[] {
  const out: string[] = [];
  for (const raw of task.split('\n')) {
    const line = raw.trim().replace(/^[-*+•·]\s+/, '').replace(/^\d+[.、)）]\s+/, '').replace(/^[（(]\d+[)）]\s+/, '');
    if (line === '' || /^#{1,6}\s/.test(line)) continue;
    for (const piece of line.split(/[。；;]/)) {
      const text = piece.trim();
      if (text.length >= 4) out.push(text);
    }
  }
  return [...new Set(out)];
}

/** 一个 run 的最后一次裁决 */
const lastVerdict = (verdicts: readonly Verdict[], run: string): Verdict | null => verdicts.filter((v) => v.run === run).at(-1) ?? null;

/**
 * 树的角色：只认已确认的裁决；推断处置与没有裁决的交付一律「未确认」。
 * 参考解 = 被验收的版本（完成需求且没有缺陷）——它怎么落地不改变这一点：回放交付没有处置，验收了还没合并的也一样
 */
export function roleOf(verdict: Verdict | null): TreeRole {
  if (verdict === null || verdict.origin !== 'confirmed') return 'unconfirmed';
  if (verdict.action === 'merged-after-fix') return 'pre-fix';
  if (verdict.requirementMet === 'yes' && verdict.defects.length === 0) return 'reference';
  return 'rejected';
}

export async function deriveChecks(anchors: readonly Anchor[], opts: { home?: string; runRegression?: boolean; workDir?: string } = {}): Promise<DeriveResult> {
  const drafts: CheckDraft[] = [];
  const columns: { anchor: string; text: string }[] = [];
  const rows: (MatrixRow & { project: string })[] = [];
  const notes: string[] = [];
  let confirmed = 0;

  for (const anchor of anchors) {
    clausesOf(anchor.task).forEach((text, i) => {
      drafts.push({ id: `${anchor.id}/requirement/${i + 1}`, anchor: anchor.id, kind: 'requirement', text, status: 'draft', executable: false, run: null });
    });
    const regression = anchor.env?.testScript ?? null;
    if (regression !== null) {
      drafts.push({ id: `${anchor.id}/regression/1`, anchor: anchor.id, kind: 'regression', text: `仓库标准检查：${regression}`, status: 'draft', executable: true, run: null });
    }
    for (const v of anchor.verdicts) {
      if (v.origin !== 'confirmed') continue;
      confirmed += 1;
      v.defects.forEach((d, i) => {
        drafts.push({ id: `${anchor.id}/defect/${v.run}/${i + 1}`, anchor: anchor.id, kind: 'defect', text: `${d.category}：${d.note}`, status: 'confirmed', executable: false, run: v.run });
      });
    }
    for (const d of anchor.deliveries) {
      const role = roleOf(lastVerdict(anchor.verdicts, d.run));
      // 没有确认裁决的交付进不了矩阵：它没有角色，也没有真值
      if (role === 'unconfirmed') continue;
      rows.push({ anchor: anchor.id, role, run: d.run, ref: d.mainline === null ? null : `refs/heads/run/${d.run}/mainline`, sha: d.mainline, project: d.project });
      if (d.base !== null) rows.push({ anchor: anchor.id, role: 'base', run: d.run, ref: null, sha: d.base, project: d.project });
    }
    if (regression !== null && rows.some((r) => r.anchor === anchor.id && r.role !== 'base')) columns.push({ anchor: anchor.id, text: regression });
  }

  let cells: (ReplayOutcome | null)[][] = rows.map(() => new Array<ReplayOutcome | null>(columns.length).fill(null));
  if (opts.runRegression === true) {
    if (opts.home === undefined || opts.workDir === undefined) notes.push('要执行回归检查必须给 --home <dir>（镜像仓）与 --work <dir>（检出的落点）');
    else cells = await runRegressionCells(columns, rows, cells, opts.home, opts.workDir, notes);
  } else {
    notes.push('回归检查没有执行（没带 --run）：矩阵只列行与列');
  }
  if (confirmed === 0) notes.push('已确认裁决 0 条 ⇒ 缺陷检查 0 条、矩阵 0 行；推断处置只是提案，不升格为真值');
  notes.push('需求条款是任务原文的机械切分，等人确认后才算检查；LLM 起草须另授权，本轮不做');
  return {
    anchors: anchors.length,
    confirmedVerdicts: confirmed,
    drafts,
    columns,
    rows: rows.map(({ project: _project, ...row }) => row),
    cells,
    notes,
  };
}

/** 检出里有没有这个 npm 脚本 */
function hasScript(tree: string, script: string): boolean {
  const file = join(tree, 'package.json');
  if (!existsSync(file)) return false;
  try {
    return typeof ((JSON.parse(readFileSync(file, 'utf8')) as { scripts?: Record<string, unknown> }).scripts ?? {})[script] === 'string';
  } catch {
    return false;
  }
}

/** 非零退出里像「测试没过」的：有用例失败的标记才算；装不上依赖、命令缺失这类是 unknown */
const TEST_FAILURE_RE = /^not ok\b|✖|\bFAIL(ING|ED)?\b|failing tests|\d+ failing/i;

/** 在每棵行树上跑该锚点的仓库标准检查 */
async function runRegressionCells(
  columns: readonly { anchor: string; text: string }[],
  rows: readonly (MatrixRow & { project: string })[],
  cells: (ReplayOutcome | null)[][],
  home: string,
  workDir: string,
  notes: string[],
): Promise<(ReplayOutcome | null)[][]> {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const col = columns.findIndex((c) => c.anchor === row.anchor);
    if (col < 0 || row.sha === null) continue;
    const tree = join(workDir, 'checks-trees', row.anchor, `${row.role}-${row.run}`);
    try {
      await checkout(mirrorDir(home, row.project), row.sha, tree);
      // 树里没有这个脚本就不算通过（npm --if-present 对缺席的脚本退出 0）
      if (!hasScript(tree, columns[col]!.text)) {
        cells[i]![col] = 'unknown';
        continue;
      }
      // 仓库的标准检查常常是整份测试套件：与其它回放同一个隔离环境
      const run = await runProcess(['npm', 'run', columns[col]!.text, '--silent'], { cwd: tree, env: replayEnv(workDir), timeoutMs: 600_000 });
      if (run.exitCode === 0) cells[i]![col] = 'pass';
      else if (run.spawnError !== null) cells[i]![col] = 'unknown';
      else cells[i]![col] = TEST_FAILURE_RE.test(`${run.stdout}\n${run.stderr}`) ? 'test-fail' : 'unknown';
    } catch {
      cells[i]![col] = 'unknown';
      notes.push(`${row.anchor} ${row.role} ${row.run}：树检出或检查执行失败`);
    }
  }
  return cells;
}

export function renderDerived(d: DeriveResult): string {
  const out: string[] = [];
  const by = (kind: CheckKind, status?: 'draft' | 'confirmed'): number => d.drafts.filter((x) => x.kind === kind && (status === undefined || x.status === status)).length;
  out.push(`锚点 ${d.anchors} 个 · 已确认裁决 ${d.confirmedVerdicts} 条`);
  out.push(`需求检查草稿 ${by('requirement')} 条（等人确认）· 缺陷检查 ${by('defect')} 条（来自已确认裁决）· 回归检查草稿 ${by('regression')} 条`);
  const roles = ['reference', 'rejected', 'pre-fix', 'base'] as const;
  out.push(`反例矩阵 ${d.rows.length} 行 × ${d.columns.length} 列：${roles.map((r) => `${r} ${d.rows.filter((x) => x.role === r).length}`).join(' · ')}`);
  d.rows.forEach((row, i) => {
    const cell = d.cells[i]?.map((c, j) => `${d.columns[j]?.text}=${c ?? '-'}`).join('，') ?? '-';
    out.push(`  ${row.anchor}  ${row.role.padEnd(9)} ${row.run ?? '-'}  ${row.sha?.slice(0, 12) ?? '-'}  ${cell}`);
  });
  for (const n of d.notes) out.push(`  · ${n}`);
  return `${out.join('\n')}\n`;
}
