/**
 * 节点代理协议行构造（docs/node-protocol.md §3）与 ACP 事件映射（ADR-040）。
 * 与 packages/codex-node-runner/src/protocol.ts 同形：零决策、只报物理事实。
 */

export const PROTO_VERSION = 1;

export interface UsageTokens {
  uncachedInputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type ProtocolLine =
  | { proto?: number; type: 'hello'; impl: string }
  | { type: 'turn'; n: number; reason: string | undefined; error?: string }
  | { type: 'usage'; turn: number; tokens: UsageTokens }
  | { type: 'tool'; name: string; summary: string };

export function helloLine(impl: string): ProtocolLine {
  return { proto: PROTO_VERSION, type: 'hello', impl };
}

export function turnLine(n: number, reason: string | undefined, error?: string): ProtocolLine {
  return { type: 'turn', n, reason, ...(error !== undefined ? { error } : {}) };
}

export function clipError(text: string): string | undefined {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length === 0 ? undefined : s.length > 240 ? `${s.slice(0, 240)}…` : s;
}

export function usageLine(turn: number, tokens: UsageTokens): ProtocolLine {
  return { type: 'usage', turn, tokens };
}

export function toolSummary(args: unknown): string {
  let s: string;
  try {
    s = typeof args === 'string' ? args : JSON.stringify(args) ?? '';
  } catch {
    return '';
  }
  return s.length > 100 ? `${s.slice(0, 100)}…` : s;
}

function finiteNonNeg(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

/**
 * Antigravity / ACP usage → 协议四桶：
 * 实测 agy 1.6.4（多步回合 _meta.antigravity.turnUsage 与 session/prompt.usage）确认：
 * - inputTokens / input_tokens 均为未命中输入（与 cachedReadTokens / cache_read_tokens 互斥，单调递增），
 * - outputTokens / output_tokens 已包含 thoughtTokens / thinking_tokens。
 * 没有任何有效数字字段时返回 null（不发射虚假全零读数）。
 */
export function agyUsageToTokens(raw: unknown): UsageTokens | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const explicitUncached = finiteNonNeg(r['uncachedInputTokens']);
  const snakeInput = finiteNonNeg(r['input_tokens']);
  const camelInput = finiteNonNeg(r['inputTokens']);
  const output = finiteNonNeg(r['outputTokens']) ?? finiteNonNeg(r['output_tokens']);
  const cacheRead =
    finiteNonNeg(r['cachedReadTokens']) ??
    finiteNonNeg(r['cacheReadTokens']) ??
    finiteNonNeg(r['cache_read_tokens']) ??
    finiteNonNeg(r['cachedInputTokens']) ??
    finiteNonNeg(r['cached_input_tokens']);
  const cacheWrite =
    finiteNonNeg(r['cachedWriteTokens']) ??
    finiteNonNeg(r['cacheWriteTokens']) ??
    finiteNonNeg(r['cache_write_tokens']) ??
    finiteNonNeg(r['cacheWriteInputTokens']);

  if (
    explicitUncached === null &&
    snakeInput === null &&
    camelInput === null &&
    output === null &&
    cacheRead === null &&
    cacheWrite === null
  ) {
    return null;
  }

  const cr = cacheRead ?? 0;
  const uncached = explicitUncached ?? snakeInput ?? camelInput ?? 0;

  return {
    uncachedInputTokens: uncached,
    outputTokens: output ?? 0,
    cacheReadTokens: cr,
    cacheWriteTokens: cacheWrite ?? 0,
  };
}

/**
 * ACP stopReason + 可选错误文本 → 协议 reason（词表对齐 dsh/codex）：
 * - 鉴权、限流、配额类文本严格归 error（不误判 max-tokens）；
 * - stopReason=max_tokens 或明确的上下文/输出 token 上限文本归 max-tokens（触发 budget-exhausted）。
 */
export function agyStopReasonToTurnReason(
  stopReason: unknown,
  errorMessage?: unknown,
): string | undefined {
  if (stopReason === 'end_turn' || stopReason === 'completed' || stopReason === 'SUCCESS') return undefined;
  if (
    stopReason === 'cancelled' ||
    stopReason === 'canceled' ||
    stopReason === 'interrupted' ||
    stopReason === 'CANCELED' ||
    stopReason === 'INTERRUPTED'
  ) {
    return 'interrupted';
  }
  if (stopReason === 'max_tokens') return 'max-tokens';
  const msg = typeof errorMessage === 'string' ? errorMessage : '';
  if (
    /\b401\b|unauthori[sz]ed|authentication required|not authenticated|invalid token|token (?:has )?expired|re-?login|\blog ?in\b|rate.?limit|usage limit|plan limit|quota|too many requests/i.test(
      msg,
    )
  ) {
    return 'error';
  }
  if (
    /token limit|max(?:imum)?[ _]?(?:output[ _]|completion[ _])?tokens?|context (?:window|length)|maximum context|too long|exceeds?\b.{0,24}\btokens?\b/i.test(
      msg,
    )
  ) {
    return 'max-tokens';
  }
  return 'error';
}

/** ACP session/update → 协议 tool 行（仅在首次 tool_call 发射；非工具条目返回 null） */
export function agySessionUpdateToTool(update: unknown): { name: string; summary: string } | null {
  if (typeof update !== 'object' || update === null) return null;
  const u = update as Record<string, unknown>;
  if (u['sessionUpdate'] !== 'tool_call') return null;
  const kind = typeof u['kind'] === 'string' && u['kind'].trim().length > 0 ? u['kind'].trim() : undefined;
  const title = typeof u['title'] === 'string' && u['title'].trim().length > 0 ? u['title'].trim() : undefined;
  const name = kind ?? title ?? 'tool';
  const rawInput = u['rawInput'] ?? u['locations'] ?? title ?? '';
  return { name, summary: toolSummary(rawInput) };
}

/** ACP session/update → 协议 usage（支持 agy 1.6.4 实测的 _meta.antigravity.turnUsage 及标准 usage/tokenUsage） */
export function agySessionUpdateToUsage(update: unknown): UsageTokens | null {
  if (typeof update !== 'object' || update === null) return null;
  const u = update as Record<string, unknown>;
  const meta = typeof u['_meta'] === 'object' && u['_meta'] !== null ? (u['_meta'] as Record<string, unknown>) : null;
  const agyMeta =
    meta !== null && typeof meta['antigravity'] === 'object' && meta['antigravity'] !== null
      ? (meta['antigravity'] as Record<string, unknown>)
      : null;
  if (agyMeta?.['turnUsage'] !== undefined) {
    const parsed = agyUsageToTokens(agyMeta['turnUsage']);
    if (parsed !== null) return parsed;
  }
  if (u['sessionUpdate'] === 'usage_update') {
    return agyUsageToTokens(u['usage'] ?? u['tokenUsage'] ?? u);
  }
  if (u['usage'] !== undefined) return agyUsageToTokens(u['usage']);
  if (u['tokenUsage'] !== undefined) return agyUsageToTokens(u['tokenUsage']);
  return null;
}

/**
 * ACP session/request_permission 自动受理：无交互节点优先选 allow_always → allow_once → 含 allow 的项，
 * 避免宿主因权限弹窗挂死；无合法选项时诚实返回 cancelled。
 */
export function selectPermissionOutcome(params: unknown): {
  outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' };
} {
  const options =
    typeof params === 'object' && params !== null && Array.isArray((params as Record<string, unknown>)['options'])
      ? ((params as Record<string, unknown>)['options'] as unknown[])
      : [];
  const valid: { optionId: string; kind: string }[] = [];
  for (const item of options) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    if (typeof o['optionId'] === 'string' && o['optionId'].length > 0) {
      valid.push({ optionId: o['optionId'], kind: typeof o['kind'] === 'string' ? o['kind'] : '' });
    }
  }
  const picked =
    valid.find((o) => o.kind === 'allow_always') ??
    valid.find((o) => o.kind === 'allow_once') ??
    valid.find((o) => o.kind.startsWith('allow')) ??
    valid.find((o) => o.kind === '');
  if (picked === undefined) return { outcome: { outcome: 'cancelled' } };
  return { outcome: { outcome: 'selected', optionId: picked.optionId } };
}
