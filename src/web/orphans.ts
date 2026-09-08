/**
 * 读路径孤儿甄别：fold 的 orphans = spawned 无 exited，天然包含健康在跑实例
 * （与 gc.ts 同款「在跑/中断孤儿不可区分」问题）——web 呈现层按 implementation §4
 * 既定对账法（「检查进程组是否存活」）收窄为真孤儿，与 resume 收敛同法同 pid。
 * 只读探测，零写路径；fold 保持纯函数，探测不进 fold。
 */
import type { FoldState } from '../events/fold.ts';

/**
 * ESRCH = 进程组已死；EPERM 等其他错误 = 组大概率存在，按存活处理——
 * 宁可漏报孤儿，不可对活 run 误报。pid 复用可能掩盖真孤儿（与 resume 的
 * pid 复用误杀同族残余风险，窗口小，v1 接受）。
 */
export function isGroupAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** fold 孤儿中进程组确已死的子集；无合法 pid（旧日志）按存活处理，不警示 */
export function trueOrphans(state: FoldState): string[] {
  return state.orphans.filter((inst) => {
    const pid = state.insts.get(inst)?.spawnPid;
    return pid !== undefined && !isGroupAlive(pid);
  });
}
