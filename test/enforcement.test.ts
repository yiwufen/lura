import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, notStrictEqual, ok, strictEqual } from 'node:assert';
import { BudgetGuard } from '../src/scheduler/budget.ts';
import {
  ensureGroupDead,
  groupAddressingSupported,
  launchNode,
  probeGroup,
  probePid,
  setGroupAddressingOverride,
  setPlatformDialectOverride,
  setTreeKillDialectOverride,
} from '../src/scheduler/process.ts';
import type { Event } from '../src/events/types.ts';
import { tmpRoot } from './helpers.ts';

/**
 * 执法坦白化（implementation §6.14 刀 A）+ 执法方言（§6.15 刀 C）：能力/原语缺席分支的
 * 离线矩阵。POSIX 侧经 setGroupAddressingOverride 缝、win32 方言经 setTreeKillDialectOverride
 * + setPlatformDialectOverride 缝注入——任意宿主全量覆盖；执法在场的真实行为（墙钟组杀/
 * 优雅关闭/预算注入）由 graceful/budget/resume 既有 e2e 锚定。
 */

type InjectedEv = Extract<Event, { type: 'node_injected' }>;

const injected = (ev: Event | null): InjectedEv => {
  if (ev === null || ev.type !== 'node_injected') throw new Error(`expected node_injected, got ${ev?.type}`);
  return ev;
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(() => r(), ms));

/** 「执法原语缺席」的跨方言统一模拟：win32 宿主断 taskkill 缝、POSIX 宿主断组寻址缝；
 *  返回还原函数（用例中途恢复真实能力用） */
const disableEnforcement = (t: TestContext): (() => void) => {
  if (process.platform === 'win32') {
    setTreeKillDialectOverride({ taskkillAvailable: false });
    const restore = (): void => setTreeKillDialectOverride(undefined);
    t.after(restore);
    return restore;
  }
  setGroupAddressingOverride(false);
  const restore = (): void => setGroupAddressingOverride(undefined);
  t.after(restore);
  return restore;
};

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

test('墙钟执法缺口：原语缺席 → onEnforcementGap 恰一次、子进程仍活、done 不结算（§6.14——诚实：不伪称已杀）', async (t: TestContext) => {
  disableEnforcement(t);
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

test('terminate 投递语义：原语缺席返 false 且子进程仍活、幂等不翻true；组已消失竞态返 true', async (t: TestContext) => {
  const restore = disableEnforcement(t);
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
  strictEqual(launched.terminate(), false, '原语缺席：未发任何信号');
  strictEqual(launched.terminate(), false, '幂等：重调仍 false');
  ok(probePid(launched.pid), '子进程未被杀');
  restore();

  if (!groupAddressingSupported()) return; // 真实能力缺席平台：竞态档由 Linux CI 锚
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

test('ensureGroupDead：原语缺席 → incapable 零等待；组已消失竞态 → dead', async (t: TestContext) => {
  const restore = disableEnforcement(t);
  strictEqual(await ensureGroupDead(4_000_000), 'incapable');
  restore();
  if (!groupAddressingSupported()) return; // 真实能力缺席平台：竞态档由 Linux CI 锚
  strictEqual(await ensureGroupDead(4_000_000), 'dead', 'kill ESRCH → 已消失竞态（与旧行为一致）');
});

// === win32 执法方言（ADR-020，§6.15）：方言注入任意宿主覆盖 + 本机 taskkill 实锚 ===

/** win32 方言注入：killTree spy 记录调用；返回 spy 调用列表 */
const injectWin32Dialect = (t: TestContext, opts?: { taskkillAvailable?: boolean }): { kills: number[] } => {
  const kills: number[] = [];
  setPlatformDialectOverride('win32');
  setTreeKillDialectOverride({ taskkillAvailable: opts?.taskkillAvailable ?? true, killTree: (pid) => kills.push(pid) });
  t.after(() => {
    setPlatformDialectOverride(undefined);
    setTreeKillDialectOverride(undefined);
  });
  return { kills };
};

/** 下行端点按宿主取形（夹具定向分叉；方言与宿主解耦——sendCommand/connect 两侧同 API） */
const ctrlEndpointOf = (t: TestContext): string =>
  process.platform === 'win32'
    ? `\\\\.\\pipe\\dsh-orchestra-enforcement-${process.pid}-${String(process.hrtime.bigint())}`
    : join(tmpRoot(t), `ctrl-${process.hrtime.bigint()}.sock`);

test('win32 方言墙钟：增强节点先协议 inject 收尾指令 → 宽限 → 树杀（ADR-020 拍板形态）', async (t: TestContext) => {
  const { kills } = injectWin32Dialect(t);
  const endpoint = ctrlEndpointOf(t);
  const lines: string[] = [];
  const server: Server = createServer((conn) => {
    conn.on('data', (d: Buffer) => lines.push(d.toString('utf8').trim()));
    conn.end('{}\n');
  });
  await new Promise<void>((resolve) => server.listen(endpoint, resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const gaps: { op: string }[] = [];
  const launched = launchNode(
    { file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 0.3, graceS: 0.3, ctrlEndpoint: endpoint, onEnforcementGap: (g) => gaps.push(g) },
  );
  t.after(() => {
    try {
      process.kill(launched.pid, 'SIGKILL');
    } catch {
      // 已退出
    }
  });
  await sleep(1200);
  strictEqual(gaps.length, 0, '原语在场零缺口');
  strictEqual(lines.length, 1, '收尾指令恰一条');
  const cmd = JSON.parse(lines[0]!) as { cmd: string; text: string };
  strictEqual(cmd.cmd, 'inject', '协议词汇同 soft 注入');
  ok(cmd.text.includes('墙钟'), '收尾文本为墙钟语境');
  deepStrictEqual(kills, [launched.pid], '宽限后树杀树根 pid');
});

test('win32 方言墙钟：黑盒节点（无 ctrlEndpoint）直接树杀，零投递', async (t: TestContext) => {
  const { kills } = injectWin32Dialect(t);
  const launched = launchNode(
    { file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 0.3, graceS: 0.3 },
  );
  t.after(() => {
    try {
      process.kill(launched.pid, 'SIGKILL');
    } catch {
      // 已退出
    }
  });
  await sleep(900);
  deepStrictEqual(kills, [launched.pid], '无收尾段直接树杀');
});

test('win32 方言 terminate/ensureGroupDead/probeGroup：树杀语义与原语缺席诚实降级', async (t: TestContext) => {
  const { kills } = injectWin32Dialect(t);
  const long = launchNode(
    { file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 30 },
  );
  t.after(() => {
    try {
      process.kill(long.pid, 'SIGKILL');
    } catch {
      // 已退出
    }
  });
  strictEqual(probeGroup(long.pid), 'alive', '树根探活映射：活 → alive');
  strictEqual(long.terminate(), true, '方言 terminate = 树杀发出');
  deepStrictEqual(kills, [long.pid]);
  strictEqual(await ensureGroupDead(long.pid), 'dead', '树杀 + 等退出（spy 不真杀则按终局乐观）');
  strictEqual(kills.length, 2, 'terminate 与 ensureGroupDead 各杀一次');

  // 原语缺席：terminate false + ensureGroupDead incapable（诚实，§6.14）
  const { kills: kills2 } = injectWin32Dialect(t, { taskkillAvailable: false });
  const victim = launchNode(
    { file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
    { cwd: tmpdir(), wallClockS: 30 },
  );
  t.after(() => {
    try {
      process.kill(victim.pid, 'SIGKILL');
    } catch {
      // 已退出
    }
  });
  strictEqual(victim.terminate(), false);
  strictEqual(await ensureGroupDead(victim.pid), 'incapable');
  deepStrictEqual(kills2, [], '缺席未发任何杀');
  // 树根死亡映射（probePid ESRCH → dead）：杀掉牺牲品后探活
  process.kill(victim.pid, 'SIGKILL');
  await sleep(200);
  strictEqual(probeGroup(victim.pid), 'dead', '树根确证亡 → dead（orphan 判定语义）');
});
