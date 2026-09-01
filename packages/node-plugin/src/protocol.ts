/**
 * 节点代理协议行构造（docs/node-protocol.md §3）——纯函数。
 * reason/tokens 原样透传（协议公理 1：词汇物理化；语义映射是消费方 adapter 的事）。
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
