/**
 * 节点代理协议消费侧——唯一翻译点（docs/node-protocol.md §5）。
 * 协议 NDJSON → orchestra 内部事件与归因事实的映射全部收敛在此；
 * 内部 events schema 演进永不牵动协议，协议解析失败只降级经济性与归因（黑盒兜底）。
 * 轮询 stat 增量读（WSL 的 fs.watch 不可靠）；尾部半行不消费，折叠以最后完整行为权威。
 */
import { readFileSync } from 'node:fs';
import type { Event } from '../events/types.ts';
import { CACHE_READ_WEIGHT, budgetTokens } from './budget.ts';

export interface NodeProtocolLine {
  t?: string;
  proto?: number;
  type?: string;
  impl?: string;
  dsh?: string;
  n?: number;
  reason?: string;
  /** 失败终态的宿主错误文本（协议 turn.error，可选） */
  error?: string;
  turn?: number;
  tokens?: Record<string, number>;
}

/** 尾部折叠产物：handleExit 归因的输入（黑盒观察永远兜底，facts 只做细化） */
export interface TailFacts {
  sawHello: boolean;
  impl: string | null;
  lastTurn: { n: number; reason: string | undefined; error?: string } | null;
}

/** 容错解析：坏行丢弃、未知 type 忽略（协议公理 4：消费宽容） */
export function parseProtocolLines(text: string): NodeProtocolLine[] {
  const out: NodeProtocolLine[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    try {
      const obj = JSON.parse(raw) as NodeProtocolLine;
      if (typeof obj.type === 'string') out.push(obj);
    } catch {
      // 截断/损坏行：丢弃
    }
  }
  return out;
}

export function foldFacts(lines: readonly NodeProtocolLine[]): TailFacts {
  const facts: TailFacts = { sawHello: false, impl: null, lastTurn: null };
  for (const l of lines) {
    if (l.type === 'hello') {
      facts.sawHello = true;
      if (typeof l.impl === 'string') facts.impl = l.impl;
    } else if (l.type === 'turn') {
      const error = typeof l.error === 'string' ? l.error.trim() : '';
      facts.lastTurn = { n: typeof l.n === 'number' ? l.n : 0, reason: l.reason, ...(error !== '' ? { error } : {}) };
    }
  }
  return facts;
}

/** 归因文案里的插件终态：reason 词 + 可选宿主错误文本（协议 turn.error，生产方已截断） */
export function pluginTurnText(facts: TailFacts): string {
  const reason = facts.lastTurn?.reason ?? '-';
  return facts.lastTurn?.error !== undefined ? `reason=${reason}：${facts.lastTurn.error}` : `reason=${reason}`;
}

/** 协议行 → 内部事件；turn/tool 行不落日志（归因/观测缓存即可，克制事件量） */
export function translateLine(inst: string, line: NodeProtocolLine): Event | null {
  if (line.type === 'hello') {
    return { type: 'node_hello', inst, proto: typeof line.proto === 'number' ? line.proto : 0, impl: line.impl ?? '', dsh: line.dsh };
  }
  if (line.type === 'usage' && line.tokens) {
    return { type: 'node_usage', inst, turn: typeof line.turn === 'number' ? line.turn : 0, tokens: line.tokens };
  }
  return null;
}

/**
 * 增量 tail：字节 offset 记忆，只消费到最后一个完整行。
 * start() 后周期轮询并把翻译出的事件交给回调（EventLog.append）；
 * facts() 供 handleExit 终读归因。
 */
export class NodeEventTail {
  private offset = 0;
  private lines: NodeProtocolLine[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly file: string;
  private readonly inst: string;

  constructor(file: string, inst: string) {
    this.file = file;
    this.inst = inst;
  }

  /** 读一次增量，返回新增协议行；文件不存在/无新内容返回空 */
  poll(): NodeProtocolLine[] {
    let buf: Buffer;
    try {
      buf = readFileSync(this.file);
    } catch {
      return [];
    }
    if (buf.length <= this.offset) return [];
    const chunk = buf.subarray(this.offset);
    const lastNl = chunk.lastIndexOf(0x0a);
    if (lastNl === -1) return [];
    this.offset += lastNl + 1;
    const fresh = parseProtocolLines(chunk.subarray(0, lastNl).toString('utf8'));
    this.lines.push(...fresh);
    return fresh;
  }

  start(onEvents: (events: Event[]) => void, intervalMs = 200): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const fresh = this.poll();
      const events = fresh
        .map((l) => translateLine(this.inst, l))
        .filter((e): e is Event => e !== null);
      if (events.length > 0) onEvents(events);
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 停轮询后的终读：剩余增量补翻译落事件（短命节点可能在首个轮询周期前就退出） */
  flush(onEvents: (events: Event[]) => void): void {
    const events = this.poll()
      .map((l) => translateLine(this.inst, l))
      .filter((e): e is Event => e !== null);
    if (events.length > 0) onEvents(events);
  }

  facts(): TailFacts {
    this.poll();
    return foldFacts(this.lines);
  }
}

/**
 * 失败 kind 细化（协议 reason 是 dsh 词汇，映射到编排概念是本模块的职责）：
 * timedOut → timeout（不变）；code≠0 且尾部 reason=max-tokens → budget-exhausted
 * （design §10.5 失败矩阵"内环不收敛"种类，v1 曾坍缩进 crash）；其余 → crash。
 */
export function refineFailureKind(
  observed: 'crash' | 'timeout',
  facts: TailFacts,
): 'crash' | 'timeout' | 'budget-exhausted' {
  if (observed === 'timeout') return 'timeout';
  if (facts.lastTurn?.reason === 'max-tokens') return 'budget-exhausted';
  return 'crash';
}

/** C 端用量可读化（status/report/web 共用）：总量取预算口径（ADR-017，与执法同源），
 * 四桶分项为原始读数、缓存读标注 ×0.1（折算进了总量，直觉和不相等是有意的）。
 * 数量级升档：千级 k、百万级 M（进位即升档，显示层不出现 1000.0k）。 */
export function fmtTokens(tokens: Record<string, number>): string {
  const unit = (n: number): string => {
    if (n >= 999_950) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
    return String(n);
  };
  const i = tokens.uncachedInputTokens ?? 0;
  const o = tokens.outputTokens ?? 0;
  const cr = tokens.cacheReadTokens ?? 0;
  const cw = tokens.cacheWriteTokens ?? 0;
  const crText = cr > 0 ? `${unit(cr)}×${CACHE_READ_WEIGHT}` : '0';
  return `${unit(Math.round(budgetTokens(tokens)))} tok（in ${unit(i)} / out ${unit(o)} / cacheR ${crText} / cacheW ${unit(cw)}）`;
}
