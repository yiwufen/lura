import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';

/**
 * web 动作面（ADR-011 决策 2）：run/confirm/resume 一律 spawn CLI 子进程——
 * cli.ts 自执行零导出，进程内复用需重构且收益为零；detached + ignore 使 server
 * 崩溃/退出不影响在跑 run（事件日志 + resume 语义兜底）。CLI 是唯一写路径。
 * 入口解析镜像 FAKE_SCRIPT（loop.ts）的 src/dist 双形态。
 */
export function cliEntry(): string {
  return import.meta.filename.endsWith('.ts')
    ? join(packageRoot(), 'src', 'cli.ts')
    : join(packageRoot(), 'dist', 'cli.js');
}

export function spawnCli(args: readonly string[]): number {
  const child = spawn(process.execPath, [cliEntry(), ...args], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return child.pid ?? -1;
}
