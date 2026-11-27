/**
 * 日限台账与服务端限流熔断（ADR-028 决策 9，roadmap D-22）。
 *
 * 每日 ≤1 亿 token，按 ADR-017 折算口径计、按本机日历日计；原始口径并列记录。
 * 台账是追加式日志，当日已花与熔断状态都由它推导。真跑发起前先过 admit——
 * 「已花 + 该单元预估」超限即拒绝发起；进行中的单元不强杀。
 */
import { bill, type UsageRaw } from './reader.ts';

export const DAILY_CAP_TOKENS = 100_000_000;

/** 无同集历史时的先验：M31 单例的折算用量（implementation §8.77） */
export const PRIOR_FOLDED = 160_513;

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

export function rawOn(rows: readonly LedgerRow[], day: string): number {
  return rows.filter((r) => r.day === day).reduce((sum, r) => sum + (r.raw ?? 0), 0);
}

export interface Admission {
  ok: boolean;
  spent: number;
  estimate: number;
  remaining: number;
  reason: string | null;
}

/** 准入：已花 + 预估 ≤ 日限，且熔断未触发 */
export function admit(rows: readonly LedgerRow[], opts: { set: string; cap?: number; day?: string; consecutiveLimited?: number }): Admission {
  const cap = opts.cap ?? DAILY_CAP_TOKENS;
  const day = opts.day ?? localDay();
  const spent = spentOn(rows, day, opts.set);
  const estimate = estimateFor(rows, opts.set);
  const remaining = cap - spent;
  const base: Admission = { ok: false, spent, estimate, remaining, reason: null };
  if (remaining <= 0) return { ...base, reason: `今日日限已用尽：已花 ${Math.round(spent)} / ${cap}（折算口径）` };
  if (spent + estimate > cap) return { ...base, reason: `发起后会超日限：已花 ${Math.round(spent)} + 预估 ${estimate} > ${cap}` };
  const tripped = consecutiveLimited(rows, day) >= (opts.consecutiveLimited ?? 3);
  if (tripped) return { ...base, reason: `服务端限流熔断：当日已有连续 ${tripped} 个单元因 429 / 1310 失败——这是环境事件，暂停发起` };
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

/** 服务端限流的签名：M37 实测的 429（速率限制）与 1310（「每周 / 每月使用上限」） */
const LIMITED_RE = /\b429\b|\b1310\b|rate.?limit|使用上限|too many requests/i;

export const looksLimited = (text: string): boolean => LIMITED_RE.test(text);
