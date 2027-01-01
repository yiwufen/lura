import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';

/**
 * web 动作面（ADR-011 决策 2）：run/confirm/resume 一律 spawn CLI 子进程——
 * cli.ts 自执行零导出，进程内复用需重构且收益为零；detached 使 server
 * 崩溃/退出不影响在跑 run（事件日志 + resume 语义兜底）。CLI 是唯一写路径。
 * 入口解析镜像 FAKE_SCRIPT（loop.ts）的 src/dist 双形态。
 * stdout/stderr 走管道采集（上限 8KB）：CLI 的 error 行走 stdout（cli.ts 顶层 catch），
 * 子进程秒死（如 preset 缺失/图参数错）时死因可被呈现面查询——只读事实回传，
 * 不改「CLI 唯一写路径」语义，server 退出不杀在跑 run。
 */
export interface SpawnRecord {
  exited: boolean;
  code: number | null;
  signal: string | null;
  output: string;
}

const MAX_OUTPUT = 8192;
const MAX_RECORDS = 200;
const records = new Map<number, SpawnRecord>();

export function spawnRecord(pid: number): SpawnRecord | undefined {
  return records.get(pid);
}

export function cliEntry(): string {
  return import.meta.filename.endsWith('.ts')
    ? join(packageRoot(), 'src', 'cli.ts')
    : join(packageRoot(), 'dist', 'cli.js');
}

export function spawnCli(args: readonly string[], dshHome?: string): number {
  const child = spawn(process.execPath, [cliEntry(), ...args], {
    // win32 detached:false：DETACHED_PROCESS 令进程无 console，CLI 再 spawn 的节点/dsh 孙辈
    // 会各自新分配 console → WT handoff 窗口；继承隐藏 console 则整链零窗口（同 launchNode）
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    ...(dshHome !== undefined ? { env: { ...process.env, DSH_HOME: dshHome } } : {}),
  });
  const pid = child.pid;
  if (pid === undefined) {
    // Node emits the spawn error asynchronously, even when it never assigned a pid.
    child.once('error', () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    });
    throw new Error('无法启动 Lura CLI');
  }
  const rec: SpawnRecord = { exited: false, code: null, signal: null, output: '' };
  records.set(pid, rec);
  if (records.size > MAX_RECORDS) {
    const oldest = records.keys().next().value;
    if (oldest !== undefined) records.delete(oldest);
  }
  const drain = (chunk: Buffer): void => {
    if (rec.output.length < MAX_OUTPUT) rec.output += chunk.toString();
  };
  child.stdout?.on('data', drain);
  child.stderr?.on('data', drain);
  // unref 流：管道不挂 server/测试进程的事件循环（进程可独立退出，对齐 detached 语义）
  child.stdout?.unref();
  child.stderr?.unref();
  child.on('exit', (code, signal) => {
    rec.exited = true;
    rec.code = code;
    rec.signal = signal;
    child.stdout?.destroy();
    child.stderr?.destroy();
  });
  child.unref();
  return pid;
}
