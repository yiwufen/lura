/**
 * 日限台账与服务端限流熔断（ADR-028 决策 9，roadmap D-22）。
 *
 * 每日 ≤1 亿 token，按四桶原样相加计（ADR-017 修订一）、按本机日历日计。
 * 台账是追加式日志，当日已花与熔断状态都由它推导。真跑发起前先过 admit——
 * 「已花 + 该单元预估」超限即拒绝发起；进行中的单元不强杀。
 */
export const DAILY_CAP_TOKENS = 100_000_000;

/** 无同集历史时的先验：真实使用里 code-loop 的四桶原样和成本中位——M31 单例 879.6k 的三倍，偏乐观 */
export const PRIOR_TOTAL = 2_600_000;

export interface LedgerRow {
  unit: string;
  /** 本机日历日 YYYY-MM-DD */
  day: string;
  at: string;
  set: string;
  /** 四桶原样和；黑盒单元没有用量读数时为 null */
  total: number | null;
  /** 该单元是否因服务端限流类原因失败（429 / 1310） */
  limited: boolean;
}

/** 修订一之前的台账行记 {folded, raw}：raw 就是四桶原样和，与 total 同义（两版里没有读数的黑盒单元都是 null） */
export type LegacyLedgerRow = Omit<LedgerRow, 'total'> & { folded: number | null; raw: number | null };
export const normalizeLedgerRow = (row: LedgerRow | LegacyLedgerRow): LedgerRow =>
  'total' in row ? row : { unit: row.unit, day: row.day, at: row.at, set: row.set, total: row.raw, limited: row.limited };

export function localDay(at: Date = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** 同集近期四桶原样和的中位数；黑盒单元没有读数——按同集的估计值记账，不按零记 */
export function estimateFor(rows: readonly LedgerRow[], set: string): number {
  const known = rows.filter((r) => r.set === set && typeof r.total === 'number').map((r) => r.total!);
  if (known.length === 0) return PRIOR_TOTAL;
  return [...known].sort((a, b) => a - b)[Math.floor((known.length - 1) / 2)] ?? PRIOR_TOTAL;
}

export function spentOn(rows: readonly LedgerRow[], day: string, set: string): number {
  return rows.filter((r) => r.day === day).reduce((sum, r) => sum + (typeof r.total === 'number' ? r.total : estimateFor(rows, r.set)), 0);
}

const median = (nums: readonly number[]): number => [...nums].sort((a, b) => a - b)[Math.floor((nums.length - 1) / 2)] ?? 0;

export interface Admission {
  ok: boolean;
  /** 已花与预估（四桶原样和） */
  spent: number;
  estimate: number;
  /** 日限下还剩多少 */
  remaining: number;
  reason: string | null;
}

/** 准入：「已花 + 预估」不超日限，且熔断未触发（ignoreBreaker = 显式续跑标记：熔断后只放行一个单元探路） */
export function admit(
  rows: readonly LedgerRow[],
  opts: { set: string; cap?: number; day?: string; consecutiveLimited?: number; ignoreBreaker?: boolean },
): Admission {
  const cap = opts.cap ?? DAILY_CAP_TOKENS;
  const day = opts.day ?? localDay();
  const spent = spentOn(rows, day, opts.set);
  const estimate = estimateFor(rows, opts.set);
  // 日限按四桶原样和计（ADR-028 决策 9；ADR-017 修订一后与成本读数同口径）
  const remaining = cap - spent;
  const base: Admission = { ok: false, spent, estimate, remaining, reason: null };
  if (remaining <= 0) return { ...base, reason: `今日日限已用尽：已花 ${Math.round(spent)} / ${cap}` };
  if (spent + estimate > cap) {
    return { ...base, reason: `发起后会超日限：已花 ${Math.round(spent)} + 预估 ${Math.round(estimate)} > ${cap}` };
  }
  const tripped = consecutiveLimited(rows, day) >= (opts.consecutiveLimited ?? 3);
  if (tripped && opts.ignoreBreaker !== true) {
    return { ...base, reason: `服务端限流熔断：当日已有连续 ${tripped} 个单元因 429 / 1310 失败——这是环境事件，暂停发起` };
  }
  return { ...base, ok: true };
}

/** 当日末尾连续因限流失败的单元数 */
export function consecutiveLimited(rows: readonly LedgerRow[], day: string): number {
  let n = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.day !== day) continue;
    if (!r.limited) break;
    n += 1;
  }
  return n;
}

/**
 * 服务端限流的签名（M37 实测：429 速率限制、1310「每周 / 每月使用上限」）。两个来源两种严法：
 * - CLI 输出与退出原因是给人看的文本：裸数字必须带上下文（用量、提交号里的 429 / 1310 不算）；
 * - 会话档是结构化事件：只认错误事件的字段。工具描述与重试策略枚举里到处是 RATE_LIMIT / rate limit 字样，
 *   文件内容里还可能读到「使用上限」四个字——按字面扫会把每个成功会话都判成撞限流（M37 的 26 份会话档实测：宽松 16 份命中，其中 6 份是误报）。
 */
export const LIMITED_SOURCE = String.raw`\bHTTP[ /]?429\b|\b429 Too Many\b|rate.?limit|使用上限|too many requests|\\?"code\\?"\s*:\s*\\?"?1310\b|\bcode 1310\b`;
// 错误事件里嵌套的 JSON 是转义过的（\"code\":\"1310\"），引号前可有反斜杠
export const SESSION_LIMITED_SOURCE = String.raw`\\?"code\\?"\s*:\s*\\?"?(?:RATE_LIMIT|1310)\b|\\*"message\\*":\\*"429: |\\*"message\\*":\\*"[^"\n]{0,60}Too Many Requests`;
const LIMITED_RE = new RegExp(LIMITED_SOURCE, 'i');

export const looksLimited = (text: string): boolean => LIMITED_RE.test(text);
