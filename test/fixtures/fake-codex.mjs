/**
 * 假 codex（测试夹具）：同一入口模拟 app-server（JSON-RPC stdio）与 exec（黑盒）两个形态。
 * 模式经 FAKE_CODEX_MODE（逗号分隔可组合）：failed / interrupt / hang（turn 不自动结束，供下行
 * inject/cancel 测试）/ handshake-fail / thread-fail / steer-reject / no-models。
 * 调用与参数经 FAKE_CODEX_RECORD 追加记录，供断言 argv 与协议事实。
 * FAKE_CODEX_WRITE=<相对路径>：turn 开始时在 cwd 落一份文件（端到端：让 file 信道契约可过）。
 * FAKE_CODEX_AMBIENT_MODEL=<型号>：宿主自身配置的缺省型号（thread/start 不带 model 时才用到；缺省 gpt-fake）——
 * 把它设成与 model/list 的 isDefault 不同的值，即可复现「Lura 展示的缺省档 ≠ 宿主自解析的缺省档」的漂移场景。
 * 模式 no-models：model/list 返回错误（目录不可读 → 产品侧诚实空目录）。
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const sub = process.argv[2];
const modes = new Set((process.env.FAKE_CODEX_MODE ?? '').split(',').filter(Boolean));

// 探测子命令（在场 / 版本 / 登录态经 PATH 假体走到的三条探测）
if (sub === '--version') {
  process.stdout.write(process.env.FAKE_CODEX_VERSION_TEXT ?? 'codex-cli 0.0.0-fake\n');
  process.exit(0);
}
if (sub === 'login') process.exit(process.argv[3] === 'status' ? (process.env.FAKE_CODEX_LOGGED_OUT ? 1 : 0) : 2);

function record(kind, params) {
  const f = process.env.FAKE_CODEX_RECORD;
  if (!f) return;
  appendFileSync(f, `${JSON.stringify({ kind, params })}\n`);
}

function write(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

if (sub === 'exec') {
  record('exec', process.argv.slice(2));
  process.exit(Number(process.env.FAKE_CODEX_EXEC_CODE ?? '0'));
}

if (sub !== 'app-server') {
  process.stderr.write(`fake-codex: unknown subcommand ${sub}\n`);
  process.exit(2);
}

// 宿主进程实际拿到的 env（闸 1 端到端断言用）：随包 runner 不显式传 env，继承面必须把 ORCH_NODE 带到这里
record('app-server', { argv: process.argv.slice(2), orchNode: process.env.ORCH_NODE ?? null });

let buf = '';
let turnId = null;

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) !== -1) {
    const raw = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (raw.trim() === '') continue;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      continue;
    }
    handle(msg);
  }
});
process.stdin.on('end', () => process.exit(0));

function handle(msg) {
  if (msg.id === undefined) return; // notifications ignored
  switch (msg.method) {
    case 'initialize':
      if (modes.has('handshake-fail')) {
        return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'handshake rejected' } });
      }
      record('initialize', msg.params);
      return write({
        jsonrpc: '2.0',
        id: msg.id,
        result: { userAgent: 'fake-codex', codexHome: '/fake', platform: 'test' },
      });
    case 'model/list': {
      record('model/list', msg.params);
      if (modes.has('no-models')) {
        return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'model list unavailable' } });
      }
      if (modes.has('model-pages') && msg.params?.cursor === undefined) {
        return write({ jsonrpc: '2.0', id: msg.id, result: { data: [{ id: 'gpt-fake', displayName: 'Fake GPT', isDefault: true }], nextCursor: 'p2' } });
      }
      if (modes.has('model-pages')) {
        return write({ jsonrpc: '2.0', id: msg.id, result: { data: [{ id: 'gpt-fake-mini', displayName: 'Fake Mini', isDefault: false }], nextCursor: null } });
      }
      return write({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          data: [
            {
              id: 'gpt-fake',
              displayName: 'Fake GPT',
              inputModalities: ['text', 'image'],
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
              isDefault: true,
            },
            {
              id: 'gpt-fake-mini',
              displayName: 'Fake Mini',
              inputModalities: ['text'],
              supportedReasoningEfforts: [{ reasoningEffort: 'medium' }],
              isDefault: false,
            },
          ],
        },
      });
    }
    case 'thread/start': {
      if (modes.has('thread-fail')) {
        return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'thread rejected' } });
      }
      record('thread/start', msg.params);
      const resolvedModel = msg.params?.model ?? (process.env.FAKE_CODEX_AMBIENT_MODEL ?? 'gpt-fake');
      record('thread-model', { requested: msg.params?.model ?? null, resolved: resolvedModel });
      return write({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          thread: { id: 'th-fake', environments: [], extra: null, sessionId: 'sess-fake' },
          model: resolvedModel,
          modelProvider: 'openai',
          serviceTier: null,
          disabledPluginIds: [],
          cwd: msg.params?.cwd ?? '/',
          runtimeWorkspaceRoots: [],
          instructionSources: [],
          approvalPolicy: 'never',
          approvalsReviewer: 'user',
          sandbox: { type: 'readOnly', networkAccess: false },
          activePermissionProfile: null,
          reasoningEffort: null,
          multiAgentMode: 'explicitRequestOnly',
        },
      });
    }
    case 'turn/start': {
      turnId = 'turn-fake';
      record('turn/start', msg.params);
      if (process.env.FAKE_CODEX_WRITE) {
        const rel = process.env.FAKE_CODEX_WRITE;
        mkdirSync(dirname(rel), { recursive: true });
        writeFileSync(rel, '# fake codex output\n');
        record('write', rel);
      }
      write({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          turn: {
            id: turnId,
            clientTurnId: null,
            rootTurnId: null,
            items: [],
            itemsView: 'full',
            status: 'inProgress',
            error: null,
            startedAt: 0,
            completedAt: null,
            durationMs: null,
          },
        },
      });
      // hang：不自动结束——只能经下行 cancel（turn/interrupt）收敛
      if (modes.has('hang')) return;
      setTimeout(() => {
        const usage = { totalTokens: 125, inputTokens: 100, cachedInputTokens: 40, cacheWriteInputTokens: 5, outputTokens: 20, reasoningOutputTokens: 0 };
        write({
          jsonrpc: '2.0',
          method: 'thread/tokenUsage/updated',
          params: { threadId: 'th-fake', turnId, tokenUsage: { total: usage, last: usage, modelContextWindow: null } },
        });
        write({
          jsonrpc: '2.0',
          method: 'item/started',
          params: {
            threadId: 'th-fake',
            turnId,
            startedAtMs: 0,
            item: { type: 'commandExecution', id: 'item-1', command: 'npm test', cwd: '/', status: 'inProgress' },
          },
        });
        const status = modes.has('failed') ? 'failed' : modes.has('interrupt') ? 'interrupted' : 'completed';
        const error =
          status === 'failed'
            ? {
                message: process.env.FAKE_CODEX_ERROR ?? 'token limit reached',
                codexErrorInfo: null,
                additionalDetails: null,
                misalignment: null,
              }
            : null;
        const finalMsg = {
          jsonrpc: '2.0',
          method: 'turn/completed',
          params: {
            threadId: 'th-fake',
            turn: { id: turnId, clientTurnId: null, rootTurnId: null, items: [], itemsView: 'full', status, error, startedAt: 0, completedAt: 1, durationMs: 1 },
          },
        };
        if (modes.has('exit-after-complete')) {
          // 写尽后立刻退出：父进程的 'exit' 可能先于 stdout 数据到达——钉桥接对 exit/close 竞态的宽限
          process.stdout.write(`${JSON.stringify(finalMsg)}\n`, () => process.exit(0));
          return;
        }
        write(finalMsg);
      }, 20);
      return;
    }
    case 'turn/steer': {
      if (modes.has('steer-reject') || msg.params?.expectedTurnId !== turnId) {
        return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'expectedTurnId mismatch' } });
      }
      record('turn/steer', msg.params);
      return write({ jsonrpc: '2.0', id: msg.id, result: {} });
    }
    case 'turn/interrupt': {
      record('turn/interrupt', msg.params);
      write({ jsonrpc: '2.0', id: msg.id, result: {} });
      return write({
        jsonrpc: '2.0',
        method: 'turn/completed',
        params: { threadId: 'th-fake', turn: { id: turnId, status: 'interrupted', error: null } },
      });
    }
    default:
      return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
  }
}
