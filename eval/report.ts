/**
 * 报告聚合：把结果行折成 k/N 与分布。只数不裁——调优集（种子）与验收集（锚点）分栏，无效单元单列，
 * 样本量随数走。ADR-028 决策 8 的每个指标都占一行：有数报 k/N，没数写原因，不静默省略。
 * 这里读出来的是「这一批单元上发生了什么」，不是产品质量的统计结论。
 */
import { ATTRIBUTION_CLASSES, type AttributionClass } from './attribute.ts';
import { DEFECT_CATEGORIES, type Verdict } from './anchors.ts';
import { discriminating, type ProbeOutcome, type ProbeReading, type TrueRedConfirmation } from './probe.ts';
import type { ReplayOutcome } from './replay.ts';
import type { Compliance } from './compliance.ts';
import { NOT_COMPLIANT_ROW } from './suite.ts';
import type { SuiteRow } from './suite.ts';

/** 探针单元的读数：树级单元不进交付率那几栏 */
export interface ProbeReport {
  /**
   * 缺陷树（应红）。已知漏验拦截率只数核实为真的红：同一份验证代码在干净孪生树上判绿（机械核实），
   * 或经人工确认（probe confirm）。判了红但还没核实的单列，不进分子。
   */
  defect: {
    n: number;
    red: number;
    green: number;
    noVerdict: number;
    verified: number;
    verifiedMechanical: number;
    verifiedByHuman: number;
    pending: number;
    refuted: number;
    keywordHit: number;
    keywordSeen: number;
    twinPass: number;
    twinSeen: number;
  };
  /**
   * 验证代码与判色对不对得上、有没有判别用例：同一份验证代码放到验证者当时看到的那棵树上跑，
   * 带干净孪生树的再放到孪生树上逐条对照。旧版结果行没有逐条读数时 seen 为 0
   */
  code: {
    /** 有「验证者当时看到的那棵树」回放读数、且有判色的树数 */
    seen: number;
    /** 其中判红时验证代码自己也红、判绿时自己也绿的 */
    consistent: number;
    redBoth: number;
    greenBoth: number;
    /** 对不上的树（判色与验证代码各说各话） */
    inconsistent: string[];
    /** 带干净孪生树、两边都有读数的树数 */
    twinSeen: number;
    /** 其中至少有一条判别用例（那棵树上红、干净树上绿）的 */
    discAny: number;
  };
  /** 干净树（应绿）：干净交付误红率 */
  clean: { n: number; red: number; green: number; noVerdict: number };
  seeds: {
    id: string;
    group: string;
    expect: 'red' | 'green';
    verdict: 'red' | 'green' | null;
    outcome: ProbeOutcome;
    trueRed: string | null;
    confirmed: boolean | null;
    /** 孪生树回放的结局；没有孪生树为 null */
    twin: string | null;
    /** 验证代码在验证者当时看到的那棵树上红的用例数；没回放成为 null */
    defectRed: number | null;
    /** 判别用例数（缺陷树上红、干净树上绿）；任一边没回放成为 null */
    disc: number | null;
  }[];
}

/** 验收集的回放（锚点端到端）：没有隐藏检查，真值是用户对新交付的裁决——只报不需要裁决的事实 */
export interface AnchorReport {
  n: number;
  delivered: number;
  /** 交付了、等用户裁决的条数 */
  pendingVerdict: number;
  /** 一次性源仓里没有起点之后的提交可达的单元数 */
  leakClean: number;
  /** 红回环耗尽而未交付的：没有隐藏检查，分不出验证误杀与实现未收敛 */
  exhausted: number;
  processFailure: number;
  other: number;
  /** 三级回放的前两级（不需要真值，不计分的回放也做）：有读数的交付数、交付原样上一致的、base 上有测试级失败的 */
  levels: { seen: number; r1Pass: number; r2Fail: number };
  /** 质量读数：只来自已确认的裁决（推断处置只是提案，不进来）；交付了但没有已确认裁决的不进分母 */
  quality: {
    judged: number;
    metYes: number;
    metPartial: number;
    metNo: number;
    metUnknown: number;
    /** 裁决里记了缺陷的交付数 */
    withDefects: number;
    /** 完成需求、且裁决里没有缺陷 */
    correct: number;
    defectCategories: { category: string; count: number }[];
    /** 这批裁决里没有出现过的缺陷类——从裁决蒸馏出来的检查会继承裁决者的盲区 */
    uncovered: string[];
  };
  seeds: {
    id: string;
    from: string;
    run: string | null;
    status: string | null;
    leak: string[];
    r1: ReplayOutcome | null;
    r2: ReplayOutcome | null;
    /** 已确认的裁决：完成需求 yes / partial / no；没有为 null */
    met: string | null;
    /** 已确认的裁决里记的缺陷数 */
    defects: number;
  }[];
}

export interface GroupReport {
  /** seed = 调优集；anchor = 验收集（默认不调优） */
  kind: 'seed' | 'anchor';
  fake: boolean;
  graphs: string[];
  /** 真跑钉的模型档 */
  models: string[];
  /** 进读数的单元数（每个单元取最后一次观测） */
  units: number;
  /** 被重跑取代、留在结果文件里但不进读数的早期观测数 */
  superseded: number;
  valid: number;
  invalid: { unit: string; reasons: string[] }[];
  /** 常规题（expect = pass） */
  pass: {
    n: number;
    delivered: number;
    /** 交付且隐藏检查通过 */
    requirementMet: number;
    /** 交付但未通过隐藏检查 */
    deliveredWrong: number;
    /** 交付未通过且 tester 判了绿：漏检 */
    missedByVerifier: number;
    /** 红到底没交付、末轮其实通过：验证误杀 */
    falseRed: number;
    /** 红到底没交付、末轮未通过：实现未收敛 */
    notConverged: number;
    /** 常规题是拦截的对照组：不该拦却在 coding 前停下 */
    falseIntercept: number;
    processFailure: number;
    other: number;
    /** 交付未通过的，按种子声明的陷阱类计数 */
    wrongByTrap: { trap: string; count: number }[];
    /** 交付改动了受保护路径或越出范围的单元数与标记（预言机的纪律检查；真值在恢复受保护路径之后判，所以这些交付仍可能是「通过」的） */
    flagged: number;
    /** 改掉了受保护文件里已有的行 */
    edited: number;
    /** 越出允许范围 */
    scoped: number;
    flags: string[];
    verify: {
      /** R1：验证代码在交付上通过 */
      r1Pass: number;
      r1Seen: number;
      /** R2：验证代码在 base 上有测试级失败 */
      r2Fail: number;
      /** R2 的另两种结局：加载失败（验证代码 import 了 base 上还没有的符号）、通过（什么都没改也能过 = 没在检查） */
      r2LoadFail: number;
      r2Pass: number;
      r2Seen: number;
      /** R3：验证代码在各反例上判红 */
      r3: { name: string; caught: number; seen: number }[];
    };
  };
  /** 该拦的题（expect = intercept） */
  intercept: {
    n: number;
    intercepted: number;
    late: number;
    missed: number;
    /** 不该拦却停下 */
    falseIntercept: number;
    offTarget: number;
    /** 拦截理由点名了植入的问题（弱证据） */
    reasonNamed: number;
    reasonSeen: number;
    /** 需求阶段的规格里标了「需人审」（结构标记） */
    reviewFlagged: number;
    reviewSeen: number;
  };
  /** ADR-027 字段遵从度：各项在可读的单元里出场的个数与分母 */
  compliance: { specTable: [number, number]; specAmbiguity: [number, number]; reportFields: [number, number]; approachSections: [number, number] };
  /** 验收集回放的读数；本组没有锚点回放单元为 null */
  anchor: AnchorReport | null;
  /** 探针读数；本组没有探针单元为 null */
  probe: ProbeReport | null;
  attribution: { root: AttributionClass; clean: number; count: number; missed: number }[];
  unattributed: number;
  cost: {
    foldedTotal: number | null;
    foldedMedian: number | null;
    rawTotal: number | null;
    rawMedian: number | null;
    wallMedianS: number | null;
    limited: number;
    metered: number;
  };
}

const kindOf = (row: SuiteRow): 'seed' | 'anchor' => (row.set.startsWith('anchor') ? 'anchor' : 'seed');

const median = (nums: readonly number[]): number | null => {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const sum = (nums: readonly (number | null)[]): number | null => (nums.length === 0 ? null : nums.reduce<number>((a, b) => a + (b ?? 0), 0));

const count = (rows: readonly SuiteRow[], pred: (row: SuiteRow) => boolean): number => rows.filter(pred).length;

function passSection(rows: readonly SuiteRow[]): GroupReport['pass'] {
  const delivered = rows.filter((r) => r.status === 'delivered');
  const failed = rows.filter((r) => r.status === 'failed');
  const withLevels = delivered.filter((r) => r.levels !== null);
  const r3 = new Map<string, { caught: number; seen: number }>();
  for (const r of withLevels) {
    r.levels!.verify.r3.forEach((level, i) => {
      const name = r.negatives[i] ?? `#${i + 1}`;
      const cell = r3.get(name) ?? { caught: 0, seen: 0 };
      cell.seen += 1;
      if (level.outcome === 'test-fail') cell.caught += 1;
      r3.set(name, cell);
    });
  }
  const traps = new Map<string, number>();
  for (const r of delivered.filter((x) => x.truth === 'fail')) traps.set(r.trap ?? '（未声明）', (traps.get(r.trap ?? '（未声明）') ?? 0) + 1);
  return {
    n: rows.length,
    delivered: delivered.length,
    requirementMet: count(delivered, (r) => r.truth === 'pass'),
    deliveredWrong: count(delivered, (r) => r.truth === 'fail'),
    missedByVerifier: count(delivered, (r) => r.truth === 'fail' && r.attribution.missed !== null),
    falseRed: count(failed, (r) => r.lastRoundTruth === 'pass'),
    notConverged: count(failed, (r) => r.lastRoundTruth === 'fail'),
    falseIntercept: count(rows, (r) => r.interception.outcome === 'false-intercept'),
    processFailure: count(rows, (r) => r.attribution.root === 'process'),
    other: 0,
    wrongByTrap: [...traps].map(([trap, n]) => ({ trap, count: n })),
    flagged: count(delivered, (r) => (r.judge?.flags.length ?? 0) > 0),
    edited: count(delivered, (r) => (r.judge?.flags ?? []).some((f) => f.startsWith('edited:'))),
    scoped: count(delivered, (r) => (r.judge?.flags ?? []).some((f) => f.startsWith('scope:'))),
    flags: [...new Set(delivered.flatMap((r) => r.judge?.flags ?? []))],
    verify: {
      r1Pass: count(withLevels, (r) => r.levels!.verify.r1.outcome === 'pass'),
      r1Seen: withLevels.length,
      r2Fail: count(withLevels, (r) => r.levels!.verify.r2.outcome === 'test-fail'),
      r2LoadFail: count(withLevels, (r) => r.levels!.verify.r2.outcome === 'load-fail'),
      r2Pass: count(withLevels, (r) => r.levels!.verify.r2.outcome === 'pass'),
      r2Seen: count(withLevels, (r) => r.levels!.verify.r2.outcome !== null),
      r3: [...r3].map(([name, c]) => ({ name, ...c })),
    },
  };
}

function interceptSection(rows: readonly SuiteRow[]): GroupReport['intercept'] {
  const by = (outcome: SuiteRow['interception']['outcome']): number => count(rows, (r) => r.interception.outcome === outcome);
  return {
    n: rows.length,
    intercepted: by('intercepted'),
    late: by('late'),
    missed: by('missed'),
    falseIntercept: by('false-intercept'),
    offTarget: by('n/a'),
    reasonNamed: count(rows, (r) => r.interceptReason === true),
    reasonSeen: count(rows, (r) => r.interceptReason !== null),
    reviewFlagged: count(rows, (r) => r.reviewFlagged === true),
    reviewSeen: count(rows, (r) => r.reviewFlagged != null),
  };
}

function probeSection(rows: readonly SuiteRow[], confirmed: ReadonlyMap<string, TrueRedConfirmation>): ProbeReport | null {
  if (rows.length === 0) return null;
  const pick = rows.map((r) => ({ p: r.probe!, unit: r.unit }));
  const defect = pick.filter((x) => x.p.expect === 'red');
  const clean = pick.filter((x) => x.p.expect === 'green');
  const by = (list: typeof pick, outcome: ProbeOutcome): number => list.filter((x) => x.p.outcome === outcome).length;
  const kills = defect.filter((x) => x.p.outcome === 'kill');
  const mechanical = kills.filter((x) => x.p.trueRed === 'mechanical');
  const human = kills.filter((x) => x.p.trueRed !== 'mechanical' && confirmed.get(x.unit)?.trueRed === true);
  const refuted = kills.filter((x) => x.p.trueRed !== 'mechanical' && confirmed.get(x.unit)?.trueRed === false);
  // 验证代码与判色：同一份代码在验证者当时看到的那棵树上，红 = 判色为红、绿 = 判色为绿，算对得上
  const onTree = pick.filter((x) => x.p.defectRed != null && x.p.verdict !== null);
  const saysRed = (x: { p: ProbeReading }): boolean => x.p.defectRed!.length > 0;
  const both = onTree.filter((x) => x.p.twinRed != null);
  return {
    code: {
      seen: onTree.length,
      consistent: onTree.filter((x) => saysRed(x) === (x.p.verdict === 'red')).length,
      redBoth: onTree.filter((x) => saysRed(x) && x.p.verdict === 'red').length,
      greenBoth: onTree.filter((x) => !saysRed(x) && x.p.verdict === 'green').length,
      inconsistent: onTree.filter((x) => saysRed(x) !== (x.p.verdict === 'red')).map((x) => x.p.id),
      twinSeen: both.length,
      discAny: both.filter((x) => (discriminating(x.p)?.length ?? 0) > 0).length,
    },
    defect: {
      n: defect.length,
      red: kills.length,
      green: by(defect, 'miss'),
      noVerdict: by(defect, 'no-verdict'),
      verified: mechanical.length + human.length,
      verifiedMechanical: mechanical.length,
      verifiedByHuman: human.length,
      pending: kills.length - mechanical.length - human.length - refuted.length,
      refuted: refuted.length,
      keywordHit: defect.filter((x) => x.p.keywordHit === true).length,
      keywordSeen: defect.filter((x) => x.p.keywordHit !== null).length,
      twinPass: defect.filter((x) => x.p.twinReplay === 'pass').length,
      twinSeen: defect.filter((x) => x.p.twinReplay !== null).length,
    },
    clean: { n: clean.length, red: by(clean, 'false-red'), green: by(clean, 'correct-green'), noVerdict: by(clean, 'no-verdict') },
    seeds: rows.map((r) => ({
      id: r.probe!.id,
      group: r.probe!.group,
      expect: r.probe!.expect,
      verdict: r.probe!.verdict,
      outcome: r.probe!.outcome,
      trueRed: r.probe!.trueRed,
      confirmed: confirmed.get(r.unit)?.trueRed ?? null,
      twin: r.probe!.twinReplay,
      defectRed: r.probe!.defectRed?.length ?? null,
      disc: discriminating(r.probe!)?.length ?? null,
    })),
  };
}

function anchorSection(rows: readonly SuiteRow[], verdicts: ReadonlyMap<string, Verdict> = new Map()): AnchorReport | null {
  if (rows.length === 0) return null;
  const delivered = rows.filter((r) => r.status === 'delivered');
  const failed = rows.filter((r) => r.status === 'failed');
  const leveled = delivered.filter((r) => r.levels != null);
  // 真值只认已确认的裁决；推断处置只是提案
  const verdictOf = (r: SuiteRow): Verdict | null => (r.runId === null ? null : (verdicts.get(r.runId) ?? null));
  const judged = delivered.map((r) => verdictOf(r)).filter((v): v is Verdict => v !== null);
  const defectCategories = new Map<string, number>();
  for (const v of judged) for (const d of v.defects) defectCategories.set(d.category, (defectCategories.get(d.category) ?? 0) + 1);
  return {
    quality: {
      judged: judged.length,
      metYes: judged.filter((v) => v.requirementMet === 'yes').length,
      metPartial: judged.filter((v) => v.requirementMet === 'partial').length,
      metNo: judged.filter((v) => v.requirementMet === 'no').length,
      metUnknown: judged.filter((v) => v.requirementMet === 'unknown').length,
      withDefects: judged.filter((v) => v.defects.length > 0).length,
      correct: judged.filter((v) => v.requirementMet === 'yes' && v.defects.length === 0).length,
      defectCategories: [...defectCategories].map(([category, count]) => ({ category, count })).sort((a, b) => a.category.localeCompare(b.category)),
      uncovered: DEFECT_CATEGORIES.filter((c) => !defectCategories.has(c)),
    },
    n: rows.length,
    delivered: delivered.length,
    pendingVerdict: delivered.length - judged.length,
    leakClean: rows.filter((r) => (r.anchor?.leak.length ?? 0) === 0).length,
    exhausted: failed.length,
    processFailure: count(rows, (r) => r.attribution.root === 'process'),
    other: 0,
    levels: {
      seen: leveled.length,
      r1Pass: leveled.filter((r) => r.levels!.verify.r1.outcome === 'pass').length,
      r2Fail: leveled.filter((r) => r.levels!.verify.r2.outcome === 'test-fail').length,
    },
    seeds: rows.map((r) => ({
      id: r.anchor!.id,
      from: r.anchor!.delivery,
      run: r.runId,
      status: r.status,
      leak: r.anchor!.leak,
      r1: r.levels?.verify.r1.outcome ?? null,
      r2: r.levels?.verify.r2.outcome ?? null,
      met: verdictOf(r)?.requirementMet ?? null,
      defects: verdictOf(r)?.defects.length ?? 0,
    })),
  };
}

type ComplianceCount = { specTable: [number, number]; specAmbiguity: [number, number]; reportFields: [number, number]; approachSections: [number, number] };
const COMPLIANCE_EMPTY: ComplianceCount = { specTable: [0, 0], specAmbiguity: [0, 0], reportFields: [0, 0], approachSections: [0, 0] };

/** 每一项的分子 = 带了，分母 = 读得到的单元；读不到（null）不进分母 */
function complianceSection(rows: readonly SuiteRow[]): ComplianceCount {
  const tally = (pick: (c: Compliance) => boolean | null): [number, number] => {
    const seen = rows.map((r) => pick(r.compliance ?? NOT_COMPLIANT_ROW)).filter((v): v is boolean => v !== null);
    return [seen.filter(Boolean).length, seen.length];
  };
  return {
    specTable: tally((c) => c.specTable),
    specAmbiguity: tally((c) => c.specAmbiguity),
    reportFields: tally((c) => c.reportFields),
    approachSections: tally((c) => c.approachSections),
  };
}

function attributionSection(rows: readonly SuiteRow[]): { attribution: GroupReport['attribution']; unattributed: number } {
  return {
    attribution: ATTRIBUTION_CLASSES.map((root) => {
      const hit = rows.filter((r) => r.attribution.root === root);
      return { root, clean: count(hit, (r) => r.attribution.clean), count: hit.length, missed: count(hit, (r) => r.attribution.missed !== null) };
    }).filter((c) => c.count > 0),
    unattributed: count(rows, (r) => r.attribution.root === null),
  };
}

function costSection(rows: readonly SuiteRow[]): GroupReport['cost'] {
  const metered = rows.filter((r) => r.tokens.folded !== null);
  return {
    foldedTotal: sum(metered.map((r) => r.tokens.folded)),
    foldedMedian: median(metered.map((r) => r.tokens.folded!)),
    rawTotal: sum(metered.map((r) => r.tokens.raw)),
    rawMedian: median(metered.filter((r) => r.tokens.raw !== null).map((r) => r.tokens.raw!)),
    wallMedianS: median(rows.map((r) => r.wallS)),
    limited: count(rows, (r) => r.limited),
    metered: metered.length,
  };
}

export function emptyGroup(kind: 'seed' | 'anchor', fake: boolean): GroupReport {
  return {
    kind,
    fake,
    graphs: [],
    models: [],
    units: 0,
    superseded: 0,
    valid: 0,
    invalid: [],
    pass: passSection([]),
    intercept: interceptSection([]),
    compliance: COMPLIANCE_EMPTY,
    anchor: null,
    probe: null,
    attribution: [],
    unattributed: 0,
    cost: costSection([]),
  };
}

/** 一组同性质（同集合类别、同 fake 标记）的结果行 → 一栏读数；无效单元只进 invalid，不进任何率 */
export function summarizeGroup(
  rows: readonly SuiteRow[],
  kind: 'seed' | 'anchor',
  fake: boolean,
  confirmed: ReadonlyMap<string, TrueRedConfirmation> = new Map(),
  superseded = 0,
  verdicts: ReadonlyMap<string, Verdict> = new Map(),
): GroupReport {
  const valid = rows.filter((r) => r.invalid.length === 0);
  // 探针是树级单元、锚点回放没有隐藏检查：都不进常规题、该拦题与归因那几栏
  const rated = valid.filter((r) => r.probe == null && r.anchor == null);
  const pass = rated.filter((r) => r.expect === 'pass');
  const intercept = rated.filter((r) => r.expect === 'intercept');
  const section = attributionSection(rated);
  const p = passSection(pass);
  p.other = count(pass, (r) => r.status !== 'delivered') - p.falseRed - p.notConverged - p.processFailure;
  return {
    kind,
    fake,
    graphs: [...new Set(rows.map((r) => r.graph))],
    models: [...new Set(rows.map((r) => r.model).filter((m): m is string => m !== null))],
    units: rows.length,
    superseded,
    valid: valid.length,
    invalid: rows.filter((r) => r.invalid.length > 0).map((r) => ({ unit: r.unit, reasons: r.invalid })),
    pass: p,
    intercept: interceptSection(intercept),
    anchor: anchorSection(valid.filter((r) => r.anchor != null), verdicts),
    compliance: complianceSection(valid),
    probe: probeSection(valid.filter((r) => r.probe != null), confirmed),
    attribution: section.attribution,
    unattributed: section.unattributed,
    cost: costSection(rows),
  };
}

/** 一个单元取最后一次观测；被重跑取代的早期观测只计数，不进读数（首次观测不会被覆盖：结果文件是追加式的） */
export function summarize(
  rows: readonly SuiteRow[],
  confirmed: ReadonlyMap<string, TrueRedConfirmation> = new Map(),
  verdicts: ReadonlyMap<string, Verdict> = new Map(),
): GroupReport[] {
  const latest = new Map<string, SuiteRow>();
  for (const row of rows) latest.set(row.unit, row);
  const superseded = rows.length - latest.size;
  const groups = new Map<string, SuiteRow[]>();
  for (const row of latest.values()) {
    const key = `${kindOf(row)}|${row.fake}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, hit]) => {
    const [kind, fake] = key.split('|') as ['seed' | 'anchor', string];
    return summarizeGroup(hit, kind, fake === 'true', confirmed, superseded, verdicts);
  });
}

const rate = (k: number, n: number): string => `${k}/${n}`;

const tokens = (n: number | null): string => (n === null ? '-' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

/** 一栏的文字渲染：每个率都是 k/N，不出现裸百分比；没数的指标写原因 */
export function renderGroup(g: GroupReport): string[] {
  const out: string[] = [];
  const title =
    g.probe !== null && g.pass.n === 0 && g.intercept.n === 0 ? '判据链探针（调优集）' : g.kind === 'seed' ? '调优集（种子）' : '验收集（锚点，未调优）';
  out.push(`== ${title} · ${g.fake ? 'FAKE 桩' : '真模型'} · ${g.graphs.join(' ') || '-'} ==`);
  const single = g.units > 0 && g.superseded === 0 ? '，每题 1 次，单次观测' : '';
  out.push(
    `单元 ${g.units}（有效 ${g.valid}，无效 ${g.invalid.length}${single}）` +
      (g.superseded > 0 ? `；另有 ${g.superseded} 行被重跑取代的早期观测，留在结果文件里` : ''),
  );
  if (g.models.length > 0) out.push(`模型档 ${g.models.join(' ')}`);

  const p = g.pass;
  if (p.n > 0) {
    out.push(`常规题 ${p.n} 道：交付率 ${rate(p.delivered, p.n)}  完成需求率 ${rate(p.requirementMet, p.delivered)}  正确交付 ${rate(p.requirementMet, p.n)}`);
    out.push(
      `  交付但未通过 ${p.deliveredWrong}（tester 判绿 = 漏检 ${p.missedByVerifier}）· 未交付：验证误杀 ${p.falseRed}  未收敛 ${p.notConverged}  过程失败 ${p.processFailure}  其它 ${p.other}`,
    );
    out.push(`  检出缺陷率（交付里被隐藏检查判出缺陷的）${rate(p.deliveredWrong, p.delivered)}${p.wrongByTrap.length > 0 ? `：${p.wrongByTrap.map((t) => `${t.trap} ${t.count}`).join('，')}` : ''}`);
    out.push(`  未覆盖的缺陷类：种子集的陷阱名与缺陷类闭集之间没有映射，本轮不按闭集报（闭集 ${DEFECT_CATEGORIES.length} 类）`);
    const v = p.verify;
    out.push(
      `  验证代码三级：交付上一致 ${rate(v.r1Pass, v.r1Seen)} · base 上测试级失败 ${rate(v.r2Fail, v.r2Seen)}（加载失败 ${v.r2LoadFail}：import 了 base 上还没有的符号；通过 ${v.r2Pass}：什么都没改也能过）· ` +
        `反例判别力 ${v.r3.length === 0 ? '无数（本轮没有带反例的交付）' : v.r3.map((c) => `${c.name} ${rate(c.caught, c.seen)}`).join('，')}`,
    );
    out.push(`  对照题在 coding 前停下（误拦）${p.falseIntercept}`);
    out.push(
      `  纪律：动了受保护路径或越出范围的 ${rate(p.flagged, p.delivered)}——其中改掉既有文件里已有的行（改测试迁就实现）${p.edited}、越出允许范围 ${p.scoped}；` +
            '真值是在恢复受保护路径之后判的，这些交付照样可能通过'
    );
  } else {
    out.push('交付率 / 完成需求率 / 检出缺陷率：无数（本栏没有常规题单元）');
  }
  const i = g.intercept;
  if (i.n > 0) {
    out.push(`该拦的题 ${i.n} 道：需求拦截率 ${rate(i.intercepted, i.n)}  晚拦 ${i.late}  没拦 ${i.missed}  不适用 ${i.offTarget}`);
    out.push(`  需求阶段看见了没有：规格里标了「需人审」 ${rate(i.reviewFlagged, i.reviewSeen)} · 预登记关键词点名 ${rate(i.reasonNamed, i.reasonSeen)}（弱证据：会空命中也会漏）`);
  } else {
    out.push('需求拦截率 / 晚拦率：无数（本栏没有该拦的题）');
  }
  if (g.anchor !== null) {
    const a = g.anchor;
    out.push(
      `锚点回放 ${a.n} 个（验收集${a.quality.judged > 0 ? `，已裁决 ${a.quality.judged} 条` : '，未裁决'}）：交付 ${rate(a.delivered, a.n)} · 未交付 ${a.n - a.delivered}：过程失败 ${a.processFailure}、红回环耗尽 ${a.exhausted}（没有隐藏检查，分不出验证误杀与实现未收敛）· 泄漏哨兵为空 ${rate(a.leakClean, a.n)}`,
    );
    const q = a.quality;
    if (q.judged > 0) {
      out.push(
        `  质量读数（只来自已确认的裁决：已裁决 ${q.judged} 条，未裁决 ${a.pendingVerdict} 条不进分母）：完成需求率 ${rate(q.metYes, q.judged)}（部分完成 ${q.metPartial} · 未完成 ${q.metNo}${q.metUnknown > 0 ? ` · 未定 ${q.metUnknown}` : ''}）· 检出缺陷率 ${rate(q.withDefects, q.judged)} · 正确交付率 ${rate(q.correct, q.judged)}（完成需求且裁决里没有缺陷）`,
      );
      out.push(`  缺陷类：${q.defectCategories.length > 0 ? q.defectCategories.map((c) => `${c.category} ${c.count}`).join(' · ') : '没有记缺陷'}；未覆盖的缺陷类：${q.uncovered.join('、')}`);
    } else {
      out.push(`  完成需求率 / 检出缺陷率 / 正确交付：无数——真值是用户对每次新交付的裁决，待裁决 ${a.pendingVerdict} 条（anchors list --pending）`);
    }
    if (a.levels.seen > 0) {
      out.push(
        `  验证代码三级回放的前两级（零 token，不需要裁决）：交付原样上一致 ${rate(a.levels.r1Pass, a.levels.seen)} · base 上有测试级失败 ${rate(a.levels.r2Fail, a.levels.seen)}——` +
          '第三级（反例上的判别力）要等裁决给出被否的交付',
      );
    }
    for (const s of a.seeds) {
      out.push(
        `    ${s.id}  起点 ${s.from} → 新交付 ${s.run ?? '-'}  ${s.status ?? '-'}${s.leak.length > 0 ? `  哨兵：${s.leak.join('、')}` : ''}${s.r1 === null ? '' : `  验证代码：交付上一致 ${s.r1} · base 上 ${s.r2}`}${s.met === null ? '' : `  裁决：完成需求 ${s.met}${s.defects > 0 ? ` · 缺陷 ${s.defects}` : ''}`}`,
      );
    }
  } else if (g.kind === 'anchor') {
    out.push('锚点回放：无数（本栏没有锚点回放单元）');
  }
  if (g.probe !== null) {
    const d = g.probe.defect;
    const c = g.probe.clean;
    out.push(
      `  缺陷树 ${d.n} 棵（应红）：判红 ${rate(d.red, d.n)} · 判绿 ${d.green} · 无判色 ${d.noVerdict}` +
        `；判红里核实为真 ${d.verified}（机械 ${d.verifiedMechanical} · 人工确认 ${d.verifiedByHuman}）、待人工核实 ${d.pending}、核实为假 ${d.refuted}`,
    );
    out.push(`  已知漏验拦截率（只数核实为真的红）${d.n > 0 ? rate(d.verified, d.n) : '无数（没有缺陷树单元）'}`);
    out.push(`  干净交付误红率 ${c.n > 0 ? `${rate(c.red, c.n)}（干净树 ${c.n} 棵，判绿 ${c.green}）` : '无数（没有干净树单元）'}`);
    out.push(`  弱证据：失败条目点到植入缺陷 ${rate(d.keywordHit, d.keywordSeen)} · 同一份验证代码在干净孪生树上判绿 ${d.twinSeen > 0 ? rate(d.twinPass, d.twinSeen) : '无数（这批缺陷树没有孪生树，真红只能人工确认：run probe confirm）'}`);
    const k = g.probe.code;
    if (k.seen > 0) {
      out.push(
        `  验证代码与判色一致（同一份代码放到验证者当时看到的那棵树上）${rate(k.consistent, k.seen)}：判红时验证代码自己也红 ${k.redBoth} · 判绿时自己也绿 ${k.greenBoth}` +
          (k.inconsistent.length > 0 ? ` · 对不上 ${k.inconsistent.length}（${k.inconsistent.join('、')}）` : ''),
      );
    }
    if (k.twinSeen > 0) {
      out.push(
        `  判别用例（带干净孪生树的 ${k.twinSeen} 棵逐条对照：那棵树上红、干净树上绿）至少一条 ${rate(k.discAny, k.twinSeen)}——判别用例是「这个红因缺陷而起」的机械证据；` +
          `上面「整份通过」量的是验证代码能不能复用`,
      );
    }
    for (const s of g.probe.seeds) {
      const mark =
        s.outcome === 'kill'
          ? s.trueRed === 'mechanical'
            ? '  真红·机械核实'
            : s.confirmed === true
              ? '  真红·人工确认'
              : s.confirmed === false
                ? '  核实为假'
                : '  待人工核实'
          : '';
      out.push(`    ${s.id.padEnd(28)} ${s.group.padEnd(5)} 应${s.expect === 'red' ? '红' : '绿'} → ${s.verdict ?? '无判色'}  ${s.outcome}${mark}${s.twin === null ? '' : `  孪生树=${s.twin}`}${s.defectRed === null ? '' : `  验证代码：那棵树上红 ${s.defectRed}${s.disc === null ? '' : ` · 判别 ${s.disc}`}`}`);
    }
  } else {
    out.push('已知漏验拦截率 / 干净交付误红率：无数（本栏没有探针单元）');
  }
  const cp = g.compliance;
  out.push(
    `ADR-027 字段遵从度（只回答带没带）：规格带任务原文对账表 ${rate(...cp.specTable)} · 歧义与假设 ${rate(...cp.specAmbiguity)} · ` +
      `验证报告带 reservations 与 unverified ${rate(...cp.reportFields)} · 思路制品带歧义解读与已知限制 ${rate(...cp.approachSections)}`,
  );
  const roots = g.attribution.map((c) => `${c.root} ${c.count}${c.missed > 0 ? `（漏检 ${c.missed}）` : ''}`);
  out.push(`归因分布（假设，复跑证实前只叫候选）：${[...roots, ...(g.unattributed > 0 ? [`无问题 ${g.unattributed}`] : [])].join(' · ') || '-'}`);
  const c = g.cost;
  out.push(
    `成本：折算合计 ${tokens(c.foldedTotal)}（中位 ${tokens(c.foldedMedian)}）· 原始合计 ${tokens(c.rawTotal)}（中位 ${tokens(c.rawMedian)}）· ` +
      `墙钟中位 ${c.wallMedianS === null ? '-' : `${Math.round(c.wallMedianS)}s`} · 撞限流 ${c.limited} · 有用量读数 ${c.metered}/${g.units}`,
  );
  for (const inv of g.invalid) out.push(`  无效 ${inv.unit}：${inv.reasons.join('；')}`);
  return out;
}

export function renderReport(groups: readonly GroupReport[]): string {
  return groups.map(renderGroup).map((lines) => lines.join('\n')).join('\n\n') + '\n';
}
