import { execFile, execFileSync, spawn } from 'node:child_process';
import { dshLaunch } from '../nodespec/dshmodels.ts';
import { spawnPlan } from '../pathenv.ts';
import { sendCommand } from './budget.ts';

/**
 * 进程词汇表（进程执法收口点，ADR-020）：组创建（detached spawn）、组信号（SIGTERM→宽限→
 * SIGKILL）、组探测（负 pid）、进程探测（signal 0）。平台执法方言（Windows taskkill 树杀、
 * spawn 解析）收口在本文件与 pathenv.ts——平台分支不出词汇表，外部 API 签名全不变。
 * FAKE_NODE 桩与真 dsh headless 走同一接口——T3.4 换真节点只换 NodeExecutable，不换这里。
 */

export interface NodeExecutable {
  file: string;
  args: readonly string[];
}

export function nodeLaunchPlan(exe: NodeExecutable, env: Record<string, string | undefined>) {
  if (exe.file === 'dsh') return { windowsVerbatimArguments: false, ...dshLaunch(exe.args, env) };
  return { ...spawnPlan(exe.file, exe.args, { pathEnv: env.PATH }), env };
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
   * Windows 方言（ADR-020）：taskkill /T /F 立即树杀（优雅段不可达），true = 已树杀。
   */
  terminate(): boolean;
}

// === 执法方言（ADR-020：win32 = taskkill /T /F 树杀，best-effort 起步，Job Object 为后续方言）===

/** 树杀方言测试缝（dsh internals.platform 注入先例）：win32 原语可用性与杀动作可注入——
 *  Linux CI 离线覆盖 win32 逻辑分支；undefined 还原真探测。POSIX 侧能力缝独立
 *  （setGroupAddressingOverride），两缝不交叉 */
export interface TreeKillDialectOverride {
  /** taskkill 可用性事实（缺省真探测一次缓存） */
  taskkillAvailable?: boolean;
  /** 树杀动作（缺省 execFile taskkill /PID /T /F） */
  killTree?: (pid: number) => void;
}

let treeKillOverride: TreeKillDialectOverride | undefined;

export function setTreeKillDialectOverride(v: TreeKillDialectOverride | undefined): void {
  treeKillOverride = v;
}

let platformDialectOverride: NodeJS.Platform | undefined;

/** 平台方言测试缝（dsh internals.platform 注入先例）：undefined 还原真平台——Linux CI
 *  借此离线覆盖 win32 执法逻辑分支；生产代码禁止调用 */
export function setPlatformDialectOverride(v: NodeJS.Platform | undefined): void {
  platformDialectOverride = v;
}

function isWin32(): boolean {
  return (platformDialectOverride ?? process.platform) === 'win32';
}

/** ADR-031 修订一：只供真实图节点的启动策略及其权限提示使用。 */
export function graphNodePermissionMode(): 'danger-full-access' | undefined {
  return isWin32() ? 'danger-full-access' : undefined;
}

let taskkillCache: boolean | undefined;

/** win32 执法原语可用性（fail-closed：探测失败按无执法走缺口上报，不静默裸跑） */
function taskkillAvailable(): boolean {
  if (treeKillOverride?.taskkillAvailable !== undefined) return treeKillOverride.taskkillAvailable;
  if (taskkillCache === undefined) {
    try {
      execFileSync('taskkill', ['/?'], { stdio: 'ignore', timeout: 10_000, windowsHide: true });
      taskkillCache = true;
    } catch {
      taskkillCache = false;
    }
  }
  return taskkillCache;
}

/** 树杀（win32 方言）：detached 组长即树根，/T 连子树 /F 强杀。fire-and-forget 错误吞——
 *  进程已消失竞态与权限异常都属 best-effort，done 的 exit 事件是真相源 */
function killTree(pid: number): void {
  if (treeKillOverride?.killTree !== undefined) {
    treeKillOverride.killTree(pid);
    return;
  }
  execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
}

/** 墙钟超时的收尾指令（win32 优雅段，ADR-020 拍板形态；协议 cmd:'inject' 同词汇零改动） */
const wallClockWrapupText = (wallClockS: number): string =>
  `【系统提示】本节点分配的墙钟时间（约 ${Math.round(wallClockS)} 秒）即将用尽。请立即停止新的探索与扩展：` +
  '基于已有进展收尾，把当前最佳成果写入约定位置并按完成标准提交，标注未完成的部分，然后结束任务。不要再开启新的分析。';

export function launchNode(
  exe: NodeExecutable,
  opts: {
    cwd: string;
    env?: Record<string, string | undefined>;
    wallClockS: number;
    graceS?: number;
    /** 墙钟软目标（ADR-009 决策 10）：0 < S < H 时到点调用一次 onSoftTarget；进程退出或
     *  spawn 失败即清定时器，不触发 */
    softTargetS?: number;
    onSoftTarget?: () => void;
    /** 节点代理协议下行端点（win32 优雅收尾段用：墙钟超时先 inject 收尾指令再树杀） */
    ctrlEndpoint?: string;
    /** 墙钟超时触发时平台无执法原语的审计回调（§6.14 刀 A）——kill 发生在 done promise
     *  内部、无外部句柄，回调是缺口事实的唯一出口 */
    onEnforcementGap?: (gap: { op: 'wallclock-kill'; pid: number }) => void;
  },
): Launched {
  // 解析用子进程视角的 PATH（opts.env 覆盖优先，缺省继承当前进程）——与 spawn 的 env 合并语义一致
  const plan = nodeLaunchPlan(exe, { ...process.env, ...opts.env });
  const child = spawn(plan.file, plan.args, {
    cwd: opts.cwd,
    env: plan.env,
    // win32 不用 detached：libuv detached = DETACHED_PROCESS（进程无 console）——下游 dsh
    // 平铺 spawn 的控制台孙辈继承不到 console，各自新分配 → Windows Terminal handoff 闪窗/
    // 常驻窗（20:05 实测抓到 WT 诞生）。detached:false + windowsHide = 子代继承隐藏 console，
    // 整链零新 console 分配；Windows 子进程天然不随父死（孤儿收敛/taskkill /T 不依赖 detached），
    // 代价是用户终端 Ctrl+C 广播会即刻终止节点（win32 SIGINT 本就 = TerminateProcess，§8.58）。
    // POSIX：detached 语义承重（组长 pid==pgid、Ctrl+C 隔离），逐字节不变。
    ...(isWin32() ? { detached: false, windowsHide: true } : { detached: true, windowsHide: true }),
    stdio: 'ignore',
    ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
  const t0 = Date.now();

  const done = new Promise<SpawnResult>((resolve) => {
    let timedOut = false;
    let settled = false;
    let graceTimer: object | undefined;
    let softTimer: object | undefined;
    const killGroup = (sig: 'SIGTERM' | 'SIGKILL'): void => {
      try {
        process.kill(-child.pid!, sig);
      } catch {
        // 进程组已消失（正常退出与 kill 竞态），无事可做
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      if (isWin32()) {
        if (!taskkillAvailable()) {
          // 原语缺席（§6.14）：树杀不可能发生——不发无效命令，如实上报；timedOut 保持置位
          opts.onEnforcementGap?.({ op: 'wallclock-kill', pid: child.pid! });
          return;
        }
        // 优雅收尾段（ADR-020 拍板）：增强节点先协议 inject 收尾指令（轮次边界生效）→
        // 宽限 → taskkill 树杀；黑盒节点直接树杀。投递结果不等待（收尾是尽力而为）。
        if (opts.ctrlEndpoint !== undefined) {
          void sendCommand(opts.ctrlEndpoint, JSON.stringify({ cmd: 'inject', text: wallClockWrapupText(opts.wallClockS) }));
        }
        graceTimer = setTimeout(() => killTree(child.pid!), opts.graceS ?? 2000);
        return;
      }
      if (!groupAddressingSupported()) {
        // 能力缺席（§6.14）：组杀不可能发生——不发无效信号，如实上报；timedOut 保持置位
        // （子进程若自然退出，归因 timeout 仍诚实——墙钟确实已超）
        opts.onEnforcementGap?.({ op: 'wallclock-kill', pid: child.pid! });
        return;
      }
      killGroup('SIGTERM');
      graceTimer = setTimeout(() => killGroup('SIGKILL'), opts.graceS ?? 2000);
    }, opts.wallClockS * 1000);

    if (opts.softTargetS !== undefined && opts.softTargetS > 0 && opts.softTargetS < opts.wallClockS) {
      softTimer = setTimeout(() => void opts.onSoftTarget?.(), opts.softTargetS * 1000);
    }

    // spawn 本身失败（ENOENT/EINVAL 等）：Node 只发 error 不发 exit——不挂 done 即 run 挂死
    child.on('error', (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (softTimer) clearTimeout(softTimer);
      resolve({ code: null, signal: null, wallS: (Date.now() - t0) / 1000, timedOut, spawnError: e.message });
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (softTimer) clearTimeout(softTimer);
      resolve({ code, signal, wallS: (Date.now() - t0) / 1000, timedOut });
    });
  });

  let terminateOutcome: boolean | undefined;
  const terminate = (): boolean => {
    if (terminateOutcome !== undefined) return terminateOutcome;
    if (isWin32()) {
      if (!taskkillAvailable()) {
        terminateOutcome = false; // 原语缺席（§6.14）：false 交调用方落 enforcement_gap
        return false;
      }
      killTree(child.pid!); // taskkill /T /F 立即树杀（优雅段不可达，ADR-020）
      terminateOutcome = true;
      return true;
    }
    if (!groupAddressingSupported()) {
      terminateOutcome = false; // 能力缺席（§6.14）：无法发组信号，false 交调用方落 enforcement_gap
      return false;
    }
    try {
      process.kill(-child.pid!, 'SIGTERM');
    } catch {
      terminateOutcome = true; // 进程组已消失（正常退出与 kill 竞态），无需升级
      return true;
    }
    setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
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
 * 负 pid 组寻址能力（implementation §6.14 能力探测）：
 * 模块级一次性探测。判别式 = 牺牲品正 pid 活 ∧ 负 pid ESRCH → 能力缺席——正 pid 复核排除
 * 牺牲品竞态退出的假阴性；EPERM 等 = 能力在只是权限面，保守 true。Linux/macOS 恒 true、
 * Windows 恒 false（实测）。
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
    windowsHide: true,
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
 * 组存在性三态。POSIX = 负 pid 组寻址（ESRCH = 确证死，其余错误按存活，能力缺席 =
 * unknown——消费面纪律「证不出死不标 orphan」，§6.14）。win32 方言（ADR-020）= 组长
 * （树根）进程 probePid 映射：ESRCH = 确证树根亡 → dead；活 → alive——树成员无法逐一
 * 探测，消费纪律不变，残存树由 taskkill /T 的杀范围兜底。
 */
export function probeGroup(pgid: number): GroupVerdict {
  if (!Number.isInteger(pgid) || pgid <= 0) return 'alive';
  if (isWin32()) {
    return probePid(pgid) ? 'alive' : 'dead';
  }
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
 * 进程组歼灭并等死透。POSIX = SIGTERM → 等待 → SIGKILL 兜底再等（探测组已消失立即返回）。
 * win32 方言（ADR-020）= taskkill /T /F 立即树杀 + 等树根退出（优雅段不可达）。
 * 返回 dead = 确证死透（含组已消失竞态）；incapable = 平台无执法原语——未发任何动作，
 * 进程可能仍在，调用方须如实记账（§6.14），不得假设已杀。
 */
export async function ensureGroupDead(pid: number, graceMs = 2000): Promise<'dead' | 'incapable'> {
  if (isWin32()) {
    if (!taskkillAvailable()) return 'incapable';
    killTree(pid);
    // /F 即强杀；taskkill 报错（进程已消失竞态）被吞——树根探活是死透判据
    await awaitPidExit(pid, graceMs + 1500);
    return 'dead';
  }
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

/**
 * 向 supervisor 发送停止请求（cmdStop 消费）。POSIX = SIGINT（supervisor 优雅关闭转
 * terminate 序列，stop_requested 落盘）；win32 方言（ADR-020）= taskkill /T /F 树杀
 * ——SIGINT 跨进程不可达即 TerminateProcess，优雅关闭与 stop_requested 落盘语义如实
 * 缺席，被杀 supervisor 的 inflight attempt 留待 resume 收敛。taskkill 失败（进程已
 * 消失竞态）静默——存活与否由调用方 awaitPidExit 等待路径判定；POSIX 非 ESRCH 错误
 * 如实抛出。
 */
export function requestSupervisorStop(pid: number): void {
  if (isWin32()) {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      // 进程已消失竞态（探活后、杀前窗口）；权限异常由等待超时的停摆指引兜底
    }
    return;
  }
  try {
    process.kill(pid, 'SIGINT');
  } catch (e) {
    if ((e as { code?: string }).code !== 'ESRCH') {
      throw new Error(`停止信号发送失败（pid ${pid}）：${(e as Error).message}`);
    }
    // 探活与发信号竞态窗口里 supervisor 已退出——继续走退出后报告
  }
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
