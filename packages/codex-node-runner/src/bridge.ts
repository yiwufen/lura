/**
 * Codex 节点桥接（ADR-032）：以 `codex app-server --stdio` 为宿主实现节点代理协议。
 * 纪律与 dsh 插件同：零决策（注入文本与取消时机由 supervisor 决定）、一切副作用隔离
 * （握手失败 → codex exec 黑盒回退，不拖垮节点）、上行只写协议行、下行只执行 inject/cancel。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, fsyncSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer, type Server, type Socket } from 'node:net';
import { spawnPlan } from '../../../src/pathenv.ts';
import { JsonRpc } from './rpc.ts';
import {
  clipError,
  codexItemToTool,
  codexTurnReason,
  codexUsageToTokens,
  helloLine,
  turnLine,
  usageLine,
  type ProtocolLine,
} from './protocol.ts';
import { type CodexCommand, resolveCodexCommand } from './command.ts';
import { codexImageArgs, codexTurnInput } from './input.ts';

export type CodexSandbox = 'workspace-write' | 'danger-full-access';

export interface BridgeOptions {
  jobText: string;
  cwd?: string;
  /** 本次 attempt 的 .lura-input；图片走 localImage / --image，其他文件由 job 路径读取。 */
  inputDir?: string;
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

/** 宿主 spawn 经仓库唯一 spawn 方言收口点（pathenv.spawnPlan）：npm 安装的 codex 在 win32 是 .cmd shim，
 *  裸 spawn 恒 ENOENT / EINVAL——探测走 resolveExecutable 放行，运行期却整体不可用 */
function defaultSpawnCodex(cmd: CodexCommand, opts: { cwd: string; args: string[] }): ChildProcess {
  const plan = spawnPlan(cmd.file, [...cmd.preArgs, ...opts.args]);
  return spawn(plan.file, plan.args, {
    cwd: opts.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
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
    // 不带 --ephemeral：会话由 Codex 落盘（ADR-032 修订四），与桥接路径同一口径
    const args = ['exec', '-C', cwd];
    if (sandbox === 'workspace-write' && opts.repoDir !== undefined) {
      args.push('--add-dir', opts.repoDir, '-c', 'sandbox_workspace_write.network_access=true');
    }
    args.push('-s', sandbox);
    if (opts.model !== undefined) args.push('-m', opts.model);
    if (opts.effort !== undefined) args.push('-c', `model_reasoning_effort=${opts.effort}`);
    if (opts.persona !== undefined) args.push('-c', `developer_instructions=${opts.persona}`);
    args.push(...codexImageArgs(opts.inputDir));
    args.push('--skip-git-repo-check', opts.jobText);
    if (opts.execFallback !== undefined) return opts.execFallback(codexCommand, args, cwd);
    return new Promise((resolve) => {
      const plan = spawnPlan(codexCommand.file, [...codexCommand.preArgs, ...args]);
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
  // 宿主先退（崩溃/被杀）：完成等待不得悬挂——以失败终态收敛。
  // 'exit' 时 stdio 可能还有未读尽的 turn/completed（Node 文档）：等 stdout 'end' 或短宽限再判失败，
  // 否则「写完成通知后立刻退出」的宿主会被记成 error
  const closed = new Promise<TurnCompletion>((resolve) => {
    const fail = (): void => resolve({ turn: { status: 'failed', error: { message: 'codex app-server 已退出' } } });
    child.once('exit', () => {
      if (child.stdout?.readableEnded) return fail();
      child.stdout?.once('end', fail);
      setTimeout(fail, 500).unref();
    });
    child.once('error', fail);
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
        clientInfo: { name: 'lura', title: 'lura codex node runner', version: runnerVersion() },
        capabilities: null,
      },
      30_000,
    );
    rpc.notify('initialized');
  } catch (e) {
    log(`codex app-server 握手失败：${(e as Error).message}——回退 codex exec 黑盒`);
    rpc.close();
    await terminate(child, rpc.hasExited);
    return fallback();
  }

  // 不传 ephemeral：会话由 Codex 落盘（ADR-032 修订四），rollout 自首轮 turn 起写进 Codex 会话目录
  const startParams: Record<string, unknown> = {
    cwd,
    approvalPolicy: 'never',
    sandbox,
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

  // 下行通道：与 dsh 插件同一物理形态（inject/cancel，请求-回复即完）。
  // 监听就绪（或确定失败）后才发 hello——hello 之后 supervisor 即可能发 inject，不得抢在 listen 之前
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
  }, log);
  await server.ready;
  emit(helloLine(`@lura/codex-node-runner@${runnerVersion()}`));

  let exitCode = 1;
  try {
    const turnRes = await rpc.request(
      'turn/start',
      {
        threadId,
        input: codexTurnInput(opts.jobText, opts.inputDir),
        ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
      },
      60_000,
    );
    const turnId = (turnRes as { turn?: { id?: unknown } } | null)?.turn?.id;
    currentTurnId = typeof turnId === 'string' ? turnId : null;
    const done = await Promise.race([completed, closed]);
    const reason = codexTurnReason(done.turn?.status, done.turn?.error);
    // 宿主错误文本（401 / 限额 / 模型拒绝）只存在于通知流——不随 turn 行落盘就再也看不到
    const errText = typeof done.turn?.error?.message === 'string' ? clipError(done.turn.error.message) : undefined;
    emit(turnLine(turnCounter, reason, reason === undefined ? undefined : errText));
    exitCode = done.turn?.status === 'completed' ? 0 : 1;
  } catch (e) {
    const message = clipError((e as Error).message);
    log(`codex turn 失败：${message ?? ''}`);
    emit(turnLine(turnCounter, 'error', message));
    exitCode = 1;
  } finally {
    server.close();
    rpc.close();
    await terminate(child);
  }
  return exitCode;
}

/** 收尾：kill 后有界等待宿主退出——不留孤儿，Windows 上 cwd 句柄随进程退出释放（不等待 = 目录占用）。
 *  alreadyDead：宿主已退（spawn 失败 / 握手前退出）时不再白等 */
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
    // 监听失败不拖垮节点：下行全失效（inject/cancel 连接失败 = delivered:false 诚实），诊断落 stderr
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
