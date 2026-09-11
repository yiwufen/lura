import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { notStrictEqual, ok, strictEqual } from 'node:assert';
import { BudgetGuard } from '../src/scheduler/budget.ts';
import {
  ensureGroupDead,
  groupAddressingSupported,
  launchNode,
  probePid,
  setGroupAddressingOverride,
} from '../src/scheduler/process.ts';
import type { Event } from '../src/events/types.ts';
import { tmpRoot } from './helpers.ts';

/**
 * 执法坦白化（implementation §6.14 刀 A）：能力缺席分支的离线矩阵。组寻址能力经
 * setGroupAddressingOverride 缝注入——Linux CI 全量覆盖 Windows 形态语义；能力在场的
 * 真实执法（墙钟组杀/优雅关闭/预算注入）由 graceful/budget/resume 既有 e2e 锚定。
 */

type InjectedEv = Extract<Event, { type: 'node_injected' }>;

const injected = (ev: Event | null): InjectedEv => {
  if (ev === null || ev.type !== 'node_injected') throw new Error(`expected node_injected, got ${ev?.type}`);
  return ev;
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(() => r(), ms));

test('BudgetGuard 投递事实：下行不可达 → delivered:false（软硬同形；Linux 插件 listen 降级同 bug 的钉）', async () => {
  const guard = new BudgetGuard(join(tmpdir(), 'dsh-orchestra-nonexistent-ctrl.sock'), 10_000, 'n1');
  const soft = injected(await guard.onUsage(8_500));
  strictEqual(soft.level, 'soft');
  strictEqual(soft.delivered, false, '软线 inject 未送达，事件照落但不伪称已投递');
  const hard = injected(await guard.onUsage(10_500));
  strictEqual(hard.level, 'hard');
  strictEqual(hard.delivered, false, '硬限 cancel 未送达');
});

test('BudgetGuard 投递事实：下行可达应答 → delivered:true', async (t: TestContext) => {
  // 下行端点按平台取形（测试夹具的定向分叉；src 零平台分支——C4 再统夹具体系）
  const path =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\dsh-orchestra-enforcement-${process.pid}`
      : join(tmpRoot(t), 'ctrl.sock');
  const server = createServer((conn) => {
    conn.on('data', () => conn.end('{"ok":true}\n'));
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const guard = new BudgetGuard(path, 10_000, 'n1');
  strictEqual(injected(await guard.onUsage(8_500)).delivered, true);
});

test('墙钟执法缺口：能力缺席 → onEnforcementGap 恰一次、子进程仍活、done 不结算（§6.14——诚实：不伪称已杀）', async (t: TestContext) => {
  setGroupAddressingOverride(false);
  t.after(() => setGroupAddressingOverride(undefined));
  const gaps: { op: string; pid: number }[] = [];
  const launched = launchNode(
    { file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 0.3, onEnforcementGap: (g) => gaps.push(g) },
  );
  t.after(() => {
    try {
      process.kill(launched.pid, 'SIGKILL');
    } catch {
      // 已退出
    }
  });
  let settled = false;
  void launched.done.then(() => {
    settled = true;
  });
  await sleep(900);
  strictEqual(gaps.length, 1, '缺口恰一次');
  strictEqual(gaps[0]!.op, 'wallclock-kill');
  strictEqual(gaps[0]!.pid, launched.pid);
  strictEqual(settled, false, '无执法则子进程不退出——done 不结算');
  ok(probePid(launched.pid), '子进程未被杀（正 pid 探活不受组寻址能力影响）');
});

test('terminate 投递语义：能力缺席返 false 且子进程仍活、幂等不翻true；组已消失竞态返 true', async (t: TestContext) => {
  setGroupAddressingOverride(false);
  const launched = launchNode(
    { file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 30 },
  );
  t.after(() => {
    try {
      process.kill(launched.pid, 'SIGKILL');
    } catch {
      // 已退出
    }
  });
  strictEqual(launched.terminate(), false, '能力缺席：未发任何信号');
  strictEqual(launched.terminate(), false, '幂等：重调仍 false');
  ok(probePid(launched.pid), '子进程未被杀');
  setGroupAddressingOverride(undefined);

  if (!groupAddressingSupported()) return; // 真实能力缺席平台（Windows）：竞态档由 Linux CI 锚
  const short = launchNode(
    { file: process.execPath, args: ['-e', 'process.exit(0)'] },
    { cwd: tmpdir(), wallClockS: 30 },
  );
  await short.done;
  strictEqual(short.terminate(), true, '组已消失（正常退出与 kill 竞态）：true，与旧行为一致');
});

test('墙钟能力在场：组杀照常、零缺口（Linux/macOS 真锚；Windows 实形态由上例覆盖）', async () => {
  if (!groupAddressingSupported()) return;
  const gaps: { op: string; pid: number }[] = [];
  const launched = launchNode(
    { file: process.execPath, args: ['-e', 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 0.3, onEnforcementGap: (g) => gaps.push(g) },
  );
  const res = await launched.done;
  strictEqual(res.timedOut, true);
  notStrictEqual(res.code, 0, 'SIGTERM 被忽略后 SIGKILL 兜底（升级序列照常）');
  strictEqual(gaps.length, 0, '能力在场零缺口');
});

test('ensureGroupDead：能力缺席 → incapable 零等待；组已消失竞态 → dead', async () => {
  setGroupAddressingOverride(false);
  strictEqual(await ensureGroupDead(4_000_000), 'incapable');
  setGroupAddressingOverride(undefined);
  if (!groupAddressingSupported()) return; // 真实能力缺席平台（Windows）：竞态档由 Linux CI 锚
  strictEqual(await ensureGroupDead(4_000_000), 'dead', 'kill ESRCH → 已消失竞态（与旧行为一致）');
});
