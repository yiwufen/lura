/**
 * model/list helper（ADR-032 决策 5）：与 app-server 握手后打印 `{models:[...]}` 一行 JSON 即退。
 * 产品侧用 execFileSync 同步消费；握手零模型调用。
 */
import { spawn } from 'node:child_process';
import { spawnPlan } from '../../../src/pathenv.ts';
import { JsonRpc } from './rpc.ts';
import { resolveCodexCommand } from './command.ts';

const cmd = resolveCodexCommand();
const plan = spawnPlan(cmd.file, [...cmd.preArgs, 'app-server', '--stdio']);
const child = spawn(plan.file, plan.args, {
  stdio: ['pipe', 'pipe', 'ignore'],
  windowsHide: true,
  ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
});

const timer = setTimeout(() => {
  process.stderr.write('model/list 超时\n');
  child.kill();
  process.exit(1);
}, 20_000);

try {
  const rpc = new JsonRpc(child, () => {});
  await rpc.request(
    'initialize',
    { clientInfo: { name: 'dsh-orchestra', title: 'dsh-orchestra model list', version: '0.1.0' }, capabilities: null },
    15_000,
  );
  rpc.notify('initialized');
  // 分页：nextCursor 非空即续拉（上限 10 页，防坏游标死循环）
  const models: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res = (await rpc.request('model/list', { includeHidden: false, ...(cursor !== undefined ? { cursor } : {}) }, 15_000)) as {
      data?: unknown;
      nextCursor?: unknown;
    } | null;
    if (Array.isArray(res?.data)) models.push(...res.data);
    cursor = typeof res?.nextCursor === 'string' && res.nextCursor.length > 0 ? res.nextCursor : undefined;
    if (cursor === undefined) break;
  }
  clearTimeout(timer);
  rpc.close();
  child.kill();
  process.stdout.write(`${JSON.stringify({ models })}\n`, () => process.exit(0));
} catch (e) {
  clearTimeout(timer);
  process.stderr.write(`model/list 失败：${(e as Error).message}\n`);
  child.kill();
  process.exit(1);
}
