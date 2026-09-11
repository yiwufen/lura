import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import type { Envelope, Event } from './types.ts';

function syncDir(dir: string): void {
  let fd: number;
  try {
    fd = openSync(dir, 'r');
  } catch {
    return; // 平台不允许打开目录时放弃目录级 fsync（文件级 fsync 已完成）
  }
  try {
    fsyncSync(fd);
  } catch {
    // 平台不允许目录级 fsync（Windows 可打开目录 fd 但 fsync 抛 EPERM）：
    // 放弃目录级、文件级已完成——与打开失败同一处置，不阻断 append
  } finally {
    closeSync(fd);
  }
}

/**
 * JSONL 事件日志：append 即 fsync（崩溃安全），截断的尾行在读取时丢弃
 * （dsh 侧参照：仅追加、fsync、保留有效尾部）。单写者（supervisor）假设。
 */
export class EventLog {
  readonly file: string;
  private lastSeq = -1;

  constructor(file: string) {
    this.file = file;
    if (!existsSync(file)) return;
    const lines = readFileSync(this.file, 'utf8').split('\n');
    const valid: string[] = [];
    let lastSeq = -1;
    for (const line of lines) {
      if (line.length === 0) continue;
      const parsed = this.tryParse(line);
      if (parsed) {
        valid.push(line);
        if (typeof parsed.seq === 'number' && parsed.seq > lastSeq) lastSeq = parsed.seq;
      }
    }
    if (valid.length !== lines.filter((l) => l.length > 0).length) {
      // 崩溃截断的尾行：保留有效尾部，重写后再继续追加，
      // 否则下一次 append 会拼进坏行、永久污染该条事件
      writeFileSync(this.file, valid.length > 0 ? valid.join('\n') + '\n' : '');
    }
    this.lastSeq = lastSeq;
  }

  private rawLines(): string[] {
    return readFileSync(this.file, 'utf8').split('\n').filter((l) => l.length > 0);
  }

  private tryParse(line: string): Envelope | null {
    try {
      return JSON.parse(line) as Envelope;
    } catch {
      return null; // 崩溃截断的尾行
    }
  }

  append(ev: Event): Envelope {
    if (typeof (ev as { type?: unknown }).type !== 'string') {
      throw new Error('event missing type discriminator, refusing to log');
    }
    const envelope = {
      ...ev,
      seq: this.lastSeq + 1,
      t: new Date().toISOString(),
    } as Envelope;
    const isNew = !existsSync(this.file);
    const fd = openSync(this.file, 'a');
    try {
      writeSync(fd, JSON.stringify(envelope) + '\n');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (isNew) syncDir(dirname(this.file));
    this.lastSeq = envelope.seq;
    return envelope;
  }

  readAll(): Envelope[] {
    const out: Envelope[] = [];
    for (const line of this.rawLines()) {
      const parsed = this.tryParse(line);
      if (parsed) out.push(parsed);
    }
    return out;
  }
}
