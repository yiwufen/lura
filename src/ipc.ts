/**
 * ctrl 端点地址词汇收口点（ADR-020 决策 1/3，刀 C C3）：节点代理协议下行端点的地址生成
 * 与形态判别的唯一居所。unix domain socket（POSIX）与 named pipe（win32）是同一抽象的两
 * 平台实现——Node net 同 API，协议词汇零改动；pipe 前缀判别不出本文件。
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sanitizeSlug } from './slug.ts';

const PIPE_PREFIX = '\\\\.\\pipe\\';

/** 端点是否 named pipe 形态（节点侧残留清理据此跳过 unlink——pipe 随末句柄关闭自灭） */
export function isPipeEndpoint(path: string): boolean {
  return path.startsWith(PIPE_PREFIX);
}

/**
 * 节点代理下行端点地址。win32 = named pipe `\\.\pipe\dsh-orchestra-ctrl-<run>-<inst>`
 * （run/inst 过 sanitizeSlug——pipe 名字符集约束；名字空间系统级唯一，随 run 隔离）。
 * POSIX = worktree 内 ctrl.sock 优先（生命周期自包含）；路径超 100 字符（Linux sun_path
 * 108 上限留余量）回落系统临时目录短路径。两端（supervisor connect / 节点 listen）消费
 * 同一地址——地址经 env 交付节点侧（协议公理 2 寻址环境化）。
 */
export function agentCtrlPath(run: string, inst: string, agentDir: string): string {
  if (process.platform === 'win32') {
    return `${PIPE_PREFIX}dsh-orchestra-ctrl-${sanitizeSlug(run)}-${sanitizeSlug(inst)}`;
  }
  return join(agentDir, 'ctrl.sock').length <= 100
    ? join(agentDir, 'ctrl.sock')
    : join(tmpdir(), `orch-ctrl-${run}-${inst}.sock`);
}
