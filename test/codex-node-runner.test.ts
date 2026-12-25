/**
 * Codex 节点桥接（ADR-032）离线验证：协议纯函数、宿主命令解析、JSON-RPC 行缓冲/退出 fail-all、
 * 桥接主路径（握手 → thread → turn → 上行 usage/tool/turn）、终态映射、下行 inject/cancel、
 * 握手与 thread 失败的 codex exec 黑盒回退。全部走假 codex 夹具，零模型调用。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { delimiter, join } from 'node:path';
import { createConnection, type Socket } from 'node:net';
import { makeFakeBin, tmpRoot } from './helpers.ts';
import {
  codexItemToTool,
  codexTurnReason,
  codexUsageToTokens,
  helloLine,
  toolSummary,
  turnLine,
  usageLine,
  type ProtocolLine,
} from '../packages/codex-node-runner/src/protocol.ts';
import { JsonRpc } from '../packages/codex-node-runner/src/rpc.ts';
import { resolveCodexCommand } from '../packages/codex-node-runner/src/command.ts';
import { runBridge, type CodexSandbox } from '../packages/codex-node-runner/src/bridge.ts';
import type { CodexCommand } from '../packages/codex-node-runner/src/command.ts';

const FAKE = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
const FAKE_CMD: CodexCommand = { file: process.execPath, preArgs: [FAKE] };

interface Recorded {
  kind: string;
  params: unknown;
}

function fakeSpawn(mode: string, record?: string) {
  return (cmd: CodexCommand, opts: { cwd: string; args: string[] }): ChildProcess =>
    spawn(cmd.file, [...cmd.preArgs, ...opts.args], {
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, FAKE_CODEX_MODE: mode, ...(record !== undefined ? { FAKE_CODEX_RECORD: record } : {}) },
    });
}

function readRecord(path: string): Recorded[] {
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as Recorded);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('codex 协议纯函数：tokenUsage 四桶换算（未命中输入 = 输入 − 缓存读）与坏值归零', () => {
  assert.deepEqual(
    codexUsageToTokens({ inputTokens: 100, cachedInputTokens: 40, outputTokens: 20, cacheWriteInputTokens: 5 }),
    { uncachedInputTokens: 60, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5 },
  );
  assert.deepEqual(codexUsageToTokens(undefined), { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, '缺席 = 全零');
  assert.deepEqual(
    codexUsageToTokens({ inputTokens: 'x', cachedInputTokens: NaN, outputTokens: 3 }),
    { uncachedInputTokens: 0, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
    '非有限数归零',
  );
  assert.deepEqual(
    codexUsageToTokens({ inputTokens: 10, cachedInputTokens: 50 }),
    { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 50, cacheWriteTokens: 0 },
    '缓存读超过输入总量不产生负数',
  );
});

test('codex 协议纯函数：终态 reason 映射（completed 无 reason；failed 按 token 语义分流；interrupted 原样）', () => {
  assert.equal(codexTurnReason('completed', null), undefined);
  assert.equal(codexTurnReason('completed', { message: 'ignored' }), undefined);
  assert.equal(codexTurnReason('interrupted', null), 'interrupted');
  assert.equal(codexTurnReason('failed', { message: 'token limit reached' }), 'max-tokens');
  assert.equal(codexTurnReason('failed', { message: 'maximum context length exceeded' }), 'max-tokens');
  assert.equal(codexTurnReason('failed', { message: 'network down' }), 'error');
  assert.equal(codexTurnReason('failed', { message: "You've hit your usage limit" }), 'error', '账号限额不是节点预算语义');
  assert.equal(codexTurnReason('failed', { message: 'Rate limit exceeded for requests' }), 'error', 'rate limit 归 error');
  assert.equal(codexTurnReason('failed', { message: 'quota exceeded' }), 'error');
  assert.equal(codexTurnReason('failed', { message: '401 Unauthorized: Your token has expired, please re-login' }), 'error', '鉴权失败不是 token 预算语义');
  assert.equal(codexTurnReason('failed', { message: 'invalid token' }), 'error');
  assert.equal(codexTurnReason('failed', { message: 'plan limit reached' }), 'error', '账号套餐限额归 error');
  assert.equal(codexTurnReason('failed', { message: 'You have hit your plan limit' }), 'error');
  assert.equal(codexTurnReason('failed', { message: 'max_tokens exceeded' }), 'max-tokens');
  assert.equal(codexTurnReason('failed', { message: 'exceeds the model max output tokens' }), 'max-tokens');
  assert.equal(codexTurnReason('failed', { message: 'Your input exceeds the context window' }), 'max-tokens');
  assert.equal(codexTurnReason('failed', { message: 42 }), 'error', '非字符串错误文本 = error');
  assert.equal(codexTurnReason('failed', null), 'error');
  assert.equal(codexTurnReason('weird-status', null), 'error', '未知状态 = error');
  assert.equal(codexTurnReason(undefined, undefined), 'error');
});

test('codex 协议纯函数：ThreadItem → tool 行（工具型映射；非工具型 null；摘要截断不内联长参数）', () => {
  assert.deepEqual(codexItemToTool({ type: 'commandExecution', command: 'npm test' }), { name: 'command', summary: 'npm test' });
  assert.deepEqual(
    codexItemToTool({ type: 'fileChange', changes: [{ path: 'a.ts' }, { path: 'b.ts' }, { diff: 'x' }] }),
    { name: 'file-change', summary: '["a.ts","b.ts"]' },
  );
  assert.deepEqual(codexItemToTool({ type: 'mcpToolCall', server: 'fs', tool: 'read', arguments: { p: 1 } }), { name: 'mcp:fs/read', summary: '{"p":1}' });
  assert.deepEqual(codexItemToTool({ type: 'dynamicToolCall', tool: 't', arguments: 'x' }), { name: 'dynamic:t', summary: 'x' });
  assert.deepEqual(codexItemToTool({ type: 'webSearch', query: 'q' }), { name: 'web-search', summary: 'q' });
  assert.deepEqual(
    codexItemToTool({ type: 'collabAgentToolCall', tool: 'spawn', prompt: 'do x', receiverThreadIds: ['t1'] }),
    { name: 'collab:spawn', summary: 'do x' },
  );
  assert.deepEqual(
    codexItemToTool({ type: 'imageGeneration', revisedPrompt: 'a cat', savedPath: 'p.png' }),
    { name: 'image-generation', summary: 'a cat' },
  );
  assert.deepEqual(codexItemToTool({ type: 'sleep', durationMs: 1500 }), { name: 'sleep', summary: '1500' });
  assert.equal(codexItemToTool({ type: 'agentMessage', text: 'hi' }), null, '非工具型条目不上行');
  assert.equal(codexItemToTool({ type: 'reasoning' }), null);
  assert.equal(codexItemToTool({}), null);
  const long = codexItemToTool({ type: 'commandExecution', command: 'x'.repeat(500) })!;
  assert.ok(long.summary.length <= 101 && long.summary.endsWith('…'), '摘要截断');
  assert.equal(toolSummary({ a: 1 }), '{"a":1}');
  assert.equal(toolSummary('x'.repeat(150)).length, 101);
  assert.equal(toolSummary(undefined), '');
  const circular: Record<string, unknown> = {};
  circular['self'] = circular;
  assert.equal(toolSummary(circular), '', '循环引用不抛');
});

test('codex 协议行构造：与 node-plugin 同形（hello 带 proto；turn/usage 原样透传）', () => {
  assert.deepEqual(helloLine('codex-node-runner@0.1.0'), { proto: 1, type: 'hello', impl: 'codex-node-runner@0.1.0' });
  assert.deepEqual(turnLine(2, 'max-tokens'), { type: 'turn', n: 2, reason: 'max-tokens' });
  assert.deepEqual(turnLine(1, undefined), { type: 'turn', n: 1, reason: undefined });
  const tokens = { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 };
  assert.deepEqual(usageLine(1, tokens), { type: 'usage', turn: 1, tokens });
});

test('codex 宿主命令解析：缺省 codex；ORCH_CODEX_CMD_JSON = [file, ...preArgs]；坏形回落', () => {
  assert.deepEqual(resolveCodexCommand({}), { file: 'codex', preArgs: [] });
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: '' }), { file: 'codex', preArgs: [] }, '空串 = 缺省');
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: '["node", "/x/codex.js"]' }), { file: 'node', preArgs: ['/x/codex.js'] });
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: '["/bin/codex"]' }), { file: '/bin/codex', preArgs: [] });
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: 'not-json' }), { file: 'codex', preArgs: [] }, '坏 JSON 回落');
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: '[]' }), { file: 'codex', preArgs: [] }, '空数组回落');
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: '["a", 1]' }), { file: 'codex', preArgs: [] }, '非字符串元素回落');
  assert.deepEqual(resolveCodexCommand({ ORCH_CODEX_CMD_JSON: '"str"' }), { file: 'codex', preArgs: [] }, '非数组回落');
});

test('codex JSON-RPC：跨 chunk 行缓冲拼接、通知分发、响应按 id 多路复用、宿主退出 fail-all', async (t: TestContext) => {
  // 子进程：把一条响应拆成两段写入（同一行内分段、不插其他行——行协议不允许交错），并对第二个请求延迟应答
  const script = `
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf('\\n')) !== -1) {
        const raw = buf.slice(0, nl); buf = buf.slice(nl + 1);
        if (!raw.trim()) continue;
        const m = JSON.parse(raw);
        if (m.method === 'initialize') {
          const out = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { ok: true } }) + '\\n';
          const half = Math.floor(out.length / 2);
          process.stdout.write(out.slice(0, half));
          setTimeout(() => {
            process.stdout.write(out.slice(half));
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'n/ote', params: { k: 1 } }) + '\\n');
          }, 10);
        } else if (m.method === 'slow') {
          setTimeout(() => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: 'late' }) + '\\n'), 80);
        } else {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: 7, message: 'nope' } }) + '\\n');
        }
      }
    });
  `;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const notes: { method: string; params: unknown }[] = [];
  const rpc = new JsonRpc(child, (method, params) => notes.push({ method, params }));
  t.after(() => {
    rpc.close();
    try {
      child.kill();
    } catch {
      // 已退出
    }
  });
  assert.deepEqual(await rpc.request('initialize', {}, 2_000), { ok: true }, '分段写入仍拼成一条');
  const [slow, bad] = await Promise.allSettled([rpc.request('slow', {}, 2_000), rpc.request('bad', {}, 2_000)]);
  assert.equal(slow.status, 'fulfilled');
  assert.equal((slow as PromiseFulfilledResult<unknown>).value, 'late');
  assert.equal(bad.status, 'rejected');
  assert.match(String((bad as PromiseRejectedResult).reason.message), /nope.*code=7/);
  assert.deepEqual(notes, [{ method: 'n/ote', params: { k: 1 } }], '通知进 handler');
  // 宿主退出 → pending fail-all（不悬挂）
  const hang = rpc.request('slow', {}, 5_000);
  child.kill();
  await assert.rejects(hang, /已退出/);
  await assert.rejects(rpc.request('slow', {}, 1_000), /已退出/, '退出后发送即拒');
});


test('codex JSON-RPC：宿主 stdin EPIPE（exit 事件未到的窗口）不崩桥接——pending 全部拒绝，后续 send 立即失败', async () => {
  // 宿主已退但 child 'exit' 尚未派发的窗口：stdin 写入以 error 事件上报；无监听的流会把进程炸掉
  const fake = new EventEmitter() as unknown as ChildProcess;
  const stdin = new PassThrough();
  Object.assign(fake, { stdin, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
  const rpc = new JsonRpc(fake, () => {});
  const pending = rpc.request('slow', {}, 2_000);
  stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  await assert.rejects(pending, /stdin/);
  await assert.rejects(rpc.request('after-epipe', {}, 2_000), /stdin/);
  assert.equal(rpc.hasExited, true, 'stdin EPIPE 视同宿主退出');
});

test('codex JSON-RPC：服务端请求（id+method，id 与客户端 pending 重叠）不误消费 pending——回 -32601，响应仍按 id 配对', async () => {
  // 宿主服务端请求 id 从 0 起整数递增，客户端从 1 起：{id:1, method} 若先查 pending 会把 turn/steer 误 resolve 成 undefined
  const fake = new EventEmitter() as unknown as ChildProcess;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  Object.assign(fake, { stdin, stdout, stderr: new PassThrough(), exitCode: null, signalCode: null });
  const notes: string[] = [];
  const rpc = new JsonRpc(fake, (method) => notes.push(method));
  const writes: string[] = [];
  stdin.on('data', (c: Buffer) => writes.push(c.toString('utf8')));
  const pending = rpc.request('turn/steer', {}, 2_000);
  await sleep(10);
  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'item/tool/requestUserInput', params: { questions: [] } })}\n`);
  await sleep(20);
  assert.deepEqual(
    writes.map((w) => JSON.parse(w) as { id?: unknown; error?: { code?: unknown } }).at(-1),
    { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'bridge does not serve server requests' } },
    '服务端请求得到 -32601 回复，宿主不悬挂',
  );
  assert.deepEqual(notes, ['item/tool/requestUserInput'], '服务端请求也进通知处理（零语义）');
  // pending 仍在：同一 id 的真正响应到达才 resolve
  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } })}\n`);
  assert.deepEqual(await pending, { ok: true });
});

test('codex 桥接：宿主写完 turn/completed 立刻退出——exit 不抢在 stdout 数据之前判失败', async (t) => {
  const cwd = tmpRoot(t);
  const lines: ProtocolLine[] = [];
  const code = await runBridge({
    jobText: 'j',
    cwd,
    sandbox: 'workspace-write',
    codexCommand: FAKE_CMD,
    spawnCodex: fakeSpawn('exit-after-complete'),
    emit: (l) => lines.push(l),
    log: () => {},
  });
  assert.equal(code, 0, JSON.stringify(lines));
  assert.deepEqual(lines.find((l) => l.type === 'turn'), { type: 'turn', n: 1, reason: undefined }, 'completed 不被记成 error');
});

test('codex model-list：宿主经 PATH 上的 npm 形态 shim（spawnPlan 方言）握手；分页 nextCursor 续拉到空', async (t) => {
  const root = tmpRoot(t);
  const record = join(root, 'model-list.jsonl');
  const bin = join(root, 'bin');
  makeFakeBin(
    bin,
    'codex',
    `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [${JSON.stringify(FAKE)}, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
`,
  );
  const out = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [join(import.meta.dirname, '..', 'packages', 'codex-node-runner', 'src', 'model-list.ts')],
      {
        env: {
          ...process.env,
          PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
          FAKE_CODEX_MODE: 'model-pages',
          FAKE_CODEX_RECORD: record,
          ORCH_CODEX_CMD_JSON: '',
        },
        timeout: 30_000,
      },
      (err, stdout, stderr) =>
        resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
  assert.equal(out.code, 0, out.stderr + out.stdout);
  const models = (JSON.parse(out.stdout) as { models: { id: string }[] }).models.map((m) => m.id);
  assert.deepEqual(models, ['gpt-fake', 'gpt-fake-mini'], '两页型号都在');
  const cursors = readRecord(record)
    .filter((r) => r.kind === 'model/list')
    .map((r) => (r.params as { cursor?: string }).cursor);
  assert.deepEqual(cursors, [undefined, 'p2'], '第二页带 nextCursor 续拉，为空即停');
});

test('codex 桥接主路径：initialize → thread/start → turn/start，usage/tool/turn 上行，退出码 0', async (t: TestContext) => {
  const cwd = tmpRoot(t);
  const record = join(cwd, 'record.jsonl');
  const lines: ProtocolLine[] = [];
  const code = await runBridge({
    jobText: '在仓库里加一行 README 并提交',
    cwd,
    model: 'gpt-fake',
    effort: 'high',
    sandbox: 'workspace-write',
    repoDir: '/repo-extra',
    persona: '你是编码工程师（coder）',
    codexCommand: FAKE_CMD,
    spawnCodex: fakeSpawn('', record),
    emit: (l) => lines.push(l),
    log: () => {},
  });
  assert.equal(code, 0);
  assert.deepEqual(
    lines.map((l) => l.type),
    ['hello', 'usage', 'tool', 'turn'],
  );
  const hello = lines[0] as { type: 'hello'; impl: string };
  assert.match(hello.impl, /^@lura\/codex-node-runner@/);
  assert.deepEqual((lines[1] as { tokens: unknown }).tokens, {
    uncachedInputTokens: 60,
    outputTokens: 20,
    cacheReadTokens: 40,
    cacheWriteTokens: 5,
  });
  assert.deepEqual(lines[2], { type: 'tool', name: 'command', summary: 'npm test' });
  assert.deepEqual(lines[3], { type: 'turn', n: 1, reason: undefined }, 'completed = 无 reason');

  const rec = readRecord(record);
  const init = rec.find((r) => r.kind === 'initialize')!.params as { clientInfo: { name: string } };
  assert.equal(init.clientInfo.name, 'lura');
  const ts = rec.find((r) => r.kind === 'thread/start')!.params as Record<string, unknown>;
  assert.equal(ts['cwd'], cwd);
  assert.equal(ts['approvalPolicy'], 'never');
  assert.equal(ts['sandbox'], 'workspace-write');
  assert.equal(ts['ephemeral'], undefined, '会话落盘（ADR-032 修订四）：不传 ephemeral，rollout 由 Codex 自首轮 turn 起写入其会话目录');
  assert.equal(ts['model'], 'gpt-fake');
  assert.equal(ts['developerInstructions'], '你是编码工程师（coder）', 'preset persona → developerInstructions');
  assert.deepEqual(ts['config'], {
    'sandbox_workspace_write.writable_roots': ['/repo-extra'],
    'sandbox_workspace_write.network_access': true,
  });
  const turn = rec.find((r) => r.kind === 'turn/start')!.params as { threadId: string; input: { type: string; text: string }[]; effort?: string };
  assert.equal(turn.threadId, 'th-fake');
  assert.deepEqual(turn.input, [{ type: 'text', text: '在仓库里加一行 README 并提交', text_elements: [] }], 'job 文本恒为单个输入元素');
  assert.equal(turn.effort, 'high');
});

test('codex 桥接终态：failed → 退出 1 + reason（token 语义 = max-tokens，其他 = error）；interrupted → interrupted', async (t: TestContext) => {
  const cwd = tmpRoot(t);
  const run = async (mode: string, error?: string): Promise<{ code: number; last: ProtocolLine | undefined }> => {
    const lines: ProtocolLine[] = [];
    const old = process.env.FAKE_CODEX_ERROR;
    if (error !== undefined) process.env.FAKE_CODEX_ERROR = error;
    try {
      const code = await runBridge({
        jobText: 'j',
        cwd,
        codexCommand: FAKE_CMD,
        spawnCodex: fakeSpawn(mode),
        emit: (l) => lines.push(l),
        log: () => {},
      });
      return { code, last: lines.at(-1) };
    } finally {
      if (old === undefined) delete process.env.FAKE_CODEX_ERROR;
      else process.env.FAKE_CODEX_ERROR = old;
    }
  };
  const maxTokens = await run('failed');
  assert.equal(maxTokens.code, 1);
  assert.deepEqual(
    maxTokens.last,
    { type: 'turn', n: 1, reason: 'max-tokens', error: 'token limit reached' },
    '夹具默认错误 = token limit reached；宿主错误文本随 turn 行落盘（run 事件是不依赖会话档的主读面）',
  );
  const other = await run('failed', 'network down');
  assert.equal(other.code, 1);
  assert.deepEqual(other.last, { type: 'turn', n: 1, reason: 'error', error: 'network down' });
  const interrupted = await run('interrupt');
  assert.equal(interrupted.code, 1);
  assert.deepEqual(interrupted.last, { type: 'turn', n: 1, reason: 'interrupted' });
});

test('codex 桥接回退：握手失败 / thread 失败 → codex exec 黑盒（argv 事实：cwd、沙箱、型号、深度、人格、job 末位）', async (t: TestContext) => {
  const cwd = tmpRoot(t);
  for (const mode of ['handshake-fail', 'thread-fail']) {
    const calls: { cmd: CodexCommand; args: string[]; cwd: string }[] = [];
    const lines: ProtocolLine[] = [];
    const logs: string[] = [];
    const code = await runBridge({
      jobText: '黑盒也要交付',
      cwd,
      model: 'gpt-fake',
      effort: 'medium',
      sandbox: 'workspace-write',
      repoDir: '/repo-extra',
      persona: 'P',
      codexCommand: FAKE_CMD,
      spawnCodex: fakeSpawn(mode),
      emit: (l) => lines.push(l),
      log: (m) => logs.push(m),
      execFallback: async (cmd, args, c) => {
        calls.push({ cmd, args, cwd: c });
        return 0;
      },
    });
    assert.equal(code, 0, `${mode}：回退退出码透传`);
    assert.equal(calls.length, 1, `${mode}：恰一次回退`);
    assert.equal(calls[0]!.cmd.file, process.execPath, '回退沿用同一宿主命令前缀');
    assert.equal(calls[0]!.cwd, cwd);
    assert.deepEqual(calls[0]!.args, [
      'exec', '-C', cwd,
      '--add-dir', '/repo-extra', '-c', 'sandbox_workspace_write.network_access=true',
      '-s', 'workspace-write',
      '-m', 'gpt-fake',
      '-c', 'model_reasoning_effort=medium',
      '-c', 'developer_instructions=P',
      '--skip-git-repo-check', '黑盒也要交付',
    ]);
    assert.deepEqual(lines, [], '黑盒回退不产协议行（宿主无上行）');
    assert.ok(logs.some((l) => /回退 codex exec 黑盒/.test(l)), '回退经 stderr 说明');
  }
  // 全权限 / 无额外写根：不带 --add-dir 与 network 配置
  const plain: string[][] = [];
  await runBridge({
    jobText: 'j',
    cwd,
    sandbox: 'danger-full-access',
    codexCommand: FAKE_CMD,
    spawnCodex: fakeSpawn('handshake-fail'),
    emit: () => {},
    log: () => {},
    execFallback: async (_cmd, args) => {
      plain.push(args);
      return 1;
    },
  });
  assert.deepEqual(plain[0], ['exec', '-C', cwd, '-s', 'danger-full-access', '--skip-git-repo-check', 'j']);
  // 回退真实 spawn 路径：夹具 exec 形态记录 argv 并按 FAKE_CODEX_EXEC_CODE 退出
  const record = join(cwd, 'exec.jsonl');
  // 黑盒回退的 spawn 继承宿主 env（无测试缝）——记录路径经父进程 env 传入
  const oldRecord = process.env.FAKE_CODEX_RECORD;
  process.env.FAKE_CODEX_RECORD = record;
  let code: number;
  try {
    code = await runBridge({
      jobText: '真实 spawn 回退',
      cwd,
      codexCommand: FAKE_CMD,
      spawnCodex: fakeSpawn('thread-fail'),
      emit: () => {},
      log: () => {},
    });
  } finally {
    if (oldRecord === undefined) delete process.env.FAKE_CODEX_RECORD;
    else process.env.FAKE_CODEX_RECORD = oldRecord;
  }
  assert.equal(code, 0);
  // thread-fail 形态：握手成功已被记录，回退的 exec 记录紧随其后（黑盒只记录 argv）
  assert.deepEqual(
    readRecord(record).filter((r) => r.kind === 'exec'),
    [{ kind: 'exec', params: ['exec', '-C', cwd, '-s', 'workspace-write', '--skip-git-repo-check', '真实 spawn 回退'] }],
  );
});

test('codex 桥接下行：inject → turn/steer（expectedTurnId 对齐）、cancel → turn/interrupt；拒绝时如实回错', async (t: TestContext) => {
  const cwd = tmpRoot(t);
  const sock = process.platform === 'win32'
    ? `\\\\.\\pipe\\lura-codex-test-${process.pid}-${String(process.hrtime.bigint())}`
    : join(cwd, 'ctrl.sock');
  const record = join(cwd, 'record.jsonl');
  const lines: ProtocolLine[] = [];
  // 宿主句柄由测试持有：断言在 cancel 之前失败时也收尾 hang 模式的假宿主——否则其 stdio
  // 句柄让测试进程永不退出（整套 node --test 悬挂，失败详情永不落盘）
  const hosts: ChildProcess[] = [];
  const host = (mode: string, recordFile: string) => (cmd: CodexCommand, opts: { cwd: string; args: string[] }) => {
    const child = fakeSpawn(mode, recordFile)(cmd, opts);
    hosts.push(child);
    return child;
  };
  t.after(() => {
    for (const h of hosts) {
      if (h.exitCode === null && h.signalCode === null) h.kill();
    }
  });
  const done = runBridge({
    jobText: 'hang 直到被取消',
    cwd,
    ctrlSocket: sock,
    codexCommand: FAKE_CMD,
    spawnCodex: host('hang', record),
    emit: (l) => lines.push(l),
    log: () => {},
  });
  const client = await connectRetry(sock);
  t.after(() => client.destroy());
  assert.deepEqual(await injectOnceTurnReady(client, record, '补充约束：不要动测试'), { ok: true });
  assert.deepEqual(await roundTrip(client, { cmd: 'cancel' }), { ok: true });
  assert.equal(await done, 1);
  assert.deepEqual(lines.at(-1), { type: 'turn', n: 1, reason: 'interrupted' });
  const rec = readRecord(record);
  const steer = rec.find((r) => r.kind === 'turn/steer')!.params as { threadId: string; expectedTurnId: string; input: { text: string }[] };
  assert.equal(steer.threadId, 'th-fake');
  assert.equal(steer.expectedTurnId, 'turn-fake', 'steer 带当前 turn id（过期注入由宿主拒绝）');
  assert.equal(steer.input[0]!.text, '补充约束：不要动测试');
  const interrupt = rec.find((r) => r.kind === 'turn/interrupt')!.params as { threadId: string; turnId: string };
  assert.equal(interrupt.threadId, 'th-fake');
  assert.equal(interrupt.turnId, 'turn-fake');

  // steer 被宿主拒绝：ok:false + 原因（supervisor 据此记投递失败，不静默）。
  // 同样 hang：否则 turn 自动完成后桥接即收尾、下行端点随之关闭（与真实取消竞争）
  const sock2 = process.platform === 'win32' ? `\\\\.\\pipe\\lura-codex-test2-${process.pid}` : join(cwd, 'ctrl2.sock');
  const record2 = join(cwd, 'record2.jsonl');
  const done2 = runBridge({
    jobText: 'hang',
    cwd,
    ctrlSocket: sock2,
    codexCommand: FAKE_CMD,
    spawnCodex: host('steer-reject,hang', record2),
    emit: () => {},
    log: () => {},
  });
  const c2 = await connectRetry(sock2);
  t.after(() => c2.destroy());
  const rejected = await injectOnceTurnReady(c2, record2, 'x');
  assert.equal(rejected.ok, false);
  assert.match(String(rejected.error), /steer: .*expectedTurnId mismatch/);
  assert.deepEqual(await roundTrip(c2, { cmd: 'nonsense' }), { ok: false, error: 'unknown-command' });
  assert.deepEqual(await roundTrip(c2, { cmd: 'cancel' }), { ok: true });
  assert.equal(await done2, 1);
});

async function connectRetry(sock: string): Promise<Socket> {
  let lastErr: unknown = null;
  // 预算而非次数：宿主启动 + 握手 + 监听在慢机上可远超 150×20ms，连接只在监听后成功
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      return await new Promise<Socket>((resolve, reject) => {
        const s = createConnection(sock);
        s.once('connect', () => resolve(s));
        s.once('error', reject);
      });
    } catch (e) {
      lastErr = e;
      await sleep(20);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('ctrl socket 连接超时');
}

function roundTrip(sock: Socket, payload: unknown): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk: Buffer): void => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      sock.off('data', onData);
      try {
        resolve(JSON.parse(buf.slice(0, nl)) as { ok: boolean; error?: string });
      } catch (e) {
        reject(e);
      }
    };
    sock.on('data', onData);
    sock.write(`${JSON.stringify(payload)}\n`);
  });
}

/**
 * 下行就绪同步（确定性，零固定 sleep）：ctrl 通道 listening 早于桥接处理 turn/start 应答——在那之前
 * inject 被桥接如实回 no-turn（currentTurnId 未就位），不是注入失效。先等宿主 records 出现
 * turn/start（桥接已发出 turn 请求），再以桥接回执为条件轮询：no-turn = 尚未就绪，继续等；
 * 其余回执 = 就绪后的真实结果。到期限仍 no-turn = 桥接从未进入 turn，如实失败。
 */
async function injectOnceTurnReady(sock: Socket, record: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const deadline = Date.now() + 20_000;
  while (!existsSync(record) || !readFileSync(record, 'utf8').includes('"kind":"turn/start"')) {
    if (Date.now() > deadline) throw new Error('ctrl 下行就绪超时：宿主未收到 turn/start');
    await sleep(10);
  }
  for (;;) {
    const res = await roundTrip(sock, { cmd: 'inject', text });
    if (res.error !== 'no-turn') return res;
    if (Date.now() > deadline) throw new Error(`ctrl 下行就绪超时：inject 持续收到 ${JSON.stringify(res)}`);
    await sleep(10);
  }
}


test('Codex 用户图片：桥接首轮 localImage，黑盒回退 --image（ADR-039，零模型）', async (t: TestContext) => {
  const cwd = tmpRoot(t);
  const inputDir = join(cwd, '.lura-input');
  mkdirSync(join(inputDir, 'files'), { recursive: true });
  const image = 'image-protocol-bytes';
  writeFileSync(join(inputDir, 'files', '01-camera.png'), image);
  writeFileSync(join(inputDir, 'manifest.json'), JSON.stringify({
    version: 1,
    files: [{ name: 'camera.png', mediaType: 'image/png', size: image.length, blob: 'a'.repeat(40), path: 'files/01-camera.png' }],
  }));
  const record = join(cwd, 'record.jsonl');
  const lines: ProtocolLine[] = [];
  const logs: string[] = [];
  const code = await runBridge({
    jobText: '看图交付',
    cwd,
    inputDir,
    codexCommand: FAKE_CMD,
    spawnCodex: fakeSpawn('', record),
    emit: (line) => lines.push(line),
    log: (line) => logs.push(line),
  });
  assert.equal(code, 0, `${logs.join('\n')} ${JSON.stringify(lines)}`);
  const turn = readRecord(record).find((r) => r.kind === 'turn/start')!.params as { input: unknown[] };
  assert.deepEqual(turn.input, [
    { type: 'text', text: '看图交付', text_elements: [] },
    { type: 'localImage', path: join(inputDir, 'files', '01-camera.png') },
  ]);

  const calls: string[][] = [];
  await runBridge({
    jobText: '看图交付',
    cwd,
    inputDir,
    codexCommand: FAKE_CMD,
    spawnCodex: fakeSpawn('handshake-fail'),
    emit: () => {},
    log: () => {},
    execFallback: async (_cmd, args) => {
      calls.push(args);
      return 0;
    },
  });
  assert.ok(calls[0]!.includes('--image'));
  assert.ok(calls[0]!.includes(join(inputDir, 'files', '01-camera.png')));
  assert.equal(calls[0]!.at(-1), '看图交付', 'job 文本仍在 argv 最后');
});
