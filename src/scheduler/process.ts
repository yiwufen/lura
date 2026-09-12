import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { spawnPlan } from '../pathenv.ts';

/**
 * 进程词汇表（进程执法收口点，ADR-020）：组创建（detached spawn）、组信号（SIGTERM→宽限→
 * SIGKILL）、组探测（负 pid）、进程探测（signal 0）。平台执法方言（Windows taskkill 树杀、
 * spawn 解析）收口在本文件与 pathenv.ts——平台分支不出词汇表。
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
  /** spawn 本身失败（ENOENT 等）——done 诚实收敛而非悬挂；消费者按失败落账 */
  spawnError?: string;
}

export interface Launched {
  pid: number;
  done: Promise<SpawnResult>;
  /**
   * 优雅关闭用：进程组 SIGTERM → 宽限 SIGKILL（与墙钟超时同一序列；幂等，可重复调用）。
   * 返回 false = 平台无组寻址能力、未发任何信号（§6.14）——调用方须落 enforcement_gap，
   * 不得假设进程将被终止；true = 已发信号或组已消失（正常退出竞态）。
   */
  terminate(): boolean;
}

export function launchNode(
  exe: NodeExecutable,
  opts: {
    cwd: string;
    env?: Record<string, string | undefined>;
    wallClockS: number;
    graceS?: number;
    /** 墙钟超时触发时平台无组寻址能力的审计回调（§6.14 刀 A）——kill 发生在 done promise
     *  内部、无外部句柄，回调是缺口事实的唯一出口；行为执法（真杀）属刀 C */
    onEnforcementGap?: (gap: { op: 'wallclock-kill'; pid: number }) => void;
  },
): Launched {
  // 解析用子进程视角的 PATH（opts.env 覆盖优先，缺省继承当前进程）——与 spawn 的 env 合并语义一致
  const plan = spawnPlan(exe.file, [...exe.args], { pathEnv: opts.env?.PATH ?? process.env.PATH });
  const child = spawn(plan.file, plan.args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    detached: true,
    stdio: 'ignore',
    ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
  const t0 = Date.now();

  const done = new Promise<SpawnResult>((resolve) => {
    let timedOut = false;
    let settled = false;
    let graceTimer: object | undefined;
    const killGroup = (sig: 'SIGTERM' | 'SIGKILL'): void => {
      try {
        process.kill(-child.pid!, sig);
      } catch {
        // 进程组已消失（正常退出与 kill 竞态），无事可做
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      if (!groupAddressingSupported()) {
        // 能力缺席（§6.14）：组杀不可能发生——不发无效信号，如实上报；timedOut 保持置位
        // （子进程若自然退出，归因 timeout 仍诚实——墙钟确实已超）
        opts.onEnforcementGap?.({ op: 'wallclock-kill', pid: child.pid! });
        return;
      }
      killGroup('SIGTERM');
      graceTimer = setTimeout(() => killGroup('SIGKILL'), opts.graceS ?? 2000);
    }, opts.wallClockS * 1000);

    // spawn 本身失败（ENOENT/EINVAL 等）：Node 只发 error 不发 exit——不挂 done 即 run 挂死
    child.on('error', (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve({ code: null, signal: null, wallS: (Date.now() - t0) / 1000, timedOut, spawnError: e.message });
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve({ code, signal, wallS: (Date.now() - t0) / 1000, timedOut });
    });
  });

  let terminateOutcome: boolean | undefined;
  const terminate = (): boolean => {
    if (terminateOutcome !== undefined) return terminateOutcome;
    if (!groupAddressingSupported()) {
      terminateOutcome = false; // 能力缺席（§6.14）：无法发组信号，false 交调用方落 enforcement_gap
      return false;
    }
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      terminateOutcome = true; // 进程组已消失（正常退出与 kill 竞态），无需升级
      return true;
    }
    setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // 已退出
      }
    }, opts.graceS ?? 2000);
    terminateOutcome = true;
    return true;
  };

  return { pid: child.pid, done, terminate };
}

/** 组探活三态：alive = 组在；dead = 确证组亡（ESRCH）；unknown = 平台无负 pid 组寻址能力（不猜） */
export type GroupVerdict = 'alive' | 'dead' | 'unknown';

let groupAddressingCache: boolean | undefined;
let groupAddressingOverride: boolean | undefined;

/**
 * 负 pid 组寻址能力（platform-adaptation §4.3 能力探测，implementation §6.14）：
 * 模块级一次性探测。判别式 = 牺牲品正 pid 活 ∧ 负 pid ESRCH → 能力缺席——正 pid 复核排除
 * 牺牲品竞态退出的假阴性；EPERM 等 = 能力在只是权限面，保守 true。Linux/macOS 恒 true、
 * Windows 恒 false（§8.58-2 实测）。
 */
export function groupAddressingSupported(): boolean {
  if (groupAddressingOverride !== undefined) return groupAddressingOverride;
  if (groupAddressingCache === undefined) groupAddressingCache = probeGroupAddressing();
  return groupAddressingCache;
}

/** 测试缝（dsh internals.platform 注入先例）：undefined 还原真探测；Linux CI 离线覆盖能力缺席分支 */
export function setGroupAddressingOverride(v: boolean | undefined): void {
  groupAddressingOverride = v;
}

function probeGroupAddressing(): boolean {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
    detached: true,
    stdio: 'ignore',
  });
  try {
    if (child.pid === undefined) return true; // 牺牲品起不出：保守按有能力，不因探测失败改行为
    try {
      process.kill(-child.pid, 0);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ESRCH') return true;
      return !probePid(child.pid); // 活牺牲品 + 组寻址 ESRCH = 能力缺席；牺牲品竞态退出 = 保守 true
    }
  } finally {
    try {
      child.kill('SIGKILL');
    } catch {
      // 已退出
    }
  }
}

/**
 * 进程组存在性三态（对象 = detached 组长，负 pid 组寻址）；ESRCH = 确证死，其余错误按存活，
 * 能力缺席 = unknown——消费面纪律「证不出死不标 orphan」（§6.14）。
 */
export function probeGroup(pgid: number): GroupVerdict {
  if (!Number.isInteger(pgid) || pgid <= 0) return 'alive';
  if (!groupAddressingSupported()) return 'unknown';
  try {
    process.kill(-pgid, 0);
    return 'alive';
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH' ? 'alive' : 'dead';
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

/**
 * 进程组歼灭并等死透：SIGTERM → 等待 → SIGKILL 兜底再等（探测组已消失立即返回）。
 * 返回 dead = 确证死透（含组已消失竞态）；incapable = 平台无组寻址能力——未发任何信号，
 * 进程可能仍在，调用方须如实记账（§6.14），不得假设已杀。
 */
export async function ensureGroupDead(pid: number, graceMs = 2000): Promise<'dead' | 'incapable'> {
  if (!groupAddressingSupported()) return 'incapable';
  for (const [sig, budgetMs] of [
    ['SIGTERM', graceMs],
    ['SIGKILL', 1500],
  ] as const) {
    const t0 = Date.now();
    try {
      process.kill(-pid, sig);
    } catch {
      return 'dead';
    }
    while (Date.now() - t0 < budgetMs) {
      await new Promise((r) => setTimeout(r, 50));
      if (probeGroup(pid) === 'dead') return 'dead';
    }
  }
  return 'dead';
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
