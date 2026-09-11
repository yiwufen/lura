import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * 进程词汇表（POSIX 契约收口点）：组创建（detached spawn）、组信号（SIGTERM→宽限→SIGKILL）、
 * 组探测（负 pid）、进程探测（signal 0）。本模块承诺 POSIX 进程语义——负 pid 组寻址与
 * 优雅信号序列是承重结构（带走 dsh 的 bash 子孙、预算软着陆）；Windows 原生无对应原语，
 * 非 v1–v6 目标（跨平台是 Node 实现的意外事实，不是设计承诺）。平台面变更只动这个文件。
 * FAKE_NODE 桩与真 dsh headless 走同一接口——T3.4 换真节点只换 NodeExecutable，不换这里。
 */

export interface NodeExecutable {
  file: string;
  args: readonly string[];
}

export interface SpawnResult {
  code: number | null;
  signal: string | null;
  wallS: number;
  timedOut: boolean;
}

export interface Launched {
  pid: number;
  done: Promise<SpawnResult>;
  /** 优雅关闭用：进程组 SIGTERM → 宽限 SIGKILL（与墙钟超时同一序列；幂等，可重复调用） */
  terminate(): void;
}

export function launchNode(
  exe: NodeExecutable,
  opts: { cwd: string; env?: Record<string, string | undefined>; wallClockS: number; graceS?: number },
): Launched {
  const child = spawn(exe.file, [...exe.args], {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    detached: true,
    stdio: 'ignore',
  });
  const t0 = Date.now();
  let terminated = false;

  const done = new Promise<SpawnResult>((resolve) => {
    let timedOut = false;
    let settled = false;
    let graceTimer: object | undefined;
    const killGroup = (sig: 'SIGTERM' | 'SIGKILL'): void => {
      try {
        process.kill(-child.pid, sig);
      } catch {
        // 进程组已消失（正常退出与 kill 竞态），无事可做
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup('SIGTERM');
      graceTimer = setTimeout(() => killGroup('SIGKILL'), opts.graceS ?? 2000);
    }, opts.wallClockS * 1000);

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve({ code, signal, wallS: (Date.now() - t0) / 1000, timedOut });
    });
  });

  const terminate = (): void => {
    if (terminated) return;
    terminated = true;
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      return; // 进程组已消失
    }
    setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // 已退出
      }
    }, opts.graceS ?? 2000);
  };

  return { pid: child.pid, done, terminate };
}

/** 进程组存在性（对象 = detached 组长，负 pid 组寻址）；ESRCH = 组已死，其余错误按存活处理 */
export function probeGroup(pgid: number): boolean {
  if (!Number.isInteger(pgid) || pgid <= 0) return true;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/**
 * 单进程存在性（POSIX signal 0 检查）。对象必须是非组长进程（如 supervisor）——
 * 正 pid 恒对任意进程成立；负 pid 对非组长恒 ESRCH，会误判死锁触发接管。
 */
export function probePid(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/**
 * 进程起始墙钟（ms epoch）：/proc/<pid>/stat 字段 22 starttime（自启动的时钟滴答，CLK_TCK 按
 * Linux 用户态惯例 100——proc_pid_stat(5)）+ /proc/stat btime 换算。读不出（进程消失/权限/格式
 * 异常）→ null。消费者（reconcile 三态探活，ADR-019）以 null 落 unknown，不猜。
 */
export function procStartMs(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const close = stat.lastIndexOf(')');
    if (close < 0) return null;
    const fields = stat.slice(close + 2).split(' ');
    const starttime = Number(fields[19]); // 整体字段 22；去掉 pid/comm 后 state 为余区首项（index 0 → 22-3=19）
    if (!Number.isFinite(starttime) || starttime <= 0) return null;
    const btime = Number(/^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))?.[1]);
    if (!Number.isFinite(btime) || btime <= 0) return null;
    return btime * 1000 + (starttime * 1000) / 100;
  } catch {
    return null;
  }
}

/** 进程组歼灭并等死透：SIGTERM → 等待 → SIGKILL 兜底再等（探测组已消失立即返回） */
export async function ensureGroupDead(pid: number, graceMs = 2000): Promise<void> {
  for (const [sig, budgetMs] of [
    ['SIGTERM', graceMs],
    ['SIGKILL', 1500],
  ] as const) {
    const t0 = Date.now();
    try {
      process.kill(-pid, sig);
    } catch {
      return;
    }
    while (Date.now() - t0 < budgetMs) {
      await new Promise((r) => setTimeout(r, 50));
      if (!probeGroup(pid)) return;
    }
  }
}

/** 等单个进程退出（stop 消费：supervisor 优雅关闭的等待窗口）；到期限仍存活 → false */
export async function awaitPidExit(pid: number, budgetMs: number, intervalMs = 250): Promise<boolean> {
  const t0 = Date.now();
  while (probePid(pid)) {
    if (Date.now() - t0 >= budgetMs) return false;
    await new Promise<void>((r) => setTimeout(() => r(), intervalMs));
  }
  return true;
}

/** 可升级关闭的子进程形（ChildProcess 满足；结构类型避免本模块引 child_process 类型） */
export interface EscalatableChild {
  kill(signal?: string): boolean;
  once(event: 'exit', listener: () => void): unknown;
}

/** 单进程信号升级（无进程组的子进程用，如 studio 会话轮）：SIGTERM → 宽限 → SIGKILL 兜底，
 *  与组序列同一纪律；进程退出即清兜底定时器。Windows 上两信号同为 TerminateProcess，重复无害 */
export function escalateKill(child: EscalatableChild, graceMs = 2000): void {
  const timer = setTimeout(() => {
    try {
      child.kill('SIGKILL');
    } catch {
      // 已退出
    }
  }, graceMs);
  child.once('exit', () => clearTimeout(timer));
  child.kill('SIGTERM');
}
