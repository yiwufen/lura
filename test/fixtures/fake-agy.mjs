/**
 * 假 agy（测试夹具，ADR-040）：同一入口模拟 Antigravity CLI 的探测命令（--version / login --status / models）、
 * 无头黑盒（-p）以及 ACP JSON-RPC stdio 服务端（acp）。
 * 模式经 FAKE_AGY_MODE（逗号分隔可组合）：
 * - failed / max-tokens / cancelled / refusal / error-rpc
 * - hang（session/prompt 不自动结束，供下行 inject 转向或 cancel 取消测试）
 * - exit-after-complete（写完 session/prompt 响应后立刻退出，测 exit/stdout 竞态宽限）
 * - handshake-fail / session-fail / steer-reject / no-models / models-text-only / no-image-cap
 * - ask-permission（回合内先发服务端请求 session/request_permission，等桥接回复后再完成）
 * - camel-usage（使用 ACP camelCase usage_update，验证两条用量线形换算）
 * FAKE_AGY_WRITE=<相对路径>：turn 开始时在 cwd 落一份文件（端到端 file 信道契约用）。
 * FAKE_AGY_RECORD=<文件路径>：追加记录收到的调用与协议事实。
 * FAKE_AGY_AMBIENT_MODEL=<型号>：未显式切换型号时的宿主环境缺省型号（复现缺省漂移）。
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const sub = process.argv[2];
const modes = new Set((process.env.FAKE_AGY_MODE ?? '').split(',').filter(Boolean));

function record(kind, params) {
  const f = process.env.FAKE_AGY_RECORD;
  if (!f) return;
  appendFileSync(f, `${JSON.stringify({ kind, params })}\n`);
}

function write(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

// 探测子命令：--version / login --status / models
if (sub === '--version') {
  process.stdout.write(process.env.FAKE_AGY_VERSION_TEXT ?? 'agy 0.0.0-fake\n');
  process.exit(0);
}
if (sub === 'login') {
  process.exit(process.argv[3] === '--status' ? (process.env.FAKE_AGY_LOGGED_OUT ? 1 : 0) : 2);
}
if (sub === 'models') {
  record('models', process.argv.slice(2));
  if (modes.has('no-models')) {
    process.stderr.write('models unavailable\n');
    process.exit(1);
  }
  process.stdout.write(
    process.env.FAKE_AGY_MODELS_TEXT ??
      'Available models:\n  gemini-3.1-pro-high  Gemini 3.1 Pro (High)  [default]\n  gemini-3-flash       Gemini 3 Flash\n',
  );
  process.exit(0);
}

// 无头黑盒模式：agy -p <prompt> ...
if (sub === '-p') {
  record('headless', { argv: process.argv.slice(2), orchNode: process.env.ORCH_NODE ?? null });
  if (process.env.FAKE_AGY_WRITE) {
    const rel = process.env.FAKE_AGY_WRITE;
    mkdirSync(dirname(rel), { recursive: true });
    writeFileSync(rel, '# fake agy headless output\n');
    record('write', rel);
  }
  process.exit(Number(process.env.FAKE_AGY_HEADLESS_CODE ?? '0'));
}

if (sub !== 'acp') {
  process.stderr.write(`fake-agy: unknown subcommand ${sub}\n`);
  process.exit(2);
}

record('acp', { argv: process.argv.slice(2), orchNode: process.env.ORCH_NODE ?? null });

let buf = '';
let currentModel = process.env.FAKE_AGY_AMBIENT_MODEL ?? 'gemini-ambient-drift';
let currentEffort = null;
let activePromptId = null;
let pendingPermissionResolve = null;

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

function finishPrompt(reqId, stopReason, isErrorRpc = false) {
  if (activePromptId === reqId) activePromptId = null;
  if (isErrorRpc) {
    const msg = {
      jsonrpc: '2.0',
      id: reqId,
      error: { code: -32000, message: process.env.FAKE_AGY_ERROR ?? 'model turn failed' },
    };
    if (modes.has('exit-after-complete')) {
      process.stdout.write(`${JSON.stringify(msg)}\n`, () => process.exit(0));
      return;
    }
    write(msg);
    return;
  }
  const usage = modes.has('camel-usage')
    ? { inputTokens: 60, cachedReadTokens: 40, cachedWriteTokens: 5, outputTokens: 20, thoughtTokens: 8, totalTokens: 80 }
    : { input_tokens: 60, output_tokens: 20, cache_read_tokens: 40, cache_write_tokens: 5 };
  const result = { stopReason, usage };
  const msg = { jsonrpc: '2.0', id: reqId, result };
  if (modes.has('exit-after-complete')) {
    process.stdout.write(`${JSON.stringify(msg)}\n`, () => process.exit(0));
    return;
  }
  write(msg);
}

function handle(msg) {
  // 对服务端请求（session/request_permission）的响应
  if (msg.method === undefined && msg.id !== undefined) {
    record('server-response', msg);
    if (pendingPermissionResolve) {
      const r = pendingPermissionResolve;
      pendingPermissionResolve = null;
      r(msg);
    }
    return;
  }

  // 通知（无 id）
  if (msg.id === undefined) {
    if (msg.method === 'session/cancel') {
      record('session/cancel', msg.params);
      if (activePromptId !== null) {
        const id = activePromptId;
        activePromptId = null;
        write({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } });
      }
    }
    return;
  }

  switch (msg.method) {
    case 'initialize':
      if (modes.has('handshake-fail') || modes.has('models-text-only')) {
        return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'handshake rejected' } });
      }
      record('initialize', msg.params);
      return write({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentInfo: { name: 'antigravity-fake', version: '0.0.0-fake' },
          agentCapabilities: {
            promptCapabilities: {
              image: !modes.has('no-image-cap'),
              audio: false,
              embeddedContext: true,
            },
          },
        },
      });

    case 'session/new': {
      if (modes.has('session-fail') || modes.has('no-models')) {
        return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'session rejected' } });
      }
      record('session/new', msg.params);
      const strictModel = modes.has('strict-model-config');
      const extraHighEffort = modes.has('extra-high-effort');
      return write({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          sessionId: 'agy-sess-fake',
          models: strictModel
            ? {
                currentModelId: 'gemini-4-neon-high',
                availableModels: [
                  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
                  { modelId: 'gemini-helium-low', name: 'Gemini Helium (Low)' },
                ],
              }
            : {
                currentModelId: 'gemini-3.1-pro-high',
                availableModels: [
                  { modelId: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro (High)' },
                  { modelId: 'gemini-3-flash', name: 'Gemini 3 Flash' },
                ],
              },
          configOptions: [
            {
              id: 'model',
              category: 'model',
              currentValue: strictModel ? 'gemini-4-neon' : 'gemini-3.1-pro-high',
              options: strictModel
                ? [
                    { value: 'gemini-4-neon', name: 'Gemini Neon' },
                    { value: 'gemini-helium', name: 'Gemini Helium' },
                  ]
                : [
                    { value: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro (High)' },
                    { value: 'gemini-3-flash', name: 'Gemini 3 Flash' },
                  ],
            },
            {
              id: 'thought_level',
              category: 'thought_level',
              currentValue: 'high',
              options: extraHighEffort
                ? [
                    { id: 'low', name: 'Low' },
                    { value: 'Extra High', name: 'Extra High' },
                  ]
                : [
                    { value: 'low', name: 'Low' },
                    { value: 'medium', name: 'Medium' },
                    { value: 'high', name: 'High' },
                    { value: 'max', name: 'Max' },
                  ],
            },
          ],
        },
      });
    }

    case 'session/set_config_option': {
      record('session/set_config_option', msg.params);
      if (modes.has('strict-model-config') && msg.params?.configId === 'model') {
        const val = String(msg.params.value ?? '');
        if (!['gemini-4-neon', 'gemini-helium'].includes(val)) {
          return write({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32602, message: `invalid model config value: ${val}` },
          });
        }
      }
      if (msg.params?.configId === 'model') currentModel = String(msg.params.value ?? currentModel);
      if (msg.params?.configId === 'thought_level') currentEffort = String(msg.params.value ?? '');
      return write({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } });
    }

    case 'session/set_model': {
      record('session/set_model', msg.params);
      currentModel = String(msg.params?.modelId ?? currentModel);
      return write({ jsonrpc: '2.0', id: msg.id, result: {} });
    }

    case 'session/prompt': {
      // 回合中到达的第二个 session/prompt = mid-turn steering（注入）
      if (activePromptId !== null) {
        if (modes.has('steer-reject')) {
          return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'steering rejected' } });
        }
        record('session/prompt-steer', msg.params);
        return write({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      }
      activePromptId = msg.id;
      record('session/prompt', { ...msg.params, resolvedModel: currentModel, resolvedEffort: currentEffort });
      if (process.env.FAKE_AGY_WRITE) {
        const rel = process.env.FAKE_AGY_WRITE;
        mkdirSync(dirname(rel), { recursive: true });
        writeFileSync(rel, '# fake agy output\n');
        record('write', rel);
      }
      if (modes.has('hang')) return;

      const emitUpdatesAndFinish = () => {
        const usagePayload = modes.has('camel-usage')
          ? { inputTokens: 60, cachedReadTokens: 40, cachedWriteTokens: 5, outputTokens: 20, thoughtTokens: 8, totalTokens: 80 }
          : { input_tokens: 60, output_tokens: 20, cache_read_tokens: 40, cache_write_tokens: 5 };
        write({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy-sess-fake',
            update: modes.has('camel-usage')
              ? { sessionUpdate: 'usage_update', used: 80, size: 1048576, _meta: { antigravity: { turnUsage: usagePayload } } }
              : { sessionUpdate: 'usage_update', usage: usagePayload },
          },
        });
        write({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy-sess-fake',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'tc-1',
              title: 'Run npm test',
              kind: 'execute',
              rawInput: { command: 'npm test' },
            },
          },
        });
        if (modes.has('error-rpc') || modes.has('failed')) {
          return finishPrompt(msg.id, 'error', true);
        }
        const stopReason = modes.has('max-tokens')
          ? 'max_tokens'
          : modes.has('cancelled')
            ? 'cancelled'
            : modes.has('refusal')
              ? 'refusal'
              : 'end_turn';
        finishPrompt(msg.id, stopReason, false);
      };

      if (modes.has('ask-permission')) {
        // 先向桥接发 session/request_permission，收到放行后再结束回合
        const permPromise = new Promise((resolve) => {
          pendingPermissionResolve = resolve;
        });
        write({
          jsonrpc: '2.0',
          id: 99,
          method: 'session/request_permission',
          params: {
            sessionId: 'agy-sess-fake',
            toolCall: { toolCallId: 'tc-perm', title: 'Write file' },
            options: [
              { optionId: 'deny', kind: 'reject_once', name: 'Reject' },
              { optionId: 'allow-once', kind: 'allow_once', name: 'Allow once' },
              { optionId: 'allow-always', kind: 'allow_always', name: 'Allow always' },
            ],
          },
        });
        void permPromise.then(() => setTimeout(emitUpdatesAndFinish, 10));
        return;
      }

      setTimeout(emitUpdatesAndFinish, 20);
      return;
    }

    default:
      return write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
  }
}
