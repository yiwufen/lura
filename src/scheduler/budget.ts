/**
 * 预算软着陆（M6，design §13.1 budget.max_tokens）：判断在 supervisor，插件零决策。
 * 软线（80%）→ 协议 inject 收尾指令（轮次边界生效，幂等一次）；
 * 硬限 → 协议 cancel 优雅中止（即时生效）；两者之后进程若仍不退，墙钟 kill 兜底
 * （launchNode 既有序列，node-plugin.md P5：软着陆失败自动落回 kill 语义）。
 * 计量口径（ADR-017）：未命中输入 + 输出 + 缓存写 + 缓存读 × 0.1——缓存读按全价计入曾使
 * 长上下文会话的有效预算远小于标称（implementation §8.45-8）；不取 0，纯缓存读的失控循环仍被护栏接住。
 * 黑盒模式无实时读数：本模块不动作（协议公理 3——缺席无损，墙钟兜底）。
 */
import { connect, type Socket } from 'node:net';
import type { Event } from '../events/types.ts';

export const SOFT_LIMIT_RATIO = 0.8;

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

/** 向协议下行 socket 发一条命令（fire-and-forget：有回复即 true，超时/失败 false） */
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
    const timer = setTimeout(() => {
      conn.destroy();
      done(false);
    }, timeoutMs);
    conn.on('connect', () => conn.write(`${line}\n`));
    conn.on('data', () => {
      clearTimeout(timer);
      conn.end();
      done(true);
    });
    conn.on('error', () => {
      clearTimeout(timer);
      done(false);
    });
  });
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

  /** usage 读数到达；返回应落日志的 observe 事件（无动作返回 null）。delivered = 协议下行
   *  投递事实（§6.14 刀 A）——false 时事件仍落（超限事实不变）但不伪称命令已送达 */
  async onUsage(total: number): Promise<Event | null> {
    if (this.cancelled) return null;
    if (total >= this.maxTokens) {
      this.cancelled = true;
      const delivered = await sendCommand(this.sockPath, '{"cmd":"cancel"}');
      return { type: 'node_injected', inst: this.inst, level: 'hard', used: total, max: this.maxTokens, delivered };
    }
    if (!this.injected && total >= this.maxTokens * SOFT_LIMIT_RATIO) {
      this.injected = true;
      const delivered = await sendCommand(
        this.sockPath,
        JSON.stringify({ cmd: 'inject', text: wrapupText(total, this.maxTokens) }),
      );
      return { type: 'node_injected', inst: this.inst, level: 'soft', used: total, max: this.maxTokens, delivered };
    }
    return null;
  }
}
