/**
 * run 级单写者锁（implementation §6.11，design §10.6 增补）：每 run 至多一个 supervisor
 * 由构造强制，不再依赖约定。防线全在获取侧——O_EXCL 互斥 + pid 探活；正确性不依赖释放
 * （崩溃残留死锁由下次探活自动接管）。锁不是状态：不进事件词表、不参与 fold。
 *
 * 探活用 probePid（正 pid，signal 0）：锁对象 supervisor 是非组长进程，负 pid 组寻址
 * 对非组长恒 ESRCH，会误判死锁触发接管（双写灾难）。pid 复用只会把死判活 → 拒绝 +
 * 手工逃生口，保守方向安全。
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { probePid } from './process.ts';

export interface RunLock {
  run: string;
  path: string;
  /** best-effort 释放（幂等）；正确性不依赖——崩溃残留由下次探活接管 */
  release(): void;
}

interface LockContent {
  pid: number;
  acquiredAt: string;
  /**
   * supervisor 进程起始时刻（ms epoch，Date.now() − process.uptime()×1000；ADR-020 决策 4）。
   * 审计事实——替代 ADR-019 的 /proc starttime 外部对账（全平台消 /proc）：pid 复用对账
   * 退化为锁存在性 + probePid，复用窗口全平台接受（误判方向仍被写侧保守拒绝兜底）。
   * 旧锁缺字段容忍（判读方不依赖）。
   */
  startMs?: number;
}

/** 同进程幂等记账（承重：resumeRun→runGraph、cmdConfirm→abortRun 库层链路不自我死锁） */
const held = new Map<string, RunLock>();

function readLock(path: string): LockContent | null {
  try {
    const raw = readFileSync(path, 'utf8').trim();
    if (raw.length === 0) return null;
    const d = JSON.parse(raw) as Partial<LockContent>;
    if (typeof d.pid !== 'number' || !Number.isInteger(d.pid) || d.pid <= 0) return null;
    return {
      pid: d.pid,
      acquiredAt: typeof d.acquiredAt === 'string' ? d.acquiredAt : '未知时刻',
      ...(typeof d.startMs === 'number' ? { startMs: d.startMs } : {}),
    };
  } catch {
    return null;
  }
}

/** 只读锁事实（stop 等非写者消费）：无锁文件/空坏内容 → null；不探活、不接管 */
export function readRunLock(root: string, run: string): (LockContent & { path: string }) | null {
  const path = join(root, 'locks', `${run}.lock`);
  const c = readLock(path);
  return c === null ? null : { ...c, path };
}

function writeLock(path: string): void {
  const fd = openSync(path, 'wx');
  try {
    writeSync(
      fd,
      JSON.stringify({
        pid: process.pid,
        acquiredAt: new Date().toISOString(),
        startMs: Date.now() - process.uptime() * 1000,
      }) + '\n',
    );
  } finally {
    closeSync(fd);
  }
}

/**
 * 获取 run 锁：失败即抛错（try-once-or-refuse，无等待语义——不存在死锁舞台）。
 * 死锁接管有界重试；已知边界：同毫秒双 acquire 抢同一死锁的接管竞态（unlink 前复核内容
 * 压窗口；单用户本机无人手触发路径，§6.11 接受）。
 */
export async function acquireRunLock(root: string, run: string): Promise<RunLock> {
  const key = `${root}\u0000${run}`;
  const existing = held.get(key);
  if (existing) return existing;

  const dir = join(root, 'locks');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${run}.lock`);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeLock(path);
    } catch {
      const c = readLock(path);
      if (c === null) {
        // 空/坏内容：写方处于 create 与 write 之间的毫秒窗口，或写一半崩溃——
        // 复读一次仍坏按死接管
        await new Promise((r) => setTimeout(r, 50));
        const retry = readLock(path);
        if (retry !== null && probePid(retry.pid)) {
          throw new Error(refuseMessage(run, path, retry));
        }
      } else if (probePid(c.pid)) {
        throw new Error(refuseMessage(run, path, c));
      }
      // 持有者已死（或残留坏锁）：接管——unlink 前复核内容未变（竞态缓解），失败重走循环
      const before = readLock(path);
      if (before !== null || existsSync(path)) {
        try {
          unlinkSync(path);
        } catch {
          // 与并发接管者竞态：文件已被对方清走，重试循环里重读重判
        }
      }
      continue;
    }
    const lock: RunLock = {
      run,
      path,
      release(): void {
        try {
          unlinkSync(path);
        } catch {
          // 已不在（崩溃清理/手工删除），无事可做
        }
        held.delete(key);
      },
    };
    held.set(key, lock);
    return lock;
  }
  throw new Error(
    `无法获取 run '${run}' 的锁（${path}）：多次接管尝试均失败——可能存在并发接管者；` +
      `确认无 supervisor 在执行后删除该文件重试`,
  );
}

function refuseMessage(run: string, path: string, c: LockContent): string {
  return (
    `run '${run}' 正在被 pid ${c.pid} 执行（锁 ${path}，持有于 ${c.acquiredAt}），拒绝接管——` +
    `同 run 至多一个 supervisor。若确认该进程已不存在（pid 可能被复用），删除锁文件后重试`
  );
}
