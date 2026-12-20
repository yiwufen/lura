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
  | { type: 'turn'; n: number; reason: string | undefined; error?: string }
  | { type: 'usage'; turn: number; tokens: UsageTokens }
  | { type: 'tool'; name: string; summary: string };

export function helloLine(impl: string): ProtocolLine {
  return { proto: PROTO_VERSION, type: 'hello', impl };
}

/** error = 宿主给出的错误文本（单行截断），只在失败终态携带；消费方只用于归因呈现 */
export function turnLine(n: number, reason: string | undefined, error?: string): ProtocolLine {
  return { type: 'turn', n, reason, ...(error !== undefined ? { error } : {}) };
}

/** 错误文本收口：折叠空白、单行、240 字截断（事件行与报告都要能放下） */
export function clipError(text: string): string | undefined {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length === 0 ? undefined : s.length > 240 ? `${s.slice(0, 240)}…` : s;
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
    // 鉴权与账号侧（401 / token 过期 / 登录态 / rate limit / usage limit / plan limit / quota）不是节点 token 预算语义——归 error
    if (/\b401\b|unauthori[sz]ed|invalid token|token (?:has )?expired|re-?login|\blog ?in\b|rate.?limit|usage limit|plan limit|quota|too many requests/i.test(msg)) {
      return 'error';
    }
    // 只有模型自身的输出 / 上下文上限才是 max-tokens（触发 supervisor 的 budget-exhausted 归因）
    return /token limit|max(?:imum)?[ _]?(?:output[ _]|completion[ _])?tokens?|context (?:window|length)|maximum context|too long|exceeds?\b.{0,24}\btokens?\b/i.test(
      msg,
    )
      ? 'max-tokens'
      : 'error';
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
    case 'collabAgentToolCall':
      return { name: `collab:${String(item['tool'] ?? '')}`, summary: toolSummary(item['prompt'] ?? item['receiverThreadIds'] ?? '') };
    case 'imageGeneration':
      return { name: 'image-generation', summary: toolSummary(item['revisedPrompt'] ?? item['savedPath'] ?? '') };
    case 'sleep':
      return { name: 'sleep', summary: toolSummary(item['durationMs'] ?? '') };
    default:
      return null;
  }
}
