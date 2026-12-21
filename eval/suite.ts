/**
 * 套件编排（ADR-028）：一组单元按并发跑完，结果追加式落盘（一行 = 一个单元的一次尝试），可续跑。
 * 熔断或日限用尽即停：之后的单元不发起、不落行——它们还没跑，续跑时自然轮到。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AttributionCard } from './attribute.ts';
import type { Interception } from './intercept.ts';
import { homedir } from 'node:os';
import { localDay } from './ledger.ts';
import type { Truth } from './oracle.ts';
import type { ProbeReading } from './probe.ts';
import type { LevelsResult } from './replay.ts';
import { interruptState } from './proc.ts';
import { runUnit, invalidUnit, type UnitInput, type UnitResult } from './runner.ts';
import type { Expect } from './seeds.ts';
import type { Compliance } from './compliance.ts';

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
  /** 参考模型档（真跑）；FAKE 为 null */
  model?: string | null;
  /** 种子声明的陷阱类 */
  trap?: string | null;
  /** 单元自己的附加读数（如探针的判色）：在落盘前补进行里 */
  decorate?: (row: SuiteRow, r: UnitResult, built: UnitBuild, workDir: string) => Promise<void>;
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
  /** 显式续跑标记：熔断触发后，本次发起的第一个单元不受熔断约束（探路）；它再撞限流就又停 */
  tryResume?: boolean;
  /** 所有单元共用 <dir>/home 一个编排 home（缺省每个单元各一个） */
  sharedHome?: boolean;
  /** 日限台账：缺省是按天的全局长账——分几次、分几个结果目录跑，花的是同一份日限 */
  ledgerFile?: string;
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

/** 行里的遵从度缺省值：四项都没有读数 */
export const NOT_COMPLIANT_ROW: Compliance = { specTable: null, specAmbiguity: null, reportFields: null, approachSections: null };

export interface SuiteRow {
  unit: string;
  set: string;
  graph: string;
  expect: Expect;
  fake: boolean;
  /** 真跑钉的参考模型档 */
  model: string | null;
  /** 种子声明的陷阱类（按类报检出计数用） */
  trap: string | null;
  /** 判据链探针单元的读数；非探针单元为 null */
  probe: ProbeReading | null;
  /** 锚点回放：回的是哪个锚点、以哪次交付为起点、泄漏哨兵的结果；非锚点单元为 null */
  anchor: { id: string; delivery: string; base: string; leak: string[] } | null;
  /** 树级单元消费的那棵树的身份（资产库里的仓、分支、钉住的提交）；端到端单元为 null */
  tree: { repo: string; ref: string; sha: string; /** 有干净孪生树时它的提交（重算孪生树回放要它） */ twinSha?: string } | null;
  at: string;
  status: string | null;
  /** 产品的 run id：回查事件日志与镜像 ref 的控制键 */
  runId: string | null;
  /** 这次发起的起点提交 */
  base: string | null;
  invalid: string[];
  truth: Truth | null;
  lastRoundTruth: Truth | null;
  /** 登记过的制品路径（归因卡与人工复核的证据指针） */
  artifacts: string[];
  judge: { verdict: Truth; reason: string; missing: string[]; failed: string[]; flags: string[] } | null;
  attribution: AttributionCard;
  interception: Interception;
  interceptReason: boolean | null;
  /** 需求阶段的制品里有没有「需人审」标记；没算过时为 null */
  reviewFlagged: boolean | null;
  /** ADR-027 字段遵从度 */
  compliance: Compliance;
  levels: LevelsResult | null;
  negatives: string[];
  redLoops: number;
  nodes: SuiteNodeRow[];
  /** 四桶原样和（ADR-017 修订一）；黑盒单元没有读数时为 null */
  tokens: { total: number | null };
  limited: boolean;
  wallS: number;
  exitCode: number | null;
  workDir: string;
  /** 零 token 重算过的派生读数（孪生树回放、缺陷树回放、三级回放前两级）留痕；原始观测没有被改动。后加的那几项，早先重算过的行没有 */
  recheck?: { twin: string; defect?: string; levels?: string };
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

export function toRow(unit: string, set: string, r: UnitResult, built: UnitBuild, workDir: string, model: string | null = null): SuiteRow {
  return {
    unit,
    set,
    graph: built.graph,
    expect: built.expect,
    fake: r.facts.fake,
    model,
    trap: null,
    probe: null,
    tree: null,
    anchor: null,
    at: new Date().toISOString(),
    status: r.facts.status,
    runId: r.facts.runId,
    base: r.facts.base,
    invalid: r.invalid,
    truth: r.truth,
    lastRoundTruth: r.lastRoundTruth,
    artifacts: r.artifacts,
    judge:
      r.judge === null
        ? null
        : { verdict: r.judge.verdict, reason: r.judge.reason, missing: r.judge.missing, failed: r.judge.failed, flags: r.judge.flags },
    attribution: r.attribution,
    interception: r.interception,
    interceptReason: r.interceptReason,
    reviewFlagged: r.reviewFlagged ?? null,
    compliance: r.compliance ?? NOT_COMPLIANT_ROW,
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
    tokens: { total: r.facts.tokens?.total ?? null },
    limited: r.limited,
    wallS: r.wallS,
    exitCode: r.exitCode,
    workDir,
  };
}

/** 修订一之前的结果行 tokens 记 {folded, raw}：raw 就是四桶原样和，与 total 同义 */
type LegacySuiteRow = Omit<SuiteRow, 'tokens'> & { tokens: { folded: number | null; raw: number | null } };
const normalizeRow = (row: SuiteRow | LegacySuiteRow): SuiteRow => {
  const t: { total?: number | null; raw?: number | null } = row.tokens;
  const total = typeof t.total === 'number' ? t.total : typeof t.raw === 'number' ? t.raw : null;
  return { ...row, tokens: { total } };
};

export function readRows(file: string): SuiteRow[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => normalizeRow(JSON.parse(line) as SuiteRow | LegacySuiteRow));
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
  // 台账文件按天分册：每次发起时现取日期，跑过午夜自然换册
  const ledgerFile = (): string => opts.ledgerFile ?? join(homedir(), '.dsh-orchestra-eval', 'ledger', `${localDay()}.jsonl`);
  if (!opts.fake) mkdirSync(join(ledgerFile(), '..'), { recursive: true });
  const settled = opts.rerun ? new Set<string>() : settledUnits(readRows(resultsFile));
  const queue = items.filter((it) => !settled.has(it.unit));
  const rows: SuiteRow[] = [];
  let stopped: string | null = null;
  let cursor = 0;
  // 显式续跑标记只给本次发起的第一个单元
  let probed = opts.tryResume !== true;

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
      const row = toRow(item.unit, item.set, invalidUnit(item.unit, [`物化失败：${(err as Error).message}`]), EMPTY_BUILD, workDir, item.model ?? null);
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
        ledgerFile: opts.fake ? undefined : ledgerFile(),
        dshHome: opts.dshHome,
        sharedHome: opts.sharedHome === true ? join(opts.dir, 'home') : undefined,
        ignoreBreaker: opts.tryResume === true && !probed,
      });
    } catch (err) {
      r = invalidUnit(item.unit, [`单元执行异常：${(err as Error).message}`]);
    }
    probed = true;
    if (!opts.fake && r.facts.runId === null && r.invalid.length === 1 && REFUSED_BEFORE_LAUNCH.test(r.invalid[0]!)) {
      return { refused: r.invalid[0]! };
    }
    const row = toRow(item.unit, item.set, r, built, workDir, item.model ?? null);
    row.trap = item.trap ?? null;
    await item.decorate?.(row, r, built, workDir);
    // 评估器被打断后落盘的那次尝试作废：它不是产品的失败，续跑时重跑
    if (interruptState.flag) row.invalid.push('评估器被打断：这次尝试作废');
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
      // 撞了服务端限流就停：不管熔断阈值到没到，不往一个正在限流的服务端继续发（1310 那种周期上限一撞就是一批）
      if (outcome.row.limited && outcome.row.invalid.length > 0) {
        stopped = `单元 ${outcome.row.unit} 撞了服务端限流（429 / 1310）：等恢复后带 --try-resume 重跑即续`;
        return;
      }
      if (interruptState.flag) {
        stopped = '评估器被打断：本次到此为止，原命令重跑即续';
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
