/**
 * Antigravity（agy）ACP 桥接（ADR-040）离线验证：
 * 协议纯函数（snake_case/camelCase 四桶换算、stopReason/错误文本分流、tool/usage 更新映射、权限选择）、
 * 命令解析、AcpJsonRpc（行拼接、服务端请求分派、EPIPE 保护、stdout 排空宽限）、
 * 桥接主路径（initialize → session/new → set_config_option → session/prompt → 上行 hello/usage/tool/turn）、
 * 权限自动放行、下行 inject（mid-turn steering）与 cancel（session/cancel）、
 * 握手/建会话失败回退 agy -p、ADR-039 原生图片 ACP block 编码 + 20 MiB/30 MiB 拒绝 + 含图拒绝静默回退黑盒。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { join } from 'node:path';
import { createConnection, type Socket } from 'node:net';
import { tmpRoot } from './helpers.ts';
import {
  agySessionUpdateToTool,
  agySessionUpdateToUsage,
  agyStopReasonToTurnReason,
  agyUsageToTokens,
  helloLine,
  selectPermissionOutcome,
  toolSummary,
  turnLine,
  usageLine,
  type ProtocolLine,
} from '../packages/agy-node-runner/src/protocol.ts';
import { AcpJsonRpc } from '../packages/agy-node-runner/src/rpc.ts';
import { resolveAgyCommand, type AgyCommand } from '../packages/agy-node-runner/src/command.ts';
import { AGY_ACP_MAX_IMAGE_BYTES, agyPromptBlocks, formatAgyPromptText } from '../packages/agy-node-runner/src/input.ts';
import { matchEffortOptionValue, runBridge } from '../packages/agy-node-runner/src/bridge.ts';
import { attachmentTreePath } from '../src/task-input/contract.ts';

const FAKE = join(import.meta.dirname, 'fixtures', 'fake-agy.mjs');
const MODEL_LIST = join(import.meta.dirname, '..', 'packages', 'agy-node-runner', 'src', 'model-list.ts');
const FAKE_CMD: AgyCommand = { file: process.execPath, preArgs: [FAKE] };

interface Recorded {
  kind: string;
  params: unknown;
}

function fakeSpawn(mode: string, record?: string, extraEnv: Record<string, string> = {}) {
  return (cmd: AgyCommand, opts: { cwd: string; args: string[] }): ChildProcess =>
    spawn(cmd.file, [...cmd.preArgs, ...opts.args], {
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        FAKE_AGY_MODE: mode,
        ...(record !== undefined ? { FAKE_AGY_RECORD: record } : {}),
        ...extraEnv,
      },
    });
}

function readRecord(path: string): Recorded[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Recorded);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function sendCtrl(sockPath: string, payload: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    const s: Socket = createConnection(sockPath, () => {
      s.end(`${JSON.stringify(payload)}\n`, () => resolve());
    });
    s.on('error', reject);
  });
}

test('agy 协议纯函数：四桶用量换算（Antigravity snake_case 与 agy 1.6.4 ACP camelCase 均不重减缓存读）', () => {
  // Antigravity 原生 snake_case：input_tokens 已是未命中输入，output_tokens 已含 thinking_tokens
  assert.deepEqual(
    agyUsageToTokens({ input_tokens: 278, output_tokens: 4, cache_read_tokens: 30214, thinking_tokens: 2, total_tokens: 282 }),
    { uncachedInputTokens: 278, outputTokens: 4, cacheReadTokens: 30214, cacheWriteTokens: 0 },
  );
  // agy 1.6.4 实测 ACP camelCase：inputTokens 与 cachedReadTokens 互斥（均为未命中输入），不得相减
  assert.deepEqual(
    agyUsageToTokens({ inputTokens: 15510, cachedReadTokens: 10796, cachedWriteTokens: 5, outputTokens: 746, thoughtTokens: 200 }),
    { uncachedInputTokens: 15510, outputTokens: 746, cacheReadTokens: 10796, cacheWriteTokens: 5 },
  );
  // 缺字段或非法值不发射虚假零读数
  assert.equal(agyUsageToTokens(undefined), null);
  assert.equal(agyUsageToTokens({ inputTokens: 'bad', outputTokens: NaN }), null);
});

test('agy 协议纯函数：stopReason 与错误文本分流（鉴权/配额严格归 error，不误判 max-tokens）', () => {
  assert.equal(agyStopReasonToTurnReason('end_turn'), undefined);
  assert.equal(agyStopReasonToTurnReason('cancelled'), 'interrupted');
  assert.equal(agyStopReasonToTurnReason('max_tokens'), 'max-tokens');
  assert.equal(agyStopReasonToTurnReason('refusal'), 'error');
  assert.equal(agyStopReasonToTurnReason('error', 'maximum context length exceeded'), 'max-tokens');
  assert.equal(agyStopReasonToTurnReason('error', 'token limit reached'), 'max-tokens');
  assert.equal(agyStopReasonToTurnReason('error', '401 Unauthorized: token expired, please re-login'), 'error');
  assert.equal(agyStopReasonToTurnReason('error', 'Rate limit exceeded'), 'error');
  assert.equal(agyStopReasonToTurnReason('error', 'quota exceeded for project'), 'error');
  assert.equal(agyStopReasonToTurnReason('error', 'plan limit reached'), 'error');
  assert.equal(agyStopReasonToTurnReason('error', 'network reset'), 'error');
});

test('agy 协议纯函数：session/update 工具/用量映射（含 _meta.antigravity.turnUsage）与权限选项选择', () => {
  assert.deepEqual(
    agySessionUpdateToTool({ sessionUpdate: 'tool_call', kind: 'execute', title: 'Run test', rawInput: { command: 'npm test' } }),
    { name: 'execute', summary: '{"command":"npm test"}' },
  );
  assert.equal(agySessionUpdateToTool({ sessionUpdate: 'tool_call_update', kind: 'execute' }), null);
  assert.equal(agySessionUpdateToTool({ sessionUpdate: 'agent_message_chunk', content: { text: 'hi' } }), null);
  assert.deepEqual(
    agySessionUpdateToUsage({ sessionUpdate: 'usage_update', usage: { input_tokens: 10, output_tokens: 5 } }),
    { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );
  assert.deepEqual(
    agySessionUpdateToUsage({
      sessionUpdate: 'usage_update',
      used: 12319,
      size: 1048576,
      _meta: {
        antigravity: {
          turnUsage: { inputTokens: 12300, outputTokens: 19, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 17, totalTokens: 12319 },
        },
      },
    }),
    { uncachedInputTokens: 12300, outputTokens: 19, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );
  assert.deepEqual(
    selectPermissionOutcome({
      options: [
        { optionId: 'r1', kind: 'reject_once' },
        { optionId: 'a1', kind: 'allow_once' },
        { optionId: 'a2', kind: 'allow_always' },
      ],
    }),
    { outcome: { outcome: 'selected', optionId: 'a2' } },
  );
  assert.deepEqual(
    selectPermissionOutcome({ options: [{ optionId: 'a1', kind: 'allow_once' }] }),
    { outcome: { outcome: 'selected', optionId: 'a1' } },
  );
  // 只有 reject_* 选项时绝不选拒绝项，诚实返回 cancelled
  assert.deepEqual(
    selectPermissionOutcome({
      options: [
        { optionId: 'r1', kind: 'reject_once' },
        { optionId: 'r2', kind: 'reject_always' },
      ],
    }),
    { outcome: { outcome: 'cancelled' } },
  );
  // 无 kind 标记的中性选项仍可兜底选择
  assert.deepEqual(
    selectPermissionOutcome({ options: [{ optionId: 'neutral-1' }] }),
    { outcome: { outcome: 'selected', optionId: 'neutral-1' } },
  );
  assert.deepEqual(selectPermissionOutcome({ options: [] }), { outcome: { outcome: 'cancelled' } });

  assert.deepEqual(helloLine('agy-node-runner@0.1.0'), { proto: 1, type: 'hello', impl: 'agy-node-runner@0.1.0' });
  assert.deepEqual(turnLine(1, 'max-tokens', 'boom'), { type: 'turn', n: 1, reason: 'max-tokens', error: 'boom' });
  assert.deepEqual(
    usageLine(1, { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 }),
    { type: 'usage', turn: 1, tokens: { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 } },
  );
  assert.equal(toolSummary('x'.repeat(150)).length, 101);
});

test('agy 命令解析：缺省 agy；ORCH_AGY_CMD_JSON 覆盖与坏形回落', () => {
  assert.deepEqual(resolveAgyCommand({}), { file: 'agy', preArgs: [] });
  assert.deepEqual(resolveAgyCommand({ ORCH_AGY_CMD_JSON: '["node","/a/fake.mjs"]' }), { file: 'node', preArgs: ['/a/fake.mjs'] });
  assert.deepEqual(resolveAgyCommand({ ORCH_AGY_CMD_JSON: 'bad-json' }), { file: 'agy', preArgs: [] });
  assert.deepEqual(resolveAgyCommand({ ORCH_AGY_CMD_JSON: '[]' }), { file: 'agy', preArgs: [] });
});

test('AcpJsonRpc：多字节 UTF-8 分片解码 + id:null 通知 + 服务端请求不互串 + stdin EPIPE 保持 hasExited=false', async () => {
  const fake = new EventEmitter() as unknown as ChildProcess;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  Object.assign(fake, { stdin, stdout, stderr: new PassThrough(), exitCode: null, signalCode: null });
  const writes: string[] = [];
  const notifications: { method: string; params: unknown }[] = [];
  stdin.on('data', (c: Buffer) => writes.push(c.toString('utf8')));

  const rpc = new AcpJsonRpc(
    fake,
    (method, params) => notifications.push({ method, params }),
    (method) =>
      method === 'session/request_permission'
        ? { handled: true, result: { outcome: { outcome: 'selected', optionId: 'ok' } } }
        : { handled: false },
  );
  const pending = rpc.request('session/prompt', {}, 2_000);
  await sleep(10);
  // 服务端请求与客户端 pending 使用同一 id=1：必须分流处理，不能误 resolve pending
  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session/request_permission', params: {} })}\n`);
  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'unknown/server_req', params: {} })}\n`);
  // id: null + method 属于通知，不得回 -32601
  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, method: 'session/update', params: { tag: 'null-id' } })}\n`);
  // 多字节 UTF-8（中文）跨 chunk 边界切分，不得产生 \uFFFD
  const utf8Line = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { text: '中文分片测试' } })}\n`, 'utf8');
  const splitAt = utf8Line.indexOf(0xe4) + 1;
  stdout.write(utf8Line.subarray(0, splitAt));
  stdout.write(utf8Line.subarray(splitAt));
  await sleep(20);
  const parsedWrites = writes.join('').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.deepEqual(parsedWrites.find((m) => m['id'] === 1 && 'result' in m), {
    jsonrpc: '2.0',
    id: 1,
    result: { outcome: { outcome: 'selected', optionId: 'ok' } },
  });
  assert.equal((parsedWrites.find((m) => m['id'] === 2) as { error?: { code?: number } })?.error?.code, -32601);
  assert.ok(!parsedWrites.some((m) => m['id'] === null), 'id:null 通知不得当作服务端请求回复');
  assert.deepEqual(notifications, [
    { method: 'session/update', params: { tag: 'null-id' } },
    { method: 'session/update', params: { text: '中文分片测试' } },
  ]);

  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { stopReason: 'end_turn' } })}\n`);
  assert.deepEqual(await pending, { stopReason: 'end_turn' });

  // stdin EPIPE 不崩进程、挂起及后续发送立即拒绝，但子进程未退出前 hasExited 保持 false（让 terminate 仍能杀进程）
  const p2 = rpc.request('slow', {}, 2_000);
  stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  await assert.rejects(p2, /stdin/);
  assert.equal(rpc.hasExited, false);
  await assert.rejects(() => rpc.request('after-epipe', {}, 2_000), /stdin/);
  fake.emit('exit', 1, null);
  assert.equal(rpc.hasExited, true);
});

test('agy 桥接主路径：权限自动放行 + usage/tool/turn 上行 + persona/model/effort 下发', async (t: TestContext) => {
  const root = tmpRoot(t);
  const record = join(root, 'rec.jsonl');
  const lines: ProtocolLine[] = [];
  const code = await runBridge({
    jobText: '实现功能 X',
    cwd: root,
    sandbox: 'workspace-write',
    repoDir: '/repo/mirror.git',
    model: 'gemini-3-flash',
    effort: 'max',
    persona: '你是严谨的工程师',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('ask-permission', record),
    emit: (l) => lines.push(l),
    log: () => {},
  });
  assert.equal(code, 0, JSON.stringify(lines));
  assert.equal(lines[0]?.type, 'hello');
  assert.deepEqual(
    lines.find((l) => l.type === 'usage'),
    { type: 'usage', turn: 1, tokens: { uncachedInputTokens: 60, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5 } },
  );
  assert.deepEqual(
    lines.find((l) => l.type === 'tool'),
    { type: 'tool', name: 'execute', summary: '{"command":"npm test"}' },
  );
  assert.deepEqual(lines.find((l) => l.type === 'turn'), { type: 'turn', n: 1, reason: undefined });

  const rec = readRecord(record);
  const acp = rec.find((r) => r.kind === 'acp')!.params as { argv: string[] };
  assert.deepEqual(acp.argv, ['acp', '--process-per-session', '--disable-telemetry', '--sandbox', '--add-dir', '/repo/mirror.git']);
  assert.ok(rec.some((r) => r.kind === 'session/set_config_option' && (r.params as { configId: string; value: string }).configId === 'model' && (r.params as { value: string }).value === 'gemini-3-flash'));
  assert.ok(rec.some((r) => r.kind === 'session/set_config_option' && (r.params as { configId: string; value: string }).configId === 'thought_level' && (r.params as { value: string }).value === 'max'));
  const permResp = rec.find((r) => r.kind === 'server-response')!.params as { id: number; result: { outcome: { optionId: string } } };
  assert.equal(permResp.id, 99);
  assert.equal(permResp.result.outcome.optionId, 'allow-always', '自动选 allow_always');
  const prompt = rec.find((r) => r.kind === 'session/prompt')!.params as { prompt: { type: string; text?: string }[]; resolvedModel: string; resolvedEffort: string };
  assert.equal(prompt.resolvedModel, 'gemini-3-flash');
  assert.equal(prompt.resolvedEffort, 'max');
  assert.equal(prompt.prompt[0]?.text, formatAgyPromptText('实现功能 X', '你是严谨的工程师'));
});

test('agy 桥接：exit-after-complete 竞态宽限，不抢在 stdout 数据前判失败', async (t: TestContext) => {
  const cwd = tmpRoot(t);
  const lines: ProtocolLine[] = [];
  const code = await runBridge({
    jobText: 'j',
    cwd,
    sandbox: 'workspace-write',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('exit-after-complete,camel-usage'),
    emit: (l) => lines.push(l),
    log: () => {},
  });
  assert.equal(code, 0, JSON.stringify(lines));
  assert.deepEqual(lines.find((l) => l.type === 'turn'), { type: 'turn', n: 1, reason: undefined });
  assert.deepEqual(
    lines.find((l) => l.type === 'usage'),
    { type: 'usage', turn: 1, tokens: { uncachedInputTokens: 60, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5 } },
  );
});

test('agy 桥接：下行 inject（mid-turn steering）与 cancel（session/cancel）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const sockPath = join(root, 'ctrl.sock');
  const record = join(root, 'rec.jsonl');
  const lines: ProtocolLine[] = [];
  let helloReady!: () => void;
  const waited = new Promise<void>((r) => {
    helloReady = r;
  });

  const bridgeDone = runBridge({
    jobText: 'hang job',
    cwd: root,
    ctrlSocket: sockPath,
    sandbox: 'workspace-write',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('hang', record),
    emit: (l) => {
      lines.push(l);
      if (l.type === 'hello') helloReady();
    },
    log: () => {},
  });

  await waited;
  await sleep(30);
  await sendCtrl(sockPath, { cmd: 'inject', text: '注意收尾' });
  await sleep(30);
  await sendCtrl(sockPath, { cmd: 'cancel' });
  const code = await bridgeDone;
  assert.equal(code, 1, 'cancelled 退出码 1');
  assert.deepEqual(lines.find((l) => l.type === 'turn'), { type: 'turn', n: 1, reason: 'interrupted' });
  const rec = readRecord(record);
  assert.ok(rec.some((r) => r.kind === 'session/prompt-steer'), 'inject 经 mid-turn session/prompt 送达');
  assert.ok(rec.some((r) => r.kind === 'session/cancel'), 'cancel 经 session/cancel 通知送达');
});

test('agy 桥接：握手/建会话失败回退 agy -p 黑盒（无图）；含原生图片时拒绝静默回退', async (t: TestContext) => {
  const root = tmpRoot(t);
  const fallbackCalls: string[][] = [];
  const code = await runBridge({
    jobText: 'fallback job',
    cwd: root,
    sandbox: 'workspace-write',
    model: 'gemini-3-flash',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('handshake-fail'),
    execFallback: async (_cmd, args) => {
      fallbackCalls.push(args);
      return 0;
    },
    emit: () => {},
    log: () => {},
  });
  assert.equal(code, 0);
  assert.equal(fallbackCalls.length, 1);
  assert.equal(fallbackCalls[0]?.[0], '-p');
  assert.ok(fallbackCalls[0]?.includes('--model'));

  // 含原生图片附件：ACP 失败时绝不静默回退到无图的 agy -p（ADR-039）
  const inputDir = join(root, 'input');
  const shotPath = attachmentTreePath(0, 'shot.png');
  mkdirSync(join(inputDir, 'files'), { recursive: true });
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  writeFileSync(join(inputDir, shotPath), pngBytes);
  writeFileSync(
    join(inputDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      files: [{ path: shotPath, name: 'shot.png', mediaType: 'image/png', size: pngBytes.length, blob: 'a'.repeat(40) }],
    }),
  );
  const fallbackWithImg: string[][] = [];
  const logs: string[] = [];
  const imgCode = await runBridge({
    jobText: 'with image',
    cwd: root,
    inputDir,
    sandbox: 'workspace-write',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('session-fail'),
    execFallback: async (_cmd, args) => {
      fallbackWithImg.push(args);
      return 0;
    },
    emit: () => {},
    log: (m) => logs.push(m),
  });
  assert.equal(imgCode, 1, '含图且 ACP 不可用必须显式失败');
  assert.equal(fallbackWithImg.length, 0, '绝不回退到无法传图的 agy -p');
  assert.match(logs.join('\n'), /拒绝无图黑盒回退.*图片附件/);
});

test('agy 原生图片 ACP 编码与 20 MiB / 30 MiB 协议上限 fail-loud', (t: TestContext) => {
  const root = tmpRoot(t);
  const inputDir = join(root, 'input');
  const p0 = attachmentTreePath(0, 'a.png');
  const p1 = attachmentTreePath(1, 'note.txt');
  mkdirSync(join(inputDir, 'files'), { recursive: true });
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  writeFileSync(join(inputDir, p0), pngBytes);
  writeFileSync(join(inputDir, p1), 'plain');
  writeFileSync(
    join(inputDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      files: [
        { path: p0, name: 'a.png', mediaType: 'image/png', size: pngBytes.length, blob: 'a'.repeat(40) },
        { path: p1, name: 'note.txt', mediaType: 'text/plain', size: 5, blob: 'b'.repeat(40) },
      ],
    }),
  );
  const blocks = agyPromptBlocks('看图说话', '人设', inputDir);
  assert.equal(blocks.length, 2, '只附带原生图片 block，普通文本附件保持文件路径引用');
  assert.deepEqual(blocks[1], { type: 'image', data: pngBytes.toString('base64'), mimeType: 'image/png' });

  // 单图超过 20 MiB 上限 → fail-loud（稀疏文件让 readMaterializedInput lstat 通过，在读入前被上限拦截）
  const bigDir = join(root, 'big');
  const bigPath = attachmentTreePath(0, 'big.png');
  mkdirSync(join(bigDir, 'files'), { recursive: true });
  writeFileSync(join(bigDir, bigPath), '');
  truncateSync(join(bigDir, bigPath), AGY_ACP_MAX_IMAGE_BYTES + 1);
  writeFileSync(
    join(bigDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      files: [{ path: bigPath, name: 'big.png', mediaType: 'image/png', size: AGY_ACP_MAX_IMAGE_BYTES + 1, blob: 'c'.repeat(40) }],
    }),
  );
  assert.throws(() => agyPromptBlocks('x', undefined, bigDir), /单张图片上限 20 MiB/);

  // 两张 16 MiB → 合计 32 MiB > 30 MiB 上限 → fail-loud
  const totalDir = join(root, 'total');
  const t0 = attachmentTreePath(0, 'a.png');
  const t1 = attachmentTreePath(1, 'b.png');
  mkdirSync(join(totalDir, 'files'), { recursive: true });
  writeFileSync(join(totalDir, t0), '');
  truncateSync(join(totalDir, t0), 16 * 1024 * 1024);
  writeFileSync(join(totalDir, t1), '');
  truncateSync(join(totalDir, t1), 16 * 1024 * 1024);
  writeFileSync(
    join(totalDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      files: [
        { path: t0, name: 'a.png', mediaType: 'image/png', size: 16 * 1024 * 1024, blob: 'd'.repeat(40) },
        { path: t1, name: 'b.png', mediaType: 'image/png', size: 16 * 1024 * 1024, blob: 'e'.repeat(40) },
      ],
    }),
  );
  assert.throws(() => agyPromptBlocks('x', undefined, totalDir), /合计上限 30 MiB/);
});

test('agy model-list helper：优先 ACP session/new；ACP 不可达时回落 agy models 文本', async () => {
  const runHelper = (mode: string) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [MODEL_LIST],
        {
          timeout: 30_000,
          env: { ...process.env, ORCH_AGY_CMD_JSON: JSON.stringify([process.execPath, FAKE]), FAKE_AGY_MODE: mode },
        },
        (err, stdout, stderr) =>
          resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
      );
    });

  const acpRes = await runHelper('');
  assert.equal(acpRes.code, 0, acpRes.stderr);
  const acpJson = JSON.parse(acpRes.stdout) as { models: { id: string; isDefault?: boolean; inputModalities?: string[] }[]; efforts: string[] };
  assert.equal(acpJson.models[0]?.id, 'gemini-3.1-pro-high');
  assert.equal(acpJson.models[0]?.isDefault, true);
  assert.deepEqual(acpJson.models[0]?.inputModalities, ['text', 'image']);
  assert.deepEqual(acpJson.efforts, ['low', 'medium', 'high', 'max']);

  const textRes = await runHelper('models-text-only');
  assert.equal(textRes.code, 0, textRes.stderr);
  const textJson = JSON.parse(textRes.stdout) as { models: { id: string }[] };
  assert.deepEqual(
    textJson.models.map((m) => m.id),
    ['gemini-3.1-pro-high', 'gemini-3-flash'],
  );
});

test('agy 桥接：matchEffortOptionValue 与目录归一同源（含 Extra High 与 id 键）及端到端往返', async (t: TestContext) => {
  const opt = {
    id: 'thought_level',
    options: [
      { id: 'low', name: 'Low' },
      { options: [{ value: 'Extra High', name: 'Extra High' }] },
    ],
  };
  assert.equal(matchEffortOptionValue('xhigh', opt), 'Extra High');
  assert.equal(matchEffortOptionValue('low', opt), 'low');
  assert.equal(matchEffortOptionValue('max', opt), 'max');

  const root = tmpRoot(t);
  const record = join(root, 'rec.jsonl');
  const code = await runBridge({
    jobText: 'effort test',
    cwd: root,
    sandbox: 'workspace-write',
    effort: 'xhigh',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('extra-high-effort', record),
    emit: () => {},
    log: () => {},
  });
  assert.equal(code, 0);
  const rec = readRecord(record);
  const prompt = rec.find((r) => r.kind === 'session/prompt')!.params as { resolvedEffort: string };
  assert.equal(prompt.resolvedEffort, 'Extra High', 'xhigh 应还原为宿主声明的线形值 Extra High');
});

test('agy 桥接：型号切换 RPC 优先级与目录对齐（availableModels 全量 slug 走 set_model，configOptions 家族名走 set_config_option）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const recFull = join(root, 'rec-full.jsonl');
  const codeFull = await runBridge({
    jobText: 'full slug',
    cwd: root,
    sandbox: 'workspace-write',
    model: 'gemini-helium-low',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('strict-model-config', recFull),
    emit: () => {},
    log: () => {},
  });
  assert.equal(codeFull, 0, 'availableModels 全量 slug 应直接走 session/set_model，不被 strict set_config_option 拒之门外');
  const fullEvents = readRecord(recFull);
  assert.ok(fullEvents.some((r) => r.kind === 'session/set_model' && (r.params as { modelId: string }).modelId === 'gemini-helium-low'));
  assert.ok(
    !fullEvents.some((r) => r.kind === 'session/set_config_option' && (r.params as { configId: string }).configId === 'model'),
    '不在 configOptions[id=model] 中的 slug 不应先触发无谓的 set_config_option(-32602)',
  );

  const recFamily = join(root, 'rec-family.jsonl');
  const codeFamily = await runBridge({
    jobText: 'family slug',
    cwd: root,
    sandbox: 'workspace-write',
    model: 'gemini-helium',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('strict-model-config', recFamily),
    emit: () => {},
    log: () => {},
  });
  assert.equal(codeFamily, 0);
  const familyEvents = readRecord(recFamily);
  assert.ok(
    familyEvents.some(
      (r) =>
        r.kind === 'session/set_config_option' &&
        (r.params as { configId: string; value: string }).configId === 'model' &&
        (r.params as { value: string }).value === 'gemini-helium',
    ),
  );
});

test('agy 桥接：无 error 文本的异常 stopReason（如 refusal）在 turn.error 中保留根因标签', async (t: TestContext) => {
  const root = tmpRoot(t);
  const lines: ProtocolLine[] = [];
  const code = await runBridge({
    jobText: 'refusal job',
    cwd: root,
    sandbox: 'workspace-write',
    agyCommand: FAKE_CMD,
    spawnAgy: fakeSpawn('refusal'),
    emit: (l) => lines.push(l),
    log: () => {},
  });
  assert.equal(code, 1);
  assert.deepEqual(lines.find((l) => l.type === 'turn'), {
    type: 'turn',
    n: 1,
    reason: 'error',
    error: 'stopReason=refusal',
  });
});
