/**
 * Codex 节点桥接（ADR-032）：以 `codex app-server --stdio` 为宿主实现节点代理协议。
 * 纪律与 dsh 插件同：零决策（注入文本与取消时机由 supervisor 决定）、一切副作用隔离
 * （握手失败 → codex exec 黑盒回退，不拖垮节点）、上行只写协议行、下行只执行 inject/cancel。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, fsyncSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer, type Server, type Socket } from 'node:net';
import { JsonRpc } from './rpc.ts';
import {
  codexItemToTool,
  codexTurnReason,
  codexUsageToTokens,
  helloLine,
  turnLine,
  usageLine,
  type ProtocolLine,
} from './protocol.ts';
import { type CodexCommand, resolveCodexCommand } from './command.ts';

export type CodexSandbox = 'workspace-write' | 'danger-full-access';

export interface BridgeOptions {
  jobText: string;
  cwd?: string;
  eventsFile?: string;
  ctrlSocket?: string;
  model?: string;
  effort?: string;
  sandbox?: CodexSandbox;
  repoDir?: string;
  persona?: string;
  /** 测试缝：宿主命令（缺省 PATH 上的 codex / ORCH_CODEX_CMD_JSON） */
  codexCommand?: CodexCommand;
  /** 测试缝：替换宿主 spawn */
  spawnCodex?: (cmd: CodexCommand, opts: { cwd: string; args: string[] }) => ChildProcess;
  /** 测试缝：黑盒回退执行体 */
  execFallback?: (cmd: CodexCommand, args: string[], cwd: string) => Promise<number | null>;
  /** 测试缝：协议行出口（缺省 append + fsync 到 eventsFile） */
  emit?: (line: ProtocolLine) => void;
  log?: (msg: string) => void;
}

/** 上行 writer：fd 常开 + 每行 fsync（崩溃后残留可读）；IO 失败进入静默停写 */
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

function defaultSpawnCodex(cmd: CodexCommand, opts: { cwd: string; args: string[] }): ChildProcess {
  return spawn(cmd.file, [...cmd.preArgs, ...opts.args], {
    cwd: opts.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

interface TurnCompletion {
  threadId?: unknown;
  turn?: { status?: unknown; error?: { message?: unknown } | null } | null;
}

export async function runBridge(opts: BridgeOptions): Promise<number> {
  const emit = opts.emit ?? upstreamWriter(opts.eventsFile);
  const log = opts.log ?? ((m: string): void => process.stderr.write(`${m}\n`));
  const cwd = opts.cwd ?? process.cwd();
  const sandbox: CodexSandbox = opts.sandbox === 'danger-full-access' ? 'danger-full-access' : 'workspace-write';
  const codexCommand = opts.codexCommand ?? resolveCodexCommand();
  const spawnCodex = opts.spawnCodex ?? defaultSpawnCodex;

  const fallback = async (): Promise<number> => {
    const args = ['exec', '-C', cwd, '--ephemeral'];
    if (sandbox === 'workspace-write' && opts.repoDir !== undefined) {
      args.push('--add-dir', opts.repoDir, '-c', 'sandbox_workspace_write.network_access=true');
    }
    args.push('-s', sandbox);
    if (opts.model !== undefined) args.push('-m', opts.model);
    if (opts.effort !== undefined) args.push('-c', `model_reasoning_effort=${opts.effort}`);
    if (opts.persona !== undefined) args.push('-c', `developer_instructions=${opts.persona}`);
    args.push('--skip-git-repo-check', opts.jobText);
    if (opts.execFallback !== undefined) return opts.execFallback(codexCommand, args, cwd);
    return new Promise((resolve) => {
      const child = spawn(codexCommand.file, [...codexCommand.preArgs, ...args], {
        cwd,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => resolve(1));
      child.on('exit', (code) => resolve(code ?? 1));
    });
  };

  let child: ChildProcess;
  try {
    child = spawnCodex(codexCommand, { cwd, args: ['app-server', '--stdio'] });
  } catch (e) {
    log(`codex app-server 启动失败：${(e as Error).message}——回退 codex exec 黑盒`);
    return fallback();
  }

  let turnCounter = 1;
  let currentTurnId: string | null = null;
  let resolveCompleted: ((v: TurnCompletion) => void) | null = null;
  const completed = new Promise<TurnCompletion>((resolve) => {
    resolveCompleted = resolve;
  });
  // 宿主先退（崩溃/被杀）：完成等待不得悬挂——以失败终态收敛
  const closed = new Promise<TurnCompletion>((resolve) => {
    child.on('exit', () => resolve({ turn: { status: 'failed', error: { message: 'codex app-server 已退出' } } }));
  });

  const rpc = new JsonRpc(child, (method, params) => {
    const p = (params ?? {}) as Record<string, unknown>;
    if (method === 'thread/tokenUsage/updated') {
      const usage = p['tokenUsage'] as { total?: Parameters<typeof codexUsageToTokens>[0] } | undefined;
      if (usage !== undefined) emit(usageLine(turnCounter, codexUsageToTokens(usage.total)));
    } else if (method === 'turn/completed') {
      resolveCompleted?.(p as TurnCompletion);
    } else if (method === 'item/started') {
      const item = p['item'] as { type?: unknown } & Record<string, unknown> | undefined;
      if (item !== undefined) {
        const tool = codexItemToTool(item);
        if (tool !== null) emit({ type: 'tool', name: tool.name, summary: tool.summary });
      }
    }
  });
  // stderr 只消费不转发（避免管道阻塞；宿主诊断由 app-server 日志承担）
  child.stderr?.on('data', () => {});

  try {
    await rpc.request(
      'initialize',
      {
        clientInfo: { name: 'dsh-orchestra', title: 'dsh-orchestra codex node runner', version: runnerVersion() },
        capabilities: null,
      },
      30_000,
    );
    rpc.notify('initialized');
  } catch (e) {
    log(`codex app-server 握手失败：${(e as Error).message}——回退 codex exec 黑盒`);
    rpc.close();
    await terminate(child);
    return fallback();
  }

  const startParams: Record<string, unknown> = {
    cwd,
    approvalPolicy: 'never',
    sandbox,
    ephemeral: true,
    ...(opts.model !== undefined ? { model: opts.model } : {}),
    ...(opts.persona !== undefined ? { developerInstructions: opts.persona } : {}),
    ...(sandbox === 'workspace-write' && opts.repoDir !== undefined
      ? {
          config: {
            'sandbox_workspace_write.writable_roots': [opts.repoDir],
            'sandbox_workspace_write.network_access': true,
          },
        }
      : {}),
  };
  let started: unknown;
  try {
    started = await rpc.request('thread/start', startParams, 60_000);
  } catch (e) {
    log(`codex thread/start 失败：${(e as Error).message}——回退 codex exec 黑盒`);
    rpc.close();
    await terminate(child);
    return fallback();
  }
  const threadId = (started as { thread?: { id?: unknown } } | null)?.thread?.id;
  if (typeof threadId !== 'string' || threadId.length === 0) {
    log('codex thread/start 未返回 thread.id——回退 codex exec 黑盒');
    rpc.close();
    await terminate(child);
    return fallback();
  }

  emit(helloLine(`@dsh-orchestra/codex-node-runner@${runnerVersion()}`));

  // 下行通道：与 dsh 插件同一物理形态（inject/cancel，请求-回复即完）
  const server = startCtrlServer(opts.ctrlSocket, async (raw): Promise<{ ok: boolean; error?: string }> => {
    let cmd: { cmd?: unknown; text?: unknown };
    try {
      cmd = JSON.parse(raw) as { cmd?: unknown; text?: unknown };
    } catch {
      return { ok: false, error: 'bad-json' };
    }
    if (currentTurnId === null) return { ok: false, error: 'no-turn' };
    if (cmd.cmd === 'inject' && typeof cmd.text === 'string') {
      try {
        await rpc.request(
          'turn/steer',
          {
            threadId,
            expectedTurnId: currentTurnId,
            input: [{ type: 'text', text: cmd.text, text_elements: [] }],
          },
          10_000,
        );
        return { ok: true };
      } catch (e) {
        return { ok: false, error: `steer: ${(e as Error).message}` };
      }
    }
    if (cmd.cmd === 'cancel') {
      try {
        await rpc.request('turn/interrupt', { threadId, turnId: currentTurnId }, 10_000);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: `interrupt: ${(e as Error).message}` };
      }
    }
    return { ok: false, error: 'unknown-command' };
  });

  let exitCode = 1;
  try {
    const turnRes = await rpc.request(
      'turn/start',
      {
        threadId,
        input: [{ type: 'text', text: opts.jobText, text_elements: [] }],
        ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
      },
      60_000,
    );
    const turnId = (turnRes as { turn?: { id?: unknown } } | null)?.turn?.id;
    currentTurnId = typeof turnId === 'string' ? turnId : null;
    const done = await Promise.race([completed, closed]);
    const reason = codexTurnReason(done.turn?.status, done.turn?.error);
    emit(turnLine(turnCounter, reason));
    exitCode = done.turn?.status === 'completed' ? 0 : 1;
  } catch (e) {
    log(`codex turn 失败：${(e as Error).message}`);
    emit(turnLine(turnCounter, 'error'));
    exitCode = 1;
  } finally {
    server.close();
    rpc.close();
    await terminate(child);
  }
  return exitCode;
}

/** 收尾：kill 后有界等待宿主退出——不留孤儿，Windows 上 cwd 句柄随进程退出释放（不等待 = 目录占用） */
async function terminate(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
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
): { close(): void } {
  if (sockPath === undefined) return { close: () => {} };
  let server: Server;
  try {
    // 残留清理仅文件形端点（unix socket）；named pipe 随末句柄关闭自灭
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
          if (raw.trim() !== '') void execute(raw.trim()).then((payload) => conn.write(`${JSON.stringify(payload)}\n`));
        }
      });
    });
    server.on('error', () => {
      try {
        server.close();
      } catch {
        // 已关
      }
    });
    server.listen(sockPath);
    server.unref();
  } catch {
    return { close: () => {} };
  }
  return {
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
