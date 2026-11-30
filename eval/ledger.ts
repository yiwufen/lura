/**
 * 日限台账与服务端限流熔断（ADR-028 决策 9，roadmap D-22）。
 *
 * 每日 ≤1 亿 token，按 ADR-017 折算口径计、按本机日历日计；原始口径并列记录。
 * 台账是追加式日志，当日已花与熔断状态都由它推导。真跑发起前先过 admit——
 * 「已花 + 该单元预估」超限即拒绝发起；进行中的单元不强杀。
 */
import { bill, type UsageRaw } from './reader.ts';

export const DAILY_CAP_TOKENS = 100_000_000;

/** 无同集历史时的先验：真实使用里 code-loop 的折算成本中位（实录 §8.93-3）——M31 单例 160.5k 只有它的三分之一，偏乐观 */
export const PRIOR_FOLDED = 485_000;
/** 原始口径约为折算的 7 倍（同一批读数）。用户没确认 1 亿按哪种口径：两种都查，按更严的拦 */
export const RAW_PER_FOLDED = 7;

export interface LedgerRow {
  unit: string;
  /** 本机日历日 YYYY-MM-DD */
  day: string;
  at: string;
  set: string;
  /** 折算口径；黑盒单元没有用量读数时为 null */
  folded: number | null;
  raw: number | null;
  /** 该单元是否因服务端限流类原因失败（429 / 1310） */
  limited: boolean;
}

export function localDay(at: Date = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

export const rawTotal = (raw: UsageRaw | null | undefined): number | null =>
  raw ? raw.uncachedInputTokens + raw.outputTokens + raw.cacheWriteTokens + raw.cacheReadTokens : null;

export const foldedOf = (raw: UsageRaw): number => bill(raw);

/** 同集近期折算用量的中位数；黑盒单元没有读数——按同集的估计值记账，不按零记 */
export function estimateFor(rows: readonly LedgerRow[], set: string): number {
  const known = rows.filter((r) => r.set === set && r.folded !== null).map((r) => r.folded!);
  if (known.length === 0) return PRIOR_FOLDED;
  return [...known].sort((a, b) => a - b)[Math.floor((known.length - 1) / 2)] ?? PRIOR_FOLDED;
}

export function spentOn(rows: readonly LedgerRow[], day: string, set: string): number {
  return rows.filter((r) => r.day === day).reduce((sum, r) => sum + (r.folded ?? estimateFor(rows, r.set)), 0);
}

const median = (nums: readonly number[]): number => [...nums].sort((a, b) => a - b)[Math.floor((nums.length - 1) / 2)] ?? 0;

/** 原始口径的账：没有原始读数的行按折算 × 7 折；observed = 台账里有原始读数的行数（为 0 时无从查原始口径） */
function rawFigures(rows: readonly LedgerRow[], day: string, set: string): { spentRaw: number; estimateRaw: number; observed: number } {
  const inFolded = (r: LedgerRow): number => r.folded ?? estimateFor(rows, r.set);
  const setKnown = rows.filter((r) => r.set === set && r.raw !== null).map((r) => r.raw!);
  return {
    spentRaw: rows.filter((r) => r.day === day).reduce((sum, r) => sum + (r.raw ?? inFolded(r) * RAW_PER_FOLDED), 0),
    estimateRaw: setKnown.length === 0 ? estimateFor(rows, set) * RAW_PER_FOLDED : median(setKnown),
    observed: rows.filter((r) => r.raw !== null).length,
  };
}

export interface Admission {
  ok: boolean;
  /** 折算口径的已花与预估（只记录） */
  spent: number;
  estimate: number;
  /** 日限下还剩多少（原始口径——日限按它计） */
  remaining: number;
  /** 原始口径的已花与预估 */
  spentRaw: number;
  estimateRaw: number;
  reason: string | null;
}

/** 准入：原始口径下「已花 + 预估」不超日限，且熔断未触发（ignoreBreaker = 显式续跑标记：熔断后只放行一个单元探路）；折算口径只记录 */
export function admit(
  rows: readonly LedgerRow[],
  opts: { set: string; cap?: number; day?: string; consecutiveLimited?: number; ignoreBreaker?: boolean },
): Admission {
  const cap = opts.cap ?? DAILY_CAP_TOKENS;
  const day = opts.day ?? localDay();
  const spent = spentOn(rows, day, opts.set);
  const estimate = estimateFor(rows, opts.set);
  const raw = rawFigures(rows, day, opts.set);
  const spentRaw = raw.spentRaw;
  const estimateRaw = raw.estimateRaw;
  // 日限按原始口径计（全部原样相加；ADR-028 决策 9，用户 2026-11-30 裁定）：没有原始读数的行按折算 × 7 估
  const remaining = cap - spentRaw;
  const base: Admission = { ok: false, spent, estimate, remaining, spentRaw, estimateRaw, reason: null };
  if (remaining <= 0) return { ...base, reason: `今日日限已用尽：已花 ${Math.round(spentRaw)} / ${cap}（原始口径）` };
  if (spentRaw + estimateRaw > cap) {
    return { ...base, reason: `发起后会超日限：已花 ${Math.round(spentRaw)} + 预估 ${Math.round(estimateRaw)} > ${cap}（原始口径）` };
  }
  // 台账里一条原始读数都没有时，原始口径的账全是估的：折算口径的硬账也查一遍，免得估低了
  if (raw.observed === 0 && spent + estimate > cap) {
    return { ...base, reason: `发起后会超日限：已花 ${Math.round(spent)} + 预估 ${estimate} > ${cap}（折算口径——台账里还没有原始读数）` };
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
