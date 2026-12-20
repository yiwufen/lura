/**
 * 预算软着陆（M6，design §13.1 budget.max_tokens）：判断在 supervisor，插件零决策。
 * 软线（80%）→ 协议 inject 收尾指令（轮次边界生效，幂等一次）；
 * 硬限 → 协议 cancel 优雅中止（即时生效）；两者之后进程若仍不退，墙钟 kill 兜底
 * （launchNode 既有序列，design §10.9：软着陆失败自动落回 kill 语义）。
 * 计量口径（ADR-017）：未命中输入 + 输出 + 缓存写 + 缓存读 × 0.1——缓存读按全价计入曾使
 * 长上下文会话的有效预算远小于标称（实测）；不取 0，纯缓存读的失控循环仍被护栏接住。
 * 黑盒模式无实时读数：本模块不动作（协议公理 3——缺席无损，墙钟兜底）。
 */
import { connect, type Socket } from 'node:net';
import type { Event } from '../events/types.ts';

export const SOFT_LIMIT_RATIO = 0.8;

/** 墙钟软目标（ADR-009 决策 10）：S = H − min(max(900, 0.25·H), 0.5·H)。
 *  余量下限 900 秒、上限半墙钟——H ≤ 1800 时 S = H/2，H = 3600 时 S = 2700。 */
export function softTargetOf(wallClockS: number): number {
  const margin = Math.min(Math.max(900, 0.25 * wallClockS), 0.5 * wallClockS);
  return wallClockS - margin;
}

/** 缓存读折算系数（ADR-017）：缓存命中是供应商折价档，实现常量不随定价动态化，修订随实测 */
export const CACHE_READ_WEIGHT = 0.1;

/** 预算口径用量（ADR-017）：插件上报的原始四桶读数 → 折算后的预算用量，未知字段不计入 */
export function budgetTokens(tokens: Record<string, number>): number {
  return (
    (tokens.uncachedInputTokens ?? 0) +
    (tokens.outputTokens ?? 0) +
    (tokens.cacheWriteTokens ?? 0) +
    (tokens.cacheReadTokens ?? 0) * CACHE_READ_WEIGHT
  );
}

/** 协议 §4 回复形态：{"ok":true} / {"ok":false,"error":"…"}。收到回复 ≠ 投递成功——只有 ok===true
 *  才算 delivered；ok:false / 坏回复 / 无回复一律 false。回复尚不完整 = null（继续等到超时） */
function replyOk(buf: string): boolean | null {
  const text = buf.trim();
  if (text === '') return null;
  try {
    return (JSON.parse(text) as { ok?: unknown }).ok === true;
  } catch {
    return buf.includes('\n') ? false : null;
  }
}

/** 向协议下行 socket 发一条命令：回复 ok===true 即 true；超时 / 连接失败 / ok:false / 坏回复 false */
export function sendCommand(sockPath: string, line: string, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: boolean): void => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    let conn: Socket;
    try {
      conn = connect(sockPath);
    } catch {
      done(false);
      return;
    }
    let buf = '';
    const timer = setTimeout(() => {
      conn.destroy();
      done(false);
    }, timeoutMs);
    const settle = (final: boolean): void => {
      const verdict = replyOk(buf);
      if (verdict === null) {
        if (final) {
          clearTimeout(timer);
          done(false);
        }
        return;
      }
      clearTimeout(timer);
      conn.end();
      done(verdict);
    };
    conn.on('connect', () => conn.write(`${line}\n`));
    conn.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      settle(false);
    });
    conn.on('end', () => settle(true));
    conn.on('error', () => {
      clearTimeout(timer);
      done(false);
    });
  });
}

/** 墙钟软目标收尾指令（ADR-009 决策 10）：remainingS = 到 H 的剩余秒数；到 H 的终止序列文案另置 */
export function wallClockWrapupText(remainingS: number, totalS: number): string {
  return (
    `【系统提示】本节点墙钟时间即将用尽（本节点墙钟共约 ${Math.round(totalS)} 秒，剩余约 ${Math.round(remainingS)} 秒）。` +
    '请立即停止新的探索与扩展：基于已有进展收尾，把当前最佳成果写入约定位置并按完成标准提交，标注未完成的部分，然后结束任务。不要再开启新的分析。'
  );
}

const wrapupText = (used: number, max: number): string =>
  `【系统提示】你即将达到本次运行的 token 预算上限（已用约 ${Math.round(used / 1000)}k / 上限 ${Math.round(max / 1000)}k）。` +
  '请立即停止进一步的探索与扩展：基于已获得的信息收尾，把当前最佳成果写入约定位置并按完成标准提交，标注未完成的部分，然后结束任务。不要再开启新的分析。';

/** 每 inst 一个守卫：消费 usage 读数，产出注入/取消动作与 observe 事件 */
export class BudgetGuard {
  private injected = false;
  private cancelled = false;
  private readonly sockPath: string;
  private readonly maxTokens: number;
  private readonly inst: string;

  constructor(sockPath: string, maxTokens: number, inst: string) {
    this.sockPath = sockPath;
    this.maxTokens = maxTokens;
    this.inst = inst;
  }

  get didCancel(): boolean {
    return this.cancelled;
  }

  get didInject(): boolean {
    return this.injected;
  }

  /** 墙钟软目标与 token 软线共用一次注入标志（ADR-009 决策 10）：任一已注入即跳过另一侧 */
  markInjected(): void {
    this.injected = true;
  }

  /** usage 读数到达；返回应落日志的 observe 事件（无动作返回 null）。delivered = 协议下行
   *  投递事实（§6.14 刀 A）——false 时事件仍落（超限事实不变）但不伪称命令已送达 */
  async onUsage(total: number): Promise<Event | null> {
    if (this.cancelled) return null;
    if (total >= this.maxTokens) {
      this.cancelled = true;
      const delivered = await sendCommand(this.sockPath, '{"cmd":"cancel"}');
      return { type: 'node_injected', inst: this.inst, level: 'hard', scope: 'tokens', used: total, max: this.maxTokens, delivered };
    }
    if (!this.injected && total >= this.maxTokens * SOFT_LIMIT_RATIO) {
      this.injected = true;
      const delivered = await sendCommand(
        this.sockPath,
        JSON.stringify({ cmd: 'inject', text: wrapupText(total, this.maxTokens) }),
      );
      return { type: 'node_injected', inst: this.inst, level: 'soft', scope: 'tokens', used: total, max: this.maxTokens, delivered };
    }
    return null;
  }
}
