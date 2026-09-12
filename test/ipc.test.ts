import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { agentCtrlPath, isPipeEndpoint } from '../src/ipc.ts';

/**
 * ctrl 端点地址词汇（implementation §6.15 刀 C C3，ADR-020 决策 3）：地址生成按宿主平台
 * 分支（词汇表内部判别，不参数化——路径形态依赖宿主文件系统）；isPipeEndpoint 纯字符串
 * 任意宿主同测。
 */

test('isPipeEndpoint：pipe 前缀判别（纯字符串，任意宿主）', () => {
  strictEqual(isPipeEndpoint('\\\\.\\pipe\\dsh-orchestra-ctrl-r1-req-1'), true);
  strictEqual(isPipeEndpoint('/tmp/orch-ctrl-r1-req-1.sock'), false);
  strictEqual(isPipeEndpoint('C:\\wt\\.node-agent\\ctrl.sock'), false);
  strictEqual(isPipeEndpoint('\\\\.\\pipe\\'), true);
});

test('agentCtrlPath win32：named pipe 形态 + run/inst sanitize（win32 宿主真锚）', (t: TestContext) => {
  if (process.platform !== 'win32') return;
  const p = agentCtrlPath('rAbc123', 'requirement-1', join(t.tmpdir ?? tmpdir(), 'agent'));
  strictEqual(p, '\\\\.\\pipe\\dsh-orchestra-ctrl-rAbc123-requirement-1');
  // 非法字符经 sanitizeSlug 收敛（pipe 名字符集约束）
  const p2 = agentCtrlPath('r:1', 'a<b>c', 'ignored');
  strictEqual(p2, '\\\\.\\pipe\\dsh-orchestra-ctrl-r-1-a-b-c');
});

test('agentCtrlPath POSIX：短路径随 worktree、超 100 字符回落临时目录（Linux CI 真锚）', (t: TestContext) => {
  if (process.platform !== 'linux') return;
  const short = join(tmpdir(), 'wt', '.node-agent');
  strictEqual(agentCtrlPath('r1', 'req-1', short), join(short, 'ctrl.sock'), '短路径随 worktree（生命周期自包含）');
  const deep = `${tmpdir()}/${'long/'.repeat(30)}.node-agent`;
  const fallback = agentCtrlPath('r2', 'req-2', deep);
  strictEqual(fallback, join(tmpdir(), 'orch-ctrl-r2-req-2.sock'), '超 sun_path 上限回落临时目录短路径');
});
