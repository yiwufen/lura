/**
 * 节点代理协议行构造（docs/node-protocol.md §3）——纯函数，与 packages/node-plugin/src/protocol.ts 同形。
 * reason/tokens 原样透传（协议公理 1：词汇物理化；语义映射是消费方 adapter 的事）。
 * Codex → 协议的映射也收在本文件：tokenUsage 四桶换算、终态 reason、ThreadItem → tool。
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
  | { type: 'turn'; n: number; reason: string | undefined }
  | { type: 'usage'; turn: number; tokens: UsageTokens }
  | { type: 'tool'; name: string; summary: string };

export function helloLine(impl: string): ProtocolLine {
  return { proto: PROTO_VERSION, type: 'hello', impl };
}

export function turnLine(n: number, reason: string | undefined): ProtocolLine {
  return { type: 'turn', n, reason };
}

export function usageLine(turn: number, tokens: UsageTokens): ProtocolLine {
  return { type: 'usage', turn, tokens };
}

/** 摘要截断：协议永不内联制品内容，工具参数只留动作描述 */
export function toolSummary(args: unknown): string {
  let s: string;
  try {
    s = typeof args === 'string' ? args : JSON.stringify(args) ?? '';
  } catch {
    return '';
  }
  return s.length > 100 ? `${s.slice(0, 100)}…` : s;
}

/** Codex tokenUsage.total → 协议四桶（未命中输入 = 输入总量 − 缓存读） */
export function codexUsageToTokens(total: {
  inputTokens?: unknown;
  cachedInputTokens?: unknown;
  outputTokens?: unknown;
  cacheWriteInputTokens?: unknown;
} | null | undefined): UsageTokens {
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const input = num(total?.inputTokens);
  const cached = num(total?.cachedInputTokens);
  return {
    uncachedInputTokens: Math.max(0, input - cached),
    outputTokens: num(total?.outputTokens),
    cacheReadTokens: cached,
    cacheWriteTokens: num(total?.cacheWriteInputTokens),
  };
}

/** Codex 终态 → 协议 reason（dsh 词汇对齐；max-tokens 触发 supervisor 的 budget-exhausted 归因） */
export function codexTurnReason(
  status: unknown,
  error: { message?: unknown } | null | undefined,
): string | undefined {
  if (status === 'completed') return undefined;
  if (status === 'interrupted') return 'interrupted';
  if (status === 'failed') {
    const msg = typeof error?.message === 'string' ? error.message : '';
    // 账号侧限额（rate limit / usage limit / quota）不是节点 token 预算语义——归 error
    if (/rate.?limit|usage limit|quota|too many requests/i.test(msg)) return 'error';
    return /token|context window|context length|maximum context|too long|limit/i.test(msg) ? 'max-tokens' : 'error';
  }
  return 'error';
}

/** Codex ThreadItem → 协议 tool 行（非工具型条目 = null；参数只留摘要） */
export function codexItemToTool(item: { type?: unknown } & Record<string, unknown>): { name: string; summary: string } | null {
  switch (item.type) {
    case 'commandExecution':
      return { name: 'command', summary: toolSummary(item['command']) };
    case 'fileChange': {
      const changes = Array.isArray(item['changes']) ? item['changes'] : [];
      const paths = changes
        .map((c) => (typeof c === 'object' && c !== null ? (c as { path?: unknown }).path : undefined))
        .filter((p): p is string => typeof p === 'string');
      return { name: 'file-change', summary: toolSummary(paths) };
    }
    case 'mcpToolCall':
      return {
        name: `mcp:${String(item['server'] ?? '')}/${String(item['tool'] ?? '')}`,
        summary: toolSummary(item['arguments']),
      };
    case 'dynamicToolCall':
      return { name: `dynamic:${String(item['tool'] ?? '')}`, summary: toolSummary(item['arguments']) };
    case 'webSearch':
      return { name: 'web-search', summary: toolSummary(item['query'] ?? '') };
    case 'imageView':
      return { name: 'image-view', summary: toolSummary(item['path'] ?? '') };
    default:
      return null;
  }
}
