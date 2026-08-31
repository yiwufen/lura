import { spawn } from 'node:child_process';

/**
 * 节点进程管理（implementation §4）：detached 独立进程组、墙钟超时 SIGTERM→宽限→SIGKILL。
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

  return { pid: child.pid, done };
}
