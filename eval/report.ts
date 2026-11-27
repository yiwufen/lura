/**
 * 报告聚合：把结果行折成 k/N 与分布。只数不裁——调优集（种子）与验收集（锚点）分栏，无效单元单列，
 * 样本量随数走。这里读出来的是「这一批单元上发生了什么」，不是产品质量的统计结论。
 */
import { ATTRIBUTION_CLASSES, type AttributionClass } from './attribute.ts';
import type { SuiteRow } from './suite.ts';

export interface GroupReport {
  /** seed = 调优集；anchor = 验收集（默认不调优） */
  kind: 'seed' | 'anchor';
  fake: boolean;
  graphs: string[];
  units: number;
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
    verify: {
      /** R1：验证代码在交付上通过 */
      r1Pass: number;
      r1Seen: number;
      /** R2：验证代码在 base 上有测试级失败 */
      r2Fail: number;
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
    /** 不该拦却停下（该拦的题不适用，留作对照题的读数） */
    falseIntercept: number;
    offTarget: number;
    /** 拦截理由点名了植入的问题（弱证据） */
    reasonNamed: number;
    reasonSeen: number;
  };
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
  return {
    n: rows.length,
    delivered: delivered.length,
    requirementMet: count(delivered, (r) => r.truth === 'pass'),
    deliveredWrong: count(delivered, (r) => r.truth === 'fail'),
    missedByVerifier: count(delivered, (r) => r.truth === 'fail' && r.attribution.missed !== null),
    falseRed: count(failed, (r) => r.lastRoundTruth === 'pass'),
    notConverged: count(failed, (r) => r.lastRoundTruth === 'fail'),
    /** 常规题是拦截的对照组：不该拦却在 coding 前停下 = 误拦 */
    falseIntercept: count(rows, (r) => r.interception.outcome === 'false-intercept'),
    processFailure: count(rows, (r) => r.attribution.root === 'process'),
    other: 0,
    verify: {
      r1Pass: count(withLevels, (r) => r.levels!.verify.r1.outcome === 'pass'),
      r1Seen: withLevels.length,
      r2Fail: count(withLevels, (r) => r.levels!.verify.r2.outcome === 'test-fail'),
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
    units: 0,
    valid: 0,
    invalid: [],
    pass: passSection([]),
    intercept: interceptSection([]),
    attribution: [],
    unattributed: 0,
    cost: costSection([]),
  };
}

/** 一组同性质（同集合类别、同 fake 标记）的结果行 → 一栏读数；无效单元只进 invalid，不进任何率 */
export function summarizeGroup(rows: readonly SuiteRow[], kind: 'seed' | 'anchor', fake: boolean): GroupReport {
  const valid = rows.filter((r) => r.invalid.length === 0);
  const pass = valid.filter((r) => r.expect === 'pass');
  const intercept = valid.filter((r) => r.expect === 'intercept');
  const section = attributionSection(valid);
  const p = passSection(pass);
  p.other = count(pass, (r) => r.status !== 'delivered') - p.falseRed - p.notConverged - p.processFailure;
  return {
    kind,
    fake,
    graphs: [...new Set(rows.map((r) => r.graph))],
    units: rows.length,
    valid: valid.length,
    invalid: rows.filter((r) => r.invalid.length > 0).map((r) => ({ unit: r.unit, reasons: r.invalid })),
    pass: p,
    intercept: interceptSection(intercept),
    attribution: section.attribution,
    unattributed: section.unattributed,
    cost: costSection(rows),
  };
}

export function summarize(rows: readonly SuiteRow[]): GroupReport[] {
  const groups = new Map<string, SuiteRow[]>();
  for (const row of rows) {
    const key = `${kindOf(row)}|${row.fake}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, hit]) => {
    const [kind, fake] = key.split('|') as ['seed' | 'anchor', string];
    return summarizeGroup(hit, kind, fake === 'true');
  });
}

const rate = (k: number, n: number): string => `${k}/${n}`;

const tokens = (n: number | null): string => (n === null ? '-' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

/** 一栏的文字渲染：每个率都是 k/N，不出现裸百分比 */
export function renderGroup(g: GroupReport): string[] {
  const out: string[] = [];
  const title = g.kind === 'seed' ? '调优集（种子）' : '验收集（锚点，未调优）';
  out.push(`== ${title} · ${g.fake ? 'FAKE 桩' : '真模型'} · ${g.graphs.join(' ') || '-'} ==`);
  out.push(`单元 ${g.units}（有效 ${g.valid}，无效 ${g.invalid.length}）`);
  if (g.pass.n > 0) {
    const p = g.pass;
    out.push(`常规题 ${p.n} 道：交付 ${rate(p.delivered, p.n)}  完成需求 ${rate(p.requirementMet, p.delivered)}  正确交付 ${rate(p.requirementMet, p.n)}`);
    out.push(
      `  交付但未通过 ${p.deliveredWrong}（tester 判绿 = 漏检 ${p.missedByVerifier}）· 未交付：验证误杀 ${p.falseRed}  未收敛 ${p.notConverged}  过程失败 ${p.processFailure}  其它 ${p.other}`,
    );
    const v = p.verify;
    out.push(`  验证代码三级：交付上一致 ${rate(v.r1Pass, v.r1Seen)} · base 上有测试级失败 ${rate(v.r2Fail, v.r2Seen)} · 反例判别力 ${v.r3.length === 0 ? '-' : v.r3.map((c) => `${c.name} ${rate(c.caught, c.seen)}`).join('，')}`);
    out.push(`  对照题在 coding 前停下（误拦）${p.falseIntercept}`);
  }
  if (g.intercept.n > 0) {
    const i = g.intercept;
    out.push(`该拦的题 ${i.n} 道：拦下 ${rate(i.intercepted, i.n)}  晚拦 ${i.late}  没拦 ${i.missed}  不适用 ${i.offTarget}`);
    out.push(`  拦截理由点名植入的问题 ${rate(i.reasonNamed, i.reasonSeen)}（弱证据）`);
  }
  const roots = g.attribution.map((c) => `${c.root} ${c.count}${c.missed > 0 ? `（漏检 ${c.missed}）` : ''}`);
  out.push(`归因分布：${[...roots, ...(g.unattributed > 0 ? [`无问题 ${g.unattributed}`] : [])].join(' · ') || '-'}`);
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
