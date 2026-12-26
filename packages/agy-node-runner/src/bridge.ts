/**
 * Antigravity 节点桥接（ADR-040）：以 `agy acp`（Agent Client Protocol over stdio JSON-RPC）
 * 为宿主实现节点代理协议 v1.2。
 * 纪律与 dsh 插件、codex 桥接同：零决策、上行只写物理事实、下行只执行 inject/cancel；
 * 握手或建会话失败回退 `agy -p` 黑盒（但含原生图片附件时拒绝静默回退，遵守 ADR-039）。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, fsyncSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer, type Server, type Socket } from 'node:net';
import { spawnPlan } from '../../../src/pathenv.ts';
import { AcpJsonRpc } from './rpc.ts';
import {
  agySessionUpdateToTool,
  agySessionUpdateToUsage,
  agyStopReasonToTurnReason,
  agyUsageToTokens,
  clipError,
  helloLine,
  selectPermissionOutcome,
  turnLine,
  usageLine,
  type ProtocolLine,
} from './protocol.ts';
import { type AgyCommand, resolveAgyCommand } from './command.ts';
import { agyPromptBlocks, formatAgyPromptText, type AgyContentBlock } from './input.ts';
import { flattenConfigOptions, normalizeEffortSlug } from './catalog.ts';

export type AgySandbox = 'workspace-write' | 'danger-full-access';

export interface AgyHeadlessArgOptions {
  jobText: string;
  sandbox: AgySandbox;
  repoDir?: string;
  model?: string;
  effort?: string;
  persona?: string;
}

/** 黑盒 `agy -p` argv 唯一构造点（适配器与桥接回退共用，零双源漂移） */
export function agyHeadlessArgs(opts: AgyHeadlessArgOptions): string[] {
  const args = ['-p', formatAgyPromptText(opts.jobText, opts.persona), '--disable-slash-commands'];
  if (opts.sandbox === 'danger-full-access') {
    args.push('--dangerously-skip-permissions');
  } else {
    args.push('--sandbox');
    if (opts.repoDir !== undefined) args.push('--add-dir', opts.repoDir);
    // --settings 仅对本次会话生效、绝不落盘修改 ~/.gemini/antigravity-cli/settings.json；
    // 防止 agy -p 缺省策略对未授权工具 soft-deny 却以 0 退出
    const allow = [...(opts.repoDir !== undefined ? [`write_file(${opts.repoDir})`] : []), 'read_url(*)'];
    args.push(
      '--settings',
      JSON.stringify({
        toolPermission: 'always-proceed',
        enableTerminalSandbox: true,
        permissions: { allow },
      }),
    );
  }
  if (opts.model !== undefined) args.push('--model', opts.model);
  if (opts.effort !== undefined) args.push('--effort', opts.effort);
  return args;
}

/** 增强 `agy acp` 宿主参数 */
export function agyAcpArgs(opts: { sandbox: AgySandbox; repoDir?: string }): string[] {
  const args = ['acp', '--process-per-session', '--disable-telemetry'];
  if (opts.sandbox === 'danger-full-access') {
    args.push('--dangerously-skip-permissions');
  } else {
    args.push('--sandbox');
    if (opts.repoDir !== undefined) args.push('--add-dir', opts.repoDir);
  }
  return args;
}

export interface BridgeOptions {
  jobText: string;
  cwd?: string;
  inputDir?: string;
  eventsFile?: string;
  ctrlSocket?: string;
  model?: string;
  effort?: string;
  sandbox?: AgySandbox;
  repoDir?: string;
  persona?: string;
  agyCommand?: AgyCommand;
  spawnAgy?: (cmd: AgyCommand, opts: { cwd: string; args: string[] }) => ChildProcess;
  execFallback?: (cmd: AgyCommand, args: string[], cwd: string) => Promise<number | null>;
  emit?: (line: ProtocolLine) => void;
  log?: (msg: string) => void;
}

function upstreamWriter(eventsFile: string | undefined): (line: ProtocolLine) => void {
  if (eventsFile === undefined) return () => {};
  let fd: number | null = null;
  try {
    mkdirSync(dirname(eventsFile), { recursive: true });
    fd = openSync(eventsFile, 'a');
  } catch {
    fd = null;
  }
  return (line: ProtocolLine): void => {
    if (fd === null) return;
    try {
      writeSync(fd, `${JSON.stringify({ t: new Date().toISOString(), ...line })}\n`);
      fsyncSync(fd);
    } catch {
      const dead = fd;
      fd = null;
      try {
        closeSync(dead);
      } catch {
        // fd 已失效
      }
    }
  };
}

function defaultSpawnAgy(cmd: AgyCommand, opts: { cwd: string; args: string[] }): ChildProcess {
  const plan = spawnPlan(cmd.file, [...cmd.preArgs, ...opts.args]);
  return spawn(plan.file, plan.args, {
    cwd: opts.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
}

function findConfigOption(sessionNewResult: unknown, idOrCategory: string): Record<string, unknown> | null {
  if (typeof sessionNewResult !== 'object' || sessionNewResult === null) return null;
  const list = (sessionNewResult as Record<string, unknown>)['configOptions'];
  if (!Array.isArray(list)) return null;
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (rec['id'] === idOrCategory || rec['category'] === idOrCategory) return rec;
  }
  return null;
}

export function matchEffortOptionValue(effort: string, opt: Record<string, unknown> | null): string {
  if (opt === null) return effort;
  const target = normalizeEffortSlug(effort);
  if (target === null) return effort;
  for (const rec of flattenConfigOptions(opt['options'])) {
    const rawVal = typeof rec['value'] === 'string' ? rec['value'] : typeof rec['id'] === 'string' ? rec['id'] : undefined;
    if (rawVal !== undefined && normalizeEffortSlug(rawVal) === target) return rawVal;
  }
  return effort;
}

export async function runBridge(opts: BridgeOptions): Promise<number> {
  const emit = opts.emit ?? upstreamWriter(opts.eventsFile);
  const log = opts.log ?? ((m: string): void => process.stderr.write(`${m}\n`));
  const cwd = opts.cwd ?? process.cwd();
  const sandbox: AgySandbox = opts.sandbox === 'danger-full-access' ? 'danger-full-access' : 'workspace-write';
  const agyCommand = opts.agyCommand ?? resolveAgyCommand();
  const spawnAgy = opts.spawnAgy ?? defaultSpawnAgy;

  // ADR-039 决策 7：先校验并装载用户输入附件（含单图 20 MiB / 合计 30 MiB 执法），失败立判错误，绝不静默丢图
  let promptBlocks: AgyContentBlock[];
  try {
    promptBlocks = agyPromptBlocks(opts.jobText, opts.persona, opts.inputDir);
  } catch (e) {
    const message = clipError((e as Error).message);
    log(`agy 输入附件校验失败：${message ?? ''}`);
    emit(helloLine(`@lura/agy-node-runner@${runnerVersion()}`));
    emit(turnLine(1, 'error', message));
    return 1;
  }
  const hasImages = promptBlocks.some((b) => b.type === 'image');

  const fallback = async (reason: string): Promise<number> => {
    if (hasImages) {
      // ADR-039 + ADR-040：agy -p 黑盒不支持原生送图，含图时绝不静默降级到无图黑盒
      const message = clipError(`${reason}；任务含图片附件，agy -p 黑盒无法原样送图，已中止`);
      log(`agy 拒绝无图黑盒回退：${message ?? ''}`);
      emit(helloLine(`@lura/agy-node-runner@${runnerVersion()}`));
      emit(turnLine(1, 'error', message));
      return 1;
    }
    log(`${reason}——回退 agy -p 黑盒`);
    const args = agyHeadlessArgs({
      jobText: opts.jobText,
      sandbox,
      repoDir: opts.repoDir,
      model: opts.model,
      effort: opts.effort,
      persona: opts.persona,
    });
    if (opts.execFallback !== undefined) return (await opts.execFallback(agyCommand, args, cwd)) ?? 1;
    return new Promise((resolve) => {
      const plan = spawnPlan(agyCommand.file, [...agyCommand.preArgs, ...args]);
      const child = spawn(plan.file, plan.args, {
        cwd,
        stdio: 'ignore',
        windowsHide: true,
        ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      child.on('error', () => resolve(1));
      child.on('exit', (code) => resolve(code ?? 1));
    });
  };

  let child: ChildProcess;
  try {
    child = spawnAgy(agyCommand, { cwd, args: agyAcpArgs({ sandbox, repoDir: opts.repoDir }) });
  } catch (e) {
    return fallback(`agy acp 启动失败：${(e as Error).message}`);
  }

  let turnCounter = 1;
  let activeSessionId: string | null = null;
  let turnActive = false;

  const rpc = new AcpJsonRpc(
    child,
    (method, params) => {
      if (method !== 'session/update') return;
      const p = (params ?? {}) as Record<string, unknown>;
      const update = p['update'] ?? p;
      const usage = agySessionUpdateToUsage(update);
      if (usage !== null) emit(usageLine(turnCounter, usage));
      const tool = agySessionUpdateToTool(update);
      if (tool !== null) emit({ type: 'tool', name: tool.name, summary: tool.summary });
    },
    (method, params) => {
      if (method === 'session/request_permission') {
        return { handled: true, result: selectPermissionOutcome(params) };
      }
      return { handled: false };
    },
  );
  child.stderr?.on('data', () => {});

  try {
    await rpc.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'lura', title: 'lura agy node runner', version: runnerVersion() },
      },
      30_000,
    );
  } catch (e) {
    rpc.close();
    await terminate(child, rpc.hasExited);
    return fallback(`agy acp 握手失败：${(e as Error).message}`);
  }

  let started: unknown;
  try {
    started = await rpc.request('session/new', { cwd, mcpServers: [] }, 60_000);
  } catch (e) {
    rpc.close();
    await terminate(child, rpc.hasExited);
    return fallback(`agy session/new 失败：${(e as Error).message}`);
  }
  const sessionId = (started as { sessionId?: unknown } | null)?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    rpc.close();
    await terminate(child, rpc.hasExited);
    return fallback('agy session/new 未返回 sessionId');
  }
  activeSessionId = sessionId;

  // 下行通道就绪后再发 hello（防 supervisor 在 listen 之前发 inject）
  const server = startCtrlServer(
    opts.ctrlSocket,
    async (raw): Promise<{ ok: boolean; error?: string }> => {
      let cmd: { cmd?: unknown; text?: unknown };
      try {
        cmd = JSON.parse(raw) as { cmd?: unknown; text?: unknown };
      } catch {
        return { ok: false, error: 'bad-json' };
      }
      if (activeSessionId === null || !turnActive) return { ok: false, error: 'no-turn' };
      if (cmd.cmd === 'inject' && typeof cmd.text === 'string') {
        try {
          await rpc.request(
            'session/prompt',
            { sessionId: activeSessionId, prompt: [{ type: 'text', text: cmd.text }] },
            10_000,
          );
          return { ok: true };
        } catch (e) {
          return { ok: false, error: `steer: ${(e as Error).message}` };
        }
      }
      if (cmd.cmd === 'cancel') {
        try {
          rpc.notify('session/cancel', { sessionId: activeSessionId });
          return { ok: true };
        } catch (e) {
          return { ok: false, error: `cancel: ${(e as Error).message}` };
        }
      }
      return { ok: false, error: 'unknown-command' };
    },
    log,
  );
  await server.ready;
  emit(helloLine(`@lura/agy-node-runner@${runnerVersion()}`));

  let exitCode = 1;
  try {
    if (opts.model !== undefined) {
      const modelOpt = findConfigOption(started, 'model');
      const configModelValues =
        modelOpt !== null
          ? flattenConfigOptions(modelOpt['options'])
              .map((rec) =>
                typeof rec['value'] === 'string' ? rec['value'] : typeof rec['id'] === 'string' ? rec['id'] : '',
              )
              .filter((v) => v.length > 0)
          : [];
      const inConfigModelOptions = configModelValues.includes(opts.model);
      const setConfigModel = async (): Promise<void> => {
        await rpc.request(
          'session/set_config_option',
          { sessionId, configId: String(modelOpt?.['id'] ?? 'model'), value: opts.model },
          15_000,
        );
      };
      const setSessionModel = async (): Promise<void> => {
        await rpc.request('session/set_model', { sessionId, modelId: opts.model }, 15_000);
      };
      // 与目录优先级对齐：仅当目标型号显式位于 configOptions[id=model] 时优先 set_config_option，
      // 其余（如 models.availableModels 的带档位 slug）优先 session/set_model，两路径遇 -32601/-32602 互为回退
      if (inConfigModelOptions) {
        try {
          await setConfigModel();
        } catch (e) {
          if (/code=-3260[12]\b/.test((e as Error).message)) {
            await setSessionModel();
          } else {
            throw e;
          }
        }
      } else {
        try {
          await setSessionModel();
        } catch (e) {
          if (modelOpt !== null && /code=-3260[12]\b/.test((e as Error).message)) {
            await setConfigModel();
          } else {
            throw e;
          }
        }
      }
    }
    if (opts.effort !== undefined) {
      const effortOpt = findConfigOption(started, 'thought_level') ?? findConfigOption(started, 'effort');
      const configId = typeof effortOpt?.['id'] === 'string' ? effortOpt['id'] : 'thought_level';
      const value = matchEffortOptionValue(opts.effort, effortOpt);
      await rpc.request('session/set_config_option', { sessionId, configId, value }, 15_000);
    }

    turnActive = true;
    // timeoutMs = 0：ACP session/prompt 覆盖整轮 turn（可能持续数小时），墙钟治理归 Lura supervisor
    const res = (await rpc.request('session/prompt', { sessionId, prompt: promptBlocks }, 0)) as {
      stopReason?: unknown;
      usage?: unknown;
      error?: { message?: unknown } | string | null;
    } | null;
    turnActive = false;

    const finalUsage = agyUsageToTokens(res?.usage);
    if (finalUsage !== null) emit(usageLine(turnCounter, finalUsage));

    const errMsg =
      typeof res?.error === 'string'
        ? res.error
        : typeof res?.error?.message === 'string'
          ? res.error.message
          : undefined;
    const reason = agyStopReasonToTurnReason(res?.stopReason, errMsg);
    const turnErr =
      reason === undefined
        ? undefined
        : errMsg !== undefined
          ? clipError(errMsg)
          : reason === 'error' && typeof res?.stopReason === 'string' && res.stopReason.length > 0
            ? clipError(`stopReason=${res.stopReason}`)
            : undefined;
    emit(turnLine(turnCounter, reason, turnErr));
    exitCode = reason === undefined ? 0 : 1;
  } catch (e) {
    turnActive = false;
    const rawMsg = (e as Error).message;
    const reason = agyStopReasonToTurnReason('error', rawMsg) ?? 'error';
    const message = clipError(rawMsg);
    log(`agy turn 失败：${message ?? ''}`);
    emit(turnLine(turnCounter, reason, message));
    exitCode = 1;
  } finally {
    turnActive = false;
    server.close();
    rpc.close();
    await terminate(child, rpc.hasExited);
  }
  return exitCode;
}

async function terminate(child: ChildProcess, alreadyDead = false): Promise<void> {
  if (alreadyDead || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 2_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function startCtrlServer(
  sockPath: string | undefined,
  execute: (raw: string) => Promise<{ ok: boolean; error?: string }>,
  log: (msg: string) => void,
): { close(): void; ready: Promise<void> } {
  if (sockPath === undefined) return { close: () => {}, ready: Promise.resolve() };
  let server: Server;
  let readyResolve: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    readyResolve = resolve;
  });
  try {
    if (!sockPath.startsWith('\\\\.\\pipe\\')) {
      try {
        unlinkSync(sockPath);
      } catch {
        // 无残留
      }
    }
    server = createServer((conn: Socket) => {
      conn.unref();
      let buf = '';
      conn.on('error', () => {});
      conn.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let nl: number;
        while ((nl = buf.indexOf('\n')) !== -1) {
          const raw = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (raw.trim() !== '') {
            void execute(raw.trim()).then((payload) => {
              if (!conn.destroyed && conn.writable) {
                try {
                  conn.write(`${JSON.stringify(payload)}\n`);
                } catch {
                  // 对端已断开
                }
              }
            });
          }
        }
      });
    });
    server.on('error', (e: Error) => {
      log(`ctrl 监听失败：${e.message}——inject/cancel 不可用`);
      readyResolve();
      try {
        server.close();
      } catch {
        // 已关
      }
    });
    server.once('listening', () => readyResolve());
    server.listen(sockPath);
    server.unref();
  } catch (e) {
    log(`ctrl 监听失败：${(e as Error).message}——inject/cancel 不可用`);
    return { close: () => {}, ready: Promise.resolve() };
  }
  return {
    ready,
    close: (): void => {
      try {
        server.close();
      } catch {
        // 已关
      }
      if (!sockPath.startsWith('\\\\.\\pipe\\')) {
        try {
          unlinkSync(sockPath);
        } catch {
          // 已清
        }
      }
    },
  };
}

function runnerVersion(): string {
  return '0.1.0';
}
