/**
 * model/list helper（ADR-032 决策 5）：与 app-server 握手后打印 `{models:[...]}` 一行 JSON 即退。
 * 产品侧用 execFileSync 同步消费；握手零模型调用。
 */
import { spawn } from 'node:child_process';
import { JsonRpc } from './rpc.ts';
import { resolveCodexCommand } from './command.ts';

const cmd = resolveCodexCommand();
const child = spawn(cmd.file, [...cmd.preArgs, 'app-server', '--stdio'], {
  stdio: ['pipe', 'pipe', 'ignore'],
  windowsHide: true,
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
  const res = (await rpc.request('model/list', { includeHidden: false }, 15_000)) as { data?: unknown } | null;
  clearTimeout(timer);
  const models = Array.isArray(res?.data) ? res.data : [];
  rpc.close();
  child.kill();
  process.stdout.write(`${JSON.stringify({ models })}\n`, () => process.exit(0));
} catch (e) {
  clearTimeout(timer);
  process.stderr.write(`model/list 失败：${(e as Error).message}\n`);
  child.kill();
  process.exit(1);
}
