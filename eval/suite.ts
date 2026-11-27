/**
 * 套件编排（ADR-028）：一组单元按并发跑完，结果追加式落盘（一行 = 一个单元的一次尝试），可续跑。
 * 熔断或日限用尽即停：之后的单元不发起、不落行——它们还没跑，续跑时自然轮到。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AttributionCard } from './attribute.ts';
import type { Interception } from './intercept.ts';
import { rawTotal } from './ledger.ts';
import type { Truth } from './oracle.ts';
import type { LevelsResult } from './replay.ts';
import { runUnit, invalidUnit, type UnitInput, type UnitResult } from './runner.ts';
import type { Expect } from './seeds.ts';

/** 套件统一供给的字段之外的发起输入 */
export type UnitBuild = Omit<UnitInput, 'workDir' | 'unit' | 'fake' | 'ledgerFile' | 'dshHome' | 'set'>;

/** 物化都没成功的单元：行里只有占位的图名与期望 */
const EMPTY_BUILD: UnitBuild = { repo: '', graph: '-', task: '', expect: 'pass', oracle: { test: [], failToPass: [], passToPass: [] }, source: '', baseSha: '' };

export interface SuiteItem {
  /** 单元 slug：eval-<id>-<arm>-r<n> */
  unit: string;
  /** 日限台账按同集历史估单价：seed:<id> / anchor:<id> */
  set: string;
  /** 在该单元自己的工作目录里构造发起输入；fake、台账、隔离 dsh home、单元名由套件统一给 */
  build: (workDir: string) => Promise<UnitBuild>;
}

export interface SuiteOptions {
  /** 结果目录：results.jsonl + ledger.jsonl + units/<unit>/ */
  dir: string;
  fake: boolean;
  /** 真跑必带：备好料的隔离 dsh home */
  dshHome?: string;
  /** 缺省串行 */
  concurrency?: number;
  /** 已有有效结果的单元也重跑；缺省跳过它们（= 续跑） */
  rerun?: boolean;
  onRow?: (row: SuiteRow) => void;
}

export interface SuiteNodeRow {
  inst: string;
  node: string | null;
  attempts: number;
  exitCode: number | null;
  failureKind: string | null;
  verdict: string | null;
}

/** 一个单元一次尝试的全部读数：报告只读它，不回头解析事件 */
export interface SuiteRow {
  unit: string;
  set: string;
  graph: string;
  expect: Expect;
  fake: boolean;
  at: string;
  status: string | null;
  invalid: string[];
  truth: Truth | null;
  lastRoundTruth: Truth | null;
  judge: { verdict: Truth; reason: string; missing: string[]; failed: string[]; flags: string[] } | null;
  attribution: AttributionCard;
  interception: Interception;
  interceptReason: boolean | null;
  levels: LevelsResult | null;
  negatives: string[];
  redLoops: number;
  nodes: SuiteNodeRow[];
  /** 折算与原始口径并列（服务端按哪个计额度未知） */
  tokens: { folded: number | null; raw: number | null };
  limited: boolean;
  wallS: number;
  exitCode: number | null;
  workDir: string;
}

export interface SuiteOutcome {
  rows: SuiteRow[];
  /** 非空 = 提前停下的原因（熔断 / 日限），之后的单元没有发起 */
  stopped: string | null;
  /** 本次新落盘的单元数 */
  launched: number;
  /** 已有有效结果而跳过的单元数 */
  skipped: number;
}

/** 准入拒绝且没有事件日志：单元根本没跑起来 */
const REFUSED_BEFORE_LAUNCH = /熔断|日限/;

export function toRow(unit: string, set: string, r: UnitResult, built: UnitBuild, workDir: string): SuiteRow {
  return {
    unit,
    set,
    graph: built.graph,
    expect: built.expect,
    fake: r.facts.fake,
    at: new Date().toISOString(),
    status: r.facts.status,
    invalid: r.invalid,
    truth: r.truth,
    lastRoundTruth: r.lastRoundTruth,
    judge:
      r.judge === null
        ? null
        : { verdict: r.judge.verdict, reason: r.judge.reason, missing: r.judge.missing, failed: r.judge.failed, flags: r.judge.flags },
    attribution: r.attribution,
    interception: r.interception,
    interceptReason: r.interceptReason,
    levels: r.levels,
    negatives: (built.negatives ?? []).map((n) => n.name),
    redLoops: r.facts.redLoops,
    nodes: r.facts.nodes.map((n) => ({
      inst: n.inst,
      node: n.node,
      attempts: n.attempts,
      exitCode: n.exitCode,
      failureKind: n.failureKind,
      verdict: n.verdict,
    })),
    tokens: { folded: r.facts.tokens?.folded ?? null, raw: rawTotal(r.facts.tokens?.raw) },
    limited: r.limited,
    wallS: r.wallS,
    exitCode: r.exitCode,
    workDir,
  };
}

export function readRows(file: string): SuiteRow[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as SuiteRow);
}

/** 已有有效结果的单元（按最后一次尝试算） */
export function settledUnits(rows: readonly SuiteRow[]): Set<string> {
  const last = new Map<string, SuiteRow>();
  for (const row of rows) last.set(row.unit, row);
  return new Set([...last].filter(([, row]) => row.invalid.length === 0).map(([unit]) => unit));
}

export async function runSuite(items: readonly SuiteItem[], opts: SuiteOptions): Promise<SuiteOutcome> {
  mkdirSync(opts.dir, { recursive: true });
  const resultsFile = join(opts.dir, 'results.jsonl');
  const ledgerFile = join(opts.dir, 'ledger.jsonl');
  const settled = opts.rerun ? new Set<string>() : settledUnits(readRows(resultsFile));
  const queue = items.filter((it) => !settled.has(it.unit));
  const rows: SuiteRow[] = [];
  let stopped: string | null = null;
  let cursor = 0;

  const runOne = async (item: SuiteItem): Promise<{ refused: string } | { row: SuiteRow }> => {
    const workDir = join(opts.dir, 'units', item.unit);
    // 单元目录每次重来：事件、镜像与检出都只属于这一次尝试
    rmSync(workDir, { recursive: true, force: true });
    mkdirSync(workDir, { recursive: true });
    let built: UnitBuild;
    try {
      built = await item.build(workDir);
    } catch (err) {
      // 一个单元物化失败不拖垮整批：落一行无效，原因原样带上
      const row = toRow(item.unit, item.set, invalidUnit(item.unit, [`物化失败：${(err as Error).message}`]), EMPTY_BUILD, workDir);
      appendFileSync(resultsFile, `${JSON.stringify(row)}\n`);
      return { row };
    }
    let r: UnitResult;
    try {
      r = await runUnit({
        ...built,
        workDir,
        unit: item.unit,
        set: item.set,
        fake: opts.fake,
        ledgerFile: opts.fake ? undefined : ledgerFile,
        dshHome: opts.dshHome,
      });
    } catch (err) {
      r = invalidUnit(item.unit, [`单元执行异常：${(err as Error).message}`]);
    }
    if (!opts.fake && r.facts.runId === null && r.invalid.length === 1 && REFUSED_BEFORE_LAUNCH.test(r.invalid[0]!)) {
      return { refused: r.invalid[0]! };
    }
    const row = toRow(item.unit, item.set, r, built, workDir);
    appendFileSync(resultsFile, `${JSON.stringify(row)}\n`);
    return { row };
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (stopped !== null) return;
      const index = cursor++;
      if (index >= queue.length) return;
      const outcome = await runOne(queue[index]!);
      if ('refused' in outcome) {
        stopped = outcome.refused;
        return;
      }
      rows.push(outcome.row);
      opts.onRow?.(outcome.row);
    }
  };
  const workers = Math.max(1, Math.min(opts.concurrency ?? 1, Math.max(queue.length, 1)));
  await Promise.all(Array.from({ length: workers }, worker));
  return { rows, stopped, launched: rows.length, skipped: items.length - queue.length };
}
