import { readFileSync } from 'node:fs';

/**
 * 事件日志增量尾读（web 读侧，ADR-011 决策 2）：字节偏移记忆、只消费到最后一个
 * 完整行——镜像 NodeEventTail 的轮询模式（WSL fs.watch 不可靠先例）。
 * 事件日志单写者（supervisor）假设不变，server 只读不写。
 */
export class EventTail {
  private offset = 0;
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  /** 读一次增量，返回新增完整行（JSON 文本，不解析——解析归消费侧） */
  poll(): string[] {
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
    return chunk.subarray(0, lastNl).toString('utf8').split('\n').filter((l) => l.length > 0);
  }
}
